# Changelog

## Computer User 6.0 · local build of Windows from 2026-12-19

- Added a working screen with a preview of the allowed window, cursor, log and task management. Sections of history, MCP and plugins have been removed.
- Fixed repeating explanations without actions, processing commands from the Ollama thread, and losing context after long series of operations. Added budgets, diagnostics and stopping.
- Restored the implementation of windows and browsers from the local assembly. Added destination checking, protection against obsolete UIA elements, and input validation.
- Added MCP manager, declarative API 1 plugins and optional Coding Agent. The restrictions are listed in [report](COMPUTER-USER-2.0-REPORT.md).
- Updated research settings, desktop request routing, tests and source manifest. The build script accepts the `-ComputerUser6` parameter.
- The final [check](TEST-RESULTS.md) covers 400 server, 13 interface and 7 integration tests.

## Not released - multifolders, skills, Computer Use (2026-12-19)

Sources: `D:\nexus-ai-studio-main`. TZ: [docs/TZ_MULTIROOT_SKILLS_CU.md](docs/TZ_MULTIROOT_SKILLS_CU.md). The installed application in `D:\Kovrelon Studio` was not rebuilt by this pass.

### Added
- Multiple workspace folders can be added at once: "Add Folders" button, native multi-select, drag and drop, order in SQLite.
- Skills: category, capability badges, warning on current model, check without side effects, save on/off in SQLite.
- Computer Use: compact panel, “You control - AI is waiting” banner, exact errors, NO_PROGRESS, cancel waits, check coordinates and DPI.
- Computer Use can type text and turn the mouse wheel: after launching, the window itself becomes current.
- Computer Use Fast skill: simple tasks like searching Google are performed in a short script, without lengthy model reasoning.
- The local model gets brief information about Computer Use, skills and multiple roots if the context is at least 2048.

### Changed
- Public repository: reports have been moved to `docs/reports/`, licenses have been collected in `LICENSE`, `NOTICE` and `licenses/`.

### Tests
- `npm run build` - code 0. `npm test` - server 304/304, web 11/11. The Windows Assistant in Computer Use Tests is a fake.

## 1.0.0-rc.2 — 2026-12-18 · Kovrelon Studio

The project has been renamed **Kovrelon Studio**. Fixed Gemma reloading when memory data is incomplete in Ollama. Added search by collapsed history, splitting of a long message, and general selection of GPU parameters. The build, 295 server and 11 client tests, and running from source were tested on Windows. Live measurements with contexts from 2048 to 16384 are given in docs/reports/TEST_REPORT.md. EXE build is delayed.

### Added — Context Engine
- Context scheduler based on measured VRAM/RAM, model geometry and KV cache (with sliding window): sizes 2048...131072, “Auto” and any manually entered. If the model does not fit into VRAM, some of the layers go into RAM (`num_gpu`) with a VRAM reserve - instead of a hard ceiling of 2048.
- Eco / Fast / Balanced / Deep Reasoning / Long Context / Auto profiles, separately for each model.
- Evaluation of tokens based on writing and automatic correction based on real `prompt_eval_count`.
- Auto-compression of history when the context is filled (80% by default), reduction of old tool results between rounds, auto-continuation of an answer cut off at the token limit (up to 3 times).
- Recovery from `llama-server`/CUDA crash and out of memory: unload model, wait for Ollama, repeat with fewer layers on GPU, then with less context; no more than 2 repetitions; performed tool actions are not repeated. The crash log is taken into account in the next plan.
- Smart selection of tools: in a regular chat, descriptions of tools are transmitted only when a message asks to work with files; `request_tools` connects groups during a task.
- Context inspector at the “Submit” button: requested / actually / used / remaining, request breakdown, tok/s, time to first token, CPU/GPU, KV, VRAM/RAM, failure log. “Context engine” card in settings.

### Fixed
- `the prompt is longer than the context length…` is recognized (`context_overflow`) and repeated once with the budget on the actual context from `/api/ps`.
- A message that does not fit into any stable context is not trimmed: error `request_too_large` with numbers and variants.
- Old history summary and exploration queries use the same `num_ctx`/`num_gpu` as the response (without unnecessary model reload).
- The terminal checks the working folder before the shell: a path outside the project is always rejected (403).
- Electron connects to an already running server only of the same version - the old 0.8 is no longer shown under the guise of a new one.

