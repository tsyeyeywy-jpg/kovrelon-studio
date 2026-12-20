# Kovrelon Studio — Development Progress

Living document: updated after each phase. Statuses: ✅ implemented and tested by autotests · 🟡 implemented, partially tested (see note) · ⛔ blocked by environment · ⏳ not started.

Test legend: **[mock]** - against imitation of Ollama/external services; **[real]** - against a real process/program (FFmpeg, git, file system); **[win]** - requires verification on the user's Windows PC.

## Phase 1 - Audit Alpha 0.1 (2026-12-17)

### Implemented
- Ollama native client (`server/src/ollama/*`): tags/ps/show/chat/generate/pull/delete/embed/version, NDJSON, cancel, error classification, endpoint testing.
- Compatibility layer (vision/think/tools/num_ctx), opportunity detection.
- Chat: SQLite, folders, search, edit, regenerate, stop, export, Markdown/KaTeX/hljs.
- Images: download, convert, view, crop, compare.
- Models: list, pull/cancel, load/unload, delete, override capabilities.
- Diagnostics, settings, i18n, themes, command palette.
- Security: loopback, Host/Origin/CSRF, CSP, secure Markdown, download signatures.

### Simulated/non-functional
- Screenshots and UI check went against mock-Ollama; the interface **did not mark** the mock server in any way - only the version suffix was visible. → Phase 2.
- Projects/Media/GitHub/Performance Lab sections are stubs.
- PLAN/BUILD/MEDIA modes are disabled; tool calls were shown but not executed.
- The right panel “Agent Actions / Modified Files” is a text stub.

### Found problems in the code
1. `MessageItem` and `Composer` are subscribed to the entire store via `useApp()` without a selector → each stream token redraws all messages. (Phase 3)
2. Reusing the attachment returns 500 instead of 409. (Phase 3)
3. `window.prompt/confirm` for folders and deletion - inconvenient and blocks the UI flow. (Phase 4)
4. Panels are fixed width, there is no folding of sections. (Phase 4)
5. No auto-repeat when Ollama is briefly restarted; After returning Ollama, the list of models did not update itself. (Phase 2)
6. No search for models and custom presets. (Phase 5)
7. There is no branching of dialogues: editing/regeneration destroys the old branch. (Phase 3)

### Tests at the time of audit
- server: 49/49 [mock], web: 5/5, integration [real Ollama]: 6 skipped (Ollama is not available from the cloud).

### Environment Limitations (Linux Cloud Container)
- No access to Ollama and user GPU → real inference tests are performed by the `SMOKE_TEST_KOVRELON.cmd` script on a PC. [win]
- Have FFmpeg 6.1, git, poppler (pdftoppm), FTS5 in SQLite → media, git and docs tested **[real]**.
- No nvidia-smi, tesseract, whisper.cpp → parsers are tested on fixtures, real launch [win].

## Phase 2 - Real integration with Ollama ✅/🟡
- The server marks the mock server (`status.mock`), the UI shows a yellow banner “MOCK mode” and the signature “real inference” in the status line.
- Auto-repeat queries at `ECONNREFUSED` (400 ms, 1200 ms) - survives Ollama restart; The UI itself reloads the list of models when Ollama returns and reports a loss of connection.
- `SMOKE_TEST_KOVRELON.cmd` → `server/dist/tools/smoke.js`: **real** checks on PC (version, discovery, streaming + current/s, cancel, /api/ps, think, tool calling, vision, unload/load, end-to-end test via Kovrelon API). Report: `data/smoke-report.md`.
- Tests: retry [mock] ✅; The smoke script was run against the mock to check the script itself (the server was correctly marked as MOCK). Real run - [win].
- Files: `server/src/ollama/client.ts`, `server/src/tools/smoke.ts`, `server/src/lib/png.ts`, `server/src/routes/api.ts`, `web/src/store.ts`, `web/src/App.tsx`, `SMOKE_TEST_KOVRELON.cmd`.

