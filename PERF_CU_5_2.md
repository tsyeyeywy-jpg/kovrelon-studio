# Kovrelon Studio 5.2 · measurements Computer Use

December 18, 2026 Windows 11 Build 26300 Ryzen 5 7535HS RTX 4050 Laptop 6GB Chrome Ollama

**Open classroom.google.com in Chrome.** The sum of the time of ten calls decreased from 4014 to 2873 ms, by 28.4%. This is one paired run with real Chrome, without model generation. It characterizes the operation of tools on this PC. Loading the model, manual confirmation, preparing the stand and launching the application are not included here.

## Ten steps

| No. | Challenge | Before, ms | After, ms | Difference, ms |
|---:|---|---:|---:|---:|
| 1 | computer_status | 24 | 41 | +17 |
| 2 | computer_focus_window | 858 | 699 | -159 |
| 3 | browser_list_tabs | 68 | 84 | +16 |
| 4 | browser_new_tab | 633 | 486 | -147 |
| 5 | browser_get_active_tab | 72 | 124 | +52 |
| 6 | browser_navigate | 1833 | 1049 | -784 |
| 7 | browser_get_current_url | 102 | 126 | +24 |
| 8 | browser_get_page_title | 77 | 104 | +27 |
| 9 | browser_read_page | 91 | 112 | +21 |
| 10 | computer_screenshot | 256 | 48 | -208 |
| | **Total** | **4014** | **2873** | **-1141** |

Before optimization, timers were added. For a comparable run, first fixed the activation of a Chrome window that Windows was hiding. In both runs, the script allows images. The readiness of the document and the current Classroom address were checked. At step 10, after reading, only UIA remained. Reading the address and title, as well as some checks on the tab, took longer. Browser cache, network, and contents of open windows were not recorded.

## Time inside calls

Amounts in ten steps. The lines are partially nested within each other. Validation time includes snapshot, and page wait includes browser state requests. A dash indicates the absence of a separate measurement.

| Stage | Before, ms | After, ms |
|---|---:|---:|
| List of windows | 166 | 261 |
| Window Operations | 359 | 267 |
| Browser Status | 623 | 1422 |
| Enter | 38 | 36 |
| Page Waiting | 1387 | 360 |
| Whole shot | 1040 | 600 |
| UI Automation inside a snapshot | 827 | 500 |
| PrintWindow | 58 | 39 |
| Coding | 134 | 44 |
| Page text | 69 | 80 |
| Post-action check | — | 88 |

In a production application, timing events are written to logs/computer-use.jsonl in the data directory. The active task panel shows the time by steps and by rounds of the model. There is no generation in the Classroom scenario, so TTFT and model speed were not measured for it.

## Regular chat

Local qwen3-vl:8b, query “What is 2 + 2? Answer with one number.", num_ctx 4096, num_predict 64, temperature 0, think=false. The server/src/tools/chatPerf.ts script checked the selection of tool groups and called the Ollama client directly. TTFT counts up to the first fragment of the answer or reasoning. The first request of each set involved loading the model. In the other three queries, the median was taken.

| Metric | Before | After |
|---|---:|---:|
| First TTFT, ms | 10855 | 12549 |
| Load time in the first request, ms | 10218 | 11780 |
| Median warm TTFT, ms | 106 | 126 |
| Median warm request rate, current/s | 10.4 | 17.7 |
| Correct answers out of 4 | 0 | 4 |
| Symbols of reasoning in the first query | 167 | 0 |
| Tools | 0 | 0 |

TTFT has grown. Before the change, the first fragment related to the reasoning, and the answer did not have time to appear for 64 tokens. In this version of Ollama with the qwen3-vl-thinking renderer, think=false alone was not enough. Prefilling the completed reasoning block at the client level allowed us to get an answer in all four queries. This observation applies to the installed model and version of Ollama.

## Greetings via the assembled server

For each message, a new chat is used in the test directory, context 4096. The time to the first token is measured by the server. Total time includes preparing the request and generating the response. For short greetings, the text may be buffered before being scanned.