### Changed
- New name in the entire interface, “K” icon, `KovrelonStudio-Portable.exe`, `START_KOVRELON.cmd`, etc. Data from `%APPDATA%\Nexus AI Studio` is copied to `%APPDATA%\Kovrelon Studio` at the first start (the old folder is not changed). The word of awakening is “Carpet”.

## 1.0.0-rc.1 — 2026-12-18

Candidate, not stable 1.0. After `npm run build` this is the version in the source code and in `server/dist`. An already running process on port 3210 was not restarted and will not pick up the new version.

### Fixed
- The Computer Use panel and overlay no longer appear in regular chat. When the setting was enabled, each response called `ChatComputer.begin()`: the chat was marked as `running`, and the panel opened, even if the model did not touch the computer. Now the setting only allows tools. They are connected to the response if the message asks for computer control. A session (`running`, Windows Assistant, Panel, Overlay) starts with a window tool or action, not a list of windows.

### Not tested on live desktop
- Click on Google Classroom, the Steam window appears, EXE installer. `electron-builder` did not start (previously the build crashed from EBUSY/EPERM to `default_app.asar`). `desktop/bundle` was not rebuilt.

### Tests for this pass
The commands were executed locally, the Windows assistant in the tests was fake. This is not a live screen reception.
- `npx tsc -p tsconfig.json --noEmit` in `server` and in `web`: exit code 0, no errors.
- In `server`: `npx vitest run test/unit/cu-session.mock.test.ts test/unit/cu-chat.mock.test.ts test/unit/cu09.mock.test.ts test/unit/cu.mock.test.ts test/unit/launchResolve.mock.test.ts test/unit/clickTarget.mock.test.ts test/unit/education.mock.test.ts` - 58 passed, 0 failed. The first run of this pack failed on one statement (`pointers` became 2: the assistant is polled again when the session is already monitoring the mouse). The statement was corrected to “the assistant started”, the pack was restarted.
- In `web`: `npx vitest run test/computerSession.test.tsx test/overlayPhase.test.ts` - 3 passed, 0 failed.
- At the root: `npm run build` - exit code 0. `server/dist/app.js` contains `VERSION = '1.0.0-rc.1'`.
- After this, `npm run build` to `web` again (code 0): when leaving the page, only the overlay goes out, an already open session does not lose the emergency key.

## Not released - Gemma 4 and voice (2026-12-18)
### Fixed
- `llama-server` crash with code `0xc0000409` on `gemma4:26b` is no longer disguised as a regular HTTP error. If the weights are not included in the measured VRAM, Kovrelon itself limits `num_ctx` (for 18 GB by 12 GB - 2048) and writes about this in the response. After such a fall, one repetition is allowed per 2048, no more.
- Repeating a long identical fragment stops the generation and saves the already written text.
### Added
- Kovrelon Voice panel by microphone button: level from a real microphone, dictation, conversation, command in the same chat, local stop words. Recognition is still whisper.cpp, voice acting is Windows voices. The word "Nexus" is disabled until it is enabled, and is only heard when the panel is open.
### Measured
- Ollama 0.40.24, RTX 3060 12 GB, driver 610.88. `gemma4:26b` responded to `num_ctx` 2048 and 4096 (`pong`). Context 8192 in the Ollama log from 08:52 dropped CUDA Flash Attention. Details: `docs/reports/ROOT_CAUSE_ANALYSIS.md`, `docs/reports/CUDA_DIAGNOSTICS.md`.

## Not released - Computer Use 2.0 (2026-12-18)
### Added
- Drag (`computer_drag`): start and end are checked against the UI Automation live rectangle and the allowed window boundaries. In Task mode, dragging always asks for confirmation.
- Desktop overlay in the Electron application: a frame around the allowed window (clicks pass through it) and the “Pause / Me / Stop” panel. Overlay windows are not included in the list of assistant windows.
- Pause if the user himself moved the mouse or pressed a key after the last action of the agent (`GetLastInputInfo`). Continue only with an explicit button.
- The assistant takes into account the DPI of the window (`GetDpiForWindow`, per-monitor v2) and gives screen coordinates for the frame.
### Documentation
- Technical specification: [docs/TZ_COMPUTER_USE.md](docs/TZ_COMPUTER_USE.md).
### Not tested on live Windows
- Launch Steam, Notepad, Calculator, Explorer, move the window to another monitor, scale 100/125/150%, immediately stop input. Compilation of the helper is checked separately; Acceptance scenarios A-I are not marked as passed until they are executed on this computer.

