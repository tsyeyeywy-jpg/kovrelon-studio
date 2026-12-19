import { directNavigation } from './fastPath.js';
/**
 * Did this user message ask Kovrelon to look at or control the desktop?
 * Computer Use being enabled in settings only makes the tools available.
 * It is not itself a request, and it must not start a session.
 */
const TARGET =
  /(?<![\p{L}\p{N}_])(?:youtube|ютуб|github|вкладк\p{L}*|steam|стим\p{L}{0,3}|classroom|классрум\p{L}{0,3}|класс рум\p{L}{0,3}|блокнот\p{L}{0,4}|notepad|калькулятор\p{L}{0,4}|проводник\p{L}{0,4}|explorer|chrome|хром\p{L}{0,3}|chromium|браузер\p{L}{0,3}|firefox|edge|google|гугл\p{L}{0,3}|окн(?:о|а|е|у|ом|ах)|экран(?:а|е|у|ом|ы)?|монитор\p{L}{0,3}|рабоч(?:ий|ем|его) стол\p{L}{0,3}|программ(?:у|ы|е|ой|ах)|приложени(?:е|я|ю|ем|и)|игр(?:у|ы|е|ой)|сайт\p{L}{0,3}|browser|window|desktop)(?![\p{L}\p{N}_])/iu;

const VERB =
  /(?<![\p{L}\p{N}_])(?:создай новую вкладку|поткрой|открой|открыть|пройди|перейди|запусти|запустить|нажми|нажать|кликни|кликнуть|щелкни|щелкнуть|введи|ввести|напечатай|напечатать|напиши|набери|прокрути|прокрутить|листай|покажи|зайди|зайти|войди|войти|переключись на|перейди в|open|launch|click|double-click|type|scroll)(?![\p{L}\p{N}_])/iu;

const IMPERATIVE =
  /(?<![\p{L}\p{N}_])(?:открой|запусти|нажми|кликни|щелкни|зайди|войди|покажи|введи|напечатай|прокрути)(?![\p{L}\p{N}_])/iu;

/** After a window was already allowed, these verbs continue the same desktop session. */
const CONTINUE_ACTION =
  /(?<![\p{L}\p{N}_])(?:введи|ввести|напечатай|напечатать|напиши|набери|прокрути|прокрутить|листай|нажми|кликни|щелкни|колесик\p{L}*|scroll|type)(?![\p{L}\p{N}_])/iu;

export function userAskedForDesktop(text: string, continueGranted = false): boolean {
  const t = text.replace(/\s+/g, ' ').trim().toLowerCase().replace(/ё/g, 'е');
  if (!t || /^(?:не\s|не надо\s|как\s|how (?:do|can|to)\s)/iu.test(t)) return false;
  if (simpleBrowserUrl(text) || directNavigation(text))return true;
  // A short "go on" only continues a chat that already has a desktop grant.
  if (continueGranted && /^(?:продолж\p{L}*|дальше|еще|continue|go on|давай дальше)(?:\s*[.!]?)?$/iu.test(t)) return true;
  if (continueGranted && CONTINUE_ACTION.test(t)) return true;
  // "How do I open Notepad?" is a question, not an order to take the desktop.
  if (/(?:^|[.!?]\s*)как\s+(?:мне\s+)?(?:откры|запуст|нажа|кликн|щелкн|зайт|войт|ввест|напечат|прокрут)/iu.test(t) && !IMPERATIVE.test(t)) return false;
  if (/(?:управляй|управление)\s+(?:этим\s+)?(?:компьютером|окном|мышью|экраном)/iu.test(t)) return true;
  if (/что\s+(?:сейчас\s+)?(?:открыто|видно)\s+(?:на\s+)?(?:экране|рабочем столе|мониторе)/iu.test(t)) return true;
  if (/что\s+(?:сейчас\s+)?(?:в|на)\s+/iu.test(t) && TARGET.test(t)) return true;
  if (/(?:посмотри|глянь|покажи)\s+(?:мне\s+)?(?:на\s+)?(?:экран\p{L}*|окно\p{L}*|монитор\p{L}*|рабоч\p{L}* стол\p{L}*)/iu.test(t)) return true;
  if (/(?:скриншот|снимок экрана|screenshot)/iu.test(t)) return true;
  if (VERB.test(t) && TARGET.test(t)) return true;
  if (/(?<![\p{L}\p{N}_])(?:нажми|кликни|щелкни)(?![\p{L}\p{N}_])/iu.test(t)) return true;
  if (/\b(?:open|launch|click|double-click|type|scroll)\b/i.test(t) && /\b(?:steam|classroom|chrome|browser|notepad|calculator|explorer|window|desktop|google)\b/i.test(t)) return true;
  return false;
}

const CONTINUE = /^(?:продолж\p{L}*|дальше|еще|continue|go on|давай дальше)(?:\s*[.!]?)?$/iu;
/** "продолжай", "дальше": continue the previous desktop task with its goal and progress. */
export function isContinueMessage(text: string) {
    return CONTINUE.test(text.replace(/\s+/g, ' ').trim().toLowerCase().replace(/ё/g, 'е'));
}
/** The task involves a browser or a website (offer browser_* tools). */
export function browserTask(text: string) {
    const t = text.toLowerCase().replace(/ё/g, 'е');
    return /(https?:\/\/|www\.|\.(com|ru|ua|org|net|io|edu|gov)\b|сайт|браузер|browser|вкладк|tab\b|chrome|хром|edge|эдж|firefox|фаерфокс|файрфокс|opera|опер[ау]|brave|vivaldi|google|гугл|classroom|классрум|класс рум|youtube|ютуб|github|гитхаб|docs|документ\p{L}* google|поиск|найди в интернете|загугли|страниц)/iu.test(t);
}
/** Only an explicit single, bare HTTPS domain qualifies. Keep multi-step requests in the full loop. */
export function simpleBrowserUrl(text: string) {
    const m = /^(?:открой|открыть|відкрий|open)\s+(?:сайт\s+)?(?:https:\/\/)?((?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,})\/?(?:\s+(?:в|у|in)\s+(?:google\s+chrome|chrome|хром[еі]?|браузере|edge|firefox))?[.!]?$/iu.exec(text.trim());
    return m ? 'https://' + m[1]!.toLowerCase() + '/' : undefined;
}
