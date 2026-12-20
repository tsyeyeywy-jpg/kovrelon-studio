# Kovrelon Studio 1.0.0-rc.3 · 20.12.2026

## Check result

- `npm run typecheck` passed for the server and web client. `npm test` ran 457 server tests in 49 files and 20 client tests in 8 files.
- `npm run test:integration` performed 8 checks in 3 files from local Ollama. In a separate run during packaging, one test stopped at checking the RAM before calling the model. After completing the packaging, all 8 passed without changing the limits.
- Real Ollama tested on getting version, list of models and capabilities, memory allocation, response flow, cancel, passing test image, reading project file and calling tool on isolated desktop. Models `qwen3:4b` and `qwen3-vl:8b`. The vision check determines whether a response to the image has been received. It does not evaluate the accuracy of screen navigation.
- `node scripts/check-studio-ui.mjs --packaged --observe` passed in Chrome with a temporary SQLite database and a server included in Windows. Checked date, template selection, no horizontal overflow at 940×700, and completion of Windows windows reading. At a size of 1390 × 860, the chat and Computer Use screens were viewed. A separate check confirmed the success of `computer_get_active_window`. Observation is carried out by the system tool along a direct route.
- `node scripts/check-local-search.mjs` received three results via SearXNG and Bing, read two pages and extracted four fragments. One page returned HTTP 404. With the first server unavailable, free-search-mcp returned five results. The numbers refer to a specific request and the moment of verification.
- `.\BUILD_STUDIO.ps1 -Reliability` built Rust, web client, server, Electron x64 and NSIS. The `desktop/release-reliability/KovrelonStudio-Setup.exe` installer takes up 182,053,382 bytes. SHA-256 `668B9F40C1F5A702489DE809850AAC6B94E5C9B33CBA4F8EBC9E68BBA8AE6C93`. There is no signature. The installer did not start. Verified files from `win-unpacked` via local server and Chrome.

## Scenarios TK

| Script | What's checked | Stand and border check |
| --- | --- | --- |
| A | The local date corresponds to the system date, the response does not require generation | Real browser, system clock, separate check for no model call |
| B | Checking URL, reading page and rejecting old date passed with test browser | **Partially.** In the present Chrome, through Google's browser adapter, redirected the request to `/sorry/index`. No actual response was received. The check was not bypassed |
| C | Fix bad JSON, reject ambiguous commands, one valid call | Model Scenario Responses and Test Desktop |
| D | Rejection of old date, discrepancies and numbers without confirmation, transition through midnight | Fixed pages and times |
| E | Backup search when the first server is unavailable | Real local search services. HTTP emulation for Tavily, authorization header and request limit checked |
| F | Repeating the same call stops with `NO_PROGRESS`, changes are checked after actions | Retry Limit Tests and Windows Simulation |
| G | Cancel during scheduling in interface, status `CANCELLED`, stop generation | Chrome and Ollama, separate unverification tests. At the time of the manual stop, the actions had not yet begun |
| H | Block prohibited actions, input protection and edit confirmation | Server Policy, Test Fields and Temporary Files |
| I | Handling Native Tools Failure and Testing Features | The failure is reproduced by the scenario model. Profile and image transfer verified with Ollama |
| J | Read erroneous file, diff, wait for confirmation, write and `node --check src/check.js` | **Partially.** The tools and files are real, the editing progress is specified by the test. The real model separately read the control word through `read_file`. Complete DIY repair and assembly of the project is not confirmed by the model |

## Restart from project root

```powershell
npm run typecheck
npm test
$env:NEXUS_TEST_MODEL = 'qwen3:4b'
$env:NEXUS_TEST_VISION_MODEL = 'qwen3-vl:8b'
npm run test:integration
node scripts/check-local-search.mjs
.\BUILD_STUDIO.ps1 -Reliability
node scripts/check-studio-ui.mjs --packaged --observe
```