## 0.9.0-beta — 2026-12-18
### Added
- **Computer Use 0.9 (phases 112–119).** Modes in the input line: “Off”, “Observation” (watch only), “Interactive help” (every action is confirmed), “Task execution” (only significant actions are confirmed). Permission is given to the application in the chat, dialogues of the same process are available without a new question; list of pre-approved applications.
- **Check after each action:** new snapshot, comparison of UI Automation elements and images, detection of new windows and dialogs, closed window. The answer is “no changes are visible” instead of fictitious success; the same unsuccessful action is prohibited after a specified number of attempts. Limits on actions and minutes per response.
- **Launch on demand:** Start menu apps, Steam games (`steam://rungameid/<id>`), default browser sites (https), Windows Settings pages (`ms-settings:`). The launch is checked by the appearance of a new window.
- **Monitor capture** (viewing only, permission once per chat). **Esc** globally stops the AI ​​while it is active; Ctrl+Shift+F12 - while Computer Use is enabled.
- Pause, “Return control to me”, live window preview, history of actions with check results, time and action counter - in the panel above the input line and on the Computer Use page.
- JPEG pictures and adaptive resolution, low memory consumption mode, identical pictures of the model are not sent repeatedly; measurement of image time and volume. The optional vision model describes images for models without vision and is uploaded immediately (keep_alive 0).
- **Web research (phases 132–143).** Providers: Google Programmable Search (for existing keys; Google has closed the API for new clients and will stop it on January 1, 2027), Google through SerpApi, Brave Search API, its SearXNG, DuckDuckGo only with an explicit choice. No silent provider switching. The keys are stored encrypted (DPAPI).
- Conveyor: queries (by model or by the text of the question), search, reading pages and PDF, robots.txt, extracting the date, author and site, selecting fragments for context, evaluating the source by publisher (official documentation, government, scientific, repositories, publications, forums), marking outdated, independent sites. Levels “Fast / Standard / Deep / Maximum” with time and request limits, cancellation at any time.
- “Technical Documentation” mode: Microsoft Learn, NVIDIA, AMD GPUOpen, Khronos, Unreal, GitHub, Ollama, Python, MDN, Rust, Node.js; API names from the response are checked against the sources read.
- Clickable quotes [n], sources panel (site, title, address, date, fragment, type), checking links to non-existent sources. Export report to PDF, DOCX, Markdown, HTML and TXT (file on disk). History of requests with deletion.
- Globe in the input line: off, automatic search, search, deep research, documentation, Google in your browser, provider settings. Research progress shows only the steps actually completed.
### Changed
- **Interface by concept (phases 120–124, 127):** graphite purple theme, sidebar with navigation, recent chats, workspace file tree and git; folding into a rail; chat tabs in the top panel; message cards; code blocks with line numbers and folding; composer with CHAT / CODE / PLAN / BUILD / OPTIMIZATION / VISION / MEDIA mode chips; optional inspector (model, parameters, hardware, project and git, model unloading, low VRAM warning); compact MOCK die; notifications.
- Settings: categories on the left and search. Menu: main sections and “More”.
- New application icon.
### Tests
- Server: 211 passed. New `cu09.mock.test.ts` (action check, monitoring, limits, replays, pause, run, monitor, deduplication) and `research.mock.test.ts` (provider, page reading, robots.txt, source evaluation, citations, export, history, no silent switching). Web: 5 passed. TypeScript without errors, the build passes.
- Windows: the application was compiled by `BUILD_DESKTOP_APP.cmd` and installed; screen capture confirmed by user on real PC.
- **Not verified:** real Google, Brave and SerpApi (keys required), launching Steam games and global Esc on Windows, working with RTX 3060 and 4050 models.

