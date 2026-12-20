# Known limitations - Computer Use 5.0

## Not tested on live Windows
- New helper code (`NexusCu.cs`: browser detection, tabs, address bar, page read, dot overlap check, zoom crop, change thumbnail) compiled as C# 5 only with UI Automation stubs on Linux. Runtime errors (for example, a specific version of Chrome has a different accessibility tree) will show `CU_BENCHMARK.cmd`.
- `npm.cmd run dist:win` (electron-builder) did not start.

## Browser
- The DOM of the page is not directly readable: the CDP to the regular Chrome profile is not available from version 136 (this is a Chrome security measure), and there is no extension for Kovrelon yet. All understanding of the page goes through UI Automation and snapshot. On pages that draw text on canvas (part of Google Docs, some games and graphics), there is less text: only the vision model helps there.
- The loading sign is taken from the name of the “Stop/Update” button (English, Russian, Ukrainian, German, French, Spanish names) and from the readiness of the document. In other localizations, the “document is ready” and “URL/header are settled” checks remain.
- If the address bar does not receive focus (unusual theme or kiosk mode), the address is not entered. The agent reports this rather than printing the address onto the page.
- Firefox: tabs and address are read through UI Automation, but there are no tests on it. Opera, Brave and Vivaldi are designed like Chromium and should behave like Chrome, but have not been tested either.
- Chrome Profiles: Uses an already open window. The agent does not select the required profile window: activate the desired window or name it by title.

## Model
- Small models (4B) still make the wrong element selection. 5.0 reduces harm: check after each action, loop protection, auto-continue, compact set of tools. It cannot make the 4B model as accurate as cloud agents.
- Auto-continue works up to 3 times per answer and only when the model has announced the next step, has not written anything or there are steps left in the plan. If the model simply responds with text, the task ends there: write “continue.”
- `thinking: auto` disables reasoning after the first step only for models where Ollama honestly supports `think: false`.
- OCR was not added as a separate engine: the text is taken from UI Automation (more precisely, without load on the GPU), the pictures are read by the vision model.

## Pause and user input
- `takeover: wait` mode (default): if you move the mouse, the agent waits 3 seconds of silence and continues with a fresh snapshot. To stop the agent, press Stop, Esc, or Ctrl+Shift+F12 rather than just moving the mouse. Previous behavior - `takeover: pause` in settings.

# Known limitations - 1.0.0-rc.2

The test results on Windows are shown in TEST_REPORT.md. Memory assessment remains approximate. The size and GPU share from ollama ps for gemma4:26b is unreliable in this configuration. The actual CUDA crash after the fix was not reproducible.

## Computer Use

- Customization and Computer Use skill make the tools accessible. By themselves, they do not open the panel, enable the overlay, or launch Windows Assistant.
- A desktop session begins when the message text is recognized as a request to control the computer and the model has called a window tool or action (`computer_open_window`, `computer_launch`, `computer_click`, enter, keys, scroll, drag, wait, window or monitor snapshot). `computer_status` and `computer_apps` show the list, but do not open the session.
- Recognition of a request - by wording (open, run, click, Steam, Classroom, notepad, window, screen and similar phrases). Unusual wording may not connect the instruments. The question “how to open...” does not start the session. A short “continue” only continues the chat where the window has already been resolved or the action has already taken place.
- Regular chat, code, research and document generation tools do not receive `computer_*`.
- In this pass **not tested on live desktop**: click on Google Classroom, Steam window appears, EXE installer. Chrome click and Steam search were tested with a fake Windows Assistant. Gemma contexts 2048 to 16384 are tested on local Ollama.

## What this candidate deliberately did not include

- Graphics Capture rewrite, new Google endpoints, scraping, wake word product, Unreal indexing, complete interface redesign, installer build.
- `electron-builder` did not start: previously the build crashed from EBUSY/EPERM to `default_app.asar`.
- A restart is required to pick up the new server/dist. Version 1.0.0-rc.2 is confirmed on 3210.
- The directory `desktop/bundle` was not rebuilt. desktop/package.json is 1.0.0-rc.2; the packaged copy inside the bundle was not updated due to this.
