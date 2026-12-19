// 5.0 web search: provider fallback, the chat follows the global switch, more questions trigger a search.
import { describe, it, expect } from 'vitest';
import { ResearchService } from '../../src/research/service.js';
import { wantsSearch } from '../../src/research/research.js';
import { refuses } from '../../src/cu/antiLoop.js';
import { SettingsSchema } from '../../src/services/settings.js';

const svc = (patch: Record<string, unknown>) => {
  const st = SettingsSchema.parse({});
  const settings = { ...st, network: { ...st.network, web: true }, research: { ...st.research, ...patch } };
  return new ResearchService({ db: {} as never, settings: () => settings as never, secrets: { load: async () => null, has: () => false } as never, exportsDir: '/tmp' });
};

describe('[unit] web search 5.0', () => {
  it('Google without a key falls back to DuckDuckGo with a note; a configured SearXNG is kept', async () => {
    const g = await svc({ provider: 'google' }).effectiveProvider();
    expect(g.provider).toBe('duckduckgo');
    expect(g.note).toMatch(/DuckDuckGo/);
    const x = await svc({ provider: 'searxng', searxngUrl: 'http://127.0.0.1:8080' }).effectiveProvider();
    expect(x).toEqual({ provider: 'searxng', note: null });
  });
  it('a chat that never chose a web mode follows Settings → Сеть; explicit "off" stays off', () => {
    const s = svc({});
    expect(s.plan({ options: {} }, 'какой сейчас год')).toMatchObject({ mode: 'auto' });
    expect(s.plan({ options: { webMode: 'off' } }, 'какой сейчас год')).toBeNull();
  });
  it('questions about now trigger a search; refusals are recognised', () => {
    expect(wantsSearch('загугли год')).toBe(true);
    expect(wantsSearch('какой сейчас год')).toBe(true);
    expect(wantsSearch('погода в Киеве')).toBe(true);
    expect(wantsSearch('реши уравнение x+2=5')).toBe(false);
    expect(refuses('К сожалению, я не могу открыть тесты, так как у меня нет доступа')).toBe(true);
    expect(refuses('Открыл вкладку.')).toBe(false);
  });
});