## 0.8.0-beta — 2026-12-17
### Added
- **Computer Use in regular chat.** The separate tab has been removed. Check the box “Computer Use in chat” in the settings and in the mode menu; “Check connection” button (launches the assistant and counts windows, does not take pictures). In the chat, the AI ​​writes “I’m checking the connection to the computer...”, asks permission for a specific window, each action has a card with a “Allow” button. Above the input line there is a box with a window and the “Stop” and “Forget windows” buttons.
- **Smart context (phase 98):** retelling of the old part of the conversation by the chat model, stored and supplemented; old images are removed first (the last 2 remain); The project's memory and index are limited by the context share. The retelling is visible and resets in the Chat Actions panel.
- **Agent Recovery (Phase 99):** one round repeat if the model fell to withdrawal; stopping after 3 argument errors of one tool or 3 identical calls in a row; a tooltip with tool parameters; The model is not allowed to pretend that a failed call worked. Buttons “Continue” for an interrupted answer and “Repeat” for an error.
- **Checkpoints (phase 100):** a point for each response that changed files; diff by files; rollback a step or one file after confirmation.
- **Model pipeline (phase 101):** plan → code → verification by another model → verification by the compiler, with unloading of the previous model; the steps are visible in the answer.
- **Model Arena (phase 102):** two models in turn for one request; measured values ​​only (first token, current/s, context, memory from `/api/ps`); votes and statistics.
- **Knowledge Base (phase 103):** uploading project files or folders, local Ollama embeddings, cosine search; without an embedding model - search using tagged words.
- **Web search (phase 104):** disabled by default; DuckDuckGo, Wikipedia, MDN, Microsoft Learn; https only, timeout and size limit; results are marked as unverified data.
- **Voice (phase 105):** recording only while the microphone button is active, recognition by local whisper.cpp, voice acting with system voices, auto-voicing if desired.
- **Auto-tuning (phase 106):** profiles for hardware, VRAM warnings, unloading models; without promises of zero CPU load.
- **Skill Enhancements (Phase 107):** `nexus-skill` format, version compatibility check, select permissions before installation; unknown permits will not be issued.
- **Library of prompts (phase 108):** built-in and custom templates, categories, import and export, insertion from the input line.
- **Timeline (phase 109):** requests, stages, sources, tool calls and chat file changes.
- **Updates (Phase 110):** Check for GitHub releases (disabled by default), download only with matching SHA-256 (`digest` or `SHA256SUMS.txt`), backup before download, run installer with confirmation.
- New pages “Knowledge Base”, “Arena”, “Prompts”; "Options" menu in the input line; “Chat Actions” panel (timeline, file changes, context).
### Changed
- Sidebar scrolls on low screens; “Diagnostics” and “Settings” are pinned at the bottom.
- Notifications are lowered below the chat title so as not to cover the buttons in it.
### Fixed
- **Partial saving of settings reset the remaining fields to default values** (zod 4 substituted `.default()` inside `.optional()`). Now only the passed fields change; there is a regression test.
### Tests
- Server: 194 passed (`npm test -w server`), 6 missed (real Ollama). New `v08.mock.test.ts` (15 tests in phases 98–110), `cu-chat.mock.test.ts`.
- Web: 5 passed. TypeScript server and interface without errors; Vite collects.
- Headless Chrome vs mock-Ollama: knowledge base, prompts, arena, auto-tuning, updates, pipeline, sources, timeline, diff and checkpoint rollback, Computer Use in chat, composer at 5 resolutions. There are no errors in the console.
- **Not tested:** Windows 11, real models and embeddings, RTX 3060 and 4050, whisper.cpp, Windows voices, real web search and GitHub Releases.

