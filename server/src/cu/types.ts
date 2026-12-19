/** Computer Use: shared types for the helper, the policy and the session. */
export type CuMode = 'observe' | 'assist' | 'task';

export type BrowserId = 'chrome' | 'edge' | 'opera' | 'brave' | 'vivaldi' | 'firefox';
export interface CuBrowser {
  id: BrowserId;
  name: string;
  exe: string;
  process: string;
  isDefault: boolean;
  running: boolean;
}
export interface CuWindow {
  exe?: string;
  cls?: string;
  foreground?: boolean;
  maximized?: boolean;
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
  area?: 'page' | 'ui';
  state?: string;
  /** Opaque id scoped to the last observation of this window. */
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
  imageOriginX?: number;
  imageOriginY?: number;
  imageScale?: number;
  frameId?: string;
  grid?: string;
  /** Window origin in physical screen pixels and the window DPI (for the desktop overlay). */
  screenX?: number;
  screenY?: number;
  dpi?: number;
  protected: boolean;
  elements: CuElement[];
  /** Password fields were blacked out in the image. */
  maskedRects: number;
  at: number;
}

export type CuAction =
  | { type: 'move'; element?: number; x?: number; y?: number; space?: 'window' }
  | {
      type: 'click';
      space?: 'window';
      element?: number;
      x?: number;
      y?: number;
      button?: 'left' | 'right' | 'middle';
      double?: boolean;
      /** Skip Invoke and use the mouse. Browser content sets this. */ mouse?: boolean;
    }
  | { type: 'type'; element?: number; text: string; replace?: boolean }
  | { type: 'key'; keys: string }
  | { type: 'scroll'; smooth?: boolean; element?: number; direction: 'up' | 'down' | 'left' | 'right'; amount: number }
  | { type: 'drag'; space?: 'window'; element?: number; x?: number; y?: number; toElement?: number; x2?: number; y2?: number }
  | { type: 'focus' };

export interface CuPointer {
  x: number;
  y: number;
  /** GetLastInputInfo tick. Changes when the user (or SendInput) moves the mouse or presses a key. */
  tick: number;
}

export interface CuActResult {
  ok: boolean;
  detail: string;
}

export interface CuApp {
  kind: 'app' | 'steam' | 'exe' | 'running';
  name: string;
  /**
   * Start-menu .lnk, Steam app id, or a full exe path on C:, D: or E:.
   * A running window may use the hwnd here and put the real exe in `path` only when it is approved.
   * Never sent to the model.
   */
  path: string;
  /** Where the helper found it. Absent on older helpers. */
  source?: 'start-menu' | 'steam-game' | 'steam-client' | 'running' | 'app-paths' | 'uninstall' | 'shortcut';
  /** Process file name, e.g. steam.exe. */
  process?: string;
  /** Visible window to focus, when the program is already running. */
  hwnd?: string;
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
  crop?: number[];
  browser?: boolean;
  quality?: number;
}

/** The native side (Windows: PowerShell + UI Automation). Tests use a fake. */
export interface CuHelper {
  readonly available: boolean;
  readonly reason?: string;
  windows(): Promise<CuWindow[]>;
  active?(): Promise<CuWindow | null>;
  info?(hwnd: string): Promise<CuWindow>;
  browsers?(): Promise<CuBrowser[]>;
  grid?(hwnd: string): Promise<string>;
  snapshot(hwnd: string, opts: SnapshotOptions): Promise<CuSnapshot>;
  /** Start-menu applications, the Steam client, installed Steam games, registry locations and running programs. Nothing is started. */
  apps?(): Promise<CuApp[]>;
  /**
   * Start a Start-menu shortcut, an http(s) URL, a Steam game, a Windows Settings page,
   * an exe the helper itself discovered (C/D/E only), or focus a window that is already open.
   */
  launch?(
    kind: 'app' | 'steam' | 'url' | 'settings' | 'exe' | 'focus',
    target: string,
  ): Promise<CuActResult & { pid?: number; hwnd?: string; focused?: boolean }>;
  /** 0.9: monitors and a whole-monitor capture (view only, no UI elements). */
  screens?(): Promise<CuScreen[]>;
  screen?(index: number, opts: SnapshotOptions): Promise<CuSnapshot>;
  /** Does the window still exist? Optional: older helpers and fakes may not have it. */
  alive?(hwnd: string): Promise<boolean>;
  /** Cursor and the last-input tick. Used to pause when the user takes the mouse or keyboard. */
  pointer?(): Promise<CuPointer>;
  act(hwnd: string, action: CuAction): Promise<CuActResult>;
  /** Stop the native process; no capture can happen afterwards. */
  close(): void;
}
