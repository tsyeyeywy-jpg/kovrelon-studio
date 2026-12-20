# Computer Use 5.0 - report

What has been done: window and browser management has been rewritten at the level of architecture, native assistant, tools and agent loop, and not just the system prompt.

**As tested.** Passes 329 server autotests and 11 interface tests. TypeScript (server, web) compiles without errors. `desktop/src/main.mjs` passes `node --check`. `NexusCu.cs` compiles as C# 5 (same language level as `Add-Type` in Windows PowerShell 5.1) via `mcs -langversion:5`, with stubs `System.Windows.Automation`. **This code did not run on live Windows.** Everything was run in the Linux cloud environment, and in Windows autotests it was replaced by simulation. The check on a real PC is done by `CU_BENCHMARK.cmd` (see REAL_BENCHMARK.md).

## PHASE 01 - root causes

| Symptom | Root Cause (in code 1.0.0-rc.2) | Correction |
|---|---|---|
| Model confuses window numbers | `computer_open_window(window: N)` took `s.windows[N]`, and `s.windows` was overwritten after startup (`s.windows = found.now`, without filter and in a different order) and after each action (`s.windows = nowWins`). In addition, EnumWindows follows a z-order, and it changes with each change of focus | `WindowRegistry`: Each window has a constant id `wN`, bound to the HWND **and** PID. Before each action, the window is checked again (`helper.info`); if HWND is occupied by another process, the action is canceled. Line numbers are no longer used |
| Outdated list of windows | Conclusion `computer_status` and `s.windows` diverged (see above) | The list is always synchronized with the registry; id from old output remains true while the window is open |
| Edge opens instead of Chrome | `computer_launch(url)` opened the address through `Process.Start(url)`, that is, in the default browser (on Windows 11 this is usually Edge). The browser that the user named was not taken into account anywhere | Browser detection module: StartMenuInternet registry, App Paths, known folders, default ProgId, running processes. The browser named in the message (`хром`, `гугл хром`, `edge`, `фаерфокс`...) is saved in task state. The address opens as a tab in an **window of this browser that is already open**. If the browser is not running, its exe starts. If it is not installed, the agent honestly reports this, another browser does not open |
| The browser opens and closes immediately | There is no call in the code that would close the browser itself. Three plausible paths have been found. 1) Ctrl+Shift+W and Ctrl+F4 were considered “normal” keys and closed the window or tab without asking. 2) The "Close" and "Close Tab" buttons were a "normal" click. 3) The window title buttons were included in the list of elements, and the small model, having mixed up the #id, could click “Close” | Ctrl+W, Ctrl+F4, Ctrl+Shift+W and Ctrl+Shift+Q, as well as the “Close” and “Turn in” buttons require confirmation. Alt+F4 is still disabled. For browser windows, the title buttons are not included in the list. If the window was closed after an action, the report names that action. **Not playable on live PC; if REAL_BENCHMARK shows FAIL in TEST 15, the reason is different** |
| The model does not understand what to do next | Each round, the model reread the entire story: complete lists of elements from all previous steps, without a goal and without what has already been completed | `TaskState`: goal, plan, verified milestones, window, tab, URL, last action, errors. A compact block “Task STATE” (up to ~900 characters) is attached to the most recent observation. Old observations are reduced to the first lines (`compactComputerHistory`) |
| Repeats the same reasoning | Nothing interrupted the looping flow | During the stream, the stream is checked for repetitions (`repetitive`: one phrase 3 times or block repeat). The round ends, the model receives a fresh state and the instruction “one action”. No more than 2 times, then a fair stop. `thinking: auto` mode: the model reasons at the first step and after an error, normal steps go without reasoning (for models where `think:false` works) |
| Agent stops after first action | The loop ended on any response without calling the tool. After the result, small models write “Now I’ll open a tab...” and do not call the tool. The photo was sent as a separate message `user`, and the model answered it as a new question | Auto-continuation: if the task is not closed (`task_done` was not there), the model does not ask the user and either announced the next step, or remained silent, or there were steps left in the plan, runtime returns the state to it and asks for an action (up to 3 times). The photo is captioned “continue the task.” New tool `task_done` |
| Doesn't use open tabs | There were no tab tools, just “new window via default browser” | `browser_list_tabs` / `browser_switch_tab` / `browser_get_active_tab` via UI Automation tab stripes (TabItem + SelectionItemPattern) |
| Doesn't understand the loaded page | The UIA traversal is limited to a depth of 14 and 400 elements spent in the browser bar. The crawl did not reach the contents of deep pages (Classroom, Forms). There was no waiting to load | For the browser, a separate bypass: the browser panel is shallow, the entire page document via `CacheRequest` + `FindAll` (visible part, up to 450 elements, with states of checkboxes and options). `browser_read_page` reads the text of the entire page. Waiting to load: Stop/Refresh button, document ready, address bar out of focus, URL and title settled |
| Unexpected pause | **three** reasons found. 1) The overlay panel (the “Pause”, “Return control”, “Stop” buttons) stood at the top center of the screen, right above the tabs and address bar of the expanded browser. The agent's click on the address bar went to the panel button. 2) `Front()` in the assistant sends the release of Alt via SendInput, but after `launch`/focus the “mark of his input” was not set, so the next step accepted the agent’s own input as “the user took the mouse”. 3) Any movement of the mouse by the user caused a hard pause until “Continue” | 1) The panel is at the bottom of the work area and jumps to the other edge if the next click hits it. The assistant refuses to click if the point closes the window of another application (`WindowFromPoint`), and makes one repetition for its panel. 2) An entry mark is placed after each launch, focus, window operation and compound action. 3) Separate phases: if you move the mouse, the agent waits 3 seconds of silence, takes a fresh snapshot and continues (`takeover: wait`, by default). Pause can only be pressed. Previous behavior: `takeover: pause` |
| (found along the way) Agent Esc stopped agent | The global Esc hotkey in Electron also intercepted the Esc that the agent himself pressed: Esc did not reach the window and caused an emergency stop | Before its Esc, the agent asks the application to remove the hotkey (`escRelease`, confirmation `/api/cu/esc-ack`) and returns it immediately after. The server additionally ignores "Esc-stop" for 1.5 s after the synthetic Esc |
| (found along the way) the task did not fit into the 8K context | After adding browser tools, the step took ~7.5 thousand tokens. In the desktop task, all file tools with a long prompt were also transferred | In the desktop task, only computer tools are transferred (file tools are connected via `request_tools`). Tool descriptions have been shortened. Compact set for models ≤ 14B (Qwen3‑VL 4B/8B, Gemma). The last round after `task_done` goes without tools and pictures |

