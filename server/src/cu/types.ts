/** Computer Use: shared types for the helper, the policy and the session. */
export type CuMode = 'observe' | 'assist' | 'task';

export interface CuWindow {
  /** Native window handle as a decimal string. */
  hwnd: string;
  title: string;
  pid: number;
  process: string;
  /** The app asked Windows not to be captured (display affinity): never captured. */
  protected: boolean;
  minimized: boolean;
}

export interface CuElement {
  /** Index in the last snapshot of this window. */
  id: number;
  role: string;
  name: string;
  /** Text value; always masked for password fields. */
  value?: string;
  password: boolean;
  enabled: boolean;
  /** [x, y, w, h] relative to the window. */
  rect: [number, number, number, number];
  patterns: string[];
  depth: number;
}

export interface CuSnapshot {
  hwnd: string;
  title: string;
  process: string;
  width: number;
  height: number;
  /** Image, base64 (PNG, or JPEG when asked for — see `mime`). Absent when the window is protected or capture failed. */
  png?: string;
  /** image/png or image/jpeg (0.9). Older helpers send PNG only. */
  mime?: string;
  /** Owning process id (0.9): windows of the same process count as the same approved application. */
  pid?: number;
  /** Time the native helper spent on this snapshot, ms (0.9, measured in the helper). */
  captureMs?: number;
  /** Size of the (possibly scaled-down) image; click coordinates are in this space. */
  imageWidth?: number;
  imageHeight?: number;
  protected: boolean;
  elements: CuElement[];
  /** Password fields were blacked out in the image. */
  maskedRects: number;
  at: number;
}

export type CuAction =
  | { type: 'click'; element?: number; x?: number; y?: number; button?: 'left' | 'right'; double?: boolean }
  | { type: 'type'; element?: number; text: string; replace?: boolean }
  | { type: 'key'; keys: string }
  | { type: 'scroll'; element?: number; direction: 'up' | 'down' | 'left' | 'right'; amount: number }
  | { type: 'focus' };

export interface CuActResult {
  ok: boolean;
  detail: string;
}

export interface CuApp {
  kind: 'app' | 'steam';
  name: string;
  /** Start-menu .lnk path, or the Steam app id. Never sent to the model. */
  path: string;
}
export interface CuScreen {
  index: number;
  name: string;
  primary: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SnapshotOptions {
  maxSide: number;
  image: boolean;
  /** 0.9: JPEG is much smaller than PNG; default png. */
  format?: 'png' | 'jpeg';
  /** JPEG quality 30–95. */
  quality?: number;
}

/** The native side (Windows: PowerShell + UI Automation). Tests use a fake. */
export interface CuHelper {
  readonly available: boolean;
  readonly reason?: string;
  windows(): Promise<CuWindow[]>;
  snapshot(hwnd: string, opts: SnapshotOptions): Promise<CuSnapshot>;
  /** 0.9: Start-menu applications and installed Steam games (names only, nothing is started). */
  apps?(): Promise<CuApp[]>;
  /** 0.9: start a Start-menu shortcut, an http(s) URL, a Steam game or a Windows Settings page. */
  launch?(kind: CuApp['kind'] | 'url' | 'settings', target: string): Promise<CuActResult & { pid?: number }>;
  /** 0.9: monitors and a whole-monitor capture (view only, no UI elements). */
  screens?(): Promise<CuScreen[]>;
  screen?(index: number, opts: SnapshotOptions): Promise<CuSnapshot>;
  /** Does the window still exist? Optional: older helpers and fakes may not have it. */
  alive?(hwnd: string): Promise<boolean>;
  act(hwnd: string, action: CuAction): Promise<CuActResult>;
  /** Stop the native process; no capture can happen afterwards. */
  close(): void;
}
