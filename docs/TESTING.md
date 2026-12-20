# Testing

Tests are divided fairly. The file name and the first line of each test indicate what it runs against:
- **[mock]** — imitation of an external service (Ollama, GitHub API, nvidia-smi). Tests logic and protocol, but **not** real models and hardware.
- **[real]** - real program or format: FFmpeg, git, file system, PDF/DOCX, pure computing.
- **[win]** - requires testing on the user’s Windows PC (there is no Windows, GPU or Ollama in the cloud development environment).

## Autotests (`npm test`)
| File | Type | Tests | What is being checked |
|---|---|---|---|
| `ndjson.test.ts` | real | 4 | assembly of broken objects, CRLF, UTF-8 at packet boundaries |
| `capabilities.test.ts` | real | 11 | model capabilities, heuristics, overrides, think-levels, compatibility layer |
| `images.test.ts` | real | 5 | image signatures, fake PNG, cutting secrets |
| `reasoning.test.ts` | real | 9 | display of 5 levels for native settings, verification passes, KV cache and presets |
| `client.mock.test.ts` | mock | 8 | Ollama client: streaming, canceling, errors, pull, embed, load/unload |
| `api.mock.test.ts` | mock | 32 | Host/Origin/CSRF/CSP, models, chat, branches, downloads, documents, reasoning, export/import settings |
| `docs.real.test.ts` | real | 8 | real PDF and DOCX, scans, text, BM25 |
| `media.real.test.ts` | real | 16 | FFmpeg/ffprobe: metadata, frames, clips, WAV, waveform, preview, frame analysis (model - mock) |
| `workspace.real.test.ts` | real | 7 | sandbox: path traversal, symlinks outward, forbidden files, conflicts |
| `agent.mock.test.ts` | mock model + real fs | 9 | confirmations, refusal, prompt injection in a file, modes, checkpoints, rollback |
| `git.real.test.ts` | real git + mock GitHub | 6 | status, diff, commit, branches, push in bare-remote, token storage, PR |
| `frametime.real.test.ts` | real | 8 | analysis of PresentMon/MangoHud/CSV, FPS, 1%/0.1% low, percentiles, friezes, comparison |
| `perf.mock.test.ts` | mock Ollama + fake nvidia-smi | 4 | parsing nvidia-smi output, starting/stopping monitoring, benchmark, frametime API |
| `web/test/web.test.tsx` | real | 5 | security Markdown, KaTeX, localization keys, formatting |

**Last run** (Linux container, Node 22.23, no GPU and no Ollama, 2026-12-17): server **127 passed, 6 missed**; web **5/5**; `tsc --noEmit` without errors.

## Real integration tests (`npm run test:integration`) [win]
`server/test/integration/ollama.real.test.ts`, run on PC with Ollama:
```bat
cd D:\Kovrelon
npm install
set NEXUS_TEST_MODEL=qwen3:8b
set NEXUS_TEST_VISION_MODEL=gemma3:12b
npm run test:integration
```
The version, models and their capabilities are checked, streaming, stopping, `/api/ps`, vision. If Ollama is not available **or the address responds to a mock Kovrelon**, the tests receive the status **skipped** rather than passed. They were not executed in the development environment (6 skipped).

Faster: `SMOKE_TEST_KOVRELON.cmd` - real checks through running Kovrelon, report in `data\smoke-report.md`.

## Manual interface check
Headless Chrome vs mock-Ollama, there were no errors in the console: chat and streaming, images, documents in chat, media (download, frames, analysis, comparison), level “Ultra-high”, projects (Monaco, CODE agent, confirmation with diff, review), Git (diff, stage, commit), Performance Lab (download of two logs, comparison, monitoring with fake nvidia-smi, benchmark). The model and GPU numbers on these checks are **not real**.

