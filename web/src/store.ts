import { create } from 'zustand';
import { api, postSse, ApiError, type Conversation, type Message, type ModelEntry, type OllamaStatus, type Settings, type Preset, type Mode, type ModeInfo, type MessageStep, type ToolTest } from './lib/api';
import { splitMessage } from './lib/splitMessage';
import type { PreviewTarget } from './components/PreviewPane';
import { desktop } from './lib/desktop';

export type View = 'mcp' | 'plugins' | 'cu-history' | 'chat' | 'models' | 'settings' | 'diagnostics' | 'projects' | 'images' | 'media' | 'github' | 'perf' | 'skills' | 'memory' | 'knowledge' | 'arena' | 'prompts' | 'computer' | 'education';

/** Research progress streamed before the answer (0.9, Phase 137). */
export interface ResearchProgress { stage: 'plan' | 'search' | 'open' | 'extract' | 'compare' | 'answer'; label: string; detail?: string; done?: number; total?: number }

const ui = {
  get<T>(k: string, d: T): T {
    try {
      const v = localStorage.getItem(`nexus.ui.${k}`);
      return v === null ? d : (JSON.parse(v) as T);
    } catch {
      return d;
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem(`nexus.ui.${k}`, JSON.stringify(v));
    } catch {
      /* storage unavailable */
    }
  },
};

interface Toast {
  id: number;
  kind: 'info' | 'error' | 'ok';
  text: string;
  hint?: string;
}

interface StreamState {
  streamId: string | null;
  conversationId: string;
  messageId: string | null;
  abort: AbortController;
  adjustments: string[];
  /** Current app-level reasoning pass (Ultra/Max), if any. */
  phase?: { phase: 'draft' | 'review' | 'final'; index: number; total: number; label: string };
  /** Pipeline stage running now (Phase 101). */
  stage?: { stage: 'plan' | 'code' | 'review' | 'verify'; model: string | null; status: string; index: number; total: number };
  /** Web research steps actually performed (0.9). */
  research?: ResearchProgress[];
}

interface AppState {
  view: View;
  setView(v: View): void;
  settings: Settings | null;
  status: OllamaStatus | null;
  models: ModelEntry[];
  modelsError: string | null;
  presets: Preset[];
  modes: ModeInfo[];
  conversations: Conversation[];
  folders: string[];
  showArchived: boolean;
  search: string;
  currentId: string | null;
  current: Conversation | null;
  messages: Message[];
  stream: StreamState | null;
  oversizedId: string | null;
  splitting: boolean;
  sendParts(message: Message): Promise<void>;
  toasts: Toast[];
  /** Notification history for the bell in the top bar (0.9). */
  notices: (Toast & { at: number })[];
  unread: number;
  readNotices(): void;
  panels: { left: boolean; right: boolean };
  /** Chats open as tabs in the top bar (0.9). */
  tabs: string[];
  closeTab(id: string): void;
  /** Recent / favourite models for the model picker (0.9). */
  favModels: string[];
  recentModels: string[];
  toggleFavModel(name: string): void;
  noteModelUsed(name: string): void;
  paletteOpen: boolean;
  /** Real tool-calling checks per model (Models page). */
  toolTests: Record<string, ToolTest>;
  preview: PreviewTarget | null;
  openPreview(p: PreviewTarget): void;
  closePreview(): void;

  init(): Promise<void>;
  toast(kind: Toast['kind'], text: string, hint?: string): void;
  dismissToast(id: number): void;
  refreshStatus(): Promise<void>;
  refreshModels(quiet?: boolean): Promise<void>;
  refreshPresets(): Promise<void>;
  modelsLoading: boolean;
  refreshConversations(): Promise<void>;
  setSearch(q: string): void;
  setShowArchived(v: boolean): void;
  openConversation(id: string | null): Promise<void>;
  newConversation(target?:"computer"): Promise<Conversation>;
  updateConversation(id: string, p: Partial<Conversation>): Promise<void>;
  deleteConversation(id: string): Promise<void>;
  send(content: string, attachmentIds: string[]): Promise<void>;
  editAndResend(messageId: string, content: string, branch?: boolean): Promise<void>;
  fork(uptoSeq: number): Promise<void>;
  regenerate(): Promise<void>;
  stop(): Promise<void>;
  saveSettings(p: Partial<Settings>): Promise<void>;
  togglePanel(p: 'left' | 'right'): void;
  toggleBookmark(m: Message): Promise<void>;
  /** Navigation request for the Projects page (from global search). */
  projectTarget: { projectId: string; path?: string; line?: number } | null;
  openInProject(t: { projectId: string; path?: string; line?: number } | null): void;
  setPalette(v: boolean): void;
  pendingInsert: string | null;
  pendingVoice: boolean;
  openEducationChat(opts?: { text?: string; voice?: boolean }): Promise<void>;
}

