# Development

## Structure
```
server/                 Node.js + TypeScript + Fastify
  src/ollama/           native Ollama client: client, ndjson, capabilities (compatibility layer), errors, types
  src/services/         conversations (SQLite), chat generation, models, settings, streams, prompts, diagnostics
  src/routes/api.ts     HTTP API (Zod validation, SSE)
  src/security.ts       Host/Origin/CSRF protection, CSP
  src/db.ts             node:sqlite and migrations
  test/unit/            unit tests (mock Ollama)
  test/integration/     tests with a real Ollama instance
web/                    React 19 + TypeScript + Vite + Tailwind 4
  src/store.ts          state (Zustand), streaming with frame batching
  src/components/       chat, messages, Markdown, composer, viewer, panels
  src/pages/            models, settings, diagnostics, images (lazy loaded)
```

## Teams
```bash
npm install              # all dependencies
npm run build            # web → web/dist, server → server/dist
npm start                # http://127.0.0.1:3210
npm test                 # server mock tests and web tests
npm run test:integration # real Ollama (OLLAMA_URL, NEXUS_TEST_MODEL, NEXUS_TEST_VISION_MODEL)
npm run typecheck
```
Development mode with hot reload:
```bash
NEXUS_DEV_ORIGINS=http://127.0.0.1:5173 npm run dev:server
npm run dev:web          # http://127.0.0.1:5173, /api proxies to 3210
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
