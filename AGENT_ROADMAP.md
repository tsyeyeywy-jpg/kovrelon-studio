# Iteration 12/20/2026 · Reliability and interface

The audit identified several gaps between existing subsystems. The local date depended on the selected search path. A quick browser search might end after opening the URL. The available link did not guarantee that the desired text was read. The interface had repetitive switches and the desktop state was difficult to check at runtime.

| Priority | Changes made | Next measurable condition |
| --- | --- | --- |
| P0 | Time Context, Dates and Numbers Validation, Fallback Lookup, Limited JSON Restore, Stop, Input Protection | Repeat B on available Google and G results while typing in isolated test app |
| P0 | Project Test with Real Reading, Validation, Editing and Syntax Checking | Walk J with a local model from diagnostics to full test and rollback of a small project |
| P1 | Updated desktop, history, input, buttons, source view and model capability check | Check Windows scaling and multiple monitors, compare project agent and Computer Use logs |
| P1 | Tavily was added, the engine used was shown, the reasons for failures were clarified | Test live API with key and measure accuracy on a set of dated pages |
| P2 | Existing subsystems retained | Measure speed and memory, expand recovery tests, then develop Deep Research, Context Engine, Project Memory, Performance Lab, Skills and MCP |

Details in [architecture description](ARCHITECTURE.md), [report](TEST_REPORT.md) and [list of limitations](KNOWN_ISSUES.md).

---


# Kovrelon Agent Runtime

## Audit of the original version 6ebdf99

The agent-runtime branch is based on the local commit Computer User 6. The initial build successfully ran 400 server and 13 client tests, and 7 integration checks. The application was built via BUILD_STUDIO.ps1.

- Fastify serves AgentManager, SSE and SQLite agent_runs. runner.ts has limits, pause and log. After a restart, the counters and the ability to continue disappear. The timeout is checked between moves and does not interrupt the wait for a decision.
- Toolkit/registry.ts already implements schemas, Workspace, history and Git. For regular edits, there is no link between the consistent diff and the file version. Extensions and Computer User have their own access boundaries.
- Projects/context.ts and indexer.ts already have file selection, symbols, dependencies and index search. The project memory is connected. History constraint and masking at the model boundary are required.
- Performance Lab can calculate frame time. analysis.ts validates string and measurement references. Separately, we need the results of analyzing the text logs of the engine.
- React AgentPanel has approvals, history and viewing of changes through the editor. There is no current phase, role models and status of individual checks.

## Priorities

1. P0 - deterministic transitions, rights, timeouts, strict commands, edit checking, log and regressions.
2. P1 - sequential roles, file verification recovery, tasks, DEBUG and performance analysis.
3. P2 - connection of allowed extensions, limited memory profiles, monitoring the relevance of observations and diagnostics.

## Agent Runtime Iteration

Changes regarding 6ebdf99 are in the local agent-runtime branch. The previous build is saved in desktop/release-cu6. No new dependencies were added.

### P0 · implemented and tested

- The design cycle uses a model-independent state machine. Only transitions from the table to server/src/agent/runtime.ts are allowed. Repeated results, cycles of up to four actions, repeating intentions without a command, and consistent errors stop the task. The NO_PROGRESS reason is visible in the feed. Simplified plan normalization ignores word order and some synonyms.
- The default is 20 model moves, 3 consecutive errors, 20 minutes, 80,000 tokens, 120 seconds per tool and 90 seconds for model response. For a single thinking thread, the approximate limit is 768 tokens, three characters per token. Both timeout and budget reasoning are available in settings. If a task explicitly requests an available tool, two response corrections are allowed without calling. One turn accepts up to eight challenges. The available Ollama counters are taken into account, otherwise the volume of the response is estimated by length. Stop cancel request, wait for permission, and cancel support tools. The pause operates at the nearest action boundary.
- PLAN, REVIEW and PERFORMANCE are read-only. BUILD and DEBUG allow patches and commands after confirmation. CODE, ASK, AGENT and special modes are retained. BYPASS mode remains a separate explicit consent for routine edits. Automatic retry of a rejected command is blocked as part of the launch.
- Permissions overlap with available mode tools. You can disable tools, allow reading, ask every time, or select a subset. The Per Session solution only applies to readings with the same tool in the same area until the end of the run. When manually limiting tools, prohibiting or prompting each action, automatic file selection and project memory are disabled.
- Schemes are checked in the general register. The JSON adapter accepts one object with name and arguments. Project data is separated from system rules. Reports with links are checked by sources, and the content of hidden discussions is not broadcast.
- Preview of text entry, replacement, deletion and patch is linked to the file hash. Manual changes block outdated approval. The BUILD, DEBUG, and Coding Agent checks take into account the command exit code. Unreviewed edits do not receive a successful review status.
- The SSE feed shows steps, states, calls, arguments, responses, errors and solutions. For compatibility, status=done means the end of the conversation. If the last action is not completed, the final FAILED phase and the reason message take precedence.

### P1 · implemented with restrictions

