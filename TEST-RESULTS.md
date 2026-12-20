The latest web search results and Agent Runtime are at the end of the file. A summary of the previous build is left for comparison.

# Computer User 6.0 · Reviewed on December 19, 2026

Environment - Windows x64, PowerShell, Node 26.15, Vitest 5.1.2, local Ollama. All total numbers refer to executed commands. The original copy and the results before corrections are recorded separately.

| Check | Passed | Errors | Comment |
| --- | ---: | ---: | --- |
| Original `npm.cmd test` | 336 | 40 | The server failed with an error, web tests did not start |
| Final `npm.cmd test`, server | 400 | 0 | 46 files |
| Final `npm.cmd test`, interface | 13 | 0 | 6 files |
| `npm.cmd run test:integration` | 7 | 0 | 2 files, real Ollama, no gaps |
| **Result after changes** | **420** | **0** | Initial and intermediate runs are not included in the amount |

`npm.cmd run typecheck` and `node --check desktop/src/main.mjs` completed successfully. Reassembly of `.\BUILD_STUDIO.ps1 -ComputerUser6` passed with code 0. Cargo release with lock file, Vite and TypeScript assembly, package preparation, Electron Builder and NSIS completed. Installation over the working profile was not tested.

## Required scripts

The numbers correspond to the tests in `server/test/unit/cu6.test.ts`. All of the above checks passed.

| No. | Checked | Environment and criterion |
| ---: | --- | --- |
| 1 | Google in the default browser | FakeDesktop with default Chrome, verified address |
| 2 | Google → YouTube | Same work tab, new confirmed address |
| 3 | Notepad and Unicode | Existing test window, destination and input text, new value in UIA |
| 4 | Switching windows | Two FakeDesktop windows, active HWND checked after switching |
| 5 | Page Scroll | Direction, quantity and smooth flag, no visible change gives NO_CHANGE |
| 6 | Drag and drop | Coordinates sent to assistant, attempt outside the window rejected |
| 7 | Deprecated element | The old id is blocked until entered, search again and click on the new id |
| 8 | Endless planning | Repeated reasoning stopped after three queries, output hidden |
| 9 | Repeat errors | Equivalent Arguments, Transitions, Diagnostic Restore and Stop |
| 10 | Startup timeout | Missing test window timed out twice, agent updated state and opened another target |
| 11 | Local MCP | Real child process SDK stdio, echo, schemas and access revocation |
| 12 | Trusted plugin | Installing, enabling, calling line-editor and deleting in a temporary folder |
| 13 | Code | Real file in temporary folder, search, diff, ban without confirmation, apply patch |
| 14 | Cancel | Stopping while waiting, CANCELLED state and no further input |
| 15 | DPI and two displays | Second screen geometry with negative X, 200% and zoomed out modeled |

Additionally, the HTTP transport SDK was checked for loopback with Bearer and token hiding, restart, rejection of an unsafe address, checksum substitution, plugin rollback, detection of three-state loops, invalid arguments and browser redirection. In `agent.mock.test.ts`, a confirmed edit without checks ended in an error, as provided by the Coding Agent mode.

## End-to-end checks and real components

- `cu5-loop.mock.test.ts` brings up the real application server. Sending `/desktop Открой YouTube` via messages and HTTP/SSE generation yielded one `computer_launch`, verified address, and `COMPLETED` without any additional request to the model. In this scenario, Ollama and Windows are replaced with test components.
- `cu6.real.test.ts` uses a real local model `qwen3:4b`, a native tool call and a real execution loop. The task of opening YouTube URL in Chrome ended after one `browser_navigate`. The window and tabs are provided by FakeDesktop. The initial limit of 256 tokens resulted in running out of replays. For Qwen 3, the acceptable output within the budget has been increased, repeated runs are successful.
- `ollama.real.test.ts` checks version, models, capabilities, streaming output, cancel, list of loaded models and image transfer. Vision tested with `gemma3:4b`.
- Native Windows Assistant compiled and ran. The read-only check returned four windows and one monitor. Input was not sent to user applications.
- The assembled `win-unpacked/Kovrelon Studio.exe` was launched with an isolated portable profile in `data/cu6-ui`. Chat loading, Computer User screen, MCP, catalog and history were checked manually through the automation interface. On exit, the embedded server exited with code 0.
- There was no single physical run from the Electron input field through Ollama and SendInput to actual Chrome and Notepad. Focus confirmation, physical scrolling and dragging on different Windows configurations require a separate stand. The external OAuth server and the installer's digital signature were not verified.

## Repetition

From the project root, after installing the dependencies and preparing Rust, Electron, and NSIS, run the following PowerShell commands. Integration tests require running local Ollama with the specified models.

```powershell
npm.cmd run typecheck
node --check desktop/src/main.mjs
npm.cmd test
$env:NEXUS_TEST_MODEL = "qwen3:4b"
$env:NEXUS_TEST_VISION_MODEL = "gemma3:4b"
npm.cmd run test:integration
.\BUILD_STUDIO.ps1 -ComputerUser6
```

`data/cu6-baseline.log`, `data/cu6-final.log`, `data/cu6-final-int.log`, `data/cu6-check.log` and `data/cu6-release.log` are left in the local working directory. The data folder is not included in Git.