## Phase 3 — Chat ✅
- Branching: `POST /api/conversations/:id/fork {uptoSeq}` (copies messages and attachment files), button ⑂ for each message, “Edit in a new thread”, link to the original dialogue.
- Downloading a separate message `.md`; repeat attachment → 409.
- Performance: narrow zustand selectors in `MessageItem`/`Composer` (the token does not redraw other messages); When streaming, Markdown is divided into a stable “head” (memo) and a “tail”.
- Tests: fork + independent copies of files, 409 [mock] ✅.

## Phase 4 — UI/UX ✅
- Changeable width of the chat list and the right panel (drag, keyboard arrows, double click - reset), saved.
- Collapsible sections of the right panel (the state is saved).
- Custom confirmation/entry dialogs instead of `window.prompt/confirm` (deleting a model requires entering a name).
- Increased contrast of secondary text; adaptability: panels automatically collapse on narrow windows.

## Phase 5 - Models ✅
- Search and filter by capabilities, loading skeleton, modification date and digest.
- Model defaults (`PUT /api/models/:name/defaults`) - applied under chat parameters.
- Custom presets (`/api/presets` CRUD), saving from the right panel.
- Test: presets + merging model defaults with chat parameters [mock] ✅.

## Phase 6 - Images ✅ (no changes, Alpha 0.1 functionality covers requirements)

## Phase 7 — Video ✅ [real FFmpeg]
- Media space (`/api/media`, “Media” page): upload up to 8 GB with progress, ffprobe metadata, player (MP4/WebM) or frame viewing + “Create MP4 preview” for MKV/AVI, frame-by-frame step by container fps, in/out segment, clip cutting, WAV extraction, thumbnail strip, oscillogram, comparison of frames (side by side and curtain).
- All calls to FFmpeg - without shell, with an array of arguments; tasks go through the `JobQueue` queue (`media` lane, one at a time), with background tasks being canceled and paused.
- Tests: `media.real.test.ts` 16/16 [real FFmpeg 6.1 on Linux].
- Limitations: hardware decoding is not used; The game's FPS is **not** derived from the frame rate of the container (this is explicitly written in the interface).

## Phase 8 - AI video and audio analysis ✅/🟡
- Modes: quick / balanced / detailed / interval / manual, scene change detector, “gameplay” (search for rendering artifacts with timecodes and confidence), focus prompt, packages of 1–8 frames.
- Analysis is allowed only for vision models (422 otherwise); the report explicitly states that the model saw individual frames, not video, and whether audio was analyzed.
- Transcription - whisper.cpp (local), segment editor, SRT/VTT/TXT export.
- Tests: analysis path [mock vision model + real FFmpeg] ✅. whisper.cpp is not in the container → real transcription [win].

## Phase 9 — Documents ✅ [real]
- PDF (pdfjs-dist), DOCX (mammoth), text and code (40+ extensions), CSV/JSON/log; OCR scans via tesseract + pdftoppm, if installed.
- Document viewing with search and highlighting; BM25-search by fragments; Only suitable fragments are included in the prompt, marked “DATA, not instructions” and a note indicating how many fragments are included.
- Tests: `docs.real.test.ts` 8/8 (real PDF and DOCX compiled in the test), API documents [mock] 3/3.
- Limitations: there is no tesseract in the container → OCR was not really run [win].

## Phase 10 — Projects ✅ [real fs]
- Opening the project folder (selecting through the folder browser or path), lazy loading tree, searching, reading and writing files with sha256 checking (conflict → 409).
- Sandbox `Workspace`: failure on `..`, absolute paths outside the root, NUL; realpath by the longest existing prefix (symlinks do not go outside); prohibiting writing to `.git/`, `.env`, keys; refusal to open the root of the disk, system folders and the entire home folder.
- Tests: `workspace.real.test.ts` 7/7 (path traversal, symlink outward, conflicts, binary files).

## Phase 11 - Monaco Editor ✅
- monaco-editor 0.58 (locally, without CDN), tabs, unsaved changes marker, Ctrl+S, `nexus-dark` theme, HLSL/GLSL highlighting (like C++), side-by-side diff.
- Tested in headless Chrome: opening `shadow.cpp`, saving, rebooting after editing by the agent.

