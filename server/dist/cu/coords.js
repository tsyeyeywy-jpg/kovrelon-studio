/** Coordinate, DPI and focus checks for Computer Use. No Windows calls. */
export function validatePoint(x, y, width, height) {
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y))
        return { ok: false, reason: 'Координаты не число (NaN или пусто)' };
    if (x < 0 || y < 0)
        return { ok: false, reason: 'Координаты отрицательные' };
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1)
        return { ok: false, reason: 'Размер окна неизвестен' };
    if (x >= width || y >= height)
        return { ok: false, reason: 'Координаты вне окна' };
    return { ok: true, x, y };
}
/** Screenshot pixels → window pixels. imageScale = imageWidth / windowWidth. */
export function imageToWindow(x, y, imageScale) {
    const scale = imageScale > 0 ? imageScale : 1;
    return { x: x / scale, y: y / scale };
}
/** Window pixels → physical screen pixels. DPI 96 = 100%, 120 = 125%, 144 = 150%. */
export function windowToScreen(origin, windowX, windowY) {
    const dpi = origin.dpi && origin.dpi > 0 ? origin.dpi : 96;
    return {
        x: Math.round(origin.screenX + windowX),
        y: Math.round(origin.screenY + windowY),
        dpi,
        scale: dpi / 96,
    };
}
export function dpiPercent(dpi) {
    return Math.round(((dpi > 0 ? dpi : 96) / 96) * 100);
}
export function explainActError(message) {
    const m = message.toLowerCase();
    if (/sendinput/.test(m))
        return `SendInput не удался: ${message}`;
    if (/переднем плане|фокус|foreground/.test(m))
        return `Окно не в фокусе: ${message}`;
    if (/вне окна|out of bounds|координат/.test(m))
        return `Координаты вне окна: ${message}`;
    if (/dpi|масштаб/.test(m))
        return `Несовпадение DPI: ${message}`;
    return message;
}
export function sameFrame(a, b) {
    return !!a && !!b && a === b;
}
//# sourceMappingURL=coords.js.map