let toastId = 0;
let updateSeq = 0;
const shownAdjustments: Record<string, Set<string>> = {};

// Keep rapid color-picker patches in order.
let settingsQueue = Promise.resolve();
let pendingAppearance: Partial<Settings> | undefined;
export const useApp = create<AppState>((set, get) => ({
  view: 'chat',
  setView: (view) => set({ view }),
  settings: null,
  status: null,
  models: [],
  modelsError: null,
  modelsLoading: false,
  presets: [],
  modes: [],
  conversations: [],
  folders: [],
  showArchived: false,
  search: '',
  currentId: null,
  current: null,
  messages: [],
  stream: null,
  oversizedId: null,
  splitting: false,
  toasts: [],
  notices: [],
  unread: 0,
  readNotices: () => set({ unread: 0 }),
  panels: ui.get('panels', { left: true, right: false }),
  tabs: ui.get<string[]>('tabs', []),
  closeTab(id) {
    const tabs = get().tabs.filter((t) => t !== id);
    set({ tabs });
    ui.set('tabs', tabs);
    if (get().currentId === id) {
      const next = tabs.at(-1) ?? null;
      void get().openConversation(next);
    }
  },
  favModels: ui.get<string[]>('favModels', []),
  recentModels: ui.get<string[]>('recentModels', []),
  toggleFavModel(name) {
    const f = get().favModels.includes(name) ? get().favModels.filter((x) => x !== name) : [...get().favModels, name];
    set({ favModels: f });
    ui.set('favModels', f);
  },
  noteModelUsed(name) {
    const r = [name, ...get().recentModels.filter((x) => x !== name)].slice(0, 6);
    set({ recentModels: r });
    ui.set('recentModels', r);
  },
  paletteOpen: false,
  pendingInsert: null,
  pendingVoice: false,
  toolTests: {},
  preview: null,
  openPreview: (preview) => set({ preview }),
  closePreview: () => set({ preview: null }),

  async init() {
    const cached = ui.get<Parameters<typeof applyTheme>[0] | null>('appearance', null);
    if (cached && /^#[0-9a-f]{6}$/i.test(cached.accent)) applyTheme(cached);
    try {
      const [settings, presets, modes] = await Promise.all([api.settings(), api.presets(), api.modes()]);
      if (settings.themePreset === 'paper') settings.theme = 'light';
      set({ settings, presets: presets.presets, modes: modes.modes });
      applyTheme(settings);
    } catch (e) {
      get().toast('error', `Kovrelon server is unavailable: ${(e as Error).message}`);
    }
    await Promise.all([get().refreshStatus(), get().refreshModels(), get().refreshConversations()]);
    // 0.9: tabs survive a restart; tabs of deleted chats are dropped.
    const ids = new Set(get().conversations.map((c) => c.id));
    const tabs = get().tabs.filter((t) => ids.has(t));
    set({ tabs });
    ui.set('tabs', tabs);
    const first = tabs.at(-1) ?? get().conversations[0]?.id;
    if (first) await get().openConversation(first);
    else if (!get().current && !get().conversations.length) await get().newConversation();
    // New models pulled with Ollama (CLI or another app) appear without a restart: re-read the list while the window is visible.
    setInterval(() => {
      if (document.visibilityState === 'visible' && get().status?.connected) void get().refreshModels(true);
    }, 30_000);
    window.addEventListener('focus', () => void get().refreshModels(true));
  },

  toast(kind, text, hint) {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, text, hint }], notices: [{ id, kind, text, hint, at: Date.now() }, ...s.notices].slice(0, 40), unread: s.unread + 1 }));
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 9000 : 3500);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  async refreshStatus() {
    const prev = get().status;
    try {
      const status = await api.status();
      set({ status });
      // Ollama came back (e.g. after a restart): reload the model list automatically.
      if (prev && !prev.connected && status.connected) {
        get().toast('ok', `Ollama is available again (${status.version})`);
        void get().refreshModels();
      } else if (prev?.connected && !status.connected) {
        get().toast('error', 'Connection to Ollama lost', status.error?.hint);
      }
    } catch {
      set({ status: { connected: false, url: '', error: { kind: 'server', message: 'Kovrelon server unreachable' } } });
    }
  },

  async refreshModels(quiet = false) {
    if (!quiet) set({ modelsLoading: true });
    try {
      const prev = new Set(get().models.map((m) => m.name));
      const { models, toolTests } = await api.models();
      const added = prev.size ? models.filter((m) => !prev.has(m.name)) : [];
      set({ models, toolTests: toolTests ?? {}, modelsError: null });
      for (const m of added) get().toast('ok', `New model found: ${m.name}${m.profile ? ` (${m.profile.capabilities.join(', ')})` : ''}`);
    } catch (e) {
      set({ modelsError: (e as ApiError).hint ?? (e as Error).message });
    } finally {
      set({ modelsLoading: false });
    }
  },
  async refreshPresets() {
    const r = await api.presets().catch(() => null);
    if (r) set({ presets: r.presets });
  },

  async refreshConversations() {
    const { search, showArchived } = get();
    try {
      const r = await api.conversations({ q: search || undefined, archived: showArchived });
      set({ conversations: r.conversations, folders: r.folders });
    } catch (e) {
      get().toast('error', (e as Error).message);
    }
  },
  setSearch(q) {
    set({ search: q });
    void get().refreshConversations();
  },
  setShowArchived(v) {
    set({ showArchived: v });
    void get().refreshConversations();
  },

  async openConversation(id) {
    if (!id) return set({ currentId: null, current: null, messages: [] });
    const tabs = get().tabs.includes(id) ? get().tabs : [...get().tabs, id].slice(-8);
    set({ currentId: id, view: 'chat', tabs });
    ui.set('tabs', tabs);
    try {
      const r = await api.conversation(id);
      if (get().currentId === id) set({ current: r.conversation, messages: r.messages });
    } catch (e) {
      get().toast('error', (e as Error).message);
    }
  },

  async newConversation(target) {
    const cur = get().current;
    const model = cur?.model ?? get().settings?.defaultModel ?? get().models.find((m) => m.profile?.capabilities.includes('completion'))?.name ?? null;
    const c = await api.createConversation({ model, mode: 'chat' });
    set((s) => ({ conversations: [c, ...s.conversations], currentId: c.id, current: c, messages: [], view: target==='computer'?'computer':'chat', tabs: [...s.tabs, c.id].slice(-8) }));
    ui.set('tabs', get().tabs);
    return c;
  },

  async openEducationChat(opts = {}) {
    let c = get().current;
    if (!c) c = await get().newConversation();
    await get().updateConversation(c.id, { options: { ...c.options, education: true } });
    set({ view: 'chat', pendingInsert: opts.text ?? null, pendingVoice: !!opts.voice });
  },

  async updateConversation(id, p) {
    // Optimistic: controls (sliders, menus) update at once; only the latest server answer is applied,
    // so fast successive edits cannot be overwritten by an older response arriving late.
    const my = ++updateSeq;
    set((s) => ({ current: s.currentId === id && s.current ? { ...s.current, ...p } : s.current }));
    try {
      const c = await api.updateConversation(id, p);
      if (my !== updateSeq) return;
      set((s) => ({ conversations: s.conversations.map((x) => (x.id === id ? c : x)), current: s.currentId === id ? c : s.current }));
      if (p.archived !== undefined || p.folder !== undefined) void get().refreshConversations();
    } catch (e) {
      get().toast('error', (e as Error).message);
    }
  },

  async deleteConversation(id) {
    await api.deleteConversation(id);
    set((s) => ({ conversations: s.conversations.filter((c) => c.id !== id), tabs: s.tabs.filter((t) => t !== id) }));
    ui.set('tabs', get().tabs);
    if (get().currentId === id) {
      const next = get().conversations[0];
      await get().openConversation(next?.id ?? null);
    }
  },

  async send(content, attachmentIds) {
    let conv = get().current;
    if (!conv) conv = await get().newConversation();
    const msg = await api.addMessage(conv.id, content, attachmentIds);
    set((s) => ({ messages: [...s.messages, msg] }));
    await runGenerate(conv.id, false);
  },

  async sendParts(message) {
    const current = get().current;
    if (!current || get().stream || get().splitting || current.id !== message.conversationId) return;
    const limit = Math.min(Math.ceil(message.content.length / 2), Math.max(256, Math.floor((current.options.num_ctx ?? 2048) * 0.5)));
    const parts = splitMessage(message.content, limit);
    if (parts.length < 2) return;
    set({ splitting: true });
    try {
      const branch = await api.fork(current.id, message.seq);
      if (get().currentId !== current.id || get().stream) return;
      const copy = branch.messages.at(-1);
      if (!copy || copy.role !== 'user') throw new Error('Failed to copy request.');
      const id = branch.conversation.id;
      set(s => ({ conversations: [branch.conversation, ...s.conversations], currentId: id, current: branch.conversation, messages: branch.messages }));
      for (const [index, part] of parts.entries()) {
        if (get().currentId !== id || get().stream) break;
        const label = 'Part ' + (index + 1) + ' from ' + parts.length;
        const text = label + (index + 1 < parts.length ? '. Reply “Accepted” and wait for the remaining parts.' : '. Now run the query taking into account all the parts.') + '\n\n' + part;
        if (index === 0) await get().editAndResend(copy.id, text);
        else await get().send(text, []);
        const last = get().messages.at(-1);
        if (get().currentId !== id || last?.role !== 'assistant' || last.status !== 'complete') break;
      }
    } catch (error) {
      get().toast('error', (error as Error).message);
    } finally {
      set({ splitting: false });
    }
  },

  async fork(uptoSeq) {
    const conv = get().current;
    if (!conv) return;
    const r = await api.fork(conv.id, uptoSeq);
    set((s) => ({ conversations: [r.conversation, ...s.conversations], currentId: r.conversation.id, current: r.conversation, messages: r.messages }));
    get().toast('ok', 'A dialogue thread has been created');
  },

  async editAndResend(messageId, content, branch) {
    const conv = get().current;
    if (!conv) return;
    if (branch) {
      const m = get().messages.find((x) => x.id === messageId);
      if (!m) return;
      const r = await api.fork(conv.id, m.seq - 1);
      set((s) => ({ conversations: [r.conversation, ...s.conversations], currentId: r.conversation.id, current: r.conversation, messages: r.messages }));
      return get().send(content, []);
    }
    const m = await api.editMessage(messageId, content);
    set((s) => ({ messages: [...s.messages.filter((x) => x.seq < m.seq), m] }));
    await runGenerate(conv.id, false);
  },

  async regenerate() {
    const conv = get().current;
    if (!conv) return;
    const lastUser = [...get().messages].reverse().find((m) => m.role === 'user');
    if (lastUser) set((s) => ({ messages: s.messages.filter((m) => m.seq <= lastUser.seq) }));
    await runGenerate(conv.id, true);
  },

  async stop() {
    const st = get().stream;
    if (!st) return;
    if (st.streamId) await api.stopStream(st.streamId).catch(() => st.abort.abort());
    else st.abort.abort();
  },

  async saveSettings(p) {
    const current = get().settings;
    let appearance: Partial<Settings> | undefined;
    if (current && (p.theme || p.themePreset || p.accent || p.uiScale)) {
      const next = { ...current, ...pendingAppearance, ...p };
      if (p.themePreset && !p.theme) next.theme = p.themePreset === 'paper' ? 'light' : 'dark';
      if (next.theme === 'dark' && next.themePreset === 'paper') next.themePreset = 'nexus';
      if (next.theme === 'light' && next.themePreset !== 'paper') next.themePreset = 'nexus';
      appearance = pendingAppearance = { theme: next.theme, accent: next.accent, themePreset: next.themePreset, uiScale: next.uiScale };
      p = { ...p, ...appearance };
      applyTheme(next);
    }
    const request = settingsQueue.then(() => api.updateSettings(p));
    settingsQueue = request.then(() => {}, () => {});
    try {
      const s = await request;
      set({ settings: s });
    } finally {
      if (appearance === pendingAppearance) pendingAppearance = undefined;
      const saved = get().settings;
      if (saved) applyTheme({ ...saved, ...pendingAppearance });
    }
    if (p.ollamaUrl !== undefined) await Promise.all([get().refreshStatus(), get().refreshModels()]);
  },

  togglePanel: (p) => {
    set((s) => ({ panels: { ...s.panels, [p]: !s.panels[p] } }));
    ui.set('panels', get().panels);
  },
  async toggleBookmark(m) {
    const on = !!get().settings?.bookmarks?.some((b) => b.messageId === m.id);
    try {
      const bookmarks = on ? await api.removeBookmark(m.id) : await api.addBookmark(m.id);
      set((s) => ({ settings: s.settings && { ...s.settings, bookmarks } }));
      get().toast('ok', on ? 'Bookmark deleted' : 'Bookmarked');
    } catch (e) {
      get().toast('error', (e as Error).message);
    }
  },
  projectTarget: null,
  openInProject: (t) => set({ projectTarget: t, ...(t ? { view: 'projects' as View } : {}) }),
  setPalette: (v) => set({ paletteOpen: v }),
}));

