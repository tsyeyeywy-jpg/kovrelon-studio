# Kovrelon Studio · Computer User 6.0

Windows x64 local build report dated December 19, 2026. File name saved by job. The function version is 6.0, the application version in metadata is 1.0.0-rc.3.

## Delivery

| Artifact | Location |
| --- | --- |
| Ready application | [Kovrelon Studio.exe](desktop/release-cu6/win-unpacked/Kovrelon%20Studio.exe) |
| NSIS Installer | [KovrelonStudio-Setup.exe](desktop/release-cu6/KovrelonStudio-Setup.exe) |
| Results | [Checks performed and their boundaries](TEST-RESULTS.md) |
| Documentation | [Replay protection](ANTI-LOOP-ENGINE.md) · [MCP](MCP-INTEGRATION.md) · [Plugins](PLUGIN-SYSTEM.md) · [Changes](CHANGELOG.md) |

The installer size is 181881869 bytes. SHA-256 - `7D443C92ED2E05CB359B6454FE55D7396364FF6D634B74EA0BE4436876BE89AB`. Executable files are not signed. To run without installation, leave the remaining `win-unpacked` files next to the exe. Local binary artifacts are excluded from Git. Previous release catalogs have been preserved.

The source folder `C:\kovrelon-studio-main` was unzipped without Git history. Before changing the code, a local snapshot `f61f4b1` and a backup branch `backup/pre-computer-user-6` were created. The work was done in `computer-user-6`. The remote branch `origin/main` was pointing to `d5bd39e` at the time of viewing. The basis of the changes is the local copy provided. The deleted history was not overwritten and publishing was not carried out.

## Architecture map based on audit results

| Layer | Entrances and boundaries |
| --- | --- |
| Electron | `desktop/src/main.mjs` starts local server and window, handles IPC, overlay and emergency combinations. Changed polling of coordinates and recalculation of physical pixels in DIP |
| Interface | React and Zustand in `web/src/App.tsx`, `store.ts`, `lib/api.ts`. Pages are loaded upon request. The work screen sends the task to the dedicated chat via `/desktop` and receives the status from the server |
| Server | Fastify in `server/src/app.ts`, `routes/api.ts` and `routes/cu.ts`. Settings are validated by the `services/settings.ts` schema, messages and application parameters use the existing SQLite store |
| Inference | `services/chat.ts` selects profile, context and direct commands. `services/chatTools.ts` reads the Ollama stream, checks the commands, asks for permissions and returns the actual results. `providers/turn.ts` serves existing external adapters. The `/desktop`, `/mcp`, and `/plugin` commands are for local models |
| Management | `cu/chatComputer.ts` and `cu/engine.ts` are responsible for life cycle, verification and replay limitation. `cu/windowsRuntime.js` performs operations. `cu/manager.ts` remains compatible with the legacy explicit sessions API |
| Windows | `cu/helper.ts` exchanges JSON with a child Windows PowerShell process. `server/assets/cu/NexusCu.cs` uses UI Automation, PrintWindow and SendInput. The policy is checked by `cu/policy.ts` |
| Projects | `agent/runner.ts`, `toolkit/registry.ts` and `projects/indexer.ts` work across existing Workspace boundaries, Git, checkpoints and commit diff |
| Extensions | The original tree had skills and project tools. Now `services/mcp.ts` and `services/plugins.ts` are served by separate managers accessible from the local shell |
| Checks and assembly | Vitest in `server/test` and `web/test`, TypeScript, Vite, Cargo, Electron Builder and NSIS. Added `.\BUILD_STUDIO.ps1 -ComputerUser6` for isolated assembly |

There were different generations of Computer Use in the source code and the local distribution. Some of the code for windows, browsers and UIA was restored from the local delivery of 5.2.1 with subsequent refinement. The main execution module remains JavaScript with a TypeScript wrapper. `allowJs` enabled. A complete static verification of its implementation remains the task of the next stage.

## Launch and settings

1. Launch Ollama and select the installed local model. In **Computer User** access is disabled by default. For the first test, select **Every Step**.
2. Specify a task, such as “Open YouTube.” Simple commands are processed directly. For a complex task, the model receives tools and a compact state. Click **Run** or Enter. Shift+Enter inserts a new line.
3. Check the application and action in the request cards. In **Observation** mode, input is disabled. In **Important Actions** mode, the agent can perform normal operations in an authorized application. If possible, limit the list of allowed processes. An application's permission may extend to other windows in the same process.
4. To stop, use **Stop** and Ctrl+Shift+F12. During control, Esc is available, except for the moment when Esc itself is transmitted to the target window. Registration of a global combination may not take place if it is busy. The pause holds the next operation. To revoke access, open **Action History**.
5. In the settings, time, actions, repetitions, image quality and size, low memory consumption mode, additional vision model and overlay design are available. The preview is updated based on observations from the resolved window. The **Snapshot** button saves the available frame. The trace, impulses and drag path are built according to the coordinates of the actions.
6. **Skills → Coding Agent** is optional. Open the project and use the `agent` or `build` mode with the configured check commands. There are no run commands in `code`, so after editing, verified readiness is not available in this mode. The `inspect_source` tool uses language rules and returns characters, line numbers, and dependencies. The indexer understands TypeScript, JavaScript, Python, C++, C#, Rust, Go, Java, HTML, CSS and JSON. Support is based on text analysis. After edits, the agent requests confirmation and tracks the success of checks in the project folders. Some commands can be defined from package.json. Please check your rights to run scripts separately; the process works with the rights of your account.

## Corrections and implementation

