// @vitest-environment jsdom
// MOCK status payload. The panel must stay hidden while Computer Use is enabled
// and the chat is streaming, unless the server reports a running desktop session.
import { afterEach, expect, it, vi } from 'vitest';
import ComputerPage from '../src/pages/ComputerPage';
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { api, type CuStatus, type Settings } from '../src/lib/api';
import { useApp } from '../src/store';
import { ComputerWorkspace } from '../src/components/computer/ComputerWorkspace';
import { computerSessionVisible } from '../src/components/computer/sessionGate';

const metrics = { snapshots: 0, captureMsTotal: 0, lastCaptureMs: 0, bytesSent: 0, lastBytes: 0, imagesSent: 0, imagesSkipped: 0, visionDescriptions: 0 };

function payload(running: boolean): CuStatus {
  return {
    platform: 'win32',
    available: { ok: true },
    session: null,
    log: [],
    lastImage: null,
    enabled: true,
    chat: {
      available: { ok: true },
      active: running,
      chats: [{
        conversationId: 'c1',
        windows: ['Блокнот'],
        apps: ['notepad.exe'],
        screens: [],
        current: running ? 'Блокнот' : null,
        running,
        paused: false,
        op: running ? 'Снимок окна «Блокнот»' : null,
        pending: null,
        startedAt: running ? Date.now() : null,
        actions: running ? 1 : 0,
        history: [],
        hasPreview: false,
        metrics,
      }],
    },
  };
}

const prev = useApp.getState();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useApp.setState(prev, true);
});

function armOrdinaryChat() {
  useApp.setState({
    settings: { computerUse: { enabled: true, maxActions: 25, overlayColor: 'amber', overlayThickness: 3, overlayMotion: 'soft' } } as Settings,
    currentId: 'c1',
    messages: [],
    stream: { streamId: 's', conversationId: 'c1', messageId: 'm', abort: new AbortController(), adjustments: [] },
    toast: () => {},
  });
}

it('ordinary chat does not show the panel when tools are enabled but no desktop session is running', async () => {
  expect(computerSessionVisible({ enabled: true, conversationId: 'c1', running: false })).toBe(false);
  expect(computerSessionVisible({ enabled: true, conversationId: 'c1', running: true })).toBe(true);
  expect(computerSessionVisible({ enabled: false, conversationId: 'c1', running: true })).toBe(false);
  let release!: (v: CuStatus) => void;
  const pending = new Promise<CuStatus>((r) => { release = r; });
  vi.spyOn(api, 'cuStatus').mockReturnValue(pending);
  armOrdinaryChat();
  render(<ComputerWorkspace />);
  await act(async () => {
    release(payload(false));
    await pending;
  });
  expect(screen.queryByTestId('cu-workspace')).toBeNull();
});

it('shows the panel when a desktop session is actually running', async () => {
  let release!: (v: CuStatus) => void;
  const pending = new Promise<CuStatus>((r) => { release = r; });
  vi.spyOn(api, 'cuStatus').mockReturnValue(pending);
  armOrdinaryChat();
  render(<ComputerWorkspace />);
  await act(async () => {
    release(payload(true));
    await pending;
  });
  expect(screen.getByTestId('cu-workspace')).toBeTruthy();
});

it('offers an editable draft without starting a task or acquiring desktop permissions', async()=>{
  vi.spyOn(api,'cuStatus').mockResolvedValue(payload(false));
  const send=vi.fn();
  useApp.setState({settings:{computerUse:{enabled:false}} as Settings,current:null,currentId:null,stream:null,messages:[],models:[],send});
  render(<ComputerPage/>);
  await screen.findByText('Сервис доступен');
  fireEvent.click(screen.getByText('Поиск в Google'));
  const input=screen.getByLabelText('Задача') as HTMLTextAreaElement;
  expect(input.value).toContain('найди сегодняшнюю дату');
  expect(input).toBe(document.activeElement);
  fireEvent.keyDown(input,{key:'Enter'});
  expect(send).not.toHaveBeenCalled();
});
it('sends takeover and resume to the active chat, then stops the stream',async()=>{
  armOrdinaryChat();
  const running=payload(true);
  const held=payload(true);
  held.chat!.chats[0]!.paused='user';
  const pause=vi.spyOn(api,'cuChatPause').mockResolvedValue(held.chat!);
  const resume=vi.spyOn(api,'cuChatResume').mockResolvedValue(running.chat!);
  const cancel=vi.spyOn(api,'cuStop').mockResolvedValue({} as never);
  const stop=vi.fn();
  vi.spyOn(api,'cuStatus').mockResolvedValue(running);
  useApp.setState({current:{id:'c1',options:{}} as never,messages:[{role:'user',content:'/desktop read'} as never],models:[],stop});
  render(<ComputerPage/>);
  fireEvent.click(await screen.findByText('Взять управление'));
  await waitFor(()=>expect(pause).toHaveBeenCalledWith('c1','user'));
  fireEvent.click(await screen.findByText('Продолжить'));
  await waitFor(()=>expect(resume).toHaveBeenCalledWith('c1'));
  fireEvent.click(screen.getByText('Стоп'));
  expect(cancel).toHaveBeenCalledOnce();
  expect(stop).toHaveBeenCalledOnce();
});