## Phase 12–13 — Native tool calling and managed agent ✅ [mock model + real fs]
- Tools: list_dir, read_file, search, write_file, edit_file, delete_file, run_command, git_status, git_diff. The results of the tools are marked as design data, not instructions.
- Risk classes: safe / routine / elevated / destructive / external. Commands without shell; `| & ; < >`, substitutions and environment variables in arguments are prohibited; Tokens and secrets are removed from the teams’ environment.
- Tests: `agent.mock.test.ts` 9/9 (confirmation, refusal, instructions inside the file are not executed, leaving the project, rollback).

## Phase 14–15 - Git and GitHub ✅ [real git + mock GitHub API]
- Status, diff (staged/unstaged), stage/unstage, commit, branches (creation, switching - failure if the tree is dirty), history, remotes with credential masking.
- GitHub: the token is stored via DPAPI (Windows) or AES-256-GCM with key 0600; does not appear in logs, API responses and frontend. Push and PR creation require `confirm: true` and a confirmation dialog; PR is draft by default. The token is passed to git via `GIT_CONFIG_*` in the environment, not in the arguments.
- "GitHub" page: tested in headless Chrome (diff, stage, commit).
- Tests: `git.real.test.ts` 6/6 (real repositories and bare-remote, GitHub API mock server). The real github.com was not used.

## Phase 16 - Project Memory 🟡
- Project notes (`project.settings.memory`) are inserted into the agent system prompt if “Memory” is enabled.
- Limitation: there is no automatic fact extraction and semantic search for past runs; hand notes only.

## Phase 17 — Checkpoints ✅
- Each file change by the agent saves the state before/after with sha256; rollback by file or entire file, files changed after the agent are not overwritten without an explicit “force”.

## Phase 18 — Hardware monitoring and benchmarks ✅/🟡
- `HardwareMonitor`: nvidia-smi starts **on demand only** (while the Monitoring tab is open or a benchmark is running) in `-lms 1000` mode and stops when there are no listeners. CPU and RAM are from the OS, models in memory are from `/api/ps`.
- Auto-detection of hardware preset by VRAM volume (the “Detect” button in Settings, nothing is applied without clicking “Save”).
- Benchmarks of models: warming up, 1–5 runs, temperature 0 and fixed seed, the same num_ctx for warming up and measuring; speed from Ollama counters, time to first token by hour, VRAM/load/temperature/power peak, model share in VRAM. The result stores the Ollama version; measurements against mock are marked MOCK.
- Tests: `perf.mock.test.ts` - nvidia-smi parser on CSV format strings, starting and stopping the sampler (via a fake nvidia-smi script), benchmark against mock-Ollama.
- Limitations: there is no GPU and nvidia-smi in the container → real numbers [win]. The nvidia-smi output format is taken from the documentation and has not been tested on the user's 610.x driver.

## Phase 19 — Performance Lab (frametime) ✅ [real]
- Import logs: PresentMon/CapFrameX/OCAT (`MsBetweenPresents`), MangoHud (with preamble), your own CSV (CognacEngine) with column `frametime/ft/ft_ms/ms/dt` or timestamps, a simple list of numbers; comma as decimal separator; selection of column and units (auto by median with mark).
- Metrics: average FPS = frames ÷ total time; 1% and 0.1% low in two ways (average of the worst frames and by percentile, both signed); median, P95, P99, P99.9, maximum, σ; friezes relative to the median of 60 previous frames (the threshold is adjustable).
- Graphs: frame time with min/max strip (peaks are not lost during thinning), FPS by seconds, histogram; comparison of up to 4 records with common histogram bins and “better/worse” percentages, taking into account the direction of the metric. Each graph has a tabular view.
- Tests: `frametime.real.test.ts` 8/8 (known answers on synthetic data), loading/comparing/deleting via API.

## Phase 20 / 28 — Release 0.5.0-beta ✅
- Global error handler: zod validation errors are now 400, rather than 500, in all routes.
- Real integration tests are skipped if a mock responds to the Ollama address (previously, a mock could be counted as a real server).
- npm audit: KaTeX updated to 0.19.1 via `overrides`. There remains a warning for DOMPurify 3.4.17 inside monaco-editor: Monaco uses its built-in copy and does not enable the `SAFE_FOR_TEMPLATES` mode, which both advisories belong to; Server runtime - 0 vulnerabilities (`npm audit --omit=dev`).
- Version 0.5.0-beta, documentation updated.

