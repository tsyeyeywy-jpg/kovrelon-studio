/**
 * Bridge to the Electron shell (window.nexusDesktop, exposed by the preload
 * script). In a plain browser it is absent and every helper falls back to
 * what the browser can do.
 */
export interface NexusDesktop {
  nativeTool?: {
    (key: 'available' | 'computer'): Promise<boolean>;
    (key: 'resolve', text: string): Promise<null | { url?: string; page?: 'education' | 'projects'; message?: string; file?: boolean }>;
    (key: 'quiz'): Promise<null | {name:string; text:string; questions:{prompt:string;answer:string;choices:string[]}[]}>;
    (key: 'tests'): Promise<null | {command:string;log:string;failure?:string}>;
  };
  version: string;
  platform: string;
  /** Native "Save as" dialog; the main process downloads the URL (same origin only) to the chosen path. */
  saveAs(url: string, suggestedName: string): Promise<{ saved: boolean; path?: string }>;
  /** Native folder picker. */
  pickFolder(title?: string): Promise<string | null>;
  /** Native folder picker with multi-select. */
  pickFolders?(title?: string): Promise<string[]>;
  /** Absolute path of a dropped folder, or null if the drop is not a directory. */
  pathForFile?(file: File): Promise<string | null>;
  /** Native file picker (absolute paths). */
  pickFiles?(opts: { title?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string[]>;
  openExternal(url: string): Promise<boolean>;
  notify(kind: string, title: string, body?: string): Promise<void>;
  getPrefs(): Promise<Record<string, unknown>>;
  setPrefs(p: Record<string, unknown>): Promise<Record<string, unknown>>;
  toggleFullscreen(): Promise<void>;
  /** Paths of the current app data / logs folders. */
  info(): Promise<{ dataDir: string; logsDir: string; serverMode: 'managed' | 'attached'; port: number; packaged: boolean; version: string }>;
  openPath(which: 'data' | 'logs'): Promise<void>;
  /** Arms or disarms the global emergency stop: Ctrl+Shift+F12 while Computer Use is on, Esc (0.9) only while the AI is acting. */
  cuArm?(on: boolean, opts?: { esc?: boolean }): Promise<unknown>;
  /** Desktop overlay around the approved window. Absent in a plain browser. */
  cuOverlay?(state: { on: boolean; conversationId?: string | null; title?: string; op?: string | null; paused?: false | 'pause' | 'user' | boolean; pending?: boolean; phase?: string; label?: string; startedAt?: number | null; accent?: string; thickness?: number; motion?: 'off' | 'soft' | 'strong'; frame?: { x: number; y: number; width: number; height: number; dpi?: number } | null }): Promise<{ shown: boolean }>;
  /** 0.8: run a downloaded, checksum-verified installer from data/updates (asks first). */
  runInstaller?(path: string): Promise<{ started: boolean; error?: string }>;
}

declare global {
  interface Window {
    nexusDesktop?: NexusDesktop;
  }
}

export const desktop = (): NexusDesktop | null => (typeof window !== 'undefined' && window.nexusDesktop) || null;
export const isDesktop = () => !!desktop();

interface SavePickerWindow {
  showSaveFilePicker?: (o: { suggestedName?: string; types?: { description?: string; accept: Record<string, string[]> }[] }) => Promise<{ createWritable(): Promise<{ write(d: Blob): Promise<void>; close(): Promise<void> }> }>;
}

/** "Save as…": native dialog in the desktop app, the File System Access API in Chromium browsers, else a normal download. */
export async function saveAs(url: string, name: string, mime = 'application/octet-stream'): Promise<'saved' | 'downloaded' | 'cancelled'> {
  const d = desktop();
  if (d) return (await d.saveAs(url, name)).saved ? 'saved' : 'cancelled';
  const w = window as unknown as SavePickerWindow;
  if (w.showSaveFilePicker) {
    let handle;
    try {
      const ext = name.includes('.') ? `.${name.split('.').pop()}` : '';
      handle = await w.showSaveFilePicker({ suggestedName: name, types: ext ? [{ accept: { [mime]: [ext] } }] : undefined });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled';
      throw e;
    }
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Не удалось получить файл (HTTP ${r.status})`);
    const out = await handle.createWritable();
    await out.write(await r.blob());
    await out.close();
    return 'saved';
  }
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  return 'downloaded';
}