async function runGenerate(conversationId: string, regenerate: boolean) {
  const { getState: get, setState: set } = useApp;
  if (get().stream) return;
  const abort = new AbortController();
  set({ oversizedId: null, stream: { streamId: null, conversationId, messageId: null, abort, adjustments: [] } });
  // Batch token deltas into one React update per animation frame.
  let pending = { content: '', thinking: '' };
  let raf = 0;
  const flush = () => {
    raf = 0;
    const st = get().stream;
    if (!st?.messageId) return;
    const { content, thinking } = pending;
    pending = { content: '', thinking: '' };
    set((s) => ({
      messages: s.messages.map((m) => {
        if (m.id !== st.messageId) return m;
        // Tool-using answers stream into their last text step.
        const last = m.steps?.at(-1);
        if (m.steps && last?.kind === 'text') {
          const steps = [...m.steps];
          steps[steps.length - 1] = { ...last, content: last.content + content, thinking: thinking ? (last.thinking ?? '') + thinking : last.thinking };
          return { ...m, steps };
        }
        return { ...m, content: m.content + content, thinking: thinking ? (m.thinking ?? '') + thinking : m.thinking };
      }),
    }));
  };
  try {
    await postSse(
      `/api/conversations/${conversationId}/generate`,
      { regenerate },
      (event, data) => {
        if (get().currentId !== conversationId && event !== 'done' && event !== 'error') return;
        if (event === 'start') {
          set((s) => ({ stream: s.stream && { ...s.stream, streamId: data.streamId, messageId: data.message.id, adjustments: data.adjustments }, messages: [...s.messages, data.message] }));
          // Each distinct adjustment is announced once per chat, not on every message.
          const seen = (shownAdjustments[conversationId] ??= new Set());
          for (const a of data.adjustments as string[]) if (!seen.has(a)) (seen.add(a), get().toast('info', a));
        } else if (event === 'notice') {
          // Context Engine: recovery, automatic continuation, compaction — shown as it happens.
          get().toast('info', data.text);
        } else if (event === 'delta') {
          if (data.content) pending.content += data.content;
          if (data.thinking) pending.thinking += data.thinking;
          if (!raf) raf = requestAnimationFrame(flush);
        } else if (event === 'research') {
          set((s) => ({ stream: s.stream && { ...s.stream, research: [...(s.stream.research ?? []).filter((r) => !(r.stage === data.stage && r.label === data.label)), data] } }));
        } else if (event === 'stage') {
          const id = get().stream?.messageId;
          set((s) => ({
            stream: s.stream && { ...s.stream, stage: data },
            messages: data.entry ? s.messages.map((m) => (m.id === id ? { ...m, workflow: [...(m.workflow ?? []), data.entry] } : m)) : s.messages,
          }));
        } else if (event === 'phase') {
          if (raf) cancelAnimationFrame(raf), flush();
          const id = get().stream?.messageId;
          set((s) => ({
            stream: s.stream && { ...s.stream, phase: data },
            // Starting a later pass: the visible answer so far becomes a workflow step (draft/critique) and the answer restarts.
            messages:
              data.phase === 'draft'
                ? s.messages
                : s.messages.map((m) =>
                    m.id === id ? { ...m, workflow: [...(m.workflow ?? []), { phase: (m.workflow?.length ? 'review' : 'draft') as 'draft' | 'review', content: m.content, thinking: m.thinking }], content: '', thinking: null } : m,
                  ),
          }));
        } else if (event === 'step') {
          if (raf) cancelAnimationFrame(raf), flush();
          const id = get().stream?.messageId;
          set((s) => ({
            messages: s.messages.map((m) => {
              if (m.id !== id) return m;
              const steps: MessageStep[] = [...(m.steps ?? [])];
              steps[data.index] = data.step;
              const artifacts = data.step.kind === 'tool' && data.step.artifacts?.length ? mergeArtifacts(m.artifacts ?? [], data.step.artifacts) : m.artifacts;
              return { ...m, steps, artifacts };
            }),
          }));
          if (data.step.kind === 'tool' && data.step.status === 'awaiting_approval') (get().toast('info', 'The model is waiting for your decision in chat'), void desktop()?.notify('approval', 'Need your confirmation', `The model wants to do: ${data.step.name}`).catch(() => {}));
        } else if (event === 'tool_calls') {
          const id = get().stream?.messageId;
          set((s) => ({ messages: s.messages.map((m) => (m.id === id ? { ...m, toolCalls: [...(m.toolCalls ?? []), ...data.toolCalls] } : m)) }));
        } else if (event === 'done') {
          if (raf) cancelAnimationFrame(raf), flush();
          set((s) => ({ messages: s.messages.map((m) => (m.id === data.message.id ? data.message : m)) }));
          const vs = get().settings?.voice;
          if (vs?.autoSpeak && data.message.content) void import('./components/composer/BoostMenu').then((m) => m.speak(String(data.message.content), vs));
          if (!document.hasFocus()) void desktop()?.notify('done', 'The answer is ready', String(data.message.content ?? '').slice(0, 140)).catch(() => {});
        } else if (event === 'error') {
          if (raf) cancelAnimationFrame(raf), flush();
          if (data.kind === 'request_too_large' && !data.message_id && get().currentId === conversationId) {
            set({ oversizedId: get().messages.at(-1)?.id ?? null });
          }
          get().toast('error', data.message, data.hint);
          if (data.message_id) set((s) => ({ messages: s.messages.map((m) => (m.id === data.message_id ? { ...m, status: m.content ? 'interrupted' : 'error', error: data.message } : m)) }));
        }
      },
      abort.signal,
    );
  } catch (e) {
    if ((e as Error).name !== 'AbortError') get().toast('error', (e as Error).message);
  } finally {
    set({ stream: null });
    void get().refreshConversations();
    void get().refreshStatus();
    if (get().currentId === conversationId) {
      const r = await api.conversation(conversationId).catch(() => null);
      if (r && get().currentId === conversationId) set({ current: r.conversation, messages: r.messages });
    }
  }
}

