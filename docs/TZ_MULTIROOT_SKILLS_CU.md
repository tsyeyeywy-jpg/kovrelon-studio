# Terms of reference: multi-folder workspace, skills, Computer Use

Source version at the time of audit: `1.0.0-rc.2`.
Working source folder: `D:\nexus-ai-studio-main`.
Installed application: `D:\Kovrelon Studio` (built by Electron, without TypeScript sources).
Date: 12/19/2026.

The document is compiled by code, not by feeling. **Already exists** - the function works in the source code. **Complete** is a point in this task that is not in the code or is incomplete.

## General rules

- Do not recreate the project and do not break working functions.
- Save visual style: graphite, purple accent, compact navigation.
- Do not change Ollama models and files outside the project.
- Do not push changes to GitHub.
- Do not claim that live Windows, DPI, multiple monitors, Chrome, Notepad or Steam are checked if they are not.
- Honest Computer Use statuses are saved: “Stopped”, “not completed”, “no changes visible”.
- Local AI in the program should know about Computer Use, skills and several working folders and not invent that the action has been completed.

## 1. Multi-folder workspace

### Already available

- SQLite table `project_roots`: `id`, `project_id`, `path`, `label`, `enabled`.
- Add, disable and delete one folder.
- Search by included roots with `rootName` and `relativePath`.
- Context collector with `[rootName] relative/path (lines X–Y)` header and character limit.
- Protection against `..`, absolute paths outside the root and symlink/junction.
- Ambiguous path error if the file is in multiple roots.
- Monaco tabs with key `rootId:relativePath` and root name badge.
- Agent tools accept `rootId` / `rootName` / `relativePath`.

### Finish

1. “Add folders” button and a native dialog with selecting several folders at once.
2. Drag and drop multiple folders onto the workspace panel.
3. List of roots: name, switch, delete with confirmation, truncated path.
4. Counters: how many roots are included and how many files are in the index.
5. Root order field in SQLite (`sort_order`).
6. API for adding several paths at once: `{ paths: string[] }`.
7. At the end of the task, the agent reports which roots it looked at and which files it read or changed.
8. Test of adding multiple roots in one call.

Paths like `D:\gta\d3d12` are not included in the code.

## 2. Skills

### Already available

- “Skills” page: name, description, tools, rights, status, switch.
- Enable/disable globally or per project.
- Skill settings are in SQLite (`settings` and `projects.settings`).
- A disabled skill removes its tools from the model.

### Finish

1. Skill category and capability badges: vision, tools, computer use, web search.
2. Warning if the **current** model does not have the required skills (for example, the skill requires vision, but the model is text).
3. “Check skill” button: no side effects, only availability of the model, tools and rights.
4. Execution timeline: planned steps, tools, results, errors.
5. Skills are subject to the same confirmations as an agent: no auto-login, no auto-submitting forms, no destructive actions without asking.
6. On/off saving tests and warnings about model capabilities.

## 3. Agent tools

### Already available

- `list_dir` / `list_directory`, `read_file`, `search_files`, `search_text` / `search_in_files`, `propose_patch`, `apply_patch`.
- The patch preview shows `[rootName] relativePath`.
- Tool error is returned to the model, the infinite loop is limited by the step limit.

### Finish

- Agent report: inspected roots, read files, modified files.
- If the path is ambiguous, there is an obvious error with a request to indicate the root.
- A disabled root is not accessible to tools and AI.

## 4. Computer Use

### Already available

- Chat panel only during a real desktop session.
- Pause, “Return control”, Stop, Esc, Ctrl+Shift+F12.
- Pause if the user himself moved the mouse or pressed a key.
- A repeat of the same model photo is not sent.
- Adaptive photo reduction, JPEG, action limit.
- Check after action: “the window has changed” / “no changes are visible” / “the window has closed.”
- Password fields are shaded and entry into them is prohibited.
- Windows Assistant brings the window to the foreground and takes into account the window's DPI.

### Finish

Interface:

- Top line: window, status (active / paused / stopped), time, actions `2/7`, error counter.
- Timeline: icon, tool name, duration, ready/error/running status, short result.
- Live preview: scale and “fit”, time of the last shot, no more than 5 last shots in memory.
- Collapsible blocks: “Model Reasoning”, “Screenshots”, “Actions”, “Errors”.
- Panel Pause / Stop / Return control with hotkey prompts.
- “You control - AI is waiting” banner with countdown and continue/pause buttons.
- Exact cause of error: SendInput failed, window not in focus, coordinates outside window, DPI mismatch.
- Diagnostics: DPI scale, number of monitors, window in focus, last shot time.

Speed:

- If the same tool with the same arguments is called 2-3 times without progress - stop `NO_PROGRESS`.
- Limit of steps (default 20) and limit of consecutive errors (default 3).
- Repeating the same reasoning stops the cycle.
- On-demand snapshot, skipping takes, downsizing to 1280×720 or 1024×768.
- Waits are asynchronous, Stop immediately cancels the wait and the queue.

Reliability:

- Before clicking: final coordinates, not NaN or negative, a point inside the window, taking into account the image scale and DPI.
- After the action - repeated observation; if there is no state, `NO_CHANGE`, no blind repeat.
- Before each action, read the window rectangle again.
- It is possible for the browser to read the title and address bar through UI Automation.
- Do not enter passwords. Do not submit the forms yourself. The entry field is a pause and a question to the user.
- Step log: time, tool, arguments, duration, result, error reason, snapshot hash.

## 5. Local AI knowledge

A short block about the program is always added to the system prompt:

- Computer Use exists, is enabled by settings and user requests, and only sees the allowed window.
- Skills can be turned on and off; a disabled skill does not provide tools.
- A project can consist of several folders; a path without a root is ambiguous.
- You cannot claim that a click, file or command has been completed unless the tool has confirmed it.

## 6. Checks

Autotests (real file system or mock, no live desktop):

- adding several roots at once;
- adding, deleting, including roots;
- search by roots with tags;
- the context collector takes files from different roots;
- traversal of the path between the roots is blocked;
- an ambiguous path gives an error;
- saving skill on/off;
- warning about the capabilities of the skill;
- checking coordinates: outside the window, negative, NaN;
- DPI translation;
- detection of the same frame;
- repeat action `NO_PROGRESS`;
- cancellation while waiting;
- checking window focus before clicking.

Commands: `npm run build`, `npm test`.

Live testing on Windows (DPI 100/125/150%, multiple monitors, Chrome, Notepad, Steam) is not considered passed in autotests.