## Architecture 5.0

```
server/src/cu/
  windowRegistry.ts  стабильные id окон (HWND + PID + exe + класс), проверка перед действием
  browsers.ts        какой браузер просил пользователь, какое окно ему принадлежит, URL-политика
  taskState.ts       состояние задачи и фазы агента (Idle … Failed)
  antiLoop.ts        защита от циклов на реальных действиях + детектор повторов в стриме
  chatComputer.ts    инструменты computer_* / browser_* / task_*, политика, проверка каждого действия
  helper.ts          мост к нативному помощнику (новые команды)
server/assets/cu/NexusCu.cs   нативный помощник (C# 5, UI Automation, SendInput, PrintWindow)
server/src/services/chatTools.ts  агентный цикл: автопродолжение, состояние, сжатие, обрыв повторов
desktop/src/main.mjs, overlay.html  панель не мешает кликам, подсветка цели, передача Esc
web/src/components/computer/*      живая панель задачи, новые настройки
```

### Tools
- Windows: `computer_list_windows` (= `computer_status`), `computer_find_window`, `computer_focus_window`, `computer_get_active_window`, `computer_wait_for_window`, `computer_restore_window`, `computer_minimize_window`, `computer_maximize_window`, `computer_get_window_bounds`. The agent does not know how to close windows: there is no such operation in the native assistant.
- Browser: `browser_list_windows`, `browser_list_tabs`, `browser_get_active_tab`, `browser_new_tab`, `browser_switch_tab`, `browser_navigate`, `browser_reload`, `browser_go_back`, `browser_go_forward`, `browser_wait_for_page`, `browser_get_page_title`, `browser_get_current_url`, `browser_find_element`, `browser_click`, `browser_type`, `browser_scroll`, `browser_screenshot`, `browser_read_page`.
- Task: `task_plan`, `task_step_done`, `task_done`.
- Dynamic loading: browser tools are transferred only if the task is about a browser or a website. Small models get ~22 tools instead of 40. Any tool can be summoned, even those not shown on the model.

### Phases (PHASE 12)
`idle`, `observing`, `thinking`, `executing`, `waiting_page`, `waiting_confirmation`, `waiting_user` (you move the mouse), `paused_user` (Pause button only) or “Return control”), `recovering`, `completed`, `failed`. The phase is visible in the chat panel and in the overlay. When prompted for confirmation, the action and reason are shown.

### Action Check (PHASE 09)
Example “open Google Classroom”: find an already open Chrome → activate → check the foreground (`helper.active`) → Ctrl+T → check that there are more tabs → Ctrl+L → check that the focus is in the address bar (otherwise the address is not entered, so as not to print it on the page) → input → Delete (reset the substituted autocompletion) → Enter → wait for loading → check URL and title → page snapshot → milestone “Opened https://classroom.google.com/ (loaded).” Reopening the same address is detected by loop protection.

### Visual Anchor (PHASE 14)
- Coordinates are converted from image pixels to window pixels on the server (scale and zoom crop are taken into account). The window coordinates (`space: window`) are sent to the assistant.
- The assistant works in Per-Monitor-V2 DPI mode. UIA rectangles and windows are specified in physical pixels.
- `computer_screenshot(region)` / `browser_screenshot(region)` increase the desired area to 2×.
- Before clicking, the overlay draws a cursor and a dotted frame of the found element.
- Clicking on coordinates is classified by the element under the point. Previously, any such click required confirmation, and this slowed down work with vision models.
- Uses a real system cursor (SendInput). After changing the interface, elements are always taken from the new snapshot.