The browser script requires Google Chrome, the available module `playwright-core` and local Ollama with models. When installing the module separately, you can specify the directory `node_modules` through `NODE_PATH`. The test server uses localhost and port 39871, overridden via `NEXUS_TEST_PORT`. Without `--observe` the test leaves templates as drafts. The `--observe` flag enables reading of real windows without writing their names to the output. Without `--packaged`, the usual `server/dist` and `web/dist` are loaded after `npm run build`.

The new checks are in `server/test/unit/reliability.test.ts`, `agent.mock.test.ts`, `cu5-loop.mock.test.ts`, `web/test/computerSession.test.tsx`, `web/test/localWeb.test.tsx` and `scripts/check-studio-ui.mjs`. The remaining reports below relate to previous builds.

---

# Kovrelon Studio 1.0.0-rc.2 - check 12/18/2026

## Check on local Ollama

Temporary scripts were run from a temporary working folder. `results.jsonl` records the results of individual runs with parameters, events and reports. The stand used a assembled server from `server/dist`, a separate SQLite database and port 33327. Ollama ran on 11434. The worker application profile was used only to test two responses to 3210.

| Team | Result |
|---|---|
| `node live.mjs` | The first episode reproduced a false refusal. After correction, nine responses were received and one expected rejection for large text. |
| `node live.mjs history continue` | Re-checking the story and merging the continuation after revision. |
| `node smoke-app.mjs` | Two replies to 3210, both with status `complete`, then `archived true`. |
| `node overflow.mjs overflow` | A response was received, but the overflow error could not be reproduced. |
| `ollama ps`, `nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits` | Control of placement and free VRAM. Free RAM was measured via `os.freemem()`. |

## Measurements

December 18, 2026, Windows 11, Ryzen 7 5700X, 32 GiB RAM, RTX 3060 12 GiB, Ollama 0.40.24, `gemma4:26b` Q4_K_M, ID `001e5dafc3c7`. Real generation via HTTP API Kovrelon. The context was set through the chat parameters. Time to first token (TTFT) and speed are taken from the inspector. The total time is measured from the generation request until the thread is closed. The minimums of free memory were obtained by sampling at the beginning, every 1.5 s and at the end. Short-term peaks between readings are possible.

### Before correction

One response at 2048 in 28,494 ms, then 9 scheduler failures before sending the request to the model. The first failure when trying 4096 after 177 ms - “The gemma4:26b model does not fit into the memory of this computer even with context 2048: Not enough RAM: ≈17.3 GB will be used on the CPU, 5.4 GB free (3.0 GB spare).” This is a local estimation error. There is no record of a runner falling for such a failure.

### After fixing memory accounting

Each request returned `pong`. The context from `/api/ps` matched the requested one. Parameters `think=false`, `temperature=0`, `num_predict=24`. Each response has 357 input tokens and only 2 output tokens, so these short responses are poorly suited for comparing long-running generation rates.

| Query and fact | num_gpu | Total, ms | TTFT, ms | current/s | Free VRAM, MiB | Free RAM, MiB | SIZE from ollama ps |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 2048 | 15 | 29014 | 26622 | 11,8 | 1601 | 6508 | 993 MB |
| 4096 | 14 | 28846 | 28406 | 12,9 | 1602 | 6088 | 961 MB |
| 8192 | 14 | 28848 | 28444 | 12,1 | 1976 | 5945 | 998 MB |
| 16384 | 13 | 29805 | 29364 | 11,9 | 2066 | 5583 | 1.0 GB |

For all four runs, `ollama ps` showed `100% GPU` at about 1 GB for a model of about 18 GB. These figures do not reflect the full placement of the scales. `num_gpu` - number of requested layers. The exact shares of CPU/GPU memory are not determined from these data. The result 16384 confirms the ability to work with the current load. Conditions for other sessions may vary.

### Additional live scenarios

