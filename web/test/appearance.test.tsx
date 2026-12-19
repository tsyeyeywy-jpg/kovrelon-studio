// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import { api, type Settings } from '../src/lib/api';
import { useApp, applyTheme } from '../src/store';
import SettingsPage from '../src/pages/SettingsPage';

it('applies appearance immediately, exits Paper, saves the latest choice and keeps unrelated drafts', async () => {
  let saved = { language: 'en', theme: 'light', themePreset: 'paper', accent: '#8b5cf6', lowResourceMode: false, ollamaUrl: 'http://localhost:11434' } as Settings;
  const update = vi.spyOn(api, 'updateSettings').mockImplementation(async (patch) => (saved = { ...saved, ...patch }));
  useApp.setState({ settings: saved });
  applyTheme(saved);
  render(<SettingsPage />);
  const field = screen.getByDisplayValue(saved.ollamaUrl!);
  fireEvent.change(field, { target: { value: 'unsaved draft' } });
  fireEvent.click(screen.getByText('Dark'));
  const root = document.documentElement;
  expect(root.dataset.theme).toBe('dark');
  expect(root.classList.contains('dark')).toBe(true);
  expect(root.dataset.preset).toBe('nexus');
  fireEvent.click(screen.getByLabelText('#ec4899'));
  expect(root.style.getPropertyValue('--accent')).toBe('#ec4899');
  await waitFor(() => expect(saved).toMatchObject({ theme: 'dark', themePreset: 'nexus', accent: '#ec4899' }));
  expect((field as HTMLInputElement).value).toBe('unsaved draft');
  expect(saved.ollamaUrl).toBe('http://localhost:11434');
  expect(JSON.parse(localStorage.getItem('nexus.ui.appearance')!)).toMatchObject({ theme: 'dark', accent: '#ec4899' });
  fireEvent.click(screen.getByText('Внешний вид'));
  fireEvent.click(screen.getByText('Бумага (светлая)'));
  expect(root.dataset.theme).toBe('light');
  await waitFor(() => expect(saved.themePreset).toBe('paper'));
  update.mockRestore();
});
