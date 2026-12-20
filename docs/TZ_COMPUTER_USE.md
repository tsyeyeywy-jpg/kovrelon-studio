# Technical specification: Computer Use 2.0

The document describes how Computer Use is organized in the repository now, what has been changed in this iteration and what cannot be considered done yet. This is not a report of completed acceptance tests.

## 1. Purpose

Computer Use is a local assistant inside Kovrelon Studio. It looks at Windows windows that the user has explicitly allowed, and performs mouse and keyboard actions only in those windows. The model does not give itself rights: permissions, stopping and refusing dangerous actions live in the server and in the Windows Assistant.

The behavior guide is the usual desktop assistants (observation, confirmation, stop, frame around the work area). The interface remains the graphite-purple Kovrelon interface, without copying someone else's design.

## 2. What already happened before this iteration

Checked using sources, not release descriptions.

| Part | Where | Fact |
|---|---|---|
| Windows Assistant | `server/assets/cu/NexusCu.cs` | Compiles Windows PowerShell 5.1 (`Add-Type`) for response time and exits with it. The rights are ordinary, without enhancement. |
| List of windows | same file | `EnumWindows`, visible top windows, without tool-window and cloaked. |
| Window shot | `PrintWindow` + `PW_RENDERFULLCONTENT` | One window is captured per handle, not the entire desktop. Protected windows (display affinity) are not removed. |
| Interface tree | UI Automation | Role, name, rectangle, enabled, Invoke / Toggle / Selection / Value / Scroll templates. Passwords are painted over and cannot be read. |
| Mouse | `SetCursorPos` + `SendInput` | Left and right click, double click. If an element has Invoke, Toggle or Selection, the click goes through them, and not on pixels. |
| Keyboard | `SendInput` | Text via `KEYEVENTF_UNICODE` (no layout needed: Cyrillic and Latin are used as symbols). Shortcuts are virtual keys. |
| Scroll | ScrollPattern or wheel | Inside the allowed window. |
| Launch | Start menu, `steam://`, `https`, `ms-settings:` | Launch success is not announced until a new window appears (up to ~8 s). |
| Politics | `server/src/cu/policy.ts` | Observation/help/task. Passwords, system shortcuts (Win, Alt+Tab, Ctrl+Alt+Del, Alt+F4) and protected windows are prohibited regardless of the model text. |
| Chat loop | `server/src/cu/chatComputer.ts` | Snapshot → action → new snapshot → comparison of elements and pictures. Repetition of the same unsuccessful action is limited. |
| Stop | Electron `globalShortcut` | Ctrl+Shift+F12 while Computer Use is enabled. Esc - only while the agent is active. Buttons “Stop”, “Pause”, “Return control” in the chat panel. |
| Model without vision | description of the image using a separate vision model | Unloads immediately (`keep_alive: 0`). If it is not there, only the list of elements is left for the model. |

What was not in the code: dragging, screen frame, automatic pause at the user's hand, checking that the element's rectangle is still inside the window, window coordinates for the overlay.

Windows Graphics Capture is not used. Capture - `PrintWindow`. This is a deliberate choice: it captures a specific window and does not require separate consent for the entire monitor. Limitation: `PrintWindow` draws some windows (protected games, parts of GPU compositing) blank or black.

## 3. Assistant contract

The helper accepts one JSON string per command and responds with one JSON string. He himself refuses:

- act if the enabled window could not be brought forward;
- click and print on an element whose current rectangle is empty or has gone beyond the window boundaries (the snapshot is out of date);
- enter text in the password field;
- remove window from display affinity;
- launch anything other than a shortcut from the Start menu, http(s), `steam://rungameid/<id>` and `ms-settings:`.

Teams: `windows`, `apps`, `launch`, `screens`, `screen`, `pointer`, `alive`, `snapshot`, `act`.

`pointer` returns the cursor position and label of `GetLastInputInfo`. The server compares it with the label after its last input. If the label is newer, the response is paused “you are in control.” The action queue does not execute until the user clicks Continue or Next. This does not depend on the model.

`act` type `drag` moves the cursor from beginning to end in several steps `SetCursorPos` with the left button held down. Both points must lie inside the window after bringing the window to the front. In Task mode, the drag is considered significant and asks for confirmation. In "Observation" it is prohibited. In “Help” it is confirmed, like any other action.

