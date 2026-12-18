/**
 * Decides how a Computer Use click should land. No Windows calls.
 * Document and a Pane that covers the page are not clicked unless the model
 * passed a point. Hyperlink / Pane / Document do not use Invoke. An empty or
 * off-window rectangle is a refusal, not a success.
 */
export type ClickDecision =
  | { action: 'mouse'; x: number; y: number }
  | { action: 'pattern'; pattern: 'invoke' | 'toggle' | 'select'; at: { x: number; y: number } | null }
  | { action: 'reject'; message: string };

export const NO_CLICK_RECT = 'У элемента нет кликабельного прямоугольника (пустой или за пределами окна). Сделайте новый снимок (computer_screenshot) или кликните по координатам x,y. Не повторяйте этот же вызов.';
export const ROOT_NOT_CLICKED = 'Это корень страницы (Document или большая область Pane), а не ссылка и не кнопка. Клик по нему не выполняется. Выберите Hyperlink или Button с нормальным прямоугольником, либо передайте x,y внутри окна.';

const UNRELIABLE = new Set(['Document', 'Pane', 'Hyperlink']);

export function coversWindow(rect: [number, number, number, number], w: number, h: number): boolean {
  const rw = rect[2];
  const rh = rect[3];
  if (w < 1 || h < 1 || rw < 1 || rh < 1) return false;
  return rw >= w * 0.85 && rh >= h * 0.7;
}

function centerOf(rect: [number, number, number, number] | null | undefined): { x: number; y: number } | null {
  if (!rect) return null;
  const [x, y, w, h] = rect;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) return null;
  return { x: x + w / 2, y: y + h / 2 };
}

function inside(p: { x: number; y: number } | null | undefined, w: number, h: number): p is { x: number; y: number } {
  return !!p && p.x >= 0 && p.y >= 0 && p.x < w && p.y < h;
}

export function planClick(input: {
  role: string;
  rect: [number, number, number, number] | null;
  windowW: number;
  windowH: number;
  patterns: string[];
  /** Explicit point in window pixels (already converted from the screenshot). */
  point?: { x: number; y: number } | null;
}): ClickDecision {
  const { role, rect, windowW: w, windowH: h, patterns, point } = input;
  const pointed = inside(point, w, h);
  const root = role === 'Document' || (role === 'Pane' && !!rect && coversWindow(rect, w, h));
  if (root && !pointed) return { action: 'reject', message: ROOT_NOT_CLICKED };
  const at = centerOf(rect);
  const atInside = inside(at, w, h);
  if (pointed && (root || UNRELIABLE.has(role) || !atInside)) return { action: 'mouse', x: point!.x, y: point!.y };
  if (!atInside) return { action: 'reject', message: NO_CLICK_RECT };
  if (UNRELIABLE.has(role)) return { action: 'mouse', x: at.x, y: at.y };
  if (patterns.includes('invoke')) return { action: 'pattern', pattern: 'invoke', at };
  if (patterns.includes('toggle')) return { action: 'pattern', pattern: 'toggle', at };
  if (patterns.includes('select')) return { action: 'pattern', pattern: 'select', at };
  return { action: 'mouse', x: at.x, y: at.y };
}

/** Physical screen point for the overlay cursor. Null when the snapshot has no window origin. */
export function screenPoint(origin: { screenX?: number; screenY?: number; dpi?: number } | null | undefined, windowX: number, windowY: number): { x: number; y: number; dpi: number } | null {
  if (!origin || typeof origin.screenX !== 'number' || typeof origin.screenY !== 'number') return null;
  if (!Number.isFinite(windowX) || !Number.isFinite(windowY)) return null;
  return { x: Math.round(origin.screenX + windowX), y: Math.round(origin.screenY + windowY), dpi: origin.dpi && origin.dpi > 0 ? origin.dpi : 96 };
}