## Agent Runtime · agent-runtime branch

The results of the next iteration are shown separately from the original release of Computer User 6. Repeated runs are not cumulative.

| Check | Passed | Errors |
| --- | ---: | ---: |
| npm.cmd test · server | 427 | 0 |
| npm.cmd test · React | 15 | 0 |
| npm.cmd run test:integration · real Ollama | 8 | 0 |
| Total | 450 | 0 |

- Checked tags qwen3:4b and gemma3:4b. For integrations, NEXUS_TEST_MODEL and NEXUS_TEST_VISION_MODEL were specified. In the new test, the design agent calls read_file exactly once and returns the control word from the temporary file. In the Computer Use test, the model is real, and the desktop is isolated in FakeDesktop.
- The tests use temporary projects, real SQLite, a local MCP server via stdio and scripted model responses. Tested failure, request retry, conflict after lookup, MCP access revoked, response abort, abort, return from stop, and one-time recovery from simulated OOM. Checked read ban .env.test, text search and Git diff in temporary repository.
- Initial startup detected Esc delay. After excluding Esc from the frequency limit, the test passed. Electron scan detected access to private SQLite after cancellation. The server now waits for all active runs to finish before closing the database. The re-opening test checks for CANCELLED status and the creation of a new associated run.
- The interface is tested in jsdom, including selecting a script without automatic start, sending role settings and displaying history. Native NexusCu.cs compiled successfully via Windows PowerShell Add-Type. Automatic clicking and typing on real user windows was not performed in this iteration.
- npm.cmd run typecheck and .\BUILD_STUDIO.ps1 -AgentRuntime passed. The assembly includes Cargo release, Vite, TypeScript, Electron Builder and NSIS. Eight files of the packaged application were checked to match the SHA-256 with the build result. Included are Agent, Server, Windows Assistant, WindowsRuntime and HTML entry point modules.
- Installer desktop/release-agent/KovrelonStudio-Setup.exe, Windows x64, 173.5 MiB. SHA-256 2386746F04F70A021855380266693117E3A38D2AABE0747A5BDB065B9368E619. There is no digital signature. Installation over the work profile was not performed.
- A separate check of the packaged Electron 45.8.1 in Node mode with a test model and memory profile passed. The sequence included waiting for approval, closing the server, reopening SQLite, asking for permission again, reading the file, and checking the result. The graphical interface did not start during this check.
- Additional run with real Qwen3 in Electron exceeded 180 seconds, Qwen2.5 Coder responded without calling. Following these observations, response duration and reasoning flow were limited, NDJSON deprecation was fixed, and the first request of an explicitly named tool was shortened. Intermediate integration runs gave 7/8. The final sequential run with a separate Qwen3 profile passed 8/8 in 124.5 seconds. Reopening a database on a real model in Electron remains untested.

## Local Web Search · December 19, 2026

| Check | Summary |
| --- | --- |
| `npm.cmd run typecheck` | Server and interface have been tested |
| `npm.cmd run build` | Successfully. Vite warned about Monaco bundle size |
| `npm.cmd test` | 439 server and 17 interface tests, all 456 passed |
| `node scripts/check-local-search.mjs` | Live SearXNG, 4 fragments in 5,319 s. Backup MCP returned 5 results |
| Unpacked Electron in Node 24.24.0 mode | The supplied search code read 3 pages, selected 4 fragments, the backup MCP returned 5 results |

Automated tests from `server/test/unit/localWeb.test.ts` use dummy HTTP, MCP and Ollama responses, real SQLite timing and chat routes. The tests check for JSON, duplicates, irrelevant output, markup, blocking, redirects, limits, re-reading, unavailable sources and discarding false links before sending the response to the interface. In `web/test/localWeb.test.tsx` the switch and source card are checked via jsdom.

The first full run revealed a conflict between the token budget field name and the settings export check. The name has been changed to `evidenceBudget`. The export test is left unchanged.

Separately, via HTTP and the chat event stream, the installed `qwen2.5-coder:3b` was checked with real output, page loading and temporary database. In the English question, the first free generation option gave NO_DATA, after introducing the JSON schema, the model referred to two URLs read. The question “What is Ollama and how does it work with local models?” Bing's results originally contained dictionaries. Enabled switching to backup search if there are no matches on the topic. In the first version of the filter, one of the results led to Google Maps and was not read. In the final version, the loader also excludes Google and Bing subdomains.

In the latest Russian run, SearXNG and free-search-mcp together yielded five candidates. Two pages were read, the rest were rejected due to a timeout, certificate mismatch, and DNS error. Extracted 3 fragments in 43.697 s, received a Russian response with links [3] and [5]. No non-existent links found. The test does not evaluate the truth of each phrase. Successful delivery directly from the Google engine has not been confirmed. There were results from Bing, GitHub, DuckDuckGo and Google News. The composition of the delivery and the speed are changing.

The application was not installed manually on a clean Windows. Requirements for uvx and its own SearXNG are given in [instructions](LOCAL-WEB-SEARCH.md).

The installer desktop/release-search/KovrelonStudio-Setup.exe was built without a digital signature. SHA-256 0352DF3FAA9361C2597E95AC0DDB7A4829AE492A5D5CE108AECBDC38EB11E4C3
