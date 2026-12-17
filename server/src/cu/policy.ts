import type { CuAction, CuElement, CuMode, CuWindow } from './types.js';

/**
 * Computer Use permission policy. It runs in the server and never consults
 * the model: what is allowed depends only on the windows the user approved,
 * the mode the user picked and what the action would touch.
 */
export type CuRisk = 'routine' | 'sensitive' | 'blocked';
export interface CuVerdict {
  risk: CuRisk;
  reason: string;
}

/** Programs where typed text or keys can run commands. */
const SHELLS = /^(cmd|powershell|pwsh|windowsterminal|wt|conhost|bash|wsl|mintty|alacritty|wezterm-gui|putty|regedit|mmc|taskmgr)(\.exe)?$/i;
/** Words on buttons and menu items whose effect is hard to undo or reaches other people. */
const SENSITIVE_NAMES = /(delete|remove|erase|discard|uninstall|format|send|submit|publish|post|share|pay|purchase|buy|order|checkout|transfer|confirm|accept|agree|install|allow|grant|sign in|log ?in|sign out|log ?out|save as|overwrite|replace|reset|restore|shutdown|restart|удал|стер|отправ|опубликов|подел|оплат|купи|заказ|перев|подтверд|приня|соглас|установ|разреш|войти|выйти|сохранить как|перезапис|замени|сброс|восстанов|выключ|перезагр|видал|надісл|сплат|підтверд|встанов|дозвол|увійти|вийти)/i;
/** Key combinations that act on the system rather than on the approved window. */
const SYSTEM_KEYS = /(^|\+)(win|meta|super|cmd)(\+|$)|ctrl\+alt\+(del|delete|end)|ctrl\+shift\+esc|alt\+tab|alt\+esc|alt\+f4/i;
const DANGEROUS_KEYS = /(^|\+)(enter|return|delete|del)$|ctrl\+(s|w|q|p|enter|d|delete)$|shift\+delete/i;

export function classifyAction(mode: CuMode, win: CuWindow, action: CuAction, el?: CuElement): CuVerdict {
  if (mode === 'observe') return { risk: 'blocked', reason: 'Режим «Наблюдение»: действия выключены' };
  if (win.protected) return { risk: 'blocked', reason: 'Окно защищено от захвата: работа с ним запрещена' };
  if ('element' in action && action.element !== undefined && !el) return { risk: 'blocked', reason: `Элемента #${action.element} нет в последнем снимке окна` };
  if (action.type === 'type') {
    if (el?.password) return { risk: 'blocked', reason: 'Поле пароля: вводите пароли сами, Nexus их не набирает' };
    if (action.text.length > 4000) return { risk: 'blocked', reason: 'Слишком длинный текст для ввода (больше 4000 символов)' };
    if (SHELLS.test(win.process)) return { risk: 'sensitive', reason: `Ввод в ${win.process}: текст может выполниться как команда` };
    if (/[\r\n]/.test(action.text)) return { risk: 'sensitive', reason: 'Текст содержит перевод строки (может отправить форму)' };
    return { risk: 'routine', reason: 'Ввод текста в разрешённое окно' };
  }
  if (action.type === 'key') {
    const k = action.keys.replace(/\s+/g, '').toLowerCase();
    if (SYSTEM_KEYS.test(k)) return { risk: 'blocked', reason: `Системное сочетание ${action.keys} запрещено` };
    if (SHELLS.test(win.process)) return { risk: 'sensitive', reason: `Клавиши в ${win.process}` };
    if (DANGEROUS_KEYS.test(k)) return { risk: 'sensitive', reason: `${action.keys} может отправить, сохранить или удалить` };
    return { risk: 'routine', reason: 'Нажатие клавиш в разрешённом окне' };
  }
  if (action.type === 'click') {
    if (el && !el.enabled) return { risk: 'blocked', reason: 'Элемент недоступен (disabled)' };
    const label = el ? `${el.name} ${el.role}` : '';
    if (el && SENSITIVE_NAMES.test(el.name)) return { risk: 'sensitive', reason: `«${el.name}» похоже на необратимое действие` };
    if (!el) return { risk: 'sensitive', reason: 'Клик по координатам: неизвестно, что под курсором' };
    if (action.button === 'right' || action.double) return { risk: 'routine', reason: `Клик по ${label.trim()}` };
    return { risk: 'routine', reason: `Клик по ${label.trim() || 'элементу'}` };
  }
  if (action.type === 'scroll') return { risk: 'routine', reason: 'Прокрутка' };
  return { risk: 'routine', reason: 'Фокус на окне' };
}

/** assist: every action is confirmed; task: only sensitive ones. blocked never runs. */
export function needsConfirmation(mode: CuMode, risk: CuRisk): boolean {
  if (risk === 'blocked') return false;
  if (mode === 'assist') return true;
  return risk === 'sensitive';
}

/** Coordinates must fall inside the window. */
export function pointInside(w: number, h: number, x?: number, y?: number) {
  return x !== undefined && y !== undefined && x >= 0 && y >= 0 && x < w && y < h;
}
