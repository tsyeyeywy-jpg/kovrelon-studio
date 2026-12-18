export const NO_CLICK_RECT = 'У элемента нет кликабельного прямоугольника (пустой или за пределами окна). Сделайте новый снимок (computer_screenshot) или кликните по координатам x,y. Не повторяйте этот же вызов.';
export const ROOT_NOT_CLICKED = 'Это корень страницы (Document или большая область Pane), а не ссылка и не кнопка. Клик по нему не выполняется. Выберите Hyperlink или Button с нормальным прямоугольником, либо передайте x,y внутри окна.';
const UNRELIABLE = new Set(['Document', 'Pane', 'Hyperlink']);
export function coversWindow(rect, w, h) {
    const rw = rect[2];
    const rh = rect[3];
    if (w < 1 || h < 1 || rw < 1 || rh < 1)
        return false;
    return rw >= w * 0.85 && rh >= h * 0.7;
}
function centerOf(rect) {
    if (!rect)
        return null;
    const [x, y, w, h] = rect;
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1)
        return null;
    return { x: x + w / 2, y: y + h / 2 };
}
function inside(p, w, h) {
    return !!p && p.x >= 0 && p.y >= 0 && p.x < w && p.y < h;
}
export function planClick(input) {
    const { role, rect, windowW: w, windowH: h, patterns, point } = input;
    const pointed = inside(point, w, h);
    const root = role === 'Document' || (role === 'Pane' && !!rect && coversWindow(rect, w, h));
    if (root && !pointed)
        return { action: 'reject', message: ROOT_NOT_CLICKED };
    const at = centerOf(rect);
    const atInside = inside(at, w, h);
    if (pointed && (root || UNRELIABLE.has(role) || !atInside))
        return { action: 'mouse', x: point.x, y: point.y };
    if (!atInside)
        return { action: 'reject', message: NO_CLICK_RECT };
    if (UNRELIABLE.has(role))
        return { action: 'mouse', x: at.x, y: at.y };
    if (patterns.includes('invoke'))
        return { action: 'pattern', pattern: 'invoke', at };
    if (patterns.includes('toggle'))
        return { action: 'pattern', pattern: 'toggle', at };
    if (patterns.includes('select'))
        return { action: 'pattern', pattern: 'select', at };
    return { action: 'mouse', x: at.x, y: at.y };
}
/** Physical screen point for the overlay cursor. Null when the snapshot has no window origin. */
export function screenPoint(origin, windowX, windowY) {
    if (!origin || typeof origin.screenX !== 'number' || typeof origin.screenY !== 'number')
        return null;
    if (!Number.isFinite(windowX) || !Number.isFinite(windowY))
        return null;
    return { x: Math.round(origin.screenX + windowX), y: Math.round(origin.screenY + windowY), dpi: origin.dpi && origin.dpi > 0 ? origin.dpi : 96 };
}
//# sourceMappingURL=clickTarget.js.map