- Instead of repeating plans without a command, the loop requests a valid call, limits the flow, and returns an explicit reason for stopping. The native call is processed when received. Snapshots and results of outdated steps are reduced. The compliance of the tool with the profile is checked.
- Fixed the loss of the working window when changing the order of windows, choosing a browser after another program and reusing outdated elements. HWND, PID, process, focus, tab and address are compared. Opening a process without confirming the window does not complete the task.
- Clicks support left, right and middle button and double click. There are relative and absolute movement, image, window and screen coordinates, drag, vertical and horizontal wheel, Unicode and key combinations. Windows Assistant checks the SendInput result and re-checks the coordinates before physically clicking.
- Main schemas are in `cu/windowsRuntime.js`, compatible names are in `cu/aliases.ts`. For double and right clicks, the basic `computer_click` command uses the `double` and `button` fields. Movement, focus and list of windows - `computer_move_mouse`, `computer_focus_window`, `computer_list_windows`. Available `computer_status`, `computer_launch`, `computer_open_window`, `computer_get_active_window`, `computer_get_window_bounds`, `computer_find_window`, `computer_wait_for_window`, `computer_find_element`, `computer_screen`, `computer_screenshot`, `computer_apps`, `computer_drag`, `computer_scroll`, `computer_type`, `computer_key`, `computer_wait`, `computer_close_window`, `computer_restore_window`, `computer_minimize_window` and `computer_maximize_window`. Recruitment is reduced by mode and profile.
- For sites there are separate operations `browser_*`. Tab control is separated from general input. Loading errors, redirect to another destination and authorization do not count as successful navigation.
- Updated home screen, side navigation, history, MCP and directory. The existing chat, models, projects, training and additional tools sections are retained. Updated search question recognition and available provider selection in the Research service. Desktop and extension specific commands skip retrieving additional web context.

## Validation, restrictions and remaining work

After the fixes, 400 server, 13 interface and 7 integration tests passed, 0 errors. Before the work, 40 out of 376 server tests failed. The assembly was launched with a separate profile. [Details for 15 scenarios](TEST-RESULTS.md) separate real components and test substitutions.

- A physical bench is needed for a full run from Electron and Ollama to input into the browser and Notepad, testing multiple monitors, layouts and complex UIA windows. A visible change in the window does not guarantee that the semantic goal has been achieved. Even with successful tests, a single local model may run out of budget.
- Application rights, element signature verification, and text rules do not guarantee recognition of every sensitive action. For financial, personal and system tasks, use confirmation of each step. EXE launch is limited to paths C, D, E detected by the assistant. HTTP(S), allowed ms-settings and Steam pages are supported. There is no full support for arbitrary URI schemes.
- The preview is tied to observations, there is no continuous video broadcast. Changing strategy gives the model specific instructions and fresh observation. The choice of a safe alternative action is left to the model and permissions check. The old sessions module has a separate loop.
- For MCP, stdio and Streamable HTTP with pre-received Bearer are supported. Interactive OAuth and automatic token renewal remain in the plan. A trusted plugin directory is built in, third party packages are added manually with SHA-256. There is no remote store, execution of arbitrary scripts and a separate plugin process.
- The assembly does not have a digital signature; ASAR is disabled in the Electron configuration. Vite warned about modules larger than 900 KB after minification. Signature, installation and update verification, and additional security testing on clean Windows are required before public delivery.

## Actually modified files

The listing regarding `backup/pre-computer-user-6` includes this report and related documents. Generated artifacts and local logs are excluded.
- `.gitignore`
- `ANTI-LOOP-ENGINE.md`
- `BUILD_STUDIO.ps1`
- `CHANGELOG.md`
- `COMPUTER-USER-2.0-REPORT.md`
- `desktop/scripts/installer.mjs`
- `desktop/src/main.mjs`
- `MCP-INTEGRATION.md`
- `package-lock.json`
- `PLUGIN-SYSTEM.md`
- `server/assets/cu/NexusCu.cs`
- `server/package.json`
- `server/src/agent/runner.ts`
- `server/src/app.ts`
- `server/src/cu/aliases.ts`
- `server/src/cu/browsers.ts`
- `server/src/cu/chatComputer.ts`
- `server/src/cu/desktopIntent.ts`
- `server/src/cu/engine.ts`
- `server/src/cu/fastPath.ts`
- `server/src/cu/helper.ts`
- `server/src/cu/manager.ts`
- `server/src/cu/policy.ts`
- `server/src/cu/types.ts`
- `server/src/cu/windowsRuntime.js`
- `server/src/projects/indexer.ts`
- `server/src/providers/turn.ts`
- `server/src/research/research.ts`
- `server/src/research/service.ts`
- `server/src/routes/api.ts`
- `server/src/routes/cu.ts`
- `server/src/services/chat.ts`
- `server/src/services/chatTools.ts`
- `server/src/services/mcp.ts`
- `server/src/services/plugins.ts`
- `server/src/services/settings.ts`
- `server/src/services/skills.ts`
- `server/src/toolkit/registry.ts`
- `server/test/fixtures/mcp.mjs`
- `server/test/integration/cu6.real.test.ts`
- `server/test/unit/agent.mock.test.ts`
- `server/test/unit/cu5-loop.mock.test.ts`
- `server/test/unit/cu6.test.ts`
- `server/tsconfig.json`
- `SOURCE_MANIFEST.txt`
- `TEST-RESULTS.md`
- `web/src/App.tsx`
- `web/src/components/computer/ComputerWorkspace.tsx`
- `web/src/components/shell/TopBar.tsx`
- `web/src/components/Sidebar.tsx`
- `web/src/control.css`
- `web/src/lib/api.ts`
- `web/src/main.tsx`
- `web/src/pages/ComputerHistory.tsx`
- `web/src/pages/ComputerPage.tsx`
- `web/src/pages/ExtensionsPage.tsx`
- `web/src/store.ts`