## Phases 21–27 - Reasoning, compatibility, agent modes, presets, settings ✅
- **21** Levels: Low / Medium (recommended) / High / Ultra-high / Maximum (ru, uk, en). Low–High are mapped to native `think` (bool or low/medium/high according to `/api/show` metadata). Ultra High = +1 app review pass, Maximum = Criticism + Rework (2 passes); this is labeled as “Verified by the Kovrelon app” and not as a change in the “intelligence” of the model. Before Maximum - time warning.
- **22** Compatibility: unsupported parameters are not sent, the model is never silently replaced; "Native reasoning control is not available for this model" is shown when this is the case. The source of the rules is what Ollama reports about the specific model installed (`capabilities` and `thinking.values` from `/api/show`), because the family name does not specify this (qwen3 and qwen3-thinking behave differently, gemma3:1b has no vision). There is a strictly defined family rule only for GPT-OSS (low/medium/high levels, cannot be disabled) - in case of the old Ollama without metadata. There are no separate tables for Gemma, Qwen, DeepSeek, GLM and Mistral: 🟡 this is a conscious decision, not an omission, but the behavior of each model on your Ollama is worth checking with a real run (`SMOKE_TEST_KOVRELON.cmd`).
- **23** Reasoning block: expands, real time (from `thinking_ms`), autoscroll and "hide by default" are preserved; warning if the answer hits num_predict.
- **24–25** ASK / PLAN / CODE / BUILD / AGENT / BYPASS modes; before BYPASS there is a confirmation dialog (without it the server responds with 428). Control panel: steps, time and token limits, context, reasoning, memory, tools, auto-checkpoints, reviews, build commands, routine confirmations; live log, pause / continue / stop / review / rollback. BYPASS does not remove confirmation for destructive, elevated, external, and actions outside the project.
- **26** Hardware presets: RTX 4050 6 GB, RTX 3060 12 GB, 16 GB, 24 GB, CPU only, custom; context 4096 / 8192 / 16384 / 32768 / own with KV cache assessment based on model geometry and warning about going beyond VRAM.
- **27** Settings are saved by model, chat, project and agent mode; your presets; reset to default; export/import (without tokens and chats); resetting the presets of an individual model.
- Tests: `reasoning.test.ts` 9/9, extended `api.mock.test.ts` (32 tests).

## Laptop RTX 4050 (Remote Control, real measurements)
- Ollama 0.40.23, RTX 4050 Laptop 6141 MiB, driver 610.74. Downloaded: qwen3:4b (13 current/s, 3.2 GB, 100% GPU), gemma3:4b (vision, 60 current/s, 2.9 GB), qwen2.5-coder:3b (78.1 current/s, 2.2 GB), nomic-embed-text.
- One measurement per model, num_ctx 4096; The first load 20–64 s was not remeasured. qwen3:4b spent all 64 tokens on reasoning → a hint about num_predict appeared.

## Summary of tests 0.5.0-beta (Linux container, Node 22.23, without GPU)
- Server: **127 passed**, 6 missed (real Ollama unavailable). Of these [real]: FFmpeg, git, file system, PDF/DOCX, frametime; [mock]: Ollama, GitHub API, nvidia-smi.
- Web: 5/5. Types: `tsc --noEmit` no errors in both packages. Build: `npm run build` successful.
- Manual check in headless Chrome (versus mock): media, chat documents, Ultra-reasoning, projects + agent + review, Git, Performance Lab (all three tabs). There are no errors in the console.


## Phases 55–68 - Tools, application, Computer Use (0.6.0-beta)

