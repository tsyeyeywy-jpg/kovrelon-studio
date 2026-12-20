# Kovrelon Studio - a single technical specification

Combination of three technical specifications: “Context Engine & Memory Optimization”, “Where we left off / what to fix next” and “Advanced Agent Platform 1.0”. The repetitions are merged, the order is from critical to development. Status as of 12/18/2026 (source version `1.0.0-rc.2`) - by code, not by feeling: **ready** = there is code and autotests; **partially** = the basis is there, the terms of reference are missing; **no** = not started. Tests for RTX 3060 and Ollama are described in TEST_REPORT.md in the same folder.

Working folder: `D:\nexus-ai-studio-main` (the folder on the disk has not been renamed). Hardware: RTX 3060 12 GB, Ryzen 7 5700X, 32 GB RAM, Windows 11, Ollama 0.40.24, `gemma4:26b` (25.2B, Q4_K_M, ≈18 GB, card context 262144). Second machine: RTX 4050 6 GB.

## General rules (from all three TORs)

- Do not rewrite from scratch, do not delete work functions, chats, settings, models and `data\`.
- Do not hide errors, do not replace a correction with a notification, do not use MOCK in production mode.
- Do not invent the results of tests, clicks, searches, builds. Do not write “passed” if it did not start.
- Do not silently reduce the context, do not silently cut off the user's request.
- Do not force Flash Attention and other unstable CUDA parameters to be enabled; Do not transfer the model to CPU permanently without consent.
- Do not disable TypeScript and security checks, do not set `@ts-ignore`.
- Do not scrape Google, do not bypass the captcha, do not fall silently on DuckDuckGo.
- Do not submit Classroom assignments, do not ask for extra OAuth scope.
- Do not send local files and private data to the cloud without permission; keys - through TokenStore, not in chat and not in logs.
- Do not run electron-builder while the application window is holding build files.

## 0. Release and launch (from the technical specifications “where we left off”)

| Item | Status |
|---|---|
| Server and window version | **ready to run from source**. On Windows, the Kovrelon Studio window is open. The startup log and /api/health show version 1.0.0-rc.2. |
| Building Portable EXE and installer (`BUILD_DESKTOP_APP.cmd`) | **no**: previously EBUSY/EPERM crashed on `default_app.asar`. Didn't run in this passage. |
| Renaming to Kovrelon Studio | **partially**: sources, interface, packages, appId, EXE names, .cmd, icon (letter K). Transferring data from `%APPDATA%\Nexus AI Studio` - by copying at the first start. On Windows, the log confirmed the profile was copied. The GitHub repository has not been renamed. |

## 1. Context Engine (TOR “Context Engine”, phases 1–9; “Platform” phases 04, 16, 20)

| Item | Status |
|---|---|
| Reasons `prompt is longer than the context length`, conflict 8192/2048, `0xc0000409`, `shared object initialization failed` | **done (analysis)**: see `CONTEXT_ENGINE_REPORT.md`. |
| Dimensions 2048…131072 + Auto + any entered | **done**: `server/src/context/planner.ts`, inspector in `web/src/components/composer/ContextRing.tsx`. |
| Accounting for weights, free VRAM/RAM, KV cache (with SWA), architecture, KV quantization, system instructions, history, tools, files, web, response reserve and reasoning | **ready (evaluation)**: calibration based on real `prompt_eval_count` (`context/tokens.ts`). |
| No hard 2048 due to "weight > VRAM" | **ready**: instead of the ceiling - `num_gpu` (part of the layers in RAM, VRAM reserve). The old `contextCeiling` remained only with the engine turned off. |
| History compression, auto-compression when full (default 80%) | **done**: `services/context.ts` + threshold in `chat.ts`. |
| Remove duplicates, reduce large tool results between rounds | **done**: `context/compact.ts`, called in the tool loop. |
| Selective file upload | **was**: BM25 document fragments (`docs/retrieve.ts`). |
| Search history and restore information based on model request | **partially**. Implemented recall_history with BM25 on the hidden part of the current chat. There is a mock test. There is no vector search. |
| Full correspondence in the database | **was**: summary does not delete messages. |
| Do not truncate the current request; if it doesn’t fit, offer parts/another model | **done**: error `request_too_large` with numbers. Added a "Split into parts" button for posting in a separate thread. End-to-end button validation in Electron is still needed. |
| Auto-continuation of response interrupted at token limit | **done**: up to 3 times (setup), in normal response and in tool loop. |
| GPU offload / CPU+GPU hybrid / VRAM reserve / unloading other models / batch | **ready (code)**: `num_gpu`, `num_batch`, unload when there is a shortage. |
| KV q8/q4, Flash Attention | **partial**: only taken into account in the configuration assessment (these are Ollama server variables, the application does not change them). No measurements were taken. |
| Parallel queries, system memory consumption in tests | **partially**. Free RAM was measured in successive runs. |
| Crash recovery: reason → save → check Ollama → release → safer → limited repeat → continue; without repeating external actions | **done (code + mock tests)**: `context/engine.ts` (`recoveryStep`, `release`), log `context/journal.ts`. The live CUDA crash was not reproduced. |
| Context Inspector: requested/actual/used/remaining, breakdown, KV, VRAM/RAM, tok/s, TTFT, CPU/GPU, indicator and warning | **done**: the ring is next to the “Send” button. |
| Profiles Eco / Fast / Balanced / Deep Reasoning / Long Context / Auto, separately for each model | **ready**. |
| Real tests with gemma4:26b (short/long, 100 messages, large files, 2048/4096/8192/16384, CUDA crash, VRAM low, long session; before/after measurements) | **partially**. Measurements of four contexts, history, PDF and tools in TEST_REPORT.md. The crash was simulated only in the test client. |

## 2. Tools and agent (TOR “Context Engine” phase 5; “Platform” phases 02, 03, 21)

| Item | Status |
|---|---|
| Do not transfer all tools; selection by request (chat, code, web, Computer Use, files, GitHub, images, voice, memory, skills) | **partially**: in the “Chat” mode - groups of files according to the request text, `request_tools` for connecting during a task; Computer Use - only upon request (was). Web/memory/skills are still on their switches. |
| Cycle Analyze → Plan → Execute → Observe → Verify → Correct → Complete, time/action/resource limits, renewal | **partially**: tool loop with step limits and loop protection, plan/code/review/verify pipeline, checkpoints. There is no resuming an interrupted task. |
| Model compatibility layer, adapter for models without tool calling | **was**: `ollama/capabilities.ts`, `toolkit/textcalls.ts`. |
| Self-verification (compilation, sources, screen after action, file verification, calculations) | **partially**: `verify/`, checking quotes, snapshot of window after action. |

## 3. Computer Use and overlay (“where we left off” p. 3; “Platform” phases 05–06)

**The code exists**, not verified live: a regular question without a panel; “open Steam” with a real window; click on the Classroom link in Chrome with an arrow at the click point; Stop and “return control” immediately stop SendInput; global hotkey. None: OCR, multiple monitors with DPI - check, drag/double/right click - check for presence in `NexusCu.cs`.

## 4. Web research (“Platform” phase 07)

**Was**: Google CSE / SerpApi / Brave / SearXNG, Deep Research, citations, citation checking. Live keys were not called.

## 5. Skills (“Platform” phases 08–09)

**Partially**: built-in skills and custom ones (`services/skills.ts`, “Skills” page). No: versions, automatic skill tests, Markdown import/export, most of the 18 new skills (Game Developer, DirectX 12 Expert, Windows Troubleshooter, Data Analyst, Personal Assistant, Performance Engineer, Browser Agent, Media Studio, Code Reviewer, Automation Builder, System Monitor, Project Manager - check what is available).

## 6. Multi-agents (“Platform” phase 10) - **no** (there is only a plan/code/review pipeline with one/several models sequentially).

## 7. Cloud providers (“Platform” phase 11; “where we left off” p. 5) - **was**: OpenAI Responses, Anthropic Messages, Gemini, OpenAI-compatible; 7 mock tests. Live keys were not checked. Do not replace a failed local request with a cloud, do not invent prices.

## 8. Voice (“Platform” phase 12) - **partially**: whisper.cpp, Windows voiceover, panel, wake-up word “Kovrelon”. The microphone was not tested live. No output device selection - check.

## 9. Project workspace (“Platform” phase 13) - **was**: Monaco, tree, terminal, Git diff, indexing, HTML preview, rollback. Check editor tabs and project search.

## 10. Long-term memory 2.0 (“Platform” phase 14) - **partial**: global/project. None: user/chat memory/technical knowledge/task history, semantic search, deduplication.

## 11. Model manager (“Platform” phase 15) - **partially**: loading, deleting, benchmarks, context recommendations. No: GGUF import, model comparison.

## 12. UI/UX, themes, Task Center, security, Plugin SDK/MCP, autotests, optimization, release documents (“Platform” phases 17–25)

- Themes: light/dark + presets available, **OLED no**.
- Task Center with pause/resume: **no** (there is a queue of background tasks `services/jobs.ts`).
- Security: folder isolation, path traversal, confirmations, Electron context isolation - **was**; report `SECURITY_REPORT.md` **no**.
- Plugin SDK / MCP: **no**.
- Tests: 292 unit/mock (server) + 9 (web) pass; e2e Electron and tests on live Ollama - **no**.
- Release documents: `CHANGELOG.md`, `docs/KNOWN_LIMITATIONS.md`, `docs/reports/CONTEXT_ENGINE_REPORT.md` available; `ARCHITECTURE.md`, `SKILLS_DOCUMENTATION.md`, `SECURITY_REPORT.md`, `PERFORMANCE_REPORT.md`, `TEST_REPORT.md`, `RELEASE_NOTES_V1.0.md` - **no**.

## Checks before delivery (from all technical specifications)

```
cd D:\nexus-ai-studio-main
npx tsc -p server/tsconfig.json --noEmit
npx tsc -p web/tsconfig.json --noEmit
npm test
npm run build
.\STOP_KOVRELON.cmd
npm start --prefix desktop
BUILD_DESKTOP_APP.cmd     (only when the application window is closed)
```
