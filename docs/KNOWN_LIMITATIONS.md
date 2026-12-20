# Known limitations - 1.0.0-rc.2

Test results on Windows are given in [reports/TEST_REPORT.md](reports/TEST_REPORT.md). Memory assessment remains approximate. The size and GPU share from ollama ps for gemma4:26b is unreliable in this configuration. The actual CUDA crash after the fix was not reproducible.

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