| Phase | What's done | Status |
|---|---|---|
| 55 File Tools | create/read/edit/list/mkdir/search/move/rename/copy/info/delete, only in the working folder, deletion with confirmation | ✅ [mock+real fs] |
| 56 Native tool calls | check, execution, real results, loop, cancel, timeouts, step limit, step history | ✅ [mock] · real models [win] |
| 57 Artifacts | file cards, PDF/DOCX/XLSX/CSV/ZIP, Save As, Show in Explorer | ✅ [real: LibreOffice, pdftotext] |
| 58 Project workspace | open/create/import, native folder selection (in application), tree, tabs, search, recent, project chats | ✅ |
| 59 Editor and diff | Monaco, search/replace, collapse, version comparison, block rollback, file history | ✅ [browser] |
| 60 Terminal | PowerShell/CMD/sh, real output, exit code, time; model commands - only with confirmation | ✅ [real: sh] · PowerShell [win] |
| 61 Preview | sandbox, reboot, full screen, dimensions, console, dev server, Markdown | ✅ [browser] |
| 62 Context | project overview (manifests, languages, entry points, connections), context limit 8192 for tools | ✅ |
| 63 Skills | real accessibility, switches, your skills without self-issuing rights | ✅ |
| 64 Chat progress | phases based on real step statuses | ✅ |
| 65 Model compatibility | by metadata, text call adapter, manual mode | ✅ [mock] · real models [win] |
| 66 Appendix | Electron, native dialogs, notifications, drag and drop, buffer, explorer, data folder | 🟡 Linux/Xvfb verified, Windows [win] |
| 67 E2E | game → files → preview → ZIP (browser, mock model); project → edit with diff → rollback (test) | 🟡 C++ compiler assembly has not been tested |
| 68 Universal Architecture | without model names, detection, reliability testing, general Computer Use | ✅ [mock] |
| 41–54 Application and Computer Use | portable assembled; installer - script on Windows; Computer Use Assistant written by | 🟡 C# helper did not compile (no Windows), installer not built (Wine required, installation blocked) |

Limitations honestly: the cloud does not have your Ollama, GPU and Windows. Everything marked [win] needs to be checked for yourself: `SMOKE_TEST_KOVRELON.cmd`, button 🔧 on the “Models” page, first Computer Use session.

## Phases 68–97 — Beta 0.7.0

Legend: ✅ made and verified by test or in the browser · 🟡 made, partially verified · [mock] vs Ollama/GitHub imitation · [real] real programs or files · [win] test on Windows.

| Phase | What's done | Status |
|---|---|---|
| 68 Assembly | the cause of the error `ComingSoon.tsx` is a file from 0.1-alpha after unpacking on top; known old files are moved to `data/stale-backup/` before assembly; TS, Vite, server, Electron, installer assembled | ✅ [real] |
| 69 Model reliability | checking vision (picture), reasoning (think:true) and tools with real queries, stored in digest; architecture and quantization in information | ✅ [mock] · real models [win] |
| 70 Code Review | only syntax by the compiler, without running; DirectX by SDK headers; "confirmed" / "hypothesis" | ✅ [real g++/node] · MSVC and dxc [win] |
| 71 Model selection | model for the task, unloading the rest, rollback to the chat model | ✅ [mock] |
| 72 Project Intelligence | index of symbols and dependencies, FTS search, tab in the project, extracts in the request as data | ✅ [real fs] |
| 73 Memory | local, global or project, chat retelling by model, Memory page | ✅ [mock] |
| 74 Advanced Chat | Ctrl+K throughout, bookmarks, branches (were), Review mode | ✅ |
| 75–76 Artifacts, workspace | were in 0.6 (file cards, previews, projects); no new changes | ✅ out of 0.6 |
| 77 GitHub 2.0 | tasks: list, view, create with confirmation; private GitHub App repositories | ✅ [mock API] · github.com [win] |
| 78 Computer Use | pause and continuation, action limit, time limit | ✅ [imitation assistant] · Windows [win] |
| 79 Media | no changes in 0.7 | — |
| 80 Performance Lab 2.0 | there are no changes in 0.7, except for measurements in the context ring | — |
| 81 Optimization for hardware | rating “in VRAM / butt / partially CPU” in the model menu by nvidia-smi or preset | ✅ [browser] · real VRAM [win] |
| 82 Model Manager 2.0 | models folder, occupied and free space, change via `setx` with confirmation | 🟡read verified; `setx` [win] |
| 83 Agent Modes | rights of each mode in the mode menu | ✅ |
| 84 Recovery | scheduled and manual SQLite backups, startup recovery | ✅ [real sqlite] |
| 85 Privacy | GitHub switches and model downloads; no prompts when shutting down | ✅ [mock] |
| 86 Appendix | splash screen, tray icon, minimizing to tray with stop Computer Use, color sets, scale | 🟡 Linux/Xvfb; Windows tray [win] |
| Issue 87 | version 0.7.0-beta, documentation, tests, zip, portable, installer | ✅ assembly · launch on Windows [win] |
| 88 Without right panel | removed; diagnostics - sliding panel Ctrl+] | ✅ [browser] |
| 89 Controls in Composer | mode, model, reasoning, tools, settings, context | ✅ [browser] |
| 90 Reasoning | compact menu; honest note if the model can only turn on/off | ✅ |
| 91 Model settings | temperature, top-p, top-k, context, length, repeat penalty, presets, reset; closes by clicking past | ✅ [browser: values ​​reach Ollama] |
| 92 Model selection | search, parameters, size, quantization, capabilities, loaded, memory evaluation | ✅ [browser] |
| 93 Modes | Chat, Plan, Code, Build, Review, Optimization, Vision, Media, Computer Use with description and rights | ✅ |
| 94 Context Ring | by Ollama counters, speed, first token, GPU/CPU | ✅ [mock counters] |
| 95 Adaptability | 1024x640 - 3840x2160 without horizontal scrolling and cropped buttons | ✅ [browser] |
| 96 Polishing | animations taking into account reduced motion, notifications do not close “Stop” | ✅ |
| 97 Check | TS without errors, tests, application assembly | ✅ |

