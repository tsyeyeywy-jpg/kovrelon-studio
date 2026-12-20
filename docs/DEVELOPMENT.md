# Development

## Structure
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

## Teams
```bash
npm install              # все зависимости
npm run build            # web → web/dist, server → server/dist
npm start                # http://127.0.0.1:3210
npm test                 # mock-тесты сервера и тесты веба
npm run test:integration # реальная Ollama (OLLAMA_URL, NEXUS_TEST_MODEL, NEXUS_TEST_VISION_MODEL)
npm run typecheck
```
Development mode with hot reload:
```bash
NEXUS_DEV_ORIGINS=http://127.0.0.1:5173 npm run dev:server
npm run dev:web          # http://127.0.0.1:5173, /api проксируется на 3210
```

## API (briefly)
All change requests require the `X-Nexus-Client: 1` header.
| Method | Path | |
|---|---|---|
| GET | `/api/ollama/status`, `/api/diagnostics` | condition and diagnosis |
| GET | `/api/models` | models + feature profile + placement |
| POST | `/api/models/pull` | SSE: `start`, `progress`, `done`, `error`, `cancelled` |
| POST | `/api/models/:name/load`, `/unload` | loading and unloading |
| DELETE | `/api/models/:name` | body `{confirm: name}` |
| PUT | `/api/models/:name/capabilities` | override (`null` - reset) |
| GET, POST | `/api/conversations` | list(`q`, `archived`), create |
| GET, PATCH, DELETE | `/api/conversations/:id` | |
| POST | `/api/conversations/:id/messages` | `{content, attachmentIds}` |
| POST | `/api/conversations/:id/generate` | SSE: `start`, `delta`, `tool_calls`, `done`, `error`; `{regenerate}` |
| PATCH | `/api/messages/:id` | editing user message (deletes everything below) |
| POST | `/api/streams/:id/stop` | stopping generation or downloading |
| POST, GET, DELETE | `/api/uploads` | images (multipart) |
| GET | `/api/conversations/:id/export?format=md\|json` | |

## Principles
- Don't send the model something it doesn't support: see `buildCompatibleRequest`.
- Do not display the result: errors are shown with type and hint, partial responses receive the status `interrupted` or `stopped`.
- A section that does not yet exist is marked in the UI with the version in which it will appear.