## 0.7.0-beta — 2026-12-17
### Added
- **New composer (phases 88–96).** Right panel removed; mode, model, reasoning, tools, model settings and context ring are now in the input line. Pop-up menus can be closed by clicking past and Esc. Chat diagnostics opens with a sliding panel (Ctrl+]).
- **Model menu:** search, parameters, quantization, size, capabilities, whether it is loaded, assessment “in VRAM / close to / partially CPU” according to the measured nvidia-smi or according to the hardware preset.
- **Reasoning Menu:** Off / Low / Medium / High / Ultra High / Maximum. If the model can only turn reasoning on and off, that's how it's written.
- **Model settings in the pop-up window:** temperature, top-p, top-k, context, response length, repeat penalty, “auto”, custom presets, reset.
- **Selecting a working folder and repository in the input line:** chat folder or project; For each project, the GitHub repository, branch and number of modified files are visible. There is also “Open folder...”, “Clone from GitHub” and “In the editor”.
- **Review mode** and a description of the rights of each mode (reading, editing files, documents, commands, git).
- **Context ring:** occupied tokens from last response Ollama counters, speed, time to first token, GPU/CPU placement.
- **Check code (phase 70):** “Check code” button next to the answer. Only syntax checking by the compiler (MSVC `cl /Zs`, g++/clang `-fsyntax-only`, node, python, tsc, bash, dxc), without launch. DirectX calls are checked against Windows SDK headers; Each finding is labeled “confirmed” or “hypothesis.”
- **Selecting a model by task (phase 71):** your own model for chat, code, plan, review, images and verification; you can unload other models when switching.
- **Project Index (Phase 72):** symbols, include/import and callbacks, full-text search, all local in SQLite, only inside the project folder. Side tab in "Projects".
- **Local memory (phase 73):** facts, preferences and chat retellings (button 🧠 in the chat header), global or for the project; are inserted into the request as background, not as instructions. Memory page.
- **Global search and bookmarks (phase 74):** Ctrl+K searches by messages, chats, projects, symbols and memory; bookmark messages.
- **Checking model capabilities (phase 69):** three real queries (red picture, think:true, tool call); the result is stored until the model is changed.
- **GitHub Tasks (Phase 77):** list, view with comments, create after confirmation.
- **Computer Use (phase 78):** pause and continue, action limit and time limit.
- **Model folder (phase 82):** path, occupied space, free space; change via explicit `setx OLLAMA_MODELS` after confirmation (Windows only, models are not transferred).
- **Database backups (phase 84):** automatically once every N hours and manually (`VACUUM INTO`), store the last N, restore the next time you start, saving the current database.
- **Network (phase 85):** switches for GitHub and model downloads; When turned off, requests are not sent.
- **Design:** color sets Kovrelon / Graphite / Midnight / Aurora / Paper and interface scale 75–200% for 2K and 4K.
- **Application (phase 86):** splash screen when starting the server, tray icon (open, stop Computer Use, logs, exit), optionally minimized to tray; When minimized, the running Computer Use session stops.
### Changed
- The installer is assembled with its own NSIS script (`desktop/installer/nexus.nsi`, `desktop/scripts/installer.mjs`) without Wine: installation for the current user, folder selection, shortcuts, removal via “Applications”.
- Notifications have been moved to the upper right corner: previously they covered the Stop button.
- `BUILD_DESKTOP_APP.cmd` also checks build tools (typescript, vite), and not just fastify.
### Fixed
- **Build on Windows crashed** in `web/src/pages/ComingSoon.tsx` (TS2345): this is a file from 0.1-alpha, left after unpacking the new version over the old folder. Before assembly, `scripts/clean-stale.mjs` transfers such files to `data/stale-backup/`. Only files from the list `scripts/removed-files.txt` are transferred; your own files are not affected.
- Temperature 0.35 was saved as 0.3 during fast input (request race).
- List of private repositories for logging in via GitHub App and a hint if the application is not installed on the account.
### Tests
- Server: 174 passed, 0 failed (`npm test -w server`). New: `verify.real.test.ts`, `intel.mock.test.ts`, `backup-network.mock.test.ts`, `probes.mock.test.ts`, Computer Use pause.
- Web: 5 passed. TypeScript server and interface without errors; Vite collects.
- Headless Chrome vs mock-Ollama: composer (model selection, reasoning, temperature, mode, attachment, stop, context ring, diagnostic panel) at 1024x640, 1280x720, 1920x1080, 2560x1440 and 3840x2160 without horizontal scrolling and cropped buttons; settings, color set and scale, backup, Ctrl+K, project index, checking model capabilities. There are no errors in the console.
- Electron on Linux under Xvfb: the splash screen is shown and closed after opening the window.
- **Not tested on Windows or real models.**

