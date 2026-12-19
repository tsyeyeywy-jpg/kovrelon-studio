/** Fast path for simple Computer Use requests: open Google, search, scroll. */

export interface FastCuTask {
  openGoogle: boolean;
  query: string | null;
  newTab: boolean;
  scroll: 'down' | 'up' | null;
}

const GOOGLE = /гугл|google|chrome|хром|браузер/i;
const OPEN = /открой|открыть|запусти|зайди|open|launch/i;
const SEARCH = /поиск|найди|введи|напечатай|search|введи в поиск/i;
const TAB = /нов(ой|ую|ая)\s+вкладк|new tab/i;
const SCROLL = /прокрут|покрути|колес|scroll|листай/i;

export function parseFastCuTask(text: string): FastCuTask | null {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t || !GOOGLE.test(t)) return null;
  if (!OPEN.test(t) && !SEARCH.test(t) && !SCROLL.test(t)) return null;
  const quoted = /[«"']([^«"']{1,120})[»"']/.exec(t)?.[1]?.trim();
  const after = /(?:поиск|search|текст|запрос)\s+(?:google\s+)?(?:текст\s+)?(.+?)(?:\s+и\s+нажми|\s+потом|\s+затем|,|$)/i.exec(t)?.[1]?.trim();
  const query = (quoted || after || '').replace(/\s+в новой вкладке.*$/i, '').trim() || null;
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
  const launched = await run('computer_launch', { url: task.query ? `https://www.google.com/search?q=${encodeURIComponent(task.query)}` : 'https://www.google.com' });
  if (!launched.ok) return { ok: false, summary: launched.output, steps };
  if (task.newTab) {
    const tab = await run('computer_key', { keys: 'ctrl+t' });
    if (!tab.ok) return { ok: false, summary: tab.output, steps };
    if (task.query) {
      const again = await run('computer_launch', { url: `https://www.google.com/search?q=${encodeURIComponent(task.query)}` });
      if (!again.ok) return { ok: false, summary: again.output, steps };
    }
  } else if (task.query && !/search\?q=|Текущее окно|google/i.test(launched.output)) {
    await run('computer_key', { keys: 'ctrl+l' });
    await run('computer_type', { text: task.query });
    await run('computer_key', { keys: 'enter' });
  }
  if (task.scroll) {
    const scrolled = await run('computer_scroll', { direction: task.scroll, amount: 5 });
    if (!scrolled.ok) return { ok: false, summary: scrolled.output, steps };
  }
  const last = steps.at(-1);
  const changed = steps.some((s) => /изменилось|Текущее окно|Запущено|Набрано|Колесо/i.test(s.output));
  return {
    ok: steps.every((s) => s.ok),
    summary: changed
      ? `Готово: ${task.query ? `поиск «${task.query}»` : 'Google открыт'}${task.newTab ? ', новая вкладка' : ''}${task.scroll ? `, прокрутка ${task.scroll === 'down' ? 'вниз' : 'вверх'}` : ''}.`
      : `Не выполнено полностью. Последний шаг: ${last?.output ?? 'нет результата'}`,
    steps,
  };
}

export const COMPUTER_FAST_SKILL = `Навык быстрого Computer Use для локальной модели.
Не пиши длинный план. Сразу вызывай инструменты.
Простой поиск Google: computer_launch url=https://www.google.com → окно само станет текущим → computer_key ctrl+l → computer_type текст поиска → computer_key enter → computer_scroll down.
Новая вкладка: сначала окно Chrome должно быть текущим, потом computer_key ctrl+t.
Если инструмент ответил «Нет разрешённого окна», вызови computer_status и computer_open_window, не рассуждай.
Chrome часто показывает только панель браузера, не поля страницы. Для поиска используй адресную строку: ctrl+l.
Не открывай новую вкладку, если пользователь этого не просил.
После действий коротко скажи, что реально изменилось.`;
