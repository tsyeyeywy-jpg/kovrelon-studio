// One snapshot per response. Calendar boundaries use the host's timezone, never UTC slicing.
export function getTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
export function getCurrentDatetime(now = new Date()) {
  const pad = (x: number) => String(x).padStart(2, '0');
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
  return {
    date,
    time: now.toTimeString().slice(0, 8),
    timezone: getTimezone(),
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
  };
}
export function getRuntimeContext(mode: string, tools: string[], capabilities: readonly string[], task = 'answer') {
  return { ...getCurrentDatetime(), mode, task, tools, capabilities };
}

export function clockIntent(input: string) {
  const q = input
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[?!., ]+$/, '')
    .replace(/^(?:пожалуйста[, ]+)?(?:скажи|назови|подскажи|покажи)(?: мне)?[, ]+/, '');
  if (/^(?:какой (?:у меня )?(?:сейчас )?часовой пояс|мой часовой пояс|(?:what(?:'s| is) )?(?:my |local )?time ?zone)$/.test(q))
    return 'zone';
  if (
    /^(?:сколько (?:сейчас )?(?:времени|часов)|который (?:сейчас )?час|(?:какое )?(?:сейчас )?(?:местное )?время(?: сейчас)?|what(?:'s| is) (?:the )?(?:current |local )?time|what time is it(?: now)?)$/.test(
      q,
    )
  )
    return 'time';
  if (
    /^(?:(?:какой|какая|какое) )?(?:(?:сейчас|сегодня|сегодняшняя|сегодняшнюю) )?(?:год|дата|дату|число|день недели|день)(?: (?:сейчас|сегодня))?(?: и (?:сегодняшн(?:яя|юю) )?(?:дата|дату|год|число|время))?$|^(?:what(?:'s| is) (?:the )?(?:current |today's )?date(?: today)?|what (?:date|day|year) is it(?: today)?|today's date)$/.test(
      q,
    )
  )
    return 'date';
  return null;
}
export function clockAnswer(intent: ReturnType<typeof clockIntent>, now = new Date()) {
  const c = getCurrentDatetime(now);
  if (intent === 'zone') return 'Часовой пояс компьютера — ' + c.timezone + '.';
  const today = now
    .toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    .replace(/\.$/, '');
  return (intent === 'date' ? 'Сегодня ' + today + '. ' : '') + 'Местное время — ' + c.time + ' (' + c.timezone + ').';
}

// Compare complete dates only. A year, a URL or a page timestamp alone cannot corroborate today.
export function compareCalendar(passages: string[], now = new Date()) {
  const expected = getCurrentDatetime(now).date;
  const dates = new Set<string>();
  const months = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
  const add = (y: string, m: number, d: number) => {
    if (m > 0 && m <= 12 && d > 0 && d <= new Date(+y, m, 0).getDate())
      dates.add([y, String(m).padStart(2, '0'), String(d).padStart(2, '0')].join('-'));
  };
  for (const text of passages) {
    const plain = text.toLowerCase().replace(/https?:\/\/\S+/g, '');
    for (const [, y, m, d] of plain.matchAll(/\b(20\d\d)-(\d\d)-(\d\d)\b/g)) add(y!, Number(m), Number(d));
    for (const [, d, m, y] of plain.matchAll(/\b(\d{1,2})(?:\.|\s+)(\d{1,2}|[а-я]+)(?:\.|\s+)(20\d\d)\b/g))
      add(y!, Number(m) || months.indexOf(m!) + 1, Number(d));
  }
  if (!dates.size) return 'Полную дату в прочитанном тексте найти не удалось.';
  if (dates.size > 1) return 'В тексте несколько разных дат. Однозначного подтверждения нет.';
  return dates.has(expected)
    ? 'Дата в тексте совпадает с системной.'
    : 'Дата в тексте отличается от системной. Для ответа использованы часы компьютера.';
}
