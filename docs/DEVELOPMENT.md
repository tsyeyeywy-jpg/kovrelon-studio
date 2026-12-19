# Разработка

## Структура
```
server/                 Node.js + TypeScript + Fastify
  src/ollama/           нативный клиент Ollama: client, ndjson, capabilities (+ слой совместимости), errors, types
  src/services/         conversations (SQLite), chat (генерация), models, settings, streams, prompts, diagnostics
  src/routes/api.ts     HTTP API (zod-валидация, SSE)
  src/security.ts       Host/Origin/CSRF-защита, CSP
  src/db.ts             node:sqlite + миграции
  test/unit/            автотесты (MOCK Ollama)
  test/integration/     тесты на РЕАЛЬНОЙ Ollama
web/                    React 19 + TypeScript + Vite + Tailwind 4
  src/store.ts          состояние (zustand), стриминг с батчингом по кадрам
  src/components/       чат, сообщения, Markdown, композер, просмотрщик, панели
  src/pages/            модели, настройки, диагностика, изображения (lazy-loaded)
```

## Команды
```bash
npm install              # все зависимости
npm run build            # web → web/dist, server → server/dist
npm start                # http://127.0.0.1:3210
npm test                 # mock-тесты сервера и тесты веба
npm run test:integration # реальная Ollama (OLLAMA_URL, NEXUS_TEST_MODEL, NEXUS_TEST_VISION_MODEL)
npm run typecheck
```
Режим разработки с hot reload:
```bash
NEXUS_DEV_ORIGINS=http://127.0.0.1:5173 npm run dev:server
npm run dev:web          # http://127.0.0.1:5173, /api проксируется на 3210
```

## API (кратко)
Все изменяющие запросы требуют заголовок `X-Nexus-Client: 1`.
| Метод | Путь | |
|---|---|---|
| GET | `/api/ollama/status`, `/api/diagnostics` | состояние и диагностика |
| GET | `/api/models` | модели + профиль возможностей + размещение |
| POST | `/api/models/pull` | SSE: `start`, `progress`, `done`, `error`, `cancelled` |
| POST | `/api/models/:name/load`, `/unload` | загрузка и выгрузка |
| DELETE | `/api/models/:name` | тело `{confirm: name}` |
| PUT | `/api/models/:name/capabilities` | переопределение (`null` — сброс) |
| GET, POST | `/api/conversations` | список (`q`, `archived`), создание |
| GET, PATCH, DELETE | `/api/conversations/:id` | |
| POST | `/api/conversations/:id/messages` | `{content, attachmentIds}` |
| POST | `/api/conversations/:id/generate` | SSE: `start`, `delta`, `tool_calls`, `done`, `error`; `{regenerate}` |
| PATCH | `/api/messages/:id` | правка сообщения пользователя (удаляет всё, что ниже) |
| POST | `/api/streams/:id/stop` | остановка генерации или загрузки |
| POST, GET, DELETE | `/api/uploads` | изображения (multipart) |
| GET | `/api/conversations/:id/export?format=md\|json` | |

## Принципы
- Не отправлять модели то, чего она не поддерживает: см. `buildCompatibleRequest`.
- Не изображать результат: ошибки показываются с типом и подсказкой, частичные ответы получают статус `interrupted` или `stopped`.
- Раздел, которого ещё нет, помечается в UI версией, в которой он появится.