The coordinates of the click on the image are recalculated from image pixels to screen pixels, taking into account the image scale and `GetWindowRect`. Before this, the assistant process requests per-monitor DPI v2 (`SetProcessDpiAwarenessContext(-4)`), and if the call is unavailable, `SetProcessDPIAware`. The `screenX`, `screenY` and `dpi` windows are placed in the snapshot.

## 4. Overlay

Only in a built or running Electron application. There is no overlay in the browser: the page cannot draw on top of other people's windows.

So far in chat `running === true`:

- a transparent window-frame along the rectangle of the allowed window, `setIgnoreMouseEvents`, does not take focus;
- a narrow panel with a signature of the current action and the “Pause” / “Next”, “Me”, “Stop” buttons;
- the panel is placed above the window, and if there is no space there, under it, inside the working area of the monitor;
- the physical pixels of the window are divided by `dpi/96`, because Electron sets the position in DIP;
- both windows are called `Kovrelon Computer Use` and are removed from the list of assistant windows so that the agent does not click on his frame;
- when the response ends, both windows are hidden. There is no hidden session: without a response in progress, the assistant also stops.

The frame color is taken from the settings accent (blue by default). This is not a separate topic “like another assistant.”

The panel buttons go to the main Electron process, which goes to a local API with the same title as the rest of the application. The overlay page does not get permission to read files or run programs.

## 5. Modes

| Mode | Observation | Actions |
|---|---|---|
| Off | no | no |
| Observation | allowed windows and, with separate consent, monitor | none, including launch and drag |
| Help | yes | every action is confirmed in chat |
| Problem | yes | regular clicks, typing, and scrolling happen all at once; launch not from the list, enter into the shell, Enter, delete, drag and drop and coordinate click without an element - with confirmation |

The list of pre-allowed processes is specified in the settings. The remaining windows are asked in the chat. Dialogues of the same process are available without a new question. Someone else's new window - no.

## 6. Models

- There are `tools` and `vision`: snapshots and structured calls.
- Yes `vision`, no `tools`: the call is written with the text `<tool_call>{…}</tool_call>` and is accepted only if the name is in the list of tools. Ordinary prose (“I will click”) is not considered an action.
- No `vision`: the text of the elements goes into the model. If a separate vision model is specified in the settings, it describes the image and is immediately uploaded.
- Capabilities are read from `/api/show`. If the model doesn’t tell them, Kovrelon writes them instead of substituting vision.

## 7. Performance

Snapshots only during response, JPEG and long side limitation (even less in low memory mode). The same image is not put into context again. The assistant does not spin when idle. There is no continuous capture of the entire screen.

There are no “zero CPU” and “any context” promises. On the RTX 3060 12 GB and RTX 4050 6 GB, two large models cannot be supported at the same time: the vision description is a separate request and unloaded.

## 8. Security

- The server listens only to localhost. The overlay does not open the network to the outside.
- UAC, promotion prompt windows, and policies denying `Add-Type` are not bypassed. If the helper fails to compile, Computer Use reports the reason.
- Passwords cannot be read or entered.
- Text on screen, including pages and dialogs, is marked as data for the model.
- Stop (Esc, Ctrl+Shift+F12, “Stop”, closing the window to the tray) tears up the answer and kills the assistant. Actions already queued are not completed.

## 9. Acceptance

The scenarios below are the criteria. They **didn't run** on the live desktop in this session, so none are marked as completed.

| | Script | What should be visible |
|---|---|---|
| A | Open Steam via search or shortcut | New Steam process window, not just a model phrase |
| B | Notepad, given phrase | Text in the Edit element after the new snapshot |
| C | Calculator, 256×32 | On screen 8192 |
| D | Explorer, allowed folder | The title or path of the window is the same as the folder |
| E | Allowed application settings section | After the transition, the snapshot shows this section |
| F | Stop during a task | After clicking there are no new `SendInput` |
| G | Window on another monitor | The frame and click go to the window, not to the old coordinates |
| H | Zoom 100%, 125%, 150% | The frame coincides with the window, the click hits the element |
| I | The program is not installed or access is revoked | Agent stops and does not report success |

Automatically checks policies (including no dragging in watch mode) on the fake assistant. This does not replace lines A-I.

## 10. What is deliberately not included in this iteration

- Capture via Windows Graphics Capture.
- Separate OCR engine. The text is taken from UI Automation; if it is not there, a snapshot remains for the vision model.
- Drawing a circle exactly at the click point. Now the target is visible by the window frame and the action card in the chat.
- Unlimited control of the entire desktop without application permission.
- Installer signature and running scenarios A–I. They must be performed by a person on Windows with Ollama and Computer Use enabled.