function mergeArtifacts(a: NonNullable<Message['artifacts']>, b: NonNullable<Message['artifacts']>) {
  const m = new Map(a.map((x) => [x.path, x]));
  for (const x of b) x.op === 'delete' ? m.delete(x.path) : m.set(x.path, x);
  return [...m.values()];
}

export function applyTheme(s: Pick<Settings, 'theme' | 'accent' | 'lowResourceMode' | 'themePreset' | 'uiScale'>) {
  const root = document.documentElement;
  const preset = s.themePreset ?? 'nexus';
  // 'paper' is a light preset; the others only restyle the dark surfaces.
  root.dataset.theme = preset === 'paper' ? 'light' : s.theme;
  root.dataset.preset = preset;
  root.classList.toggle('light', root.dataset.theme === 'light');
  root.classList.toggle('dark', root.dataset.theme === 'dark');
  root.style.setProperty('--accent', s.accent);
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(s.accent.slice(i, i + 2), 16) / 255;
    return c < .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  });
  root.style.setProperty('--on-accent', .2126 * r + .7152 * g + .0722 * b > .179 ? '#000' : '#fff');
  root.classList.toggle('low-res', s.lowResourceMode);
  const scale = s.uiScale && s.uiScale >= 0.75 && s.uiScale <= 2 ? s.uiScale : 1;
  root.style.zoom = scale === 1 ? '' : String(scale);
  ui.set('appearance', { theme: root.dataset.theme, themePreset: preset, accent: s.accent, uiScale: scale, lowResourceMode: s.lowResourceMode });
  window.dispatchEvent(new Event('nexus-theme'));
}

export const selectCurrentModel = (s: AppState) => s.models.find((m) => m.name === s.current?.model) ?? null;