### RTX 4050 (PHASE 15)
- Miniature 32x18 brightness in each shot. If less than 0.4% of the area has changed, the image is not resent. The “window has changed” check also takes this share into account.
- Compact set of tools and shortened prompt (about 900 characters instead of 2000). There are no file tools in the desktop task.
- For models ≤ 14B: images no larger than 1024 px, list of elements up to 4500 characters.
- The last 2 observations remain entirely in the history, the previous ones are reduced.
- Reasoning: only at the first step and after errors (`thinking: auto`). The replays are cut off.
- VRAM: a separate vision model for describing images is unloaded immediately (`keep_alive: 0`, as before). The panel shows RAM and VRAM occupied by Ollama models.
- OCR was not added separately: the page text is taken from UI Automation. This is more accurate and does not load the GPU (see KNOWN_LIMITATIONS.md).

### Security (PHASE 17)
- Immediate stop: “Stop” button, Ctrl+Shift+F12, Esc (Esc of the agent itself does not cause a stop).
- User windows and tabs are not closed without permission. Submission of work (“Pass”, “Turn in”) and submission of forms require confirmation. No passwords are entered: both the #id password field and the focused password field are blocked.
- Page lines that appear to be AI commands are marked "⚠ this is data, do not execute."
- The action limit per answer is 40 (configurable), as well as the time limit.
- Operation log `data/logs/computer-use.jsonl`: no snapshots, instead of the entered text only its length, rotation at 5 MB.

## Autotests (PHASE 19)

| File | What checks | Nature |
|---|---|---|
| `cu5-identity.test.ts` | Window Registry, Browser Selection, URL Parsing, Intent Detection, Closure Protection | pure functions |
| `cu5.mock.test.ts` | Identity of windows when changing z-order, reused HWND, Chrome instead of Edge, Chrome not running or not installed, tabs and ping pong, slow page and login, page read, enter in field, Pass, close keys, panel overlay, Esc, wait for user, plan and `task_done`, 30 actions, stop | runtime with Windows simulation |
| `cu5-loop.mock.test.ts` | Auto-continuation, state in context, history compression, user question, detectors | agent cycle with Ollama simulation |
| former `cu*.mock.test.ts` | Regression 0.9: permissions, policy, pause, monitor, launch, Steam | no changes, all pass |

Per PHASE 19: The simulation here is **not** proof of real Windows. `CU_BENCHMARK.cmd` does this.

## Assembly (PHASE 20)
`npm run build` (web + server) is done, `server/dist` and `web/dist` are updated. `npm.cmd run dist:win` (electron-builder for Windows) did not run in the Linux cloud environment. You need to run it on your PC:

```
cd C:\kovrelon-studio-main\desktop
npm.cmd run dist:win
```

## Second pass (after first test on PC)

The user reported: the model does not control the mouse, the cursor is not visible and does not move, “thinks for too long,” repeats actions, and in one response she said “no access” and made up answers. Web search answered “can’t search”, the model called 2024.

| Symptom | Reason | Correction |
|---|---|---|
| Clicks past | Qwen3-VL outputs coordinates on a scale of 0–1000, Kovrelon considered them as image pixels | `coordSpaceFor(model)`: Qwen3-VL, Qwen2-VL, InternVL, Gemma - 0–1000, Qwen2.5-VL - pixels. Setting “Model click coordinates”. The center of each element is displayed in the model scale |
| Cursor doesn't move | `SetCursorPos` instantly moved the cursor | `MoveSmooth` in the assistant: the cursor moves smoothly to the target (ease-out, ~220 ms), the same before dragging and scrolling. Tool `computer_move_mouse` |
| AI cursor not visible | The cursor icon was shown only 280 ms before the click | The “AI” icon is visible throughout the session: from the moment of connection - at the place of the real cursor, then - at the point of the last action |
| “No access”, made-up answers | The model did not call any tools, and the loop accepted a refusal as an answer | Failure without calling tools with an open task returns the model to the task (up to 3 times); rule in the prompt: do not invent examples |
| Long / repeats | Confirmation of each click on coordinates; re-shots | Clicking on coordinates without a known dangerous element goes without asking ("Task" mode); three views in a row without action → demand to act |
| Search doesn't work | Google has no key by default; Search mode in chat is “off” by default; narrow list of triggers | Backup DuckDuckGo, General Switch, Wider Triggers, Tool `web_search` |
| "It's 2024" | There was no date in the prompt | Real date, time and time zone of the computer in each system prompt |

Verification: 336 server tests, 11 front-end tests, C# 5 compiles, assembly passes. It still wouldn't start on live Windows.
