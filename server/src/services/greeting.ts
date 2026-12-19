// Match the whole turn. "Привет, открой сайт" must still go through the normal intent checks.
export function greeting(text: string): string | null {
  const s = text.trim().toLowerCase().replace(/[.!?,…👋🙂)\s]+$/gu, '');
  if (/^(?:ку+|ку[, ]+привет|ку[- ]?ку|кy|прив(?:ет+|етик|етствую)?|привет всем|салют|здрасте|здравствуй(?:те)?|здарова|здорово|хай|добрый (?:день|вечер)|доброе утро)$/u.test(s)) return 'Привет! Чем могу помочь?';
  if (/^(?:привіт|вітаю|добрий день|добрий вечір)$/u.test(s)) return 'Привіт! Чим можу допомогти?';
  if (/^(?:hi|hey|hello)$/u.test(s)) return 'Hi! How can I help?';
  return null;
}

export function greetingReply(answer: string, fallback: string) {
  // Isolate the salutation. Small models sometimes append an unsolicited task or lesson.
  const value = answer.trim();
  if (/^ку+[.!?…]*$/iu.test(value)) return fallback;
  const first = /^(привет(?:ик)?|здравствуй(?:те)?|салют|ку|добрый (?:день|вечер)|доброе утро|привіт|вітаю|hi|hello|hey)[!.…]+(?:[ \t]*[👋😊🙂])?/iu.exec(value);
  if (first && value.length > first[0].length) {
    const rest = value.slice(first[0].length).trim();
    if (!/^(?:чем (?:я )?могу помочь|как дела|как (?:я )?могу помочь|how can i help|чим можу допомогти)[?!.]*$/iu.test(rest)) return first[0];
  }
  if (value.length > 100 || /уч[её]б|математик|задани|урок|домашн|homework|classroom|ваш проект|твой проект/i.test(value)) return fallback;
  return !answer.trim() || /не (?:могу (?:вас )?понять|понял|понимаю|смог понять|распознал)|уточните|неясно|непонят|сформулируйте|could you clarify|don't understand/i.test(answer)
    ? fallback : answer;
}