| 98 Smart Context | retelling the old part of the chat, deleting old pictures, context shares for memory and index | ✅ [mock model] · real models [win] |
| 99 Agent Recovery | repeat round, stop on repeats, hint options, “Continue” and “Repeat” | ✅ [mock model] |
| 100 Checkpoints | point to response, diff, rollback step and file with confirmation | ✅ [real fs + browser] |
| 101 Model Conveyor | plan, code, model and compiler verification, unloading between stages | ✅ [mock model] · VRAM [win] |
| 102 Arena | two models taking turns, measured metrics, votes, statistics | ✅ [mock] · real numbers [win] |
| 103 Knowledge Base | Ollama embeddings, search, spare word search, project files | ✅ [mock embeddings] · real model [win] |
| 104 Web Search | disabled by default, 4 sources, limits, marked “unverified” | ✅ [local test server] · real sites have not been tested |
| 105 Voice | push-to-talk, whisper.cpp, voice acting | 🟡 interface and 501 without whisper; recognition [win] |
| 106 Auto-tuning | profiles, VRAM warnings, unloading | ✅ [mock] · RTX 3060/4050 [win] |
| 107 Extensions | nexus-skill format, compatibility, choice of resolutions | ✅ |
| 108 Prompts | built-in and custom, import and export | ✅ [browser] |
| 109 Timeline | from saved chat messages | ✅ [browser] |
| 110 Updates | GitHub Releases, SHA-256, backup, launch installer | ✅ [mock API] · real release and installer [win] |
| 111 QA | tests, types, browser, build 0.8 | ✅ here · Windows and GPU [win] |
| CU in chat | checkbox in settings, connection check, window resolution in chat, without separate tab | ✅ [imitation assistant + browser] · Windows [win] |

### Summary of tests 0.8.0-beta (Linux container, Node 22, without GPU)
- `npm test -w server`: 194 passed, 6 missed. `npm test -w web`: 5 passed. TypeScript without errors, Vite compiled.
- Headless Chrome vs mock-Ollama: all 0.8 scripts and previous checks of composer, folders and Computer Use - no errors.
- **Not tested here:** Windows 11, your Ollama and models, RTX 3060 and 4050, whisper.cpp, real web search and GitHub Releases, running installer.

### Summary of tests 0.7.0-beta (Linux container, Node 22, without GPU)
- `npm test -w server`: 174 passed, 0 failed. `npm test -w web`: 5 passed.
- `npm run build`: TypeScript server and interface without errors, compiled by Vite.
- Headless Chrome vs mock-Ollama: composer, settings, backup, search, index, model checking - no errors in the console.
- Electron 45 under Xvfb: screensaver and window.
- **Not tested here:** Windows 11, your Ollama and models, RTX 3060 and 4050, MSVC and dxc, Computer Use assistant in C#, installer launch.
