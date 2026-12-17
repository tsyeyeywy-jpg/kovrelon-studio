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
  /** PNG, base64. Absent when the window is protected or capture failed. */
  png?: string;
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

/** The native side (Windows: PowerShell + UI Automation). Tests use a fake. */
export interface CuHelper {
  readonly available: boolean;
  readonly reason?: string;
  windows(): Promise<CuWindow[]>;
  snapshot(hwnd: string, opts: { maxSide: number; image: boolean }): Promise<CuSnapshot>;
  act(hwnd: string, action: CuAction): Promise<CuActResult>;
  /** Stop the native process; no capture can happen afterwards. */
  close(): void;
}
