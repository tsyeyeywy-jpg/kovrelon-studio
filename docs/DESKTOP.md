# Application for Windows

`Kovrelon Studio.exe` - application window (Electron 45) around the same local Kovrelon server. No browser or manual launch of Node.js is needed: Node is built into the application.

## Files

| File | What is this |
|---|---|
| `KovrelonStudio-Portable.exe` | one program without installation; data next to it in `NexusData\` |
| `KovrelonStudio-Setup.exe` | installer for the current user (without administrator rights): folder `%LOCALAPPDATA%\Programs\Kovrelon Studio` or your own, shortcuts in “Start” and on the desktop (optional), removal through “Applications”. When deleting, the data in `%APPDATA%\Kovrelon Studio` remains, unless you mark its deletion |

## Unsigned file

The files are **not signed** with a developer certificate. When you first start Windows, SmartScreen will show “Windows has protected your PC.” Click “More details” → “Run anyway” if you trust the source. Kovrelon does not disable or bypass SmartScreen.

## How it works

- When launched, the application checks for `http://127.0.0.1:3210/api/health`. If Kovrelon is already running there (for example, running `START_KOVRELON.cmd`), the application connects to it and when closed **leaves it running**.
- Otherwise, it starts its server (port 3210, or free if 3210 is occupied by another program) and when closed, stops it using a stop token; if the server has not completed within 5 seconds, it terminates the process.
- **Ollama does not stop, restart or configure.** Models are not downloaded without your command.
- Data: installed version - `%APPDATA%\Kovrelon Studio\data`, portable - `NexusData\data` next to exe. The folder can be changed (setting `dataDir` in `desktop.json`), valid after restart.
- Logs: `<данные>\logs\desktop.log` and `server.log`.

## Window capabilities

- Own title bar in Kovrelon colors, Windows system buttons on top of it; the size and position of the window are remembered; the second launch opens an already open window.
- Screensaver “Starting local server...” while the server starts; closes when the window is opened.
- Tray icon: open window, stop Computer Use, log folder, exit. “Minimize to tray when closing window” is disabled by default; if enabled, the cross hides the window, and the running Computer Use session stops (the hidden window does not watch the screen).
- F11 - full screen (only when the window is in focus).
- Native dialogs: “Save as...” for files and archives, selecting a folder for projects.
- Windows notifications: response is ready (when the window is not in focus), the model is waiting for confirmation.
- Ctrl+Shift+F12 — emergency stop Computer Use (registered only for the duration of the session).
- Drag and drop files to chat, clipboard, “Show in Explorer”.

## Security

- `contextIsolation`, `sandbox`, without Node.js on the page; navigation is allowed only to the local server; external links (only https and local http) open in the system browser.
- The `window.nexusDesktop` bridge (preload) only allows you to: save a file from the local server (`/api/ws/…/raw|zip` addresses only), select a folder or files, open an external link, notification, window settings, open a data or logs folder. There are no arbitrary commands or file reading.
- All browser permissions except clipboard writing, notifications and full screen are denied.

## Assembly

- On Windows: `BUILD_DESKTOP_APP.cmd` (needs Node.js 22 and internet for npm/GitHub) → `desktop\release\`.
- Manually: `cd desktop && npm ci && npm run dist:win`.
- The icon and version information are written to the exe by the script `desktop/scripts/afterPack.cjs` (resedit), without a signature.
- Installer: `desktop/installer/nexus.nsi`, builds `desktop/scripts/installer.mjs` from the `release/win-unpacked` folder with NSIS 3.0.4.1, which downloads and checksums electron-builder. Works on Linux without Wine.

## What is verified and what is not

- **[Linux, Xvfb, real Electron]** the window opens, the server starts, the bridge is narrow (`require` and `process` are missing on the page), prohibited addresses and settings are rejected, the closure softly stops its server, and the already running server is not touched by Ollama.
- **[Linux, Xvfb]** 0.7: the splash screen is shown with the version and closes after opening the window; The tray icon is created without errors (there is no system tray in Xvfb, the icon itself is not visible).
- **[build]** `KovrelonStudio-Portable-0.8.0-beta.exe` and `KovrelonStudio-Setup-0.8.0-beta.exe` compiled on Linux, amounts in `SHA256SUMS.txt`; The contents of the installer have been verified by the list of archive files.
- **Not verified:** launching exe and installer on Windows, icon in the Windows tray.