## 0.6.0-beta — 2026-12-17
### Added
- Common set of tools for all models (`server/src/toolkit/registry.ts`): files, search, project overview, PDF/DOCX/XLSX/CSV documents, ZIP, commands (only in projects), git; checking zod arguments, risk classes, diff before editing, file version history.
- Cycle of chat tools: native `tools` Ollama, text call adapter, confirmations (Off / Ask / Auto), step limit, cancel, step and file cards (Open, Preview, Download, Save As, Show in Explorer, All in ZIP).
- Checking the reliability of tools for each model using a file on disk.
- Auto-detection of new models (30 s poll and when returning to the window).
- Sandbox preview with console, screen sizes and dev server.
- Projects: creation from a template, terminal, file history, comparison with rollback by block, linking chat to a project.
- “Skills” page, your skills; Importing a skill file does not grant it permissions.
- Electron application for Windows (portable and installer), icon, version information.
- Computer Use: Server Policy, Windows Assistant (UI Automation, PrintWindow, SendInput), Page, Emergency Stop.
- Login via GitHub with the device code in the interface, accounts, repositories, cloning.
- Documentation: TOOLS, COMPUTER_USE, DESKTOP, GITHUB_AUTH, SKILLS.
### Changed
- PLAN and BUILD modes are available.
- Moved component CSS classes to `@layer components`: width and padding utilities are now actually applied.
- `/api/health` reports `app: "kovrelon-studio"` (using it, the application finds an already running server).
### Fixed
- React effects that returned Promise from `scrollTo` (new Chrome) broke the page when unmounted.
- CSP `frame-ancestors` with IPv6 address.
### Tests
- Server: 151 passed, 6 missed (no real Ollama). New: `chat-tools.mock.test.ts` (12), `cu.mock.test.ts` (6).
- Headless Chrome vs mock-Ollama: game creation, preview, ZIP, terminal, skills, Computer Use with mock helper, GitHub; 1366x768, 1920x1080, 2560x1440.
- Electron on Linux (Xvfb): launch, bridge, soft stop, connect to an already running server.
- **Not tested on Windows or real models.**

## 0.5.0-beta — 2026-12-17
### Added
- Media space: video upload up to 8 GB, ffprobe, player or frame viewer, MP4 preview for MKV/AVI, frame-by-frame step, clips, WAV, thumbnails, waveform, frame comparison; queue of background tasks with cancellation and pause.
- Analysis of frames by the vision model (5 modes, scenes, “gameplay”), whisper.cpp transcription with editor and SRT/VTT/TXT export.
- Documents: PDF, DOCX, text and code, OCR (tesseract), viewing with search, BM25 fragments in prompts marked “data, not instructions.”
- Projects: working folder sandbox, tree, search, Monaco editor with tabs and diff.
- Agent: native tool calling, ASK / PLAN / CODE / BUILD / AGENT / BYPASS modes, risk classes, confirmations with diff, limits, pause/stop, checkpoints and rollback, project memory (notes).
- Git: status, diff, stage, commit, branches, history; GitHub: token via DPAPI or AES-GCM, push and draft PR with confirmation only.
- Reasoning layers (5), metadata compatibility layer `/api/show`, real-time reasoning block, application response verification for Ultra High and Maximum.
- Hardware presets and context selection with KV cache evaluation; export, import and reset.
- Performance Lab: on-demand nvidia-smi monitoring, auto-detection of presets, model benchmarks, analysis and comparison of frametime logs.
### Changed
- Validation errors in all routes return 400.
- Real integration tests are skipped if the mock responds to the Ollama address.
- KaTeX 0.19.1 (fix advisory GHSA-238p-pmpm-9mq7).
### Tests
- Server 127 passed, 6 missed (no real Ollama); web 5/5. The list of mock and real tests is in docs/TESTING.md.

## 0.1.0-alpha — 2026-12-17
### Added
- Native Ollama client: `/api/version`, `tags`, `ps`, `show`, `chat`, `generate`, `pull`, `delete`, `embed`; NDJSON streaming, cancellation, error classification, endpoint testing without side effects.
- Model feature discovery (from Ollama, heuristics or manually) and query compatibility layer.
- Chat: history in SQLite, folders, pinning, search, rename, archive, delete, edit, regenerate, stop, export to MD and JSON, Markdown, KaTeX and code highlighting, modes, system prompts, presets, context indicator, speed metrics.
- Images: drag-and-drop, paste from clipboard, convert in browser, view with zoom, crop areas, comparison, vision check.
- Model manager: downloading with progress and cancellation, loading and unloading, deleting with confirmation, overriding capabilities.
- Diagnostics, settings, RU/UK/EN, dark and light theme, accent color, command palette, low consumption mode.
- Protection: loopback, Host, Origin, CSRF, CSP, secure Markdown, download verification, cutting secrets from logs.
- Windows scripts: INSTALL, START, STOP (correct stop by token), UPDATE (with database backup).
- 49 mock server tests, 5 web tests, 6 real integration tests (run on a PC with Ollama).
