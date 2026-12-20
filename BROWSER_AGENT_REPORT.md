# Browser Agent 2.0 - report

## How the agent works with the browser

The agent controls **your regular open browser**, not a separate copy with a clean profile. A separate browser for each task is not launched. Cookies, passwords and tokens are not read or copied.

Only permitted mechanisms are used:

1. **Windows UI Automation** - what screen readers use. Through it, the tab strip (TabItem, selected tab), the address bar (Edit + ValuePattern), the “Stop/Refresh” button as a sign of loading and the page accessibility tree (Document: links, buttons, fields, checkboxes, options, headings, text) are read.
2. **Real keyboard and mouse** (SendInput) - Ctrl+T, Ctrl+L, Ctrl+Tab, Ctrl+Shift+Tab, Alt+Left/Right, F5, Enter, Escape. Clicks go with a real cursor to the center of the element.
3. **Window snapshot** (PrintWindow) for vision models, password fields are painted over.

### Why no DevTools Protocol (CDP)
As of Chrome 136, `--remote-debugging-port` and `--remote-debugging-pipe` no longer work for the default Chrome data directory. They must be combined with `--user-data-dir`, which points to a separate directory. This is protection against theft of cookies ([Chrome for Developers](https://developer.chrome.com/blog/remote-debugging-port)). This means that CDP cannot be connected to your real profile (where you are logged into Classroom), and a separate profile contradicts the task of “working with an already open browser.” Therefore, the basis is UI Automation. A Chrome extension with DOM access is a possible next step (see KNOWN_LIMITATIONS.md).

## Browser detection (PHASE 04)
`NexusCu.cs → Browsers()`: Chrome, Edge, Firefox, Brave, Opera, Vivaldi. Sources: `HKCU/HKLM\SOFTWARE\Clients\StartMenuInternet\*\shell\open\command`, App Paths, known installation folders, https handler ProgId (default browser), and running processes. The main window differs from pop-ups and DevTools by class (`Chrome_WidgetWin_1`, `MozillaWindowClass`).

Rule: if the user named a browser, only that one is used.
- Chrome is open - work is carried out in its window (even if Edge is in the foreground and is by default).
- Chrome is not running - `chrome.exe` starts along the found path (with an address, if needed).
- Chrome is not installed - honest message. Edge won't open without your permission.

## Sequences

| Action | What does runtime do | What is checked |
|---|---|---|
| `browser_new_tab(url)` | window focus → Ctrl+T → (address) | There are more tabs or the address bar is empty and in focus |
| `browser_navigate(url)` | Ctrl+L → **checking focus in the address bar** → enter → Delete → Enter → wait | URL and title, loading, redirect to login |
| `browser_switch_tab(index/title)` | SelectionItemPattern.Select(), if it doesn’t work, click on the tab | the desired tab is selected |
| `browser_wait_for_page` | poll every 0.4 s: no “Stop”, the document is ready, the address is not edited, the URL and title are set | phase `waiting_page` (not pause) |
| `browser_read_page` | page tree via CacheRequest, in document order | lines similar to AI orders are marked with ⚠ |
| `browser_find_element(text)` | search by visible text and role | only existing #id, elements are not created |
| `browser_click(element/text/x,y)` | real mouse click, the point is not blocked by someone else's window | before and after shot, proportion of changed area |
| `browser_type(field, text)` | click in the field → Ctrl+A → enter (→ Enter if `submit`) | password field is disabled, Enter is confirmed |

If the login page opens (accounts.google.com, etc.), the agent writes “LOGIN NEEDED” and transfers control to you. He doesn't enter the password.

## Sites from PHASE 13
Classroom, Docs, GitHub, YouTube do not require separate code. These are ordinary pages: the agent opens the address, waits for it to load, reads the page, finds elements and clicks on them. Complex editors that draw text on canvas (part of Google Docs) send less text to UI Automation. For them, the picture and vision remain (see KNOWN_LIMITATIONS.md).

## Classroom and tests - honestly
The agent can open Classroom, find the course and assignment, read the questions, and fill out the fields you've enabled. The Turn in, Submit and Turn in buttons always require your confirmation and this cannot be disabled from the model's response. The agent does not have to solve real tests for you: practice on practice tests, and take the final papers yourself.

## What's checked
- Runtime logic: `cu5.mock.test.ts` (imitation of Windows and Chrome) - all scenarios from the table.
- On real Chrome - **not yet**. Run `CU_BENCHMARK.cmd`, the result will be written to REAL_BENCHMARK.md.