| Model | Enter | TTFT, ms | Until the end, ms | Tool Calls | Reasoning Symbols |
|---|---|---:|---:|---:|---:|
| qwen3-vl:8b | ku | 11921 | 12596 | 0 | 0 |
| qwen3-vl:8b | hi | 420 | 932 | 0 | 0 |
| gemma3:4b | ku | 7765 | 8216 | 0 | 0 |
| gemma3:4b | hi | 78 | 601 | 0 | 0 |

Re-validated on December 19, 2026 via local API. For “ku” and “hello” the server returned from Qwen “Hello! How can I help?”, from Gemma “Hello to you too!” For a bare greeting, the filter can replace a refusal, a monosyllabic echo, or a continuation on an unrelated topic. In initial responses, Qwen spontaneously discussed studying. The first requests for each model included loading. In one of the intermediate runs, the scheduler did not start Qwen due to lack of free memory. The check is repeated after freeing the memory.

There is no comparable measurement before the changes for greetings. qwen3-vl:4b is not installed. qwen3:4b without VL was not used instead. Gemma 12B has not been measured.

## Local Qwen and desktop simulation, December 19

The assembled server, Ollama and qwen3-vl:8b executed the request “Open classroom.google.com in Chrome.” Used context 4096, temperature 0 and FakeDesktop test adapter with synthetic windows without an image. Chrome is only allowed in the test instance settings. No real mouse or sites were used in this series.

- Before simplification, the first round of the model took 28,599 ms. After simulating the opening, the next round required 3669 tokens with a budget of 3300. The task ended without a result.
- After reducing the list of tools, the first replay revealed incomplete markup of the Ollama call. Instead of an action, the chat received JSON with one closing tag. After fixing the parser, the step passed, but the long summary stretched the total time to 13,396 ms.
- In the last request with a short summary, the total time until the end of the response was **4873 ms**. The model has been loaded. One browser_navigate is called. There were two tabs, including the original one. After one of the successful runs, ollama ps showed a return from Forever to a regular timer. The model's response "No login required" does not prove access to the real account.

| Stage | Time, ms | TTFT, ms | Tokens/s |
|---|---:|---:|---:|
| Model, choice of action | 2311 | 639 | 14.9 |
| Simulated transition including 258ms wait | 264 | — | — |
| Model, summary | 1365 | 303 | 15.1 |

The difference between the total duration and the sum of the steps includes data preparation and response processing by the server. The speedup of the actual Chrome with the model cannot be deduced from these runs. The ten-step scenario above was measured separately.

## Validation boundaries

- In new Windows Assistant processes after the last cache edit, probe took 1079 ms when first compiling the DLL and 323 ms when running again. Reading the state of an already open Chrome confirmed the active tab ID, address, and document readiness. There was no tab switching in this test.
- A full run with the mouse is completed until the last changes to browser bar caching, tab checking, interface and extension. The time 2873 ms refers to the measured variant. Ten steps are not re-measured for the final installer.
- Tests check 256 token limit, same num_ctx and num_gpu, keep_alive return, DLL hash, thumbnail timeout limit and tab protection. The number of actual model reloads in the offline task and prefix cache gain were not measured.
- The extension was tested with an imitation of Chrome and a local connection server. The extension is not installed. Panel view on top of windows, scrolling during a long response, and physical hotkeys have not been manually checked in the new build.

## Source code review December 19

npm test passed completely. The server ran 365 tests in 42 files. For the web interface, 14 tests were completed in 6 files. npm.cmd run build completed successfully. The contents of the 258 files in the unpacked application were verified against the Electron source files, assistant resources, and the results of the server and web interface build. There are no differences. Source maps were not compared.

Windows was built in a separate project folder desktop/release-5.2.1. To keep the previous version, npm.cmd run dist:win redirected the output directory for the time being. For packaging we used installed Electron 45.8.1, portable compression level 2 and zlib compression in the installer. There is no digital signature. The number 5.2 denotes Computer Use changes. The application version in the metadata is saved from the project, 1.0.0-rc.2.
