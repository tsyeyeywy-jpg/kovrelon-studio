import {redact} from '../lib/redact.js';
import {clockAnswer,compareCalendar} from '../services/runtimeContext.js';
/** Fast path for simple Computer Use requests: open Google, search, scroll. */

export interface FastCuTask {
  calendar?: boolean;
  windows?: boolean;
  openGoogle: boolean;
  url?: string;
  query: string | null;
  newTab: boolean;
  scroll: 'down' | 'up' | null;
}

const GOOGLE = /гугл|google|chrome|хром|браузер|firefox|edge|brave|vivaldi|opera/i;
const OPEN = /открой|открыть|запусти|зайди|open|launch/i;
const SEARCH = /поиск|найди|введи|напечатай|search|введи в поиск/i;
const TAB = /нов(ой|ую|ая)\s+вкладк|new tab/i;
const SCROLL = /прокрут|покрути|колес|scroll|листай/i;

/** Opening a link is a single action. Never turn extra instructions into a Google search. */
export function directNavigation(text: string): string | null {
  const t = text.trim().replace(/\s+/g, ' ');
  if (!/^(?:(?:пожалуйста|please|будь ласка)[, ]+)?(?:открой|запусти|зайди|перейди|відкрий|open|launch)\s/iu.test(t)) return null;
  if (/(?:\sи\s|\sзатем\s|\sпотом\s|\sand\s|\sта\s)/iu.test(t)) return null;
  const urls = t.match(/https?:\/\/[^\s<>"«»]+/gi);
  if (urls) {
    if (urls.length !== 1) return null;
    try {
      const u = new URL(urls[0]!.replace(/[.,;]$/, ''));
      return !u.username && !u.password && u.href.length <= 2000 ? u.href : null;
    } catch {
      return null;
    }
  }
  if (t.includes('://')) return null;
  if (/^(открой|перейди на|open) (?:youtube(?:\.com)?|ютуб)[.!]?$/iu.test(t)) return 'https://www.youtube.com/';
  const sites = [
    [/(?:^|\s)(?:на\s*урок[еі]?|naurok)(?=\s|$|[.!])/iu, 'https://naurok.com.ua/test/join'],
    [/(?:^|\s)(?:все\s*осв[іи]т[іиауеы]|vseosvita)(?=\s|$|[.!])/iu, 'https://vseosvita.ua/go'],
    [/(?:classroom|класс?рум)/iu, 'https://classroom.google.com/'],
    [/(?:google|гугл)\s*(?:forms?|форм[уыа])/iu, 'https://forms.google.com/'],
  ] as const;
  const matches = sites.filter(([rx]) => rx.test(t));
  return matches.length === 1 ? matches[0]![1] : null;
}

export function parseFastCuTask(text: string): FastCuTask | null {
  const t = text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^возьми управление(?: через computer (?:user|use)| пк)?[,. ]+(?:потом |затем )?/i, '')
    .replace(/^поткрой /i, 'открой ');
  if (/(?:^|\s)не\s+(?:откр|введ|ищ|переход|запус)|(?:удали|оплати|отправь|скачай|установи|пароль|войти|авторизуй)/i.test(t)) return null;
  if (/^(?:покажи|перечисли|назови)(?: все)? (?:открытые )?окна(?: и покажи, какое сейчас активно)?[.!?]?$/i.test(t))
    return {windows:true,openGoogle:false,query:null,newTab:false,scroll:null};
  const destination = t
    .replace(/\s*[.!]?\s*возьми управление пк[.!]?$/i, '')
    .replace(/^открой (?:гугл|google) и (?:потом |затем )?(?:в (?:г[уц]гле|google) )?(?=открой )/i, '');
  if (destination !== t && directNavigation(destination)) {
    return { url: directNavigation(destination)!, openGoogle: false, query: null, scroll: null, newTab: TAB.test(t) };
  }
  const tabOnly = /^(?:открой|создай) новую вкладку(?: в (?:открытом )?(?:google chrome|chrome|хроме|браузере|edge|firefox))?[.!]?$/i.test(
    t,
  );
  if (tabOnly) return { openGoogle: false, query: null, scroll: null, newTab: true };
  const namedSite =
    /^(?:открой|перейди на)\s+(youtube(?:\.com)?|ютуб|google(?:\.com)?|гугл)\s+в\s+(?:google chrome|chrome|хроме|edge|firefox|браузере)[.!]?$/i.exec(
      t,
    );
  if (namedSite)
    return {
      url: /ютуб|youtube/i.test(namedSite[1]!) ? 'https://www.youtube.com/' : 'https://www.google.com/',
      openGoogle: false,
      query: null,
      scroll: null,
      newTab: false,
    };
  const url = directNavigation(t);
  if (url) return { url, openGoogle: false, query: null, scroll: null, newTab: TAB.test(t) };
  if (
    !t ||
    !GOOGLE.test(t) ||
    /:\/\/|classroom|класс?рум|forms|наурок|всеосв|gmail|youtube|нажми|кликни|выбери|отправь|прочитай|скачай/i.test(t)
  )
    return null;
  if (/^(?:не\s|как\s|что\s|почему\s|объясни\s|расскажи\s)/i.test(t)) return null;
  if (!OPEN.test(t) && !SEARCH.test(t) && !SCROLL.test(t)) return null;
  if (/^(?:открой (?:google|гугл)(?: через computer use)?[, ]+(?:и )?)?(?:проверь|найди|покажи)(?: в (?:google|гугле))? (?:сегодняшнюю дату|какая сегодня дата|какое сегодня число)(?: и (?:назови|скажи) (?:мне )?(?:её|ее|дату))?[.!?]*$/i.test(t))
    return {calendar:true,openGoogle:true,query:'какая сегодня дата',newTab:false,scroll:null};
  const quoted = /[«"']([^«"']{1,120})[»"']/.exec(t)?.[1]?.trim();
  const after = /(?:поиск|search|текст|запрос)\s*[:—]?\s+(?:google\s+)?(?:текст\s+)?(.+?)(?:\s+и\s+нажми|\s+потом|\s+затем|,|$)/i
    .exec(t)?.[1]
    ?.trim();
  const find = /(?:найди|search)\s+(?:(?:в\s+)?(?:гугле?|google)\s+)?(.+?)(?:[,;]|\s+и\s+прокрути|$)/i.exec(t)?.[1];
  const typed = /(?:введи|набери|напечатай)\s+(?:в\s+(?:гугле?|google)\s+)?(.+)$/i.exec(t)?.[1];
  const query =
    (quoted || after || find || (TAB.test(t) ? typed : '') || '')
      .replace(/[.!]$/, '')
      .replace(/\s+в новой вкладке.*$/i, '')
      .trim() || null;
  if (SEARCH.test(t) && (!query || query.length < 2 || query.length > 120)) return null;
  if (
    !query &&
    !SCROLL.test(t) &&
    !/^(?:открой|открыть|запусти|open|launch) (?:гугл|google|google chrome|chrome|хром|браузер|firefox|edge)[.!]?$/i.test(t)
  )
    return null;
  return {
    openGoogle: OPEN.test(t) || SEARCH.test(t) || GOOGLE.test(t),
    query: query && query.length >= 2 ? query.slice(0, 120) : SEARCH.test(t) ? null : null,
    newTab: TAB.test(t),
    scroll: SCROLL.test(t) ? (/вверх|up/i.test(t) ? 'up' : 'down') : null,
  };
}

export async function runFastCuTask(
  task: FastCuTask,
  call: (name: string, args: Record<string, unknown>) => Promise<{ ok: boolean; output: string }>,
): Promise<{ ok: boolean; summary: string; steps: { name: string; args: Record<string, unknown>; ok: boolean; output: string }[] }> {
  const steps: { name: string; args: Record<string, unknown>; ok: boolean; output: string }[] = [];
  const run = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await call(name, args);
    steps.push({ name, args, ok: r.ok, output: r.output });
    return r;
  };
  if (task.windows) {
    const status=await run('computer_status');
    if(!status.ok) return {ok:false,summary:status.output,steps};
    const active=await run('computer_get_active_window');
    const clean=(text:string)=>redact(text).replace(/[\r\n]+/g,' ').replace(/[\x60<>[\]*_]/g,'');
    const windows=status.output.split('\n').filter(line=>/^w\d+ /i.test(line)).map(line=>'- '+clean(line));
    return {ok:active.ok,summary:'Активное окно — '+clean(active.output)+'\n\n'+(windows.join('\n')||'Список окон пуст.'),steps};
  }
  if (task.newTab && !task.openGoogle && !task.url && !task.query) {
    const tab = await run('browser_new_tab');
    return { ok: tab.ok, summary: tab.ok ? 'Открыта новая вкладка.' : tab.output, steps };
  }
  const url = task.url ?? (task.query ? `https://www.google.com/search?q=${encodeURIComponent(task.query)}` : 'https://www.google.com/');
  const launched = await run('computer_launch', { url });
  const failure = (reason:string) => ({ok:false,steps,summary:task.calendar
    ? clockAnswer('date')+'\n\nGoogle не подтвердил дату. '+(/\/sorry\/|captcha/i.test(reason)?'Google запросил проверку пользователя.':reason)
    : reason});
  if (!launched.ok) return failure(launched.output);
  let summary = task.query
    ? `Запрос «${task.query}» передан браузеру.`
    : `Адрес ${new URL(url).hostname} передан браузеру. Загрузка страницы не проверена.`;
  if (/Проверка: страница загружена/.test(launched.output)) {
    const address = /Адрес: (.+?); заголовок:/.exec(launched.output)?.[1];
    if (address && task.query) {
      try {
        const actual = new URL(/^https?:\/\//i.test(address) ? address : 'https://' + address);
        if (
          actual.protocol!=='https:' || actual.username || actual.password || actual.port || actual.searchParams.getAll('q').length!==1 ||
          !/^(www\.)?google\.com$/i.test(actual.hostname) ||
          actual.pathname !== '/search' ||
          actual.searchParams.get('q') !== task.query
        ) {
          return failure(actual.pathname.startsWith('/sorry/')?'Google запросил проверку пользователя.':'Браузер открыл другую страницу. Проверьте вкладку и возможный запрос согласия.');
        }
      } catch {
        return failure('Не удалось проверить адрес поиска в браузере.');
      }
    }
    summary = address ? 'Страница загружена. Адрес в браузере — ' + address : summary;
  }
  if (task.calendar) {
    if (!/Проверка: страница загружена/.test(launched.output) || !/Адрес: .+?; заголовок:/.test(launched.output))
      return { ok:false, summary:clockAnswer('date')+'\n\nАдрес выдачи Google не подтверждён.', steps };
    const page = await run('browser_read_page',{max_chars:6000});
    const now = new Date();
    const body = page.output.split('\n').slice(1).join('\n');
    const blocked = !page.ok || !body.trim() || /captcha|unusual traffic|подозрител[ьа-я]* трафик|не робот|страница пуста/i.test(page.output);
    const comparison = blocked ? 'Не удалось прочитать выдачу Google. Проверьте доступ к вкладке.' : compareCalendar([body],now);
    return {ok:!blocked,summary:clockAnswer('date',now)+'\n\nGoogle · '+comparison,steps};
  }
  if (task.scroll) {
    const scrolled = await run('computer_scroll', { direction: task.scroll, amount: 5 });
    if (!scrolled.ok || scrolled.output.startsWith('NO_CHANGE')) return { ok: false, summary: scrolled.output, steps };
    summary += ' ' + scrolled.output.split('\n')[0];
  }
  return { ok: true, summary, steps };
}

export const COMPUTER_FAST_SKILL = `Ссылки открывай одним вызовом computer_launch с url из сообщения, сохраняя путь и параметры. Не создавай вторую вкладку.
На Урок — https://naurok.com.ua/test/join, Всеосвіта — https://vseosvita.ua/go, Google Classroom — https://classroom.google.com/.
При отсутствии ссылки и названия уточни платформу. Не ищи в интернете коды входа и личные данные.
После запуска проверь окно и следующий шаг. Отличай запуск браузера от подтверждённой загрузки. Не повторяй успешное действие.
Для тестов программного проекта используй манифест проекта и run_command после подтверждения, не открывай сайт.`;