### 0.8.0-beta
- Server 194 passed and 6 missed (real Ollama did not start), web 5 out of 5, TypeScript without errors, Vite compiles.
- `v08.mock.test.ts` [mock model, real SQLite and file system]: retelling the context and removing old pictures; repeating a round after a failure and stopping after repeated errors; checkpoint, diff and rollback; plan/code/verification pipeline with model unloading; knowledge base (mock embeddings are a deterministic bag of words, not a real model); web search against local test server (not real DuckDuckGo and Wikipedia); arena, prompts, timeline; voice without whisper → 501; auto-tuning; extensions; partial saving of settings; updates against mock GitHub API with SHA-256 validation.
- `cu-chat.mock.test.ts` [Windows Assistant imitation]: Computer Use in chat, connection check without snapshots.
- Headless Chrome (`/tmp/shot/v08.mts`, `cu-ui.mts`, `composer.mts`, `ws.mts`, outside the repository): all pages 0.8, “Options” menu, pipeline, sources, “Chat Actions” panel with diff and rollback, Computer Use in chat, composer on 1024–3840 px. There are no errors in the console. The arena and VRAM numbers on these checks from the mock server are **not real**.

### 0.7.0-beta
- Server 174 out of 174, web 5 out of 5, TypeScript without errors, Vite compiles.
- `verify.real.test.ts` [real g++ and node; its minimal d3d12.h]: C++ error with line number, JS and JSON syntax, missing header → “not available”, DirectX method on the wrong interface → “confirmed”, unknown identifier with incomplete headers → “hypothesis”. Separately (not in the test suite) run against the real `d3d12.h` from Microsoft DirectX-Headers: 104 interfaces, a call to `ExecuteCommandLists` was found in the command list.
- `intel.mock.test.ts`: symbols, incremental index, memory and its area, chat retelling into memory, search, bookmarks, selecting a model by task with unloading and rolling back to the chat model.
- `backup-network.mock.test.ts` [real SQLite]: copy of `VACUUM INTO` is read and contains data, old copies are deleted, restored on next open; when GitHub is turned off, not a single request is sent; GitHub challenges vs mock API.
- `probes.mock.test.ts`: PNG for vision testing is correct, checks are only for declared capabilities, text response instead of calling → “does not work”.
- `cu.mock.test.ts`: pause does not take pictures or actions, the action limit ends the session.
- Headless Chrome (`/tmp/shot/composer.mts`, `/tmp/shot/v07.mts`, outside the repository): composer at 5 resolutions, settings and color set, scale 125%, backup, Ctrl+K, index and open file by symbol, checking model capabilities, Computer Use. There are no errors in the console.

### 0.6.0-beta
- `chat-tools.mock.test.ts` [mock model + real file system]: game files are created on disk, the model receives real results, invalid arguments and unknown tools are rejected, deletion awaits confirmation, edits in the project show diff and are rolled back from history, text call adapter, manual mode, PDF/DOCX/XLSX/ZIP, step limit, reliability check, terminal, skills.
- `cu.mock.test.ts` [Windows Assistant imitation + mock model]: Computer Use policy, password and system key lock, confirmation and refusal, emergency stop without subsequent snapshots, protected window, model without vision, surveillance mode.
- Headless Chrome (1366×768, 1920×1080, 2560×1440): the game is created, launched in preview, the game console is visible, ZIP, the terminal executed the command, skills, models, Computer Use with assistant simulation, GitHub without Client ID. There are no errors in the page console.
- Electron 45 on Linux under Xvfb: window, own server, bridge `nexusDesktop`, prohibitions, soft stop, connection to an already running server (after closing it continues to work).

## Actually measured on the user's hardware
- RTX 4050 Laptop 6 GB (via Remote Control): speed qwen3:4b, gemma3:4b and qwen2.5-coder:3b, one measurement each (see reports/DEVELOPMENT_PROGRESS.md).
- Main PC RTX 3060 12GB: **not measured** from this environment.

## Not verified
- 0.8: embeddings with real Ollama models, web search on real sites, GitHub Releases with real release, whisper.cpp and Windows voices, pipeline and arena on RTX 3060 and 4050, launching update installer.
- Tool calls by real Ollama models (the 🔧 button on the “Models” page will check with you).
- Computer Use Assistant on Windows (C# was not compiled in the cloud).
- Application and installer on Windows (the installer was built, but did not run).
- Code checking via MSVC `cl` and dxc (they are not available on Linux; the path for Windows was written, but was not run).
- `setx OLLAMA_MODELS`, Windows tray icon.
- Building a C++ project with a compiler using model tools.
- `.cmd` scripts on real Windows 11.
- DPAPI token storage (code for Windows, only AES-GCM tested on Linux).
- nvidia-smi on a real driver, whisper.cpp, tesseract.
- Real github.com (push and PR tested against bare repository and mock API).
