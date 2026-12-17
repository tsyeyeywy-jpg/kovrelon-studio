import { useApp } from '../store';

const ru = {
  'nav.chats': 'Чаты', 'nav.projects': 'Проекты', 'nav.models': 'Модели', 'nav.images': 'Изображения', 'nav.media': 'Медиа',
  'nav.github': 'GitHub', 'nav.perf': 'Performance Lab', 'nav.settings': 'Настройки', 'nav.diagnostics': 'Диагностика', 'nav.skills': 'Навыки', 'nav.cu': 'Computer Use', 'nav.memory': 'Память', 'nav.knowledge': 'База знаний', 'nav.arena': 'Арена', 'nav.prompts': 'Промпты',
  'chat.new': 'Новый чат', 'chat.search': 'Поиск по чатам…', 'chat.archived': 'Архив', 'chat.empty': 'Нет чатов',
  'chat.placeholder': 'Спросите что-нибудь… (Enter — отправить, Shift+Enter — новая строка)',
  'chat.send': 'Отправить', 'chat.stop': 'Стоп', 'chat.regenerate': 'Перегенерировать', 'chat.copy': 'Копировать', 'chat.copied': 'Скопировано',
  'chat.edit': 'Изменить', 'chat.save': 'Сохранить и отправить', 'chat.cancel': 'Отмена', 'chat.rename': 'Переименовать', 'chat.archive': 'В архив',
  'chat.unarchive': 'Из архива', 'chat.delete': 'Удалить', 'chat.export': 'Экспорт', 'chat.folder': 'Папка', 'chat.pin': 'Закрепить', 'chat.unpin': 'Открепить',
  'chat.noModel': 'Выберите модель', 'chat.thinking': 'Рассуждения', 'chat.system': 'Системный промпт', 'chat.dropHere': 'Отпустите, чтобы прикрепить изображения',
  'chat.welcome': 'Локальный ИИ на вашем компьютере', 'chat.welcomeSub': 'Все данные остаются на этом ПК. Выберите модель и начните диалог.',
  'chat.attach': 'Прикрепить изображение', 'chat.noVision': 'Модель не поддерживает изображения — выберите vision-модель',
  'status.stopped': 'Остановлено', 'status.interrupted': 'Прервано', 'status.error': 'Ошибка',
  'models.title': 'Модели', 'models.pull': 'Скачать', 'models.pullPh': 'Имя модели, например qwen3:8b', 'models.delete': 'Удалить', 'models.unload': 'Выгрузить',
  'models.load': 'Загрузить', 'models.loaded': 'В памяти', 'models.caps': 'Возможности', 'models.ctx': 'Контекст', 'models.size': 'Размер',
  'models.confirmDelete': 'Удалить модель «{name}» с диска? Введите имя модели для подтверждения:', 'models.override': 'Переопределить', 'models.reset': 'Сбросить',
  'models.cancel': 'Отменить', 'models.none': 'Модели не найдены. Скачайте первую модель выше.',
  'right.model': 'Активная модель', 'right.context': 'Контекст', 'right.loaded': 'Загружено в память', 'right.last': 'Последний ответ', 'right.params': 'Параметры',
  'right.placement': 'Размещение (не загрузка GPU)', 'right.preset': 'Пресет', 'right.mode': 'Режим', 'right.agent': 'Действия агента', 'right.files': 'Изменённые файлы',
  'settings.title': 'Настройки', 'settings.ollama': 'Адрес Ollama', 'settings.lang': 'Язык', 'settings.theme': 'Тема', 'settings.accent': 'Акцентный цвет',
  'settings.keepAlive': 'Keep-alive моделей', 'settings.lowRes': 'Режим низкого потребления', 'settings.poll': 'Опрос статуса (сек, 0 — выкл.)', 'settings.save': 'Сохранить',
  'settings.saved': 'Сохранено', 'settings.dark': 'Тёмная', 'settings.light': 'Светлая', 'settings.defaultModel': 'Модель по умолчанию',
  'diag.title': 'Диагностика', 'diag.run': 'Проверить снова', 'conn.ok': 'Ollama подключена', 'conn.bad': 'Ollama недоступна',
  'palette.ph': 'Команда или чат…', 'tokps': 'ток/с',
  'r.off': 'Выкл.', 'r.low': 'Низкий', 'r.medium': 'Средний', 'r.high': 'Высокий', 'r.ultra': 'Сверхвысокий', 'r.max': 'Максимальный', 'r.title': 'Уровень рассуждения', 'r.recommended': 'рекомендуется',
};
type Dict = typeof ru;
const en: Dict = {
  'nav.chats': 'Chats', 'nav.projects': 'Projects', 'nav.models': 'Models', 'nav.images': 'Images', 'nav.media': 'Media',
  'nav.github': 'GitHub', 'nav.perf': 'Performance Lab', 'nav.settings': 'Settings', 'nav.diagnostics': 'Diagnostics', 'nav.skills': 'Skills', 'nav.cu': 'Computer Use', 'nav.memory': 'Memory', 'nav.knowledge': 'Knowledge', 'nav.arena': 'Arena', 'nav.prompts': 'Prompts',
  'chat.new': 'New chat', 'chat.search': 'Search chats…', 'chat.archived': 'Archive', 'chat.empty': 'No chats',
  'chat.placeholder': 'Ask anything… (Enter to send, Shift+Enter for newline)',
  'chat.send': 'Send', 'chat.stop': 'Stop', 'chat.regenerate': 'Regenerate', 'chat.copy': 'Copy', 'chat.copied': 'Copied',
  'chat.edit': 'Edit', 'chat.save': 'Save & send', 'chat.cancel': 'Cancel', 'chat.rename': 'Rename', 'chat.archive': 'Archive',
  'chat.unarchive': 'Unarchive', 'chat.delete': 'Delete', 'chat.export': 'Export', 'chat.folder': 'Folder', 'chat.pin': 'Pin', 'chat.unpin': 'Unpin',
  'chat.noModel': 'Select a model', 'chat.thinking': 'Reasoning', 'chat.system': 'System prompt', 'chat.dropHere': 'Drop to attach images',
  'chat.welcome': 'Local AI on your own computer', 'chat.welcomeSub': 'All data stays on this PC. Pick a model and start chatting.',
  'chat.attach': 'Attach image', 'chat.noVision': 'This model has no vision support — pick a vision model',
  'status.stopped': 'Stopped', 'status.interrupted': 'Interrupted', 'status.error': 'Error',
  'models.title': 'Models', 'models.pull': 'Download', 'models.pullPh': 'Model name, e.g. qwen3:8b', 'models.delete': 'Delete', 'models.unload': 'Unload',
  'models.load': 'Load', 'models.loaded': 'In memory', 'models.caps': 'Capabilities', 'models.ctx': 'Context', 'models.size': 'Size',
  'models.confirmDelete': 'Delete model "{name}" from disk? Type the model name to confirm:', 'models.override': 'Override', 'models.reset': 'Reset',
  'models.cancel': 'Cancel', 'models.none': 'No models found. Download your first model above.',
  'right.model': 'Active model', 'right.context': 'Context', 'right.loaded': 'Loaded in memory', 'right.last': 'Last response', 'right.params': 'Parameters',
  'right.placement': 'Placement (not GPU load)', 'right.preset': 'Preset', 'right.mode': 'Mode', 'right.agent': 'Agent actions', 'right.files': 'Changed files',
  'settings.title': 'Settings', 'settings.ollama': 'Ollama address', 'settings.lang': 'Language', 'settings.theme': 'Theme', 'settings.accent': 'Accent colour',
  'settings.keepAlive': 'Model keep-alive', 'settings.lowRes': 'Low-resource mode', 'settings.poll': 'Status polling (s, 0 = off)', 'settings.save': 'Save',
  'settings.saved': 'Saved', 'settings.dark': 'Dark', 'settings.light': 'Light', 'settings.defaultModel': 'Default model',
  'diag.title': 'Diagnostics', 'diag.run': 'Run again', 'conn.ok': 'Ollama connected', 'conn.bad': 'Ollama unavailable',
  'palette.ph': 'Command or chat…', 'tokps': 'tok/s',
  'r.off': 'Off', 'r.low': 'Low', 'r.medium': 'Medium', 'r.high': 'High', 'r.ultra': 'Ultra', 'r.max': 'Maximum', 'r.title': 'Reasoning effort', 'r.recommended': 'recommended',
};
const uk: Dict = {
  ...en,
  'nav.chats': 'Чати', 'nav.projects': 'Проєкти', 'nav.models': 'Моделі', 'nav.images': 'Зображення', 'nav.media': 'Медіа', 'nav.settings': 'Налаштування', 'nav.diagnostics': 'Діагностика', 'nav.skills': 'Навички', 'nav.cu': 'Computer Use', 'nav.memory': 'Пам’ять', 'nav.knowledge': 'База знань', 'nav.arena': 'Арена', 'nav.prompts': 'Промпти',
  'chat.new': 'Новий чат', 'chat.search': 'Пошук у чатах…', 'chat.archived': 'Архів', 'chat.empty': 'Немає чатів',
  'chat.placeholder': 'Запитайте щось… (Enter — надіслати, Shift+Enter — новий рядок)', 'chat.send': 'Надіслати', 'chat.stop': 'Стоп',
  'chat.regenerate': 'Перегенерувати', 'chat.copy': 'Копіювати', 'chat.copied': 'Скопійовано', 'chat.edit': 'Змінити', 'chat.save': 'Зберегти й надіслати',
  'chat.cancel': 'Скасувати', 'chat.rename': 'Перейменувати', 'chat.archive': 'В архів', 'chat.unarchive': 'З архіву', 'chat.delete': 'Видалити', 'chat.export': 'Експорт',
  'chat.folder': 'Тека', 'chat.pin': 'Закріпити', 'chat.unpin': 'Відкріпити', 'chat.noModel': 'Оберіть модель', 'chat.thinking': 'Міркування', 'chat.system': 'Системний промпт',
  'chat.dropHere': 'Відпустіть, щоб прикріпити зображення', 'chat.welcome': 'Локальний ШІ на вашому комп’ютері', 'chat.welcomeSub': 'Усі дані залишаються на цьому ПК. Оберіть модель і почніть діалог.',
  'chat.attach': 'Прикріпити зображення', 'chat.noVision': 'Модель не підтримує зображення — оберіть vision-модель',
  'status.stopped': 'Зупинено', 'status.interrupted': 'Перервано', 'status.error': 'Помилка',
  'models.title': 'Моделі', 'models.pull': 'Завантажити', 'models.pullPh': 'Назва моделі, напр. qwen3:8b', 'models.delete': 'Видалити', 'models.unload': 'Вивантажити',
  'models.load': 'Завантажити в пам’ять', 'models.loaded': 'У пам’яті', 'models.caps': 'Можливості', 'models.ctx': 'Контекст', 'models.size': 'Розмір',
  'models.confirmDelete': 'Видалити модель «{name}» з диска? Введіть назву моделі для підтвердження:', 'models.override': 'Перевизначити', 'models.reset': 'Скинути',
  'models.cancel': 'Скасувати', 'models.none': 'Моделей не знайдено. Завантажте першу модель вище.',
  'right.model': 'Активна модель', 'right.context': 'Контекст', 'right.loaded': 'Завантажено в пам’ять', 'right.last': 'Остання відповідь', 'right.params': 'Параметри',
  'right.placement': 'Розміщення (не навантаження GPU)', 'right.preset': 'Пресет', 'right.mode': 'Режим', 'right.agent': 'Дії агента', 'right.files': 'Змінені файли',
  'settings.title': 'Налаштування', 'settings.ollama': 'Адреса Ollama', 'settings.lang': 'Мова', 'settings.theme': 'Тема', 'settings.accent': 'Акцентний колір',
  'settings.keepAlive': 'Keep-alive моделей', 'settings.lowRes': 'Режим низького споживання', 'settings.poll': 'Опитування статусу (с, 0 — вимк.)', 'settings.save': 'Зберегти',
  'settings.saved': 'Збережено', 'settings.dark': 'Темна', 'settings.light': 'Світла', 'settings.defaultModel': 'Модель за замовчуванням',
  'diag.title': 'Діагностика', 'diag.run': 'Перевірити знову', 'conn.ok': 'Ollama підключена', 'conn.bad': 'Ollama недоступна', 'palette.ph': 'Команда або чат…', 'tokps': 'ток/с',
  'r.off': 'Вимк.', 'r.low': 'Низький', 'r.medium': 'Середній', 'r.high': 'Високий', 'r.ultra': 'Надвисокий', 'r.max': 'Максимальний', 'r.title': 'Рівень міркування', 'r.recommended': 'рекомендовано',
};
export const DICTS = { ru, en, uk };
export type TKey = keyof Dict;

export function translate(lang: 'ru' | 'en' | 'uk', key: TKey, vars?: Record<string, string>) {
  let s = (DICTS[lang] ?? ru)[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, v);
  return s;
}
export function useT() {
  const lang = useApp((s) => s.settings?.language ?? 'ru');
  return (key: TKey, vars?: Record<string, string>) => translate(lang, key, vars);
}