- In “Projects”, select a mode and open the agent settings. The Planner → Executor → Reviewer switch enables additional sequential queries. By default, all three use the selected artist. You can assign models manually or enable automatic selection. Planner and Reviewer do not receive tools. The reviewer returns comments as hypotheses.
- The plan contains up to eight steps with sequential dependencies. The interface shows the fact that the expected tool was successfully called with a link to the action number. The goal, criteria, check details, errors, plan and checkpoints are stored in SQLite. Natural language criteria remain subject to user verification.
- “History” → interrupted run → “Continue with verification” creates a child run via POST /api/agent/runs/:id/restart. The roots and checksums of files from the selected context, tracked reads and edits are verified. Old permissions, BYPASS and pending calls are not carried over. An operation with an unknown outcome requires manual review. Old runs without a snapshot are available for viewing. Rollback maintains a single file and set of startup changes.
- Context selection reuses index, memory, history and open tabs. A long story is compressed down to the last moves. Private paths are excluded from auto-selection, reading, content search and Git diff agent. String masking does not guarantee that all secrets will be found.
- Logs and CSV are available for PERF and DEBUG. diagnose_log extracts lines with symptoms of D3D11, D3D12, Vulkan, CPU/GPU, VRAM/RAM, shader compilation, crashes and stack. FACT or NO_DATA is output for each group. Possible causes are marked HYPOTHESIS. The scan limit is two million characters or 30,000 lines. compute_metrics and compare_builds use real time series.

### P2 · partial integration

- In the AGENT, BUILD or DEBUG settings, one connected MCP server is selected. First add and test it in the MCP manager, then allow specific tools. Up to 16 tools are sorted by task words. Each call requires a separate solution, is verified by the SDK and is canceled when access is revoked. Credential settings remain in the existing storage. The response data is considered untrusted.
- Eight scenarios in the skills menu set the mode and editable task or open Computer Use. Selecting a scenario by itself does not trigger anything.
- Computer Use and the design agent share the cycle detector and phase format. Window management maintains its own state machine, application list, and confirmations. Pictures older than a minute require updating. For image frames, Windows Assistant checks the ID, the window geometry, and the 32×18 masked grid before taking action other than moving the pointer. The change threshold is 8% of cells. The minimum pause between normal actions in a window is 180 ms. Esc is excluded from the delay.
- Automatic selection takes into account capabilities, model size, context, free RAM and loaded models. The target model weight limit is 10 GiB with headroom for context on devices with 12 GiB VRAM. With OOM, one attempt is allowed per CPU with context up to 4096 before the first fragment. This is a heuristic; work on 26B has not been tested.

### Next priorities

1. Extend up-to-date checking to all dependencies, search results, Git HEAD and external build changes. Recheck the status immediately before each irreversible operation. Current hashes do not replace OS atomic locking.
2. Add machine verifiable criteria for subtasks and a graph of independent dependencies. Now matching the tool name confirms the call, the meaning of the result requires a review. Protection against false text statements is based, among other things, on heuristics.
3. Check physical configurations of multiple monitors, dynamic windows, multi-hour sessions and slow models. Changes to a small area of ​​the interface may not be included in the grid. Parse binary dumps with symbols separately. Text crash reports are currently supported.
4. Maintain the separation of powers during further merging of registers. Commands launched with the user's permission work with the user's OS rights. Workspace path isolation does not restrict child processes or external MCP servers. Rolling back text files does not undo the effects of commands, archiving, or external calls.
5. Check the signed installer on a clean Windows. The previous version of the product and the Electron packaging mode without ASAR were retained. The results of this iteration are given in TEST-RESULTS.md.

### Iteration files

| Region | Changed files regarding 6ebdf99 |
| --- | --- |
| Agent and models | server/src/agent/runtime.ts, server/src/agent/tasks.ts, server/src/agent/runner.ts, server/src/agent/tools.ts, server/src/agent/analysis.ts, server/src/ollama/client.ts, server/src/ollama/ndjson.ts |
| APIs, sessions and tools | server/src/app.ts, server/src/db.ts, server/src/routes/agent.ts, server/src/toolkit/registry.ts, server/src/projects/context.ts, server/src/projects/workspace.ts |
| Windows | server/assets/cu/NexusCu.cs, server/src/cu/engine.ts, server/src/cu/types.ts, server/src/cu/windowsRuntime.js |
| Interface | web/src/components/AgentPanel.tsx, web/src/lib/api.ts, web/src/pages/ComputerPage.tsx |
| Tests | server/package.json, server/test/unit/agent.mock.test.ts, server/test/unit/runtime.test.ts, server/test/unit/ndjson.test.ts, server/test/unit/cu6.test.ts, server/test/integration/agent.real.test.ts, web/test/agentRuntime.test.tsx |
| Release and Documentation | BUILD_STUDIO.ps1, desktop/scripts/installer.mjs, SOURCE_MANIFEST.txt, AGENT_ROADMAP.md, TEST-RESULTS.md |

### Repetition

From the root of the repository, run the following commands in PowerShell. For real integration you need a working Ollama with the specified installed models. Test cases are executed sequentially to reduce the load when changing models.

~~~powershell
npm.cmd run typecheck
npm.cmd test
$env:NEXUS_TEST_MODEL = 'qwen3:4b'
$env:NEXUS_TEST_VISION_MODEL = 'gemma3:4b'
npm.cmd run test:integration
.\BUILD_STUDIO.ps1 -AgentRuntime
~~~

On the RTX 4050 Laptop with 6 GiB VRAM for qwen3:4b, a profile with a response limit of 180,000 ms and a reasoning budget of 2048 is tested. These parameters can be set in the project settings. The default values ​​are left more stringent. If a model has reached its limit, the NO_PROGRESS state explains why and allows you to select another model for a new run.