- “Hello” in auto mode gave 4096, `num_gpu=14`, `tools.count=0`, TTFT 28,393 ms, 21.3 current/s.
- A story of 99 synthetic messages and a question. The compression worked, the answer is “VEGA”. The code has been repeated throughout history. Rechecking with the available history tool took 61,548 ms, 4096, `num_gpu=15`. The search call itself is not confirmed here.
- Auto-continue at `num_predict=16`. At first, at the border of the parts it turned out to be “1415”. After correction, three continuations in 4099 ms produced numbers 1–24 with spaces without gaps, repeats, or splices.
- A message of 75,000 characters at 2048 was rejected before generation in 236 ms with `request_too_large`. Estimated 23,064 text tokens and 339 instruction tokens. The original request is not truncated.
- Created a PDF of 105 pages. Found code `RIVER-729` from page 93 in 4824 ms at 4096.
- File tools at 8192 created `hello.txt` and `bye.txt` in the test chat folder in 36,041 ms. The contents were read from disk and matched `hello` and `bye`. There are 14 tool definitions in the query. The call to `request_tools` is not fixed in this scenario.
- After launching the updated application on 3210, the control chat at 4096 and `num_gpu=15` received `pong` in 30,649 ms (5361 MiB free before request) and `ok` in 887 ms (6714 MiB). TTFT 28,263 and 582 ms respectively. In both cases, the actual context is 4096. The diagnostic chat has been moved to the archive.
- Checking a long history with 9040 characters in the old answer at 4096 and the auto-compression threshold of 95% in the test database. While the estimate has 3032 tokens, Ollama's response only has 370 input tokens. Received `pong`, only `ok` in the log. This test does not prove that the old answer was completely included in the model. There was no recovery from the error in this launch.

## Mock tests and recovery verification

`node recovery-test.mjs simulated_crash` caused one synthetic error `runner_crash` before the first token in the test client on 33327. The replay was indeed performed on the local Gemma. Journal in chronological order - `runner_crash (4096, 15) → recovery (4096, 11) → recovered (4096, 11) → ok (4096, 11)`. Reply `pong` in 32,140 ms, TTFT 29,809 ms, 11.6 current/s. Free memory minimums are 1581 MiB VRAM and 4686 MiB RAM. The context remained 4096. There was no real crash in CUDA. The working client on 3210 was not replaced.

### Autotests and assembly

Commands executed in `D:\nexus-ai-studio-main`. Autotests use mock Ollama, separate tests work with real files and SQLite. The first full test with full memory yielded 16 errors in five sets. The next run with the added history test revealed two more machine-dependent cases in `multi-analysis`. The test application for mock models now has a reproducible amount of memory. Scheduler tests with RAM shortage and incomplete Ollama report are stored separately.

| Team | Result |
|---|---|
| `npm.cmd install` | The installation is complete. Two audit findings in development dependencies. `npm.cmd audit --omit=dev` showed 0. |
| `npx.cmd tsc -p server/tsconfig.json --noEmit` | Code 0, no diagnostics. |
| `npx.cmd tsc -p web/tsconfig.json --noEmit` | Code 0, no diagnostics. |
| `npm.cmd exec -w server -- vitest run test/unit/context-engine.mock.test.ts` | `22 passed (22)`, including searching for a unique code in the compressed history. |
| `npm.cmd test` | Server `295 passed (295)`, 33 sets. Client `11 passed (11)`, 5 sets. |
| `npm.cmd run build` | Code 0, Vite `built in 2.98s`, server `tsc -p tsconfig.json`. Vite warning about Monaco being over 900kb in size. |
| `npm.cmd start --prefix desktop` | `kovrelon-studio-desktop@1.0.0-rc.2 start`, Kovrelon Studio window, port 3210. |
| `Invoke-RestMethod http://127.0.0.1:3210/api/health` | `{"ok":true,"app":"kovrelon-studio","version":"1.0.0-rc.2","activeStreams":0}` |

## What has not yet been confirmed

- Real CUDA emergency exit, switching between two installed models, parallel generation and 30-minute monitoring of RAM consumption of processes.
- End-to-end sending of all parts via a button in the window. There are unit tests for the integrity of text and emoji pairs in UTF-16.
- Work of all agent and Computer Use modes on a real desktop with a model.
- Portable EXE and installer are deferred by user decision. GitHub has not changed.
