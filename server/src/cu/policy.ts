import { redact } from '../lib/redact.js';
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
const SENSITIVE_NAMES = /(bank|security|password|private|credit|payment|account|credential|permission|personal|банк|безопасн|парол|личны|конфиденц|плат[её]ж|реквизит|доступ|уч[её]тн|close|закрыть|закрити|turn in|hand in|сдать|здати|delete|remove|erase|discard|uninstall|format|send|submit|publish|post|share|pay|purchase|buy|order|checkout|transfer|confirm|accept|agree|install|allow|grant|sign in|log ?in|sign out|log ?out|save as|overwrite|replace|reset|restore|shutdown|restart|удал|стер|отправ|опубликов|подел|оплат|купи|заказ|перев|подтверд|приня|соглас|установ|разреш|войти|выйти|сохранить как|перезапис|замени|сброс|восстанов|выключ|перезагр|видал|надісл|сплат|підтверд|встанов|дозвол|увійти|вийти)/i;
/** Key combinations that act on the system rather than on the approved window. */
const SYSTEM_KEYS = /(^|\+)(win|meta|super|cmd)(\+|$)|ctrl\+alt\+(del|delete|end)|ctrl\+shift\+esc|alt\+tab|alt\+esc|alt\+f4/i;
const DANGEROUS_KEYS = /(^|\+)(enter|return|delete|del|space)$|ctrl\+(shift\+)?(s|w|q|p|enter|d|delete|f4|v)$|shift\+delete/i;

export function sensitiveInput(value: string, field = '') {
  return redact(value)!==value || /(?:парол[ья]|токен|ключ api)\s*[:=]\s*\S|bearer\s+\S{10,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+/i.test(value)
    || /password|парол|токен|access token|api[ _-]?key|одноразов|one.time code/i.test(field);
}

export function classifyAction(mode: CuMode, win: CuWindow, action: CuAction, el?: CuElement): CuVerdict {
  if (mode === 'observe') return { risk: 'blocked', reason: 'Режим «Наблюдение»: действия выключены' };
  if (win.protected) return { risk: 'blocked', reason: 'Окно защищено от захвата: работа с ним запрещена' };
  if ('element' in action && action.element !== undefined && !el) return { risk: 'blocked', reason: `Элемента #${action.element} нет в последнем снимке окна` };
  if (action.type === 'type') {
    if (el?.password || sensitiveInput(action.text,el?.name)) return { risk: 'blocked', reason: 'Поле пароля: вводите пароли сами, Kovrelon их не набирает' };
    if (el && /(login|sign in|username|e-?mail|войти|логин|почт|карты|card|cvv|passport|паспорт|банк|payment|security|безопасн)/i.test(`${el.name} ${el.role}`))
      return { risk: 'sensitive', reason: 'Поле входа: подтвердите ввод сами, Kovrelon не входит в аккаунты автоматически' };
    if (action.text.length > 4000) return { risk: 'blocked', reason: 'Слишком длинный текст для ввода (больше 4000 символов)' };
    if (SHELLS.test(win.process)) return { risk: 'sensitive', reason: `Ввод в ${win.process}: текст может выполниться как команда` };
    if (/[\r\n]/.test(action.text)) return { risk: 'sensitive', reason: 'Текст содержит перевод строки (может отправить форму)' };
    return { risk: 'routine', reason: 'Ввод текста в разрешённое окно' };
  }
  if (action.type === 'key') {
    const k = action.keys.replace(/\s+/g, '').toLowerCase();
    if (/^win(\+(e|d|left|right|up|down))?$/.test(k)) return {risk:'sensitive',reason:'Системная клавиша Windows'};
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
  if (action.type === 'drag') {
    if (el && !el.enabled) return { risk: 'blocked', reason: 'Элемент недоступен (disabled)' };
    return { risk: 'sensitive', reason: 'Перетаскивание может переместить файл или изменить интерфейс' };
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

/** Coordinates must fall inside the window. NaN and negatives are rejected. */
export function pointInside(w: number, h: number, x?: number, y?: number) {
  return x !== undefined && y !== undefined && Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x < w && y < h;
}

/** Shells and system tools: starting them is allowed but always confirmed. */
const SHELL_NAMES = /(command prompt|командн|cmd|powershell|terminal|терминал|regedit|registry|реєстр|реестр|task manager|диспетчер задач|wsl|bash)/i;

/**
 * 0.9: starting something (Start-menu application, Steam game, web address, Windows Settings page).
 * Task mode: https addresses and applications from the user's approved list start without a question;
 * everything else is confirmed. Assist confirms everything (needsConfirmation). Observe never starts anything.
 */
export function classifyLaunch(mode: CuMode, kind: 'app' | 'steam' | 'url' | 'settings' | 'exe' | 'focus', what: string, approvedApps: string[]): CuVerdict {
  if (mode === 'observe') return { risk: 'blocked', reason: 'Режим «Наблюдение»: запуск выключен' };
  const low = what.toLowerCase();
  if (kind === 'url') {
    if (!/^https?:\/\//.test(low)) return { risk: 'blocked', reason: 'Разрешены только адреса http(s)' };
    if (/^http:\/\//.test(low)) return { risk: 'sensitive', reason: 'Адрес без шифрования (http)' };
    return { risk: 'routine', reason: 'Открыть сайт в браузере по умолчанию' };
  }
  if (kind === 'settings') return { risk: 'sensitive', reason: 'Параметры Windows: изменения затрагивают систему' };
  if (SHELL_NAMES.test(low)) return { risk: 'sensitive', reason: 'Командная оболочка или системный инструмент' };
  const names = approvedApps.map((a) => a.replace(/\.exe$/, ''));
  if (kind === 'steam') return names.includes('steam') ? { risk: 'routine', reason: 'Steam в списке разрешённых приложений' } : { risk: 'sensitive', reason: 'Запуск игры (Steam может начать обновление)' };
  if (names.some((n) => n.length > 2 && low.includes(n))) return { risk: 'routine', reason: 'Приложение в списке разрешённых' };
  return { risk: 'sensitive', reason: 'Запуск программы' };
}
