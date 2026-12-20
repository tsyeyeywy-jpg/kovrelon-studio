# Kovrelon Studio 1.0.0-rc.3

## Component boundaries

Electron runs a local build of React and Fastify. The server checks the Client's Host, Origin and header for changes. Temporary test data is separated from the work profile. Dialogue history, project agent events and research history are stored on the server. Confirmation in the interface does not in itself grant authority to the tool.

| Path | Responsibility |
| --- | --- |
| `web/src/components/Composer.tsx`, `composer/*`, `Sidebar.tsx`, `shell/TopBar.tsx`, `control.css` | Attachments, mode, model, access area, navigation and submission status |
| `server/src/services/runtimeContext.ts`, `routes/api.ts`, `services/chat.ts` | System Clock Snapshot, Local Issue Recognition, Processing Path Selection |
| `server/src/research/{service,providers,local,research,extract,freshness,answer}.ts` | Choosing a provider, reading pages, checking dates and relying on sources to answer |
| `server/src/services/chatTools.ts`, `cu/{engine,policy,fastPath,windowsRuntime}.*` | Call loop, permissions, recovery, checking the result on the desktop |
| `server/src/agent/{runner,runtime}.ts` | Individual project session, planning, budget, confirmation of edits and event log |
| `web/src/pages/ComputerPage.tsx`, `ComputerHistory.tsx`, `components/computer/ComputerWorkspace.tsx` | Task, Access, Preview, Progress and Manual Control |
| `web/src/components/research/Sources.tsx`, `pages/SettingsPage.tsx`, `lib/api.ts` | Sources and Alerts, Search Engine Options, API Client |

## Timing and routing

`GET /api/runtime/get_current_datetime` and `GET /api/runtime/get_timezone` read the host clock. `GET /api/runtime/get_runtime_context?conversationId=<uuid>` adds mode, model profile, available tools and task status. Without an identifier, the system context is returned. The project scope is determined by the chat tools plan.

A short question about the local date, time or time zone is processed before generation. Requests about the weather, release date or time in another city do not fall under this rule. The explicit Computer Use task goes through the desktop policy. Date matching uses whole calendar dates in the text. The year or date in the URL does not serve as confirmation. Dates without time are stored in the source calendar, timestamps are translated to the host time zone.

## Search

The choice takes into account network settings, dialog mode and keys. An explicit Google request gives preference to the configured Google or SerpAPI. Tavily support has been added via a common interface and keystore. If there are no suitable fragments, the external search can go to the local SearXNG and free-search-mcp loop. The user sees the actual engine, requests and reason for the transition. Cancel stops the transition to the backup source.

The search distinguishes between the results, the page read and the extracted text. Obsolescence is determined by the date modified or published. For “today” and weather, the local day is taken into account, for news there is a 7-day window, for other relevant queries it is 90 days, the default is 3 years. Checks of numbers and references reveal some of the discrepancies. The availability of the URL does not support the claim. For time-sensitive queries, reuse of old page content is avoided.

## Computer Use and project agent

The desktop and project agent maintain separate execution cycles. The desktop interface displays execution phases, number of actions and repetitions. The task template fills in the draft. Start requires the selected access mode. There is a shortcut to reading open windows through a system tool. It does not require a model solution.

Google date search sends the request via an HTTPS URL, checks the address, path, and q parameter, then requests the text of the opened page. In case of a redirect or incomplete confirmation, the response separates the local date from the browser result. The content of the page is considered external data.

In the general tool cycle, the model's response is parsed and verified. Damaged JSON can be requested again within the limit. The model's refusal of tools does not give the right to execute the text as a command. There is a separate check for protected fields. When stopped, supported requests are interrupted and new actions are no longer issued. Pausing and transferring control preserves the session state.

The project agent uses its own PermissionManager, diffs and confirmations, limits and events. The existing Project Memory, Performance Lab, MCP, Checkpoints and Rollback remain separate subsystems. Bringing these mechanisms to all desktop tasks remains on the roadmap.
