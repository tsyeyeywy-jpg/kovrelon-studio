/**
 * The model often opens a program and then describes the next click in prose.
 * Prose does not move the cursor. This asks for one real tool call, a few times.
 */
const NUDGE =
  'Курсор Windows не двигался: текст ничего не нажимает. Вызови один инструмент — computer_click, computer_type, computer_key или computer_scroll. На странице браузера передай x и y в пикселях последнего изображения. Не выбирай элемент Document и не описывай действие.';

export function desktopContinueNudge(
  messages: { role: string; tool_name?: string; content?: string }[],
  said: string,
  nudges: number,
): string | null {
  if (nudges >= 3) return null;
  let lastName = '';
  let lastBody = '';
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'tool' && typeof m.tool_name === 'string' && m.tool_name.startsWith('computer_')) {
      lastName = m.tool_name;
      lastBody = m.content ?? '';
      break;
    }
  }
  if (!lastName) return null;
  if (/Пользователь отклонил|ЗАПРЕЩЕНО политикой|ОСТАНОВЛЕНО:/i.test(lastBody)) return null;
  const narrates = /(?:клик|нажм|щелк|введ|напечата|набер|прокрут|перетащ|click|press|type|scroll)/iu.test(said);
  const finished = /(?:готово|выполнено|сделано|на этом всё|that's it|i(?:'m| am) done|не удалось|не могу продолж)/iu.test(said);
  if (finished && !narrates) return null;
  const opened = lastName === 'computer_launch' || lastName === 'computer_open_window' || lastName === 'computer_screenshot';
  if (opened) return NUDGE;
  const acted = lastName === 'computer_click' || lastName === 'computer_type' || lastName === 'computer_key' || lastName === 'computer_scroll' || lastName === 'computer_drag';
  if (!acted) return null;
  const missed = /видимых изменений нет|не выполнен|корень страницы|вне окна|вне разреш/i.test(lastBody);
  if (missed || narrates) return NUDGE;
  return null;
}
