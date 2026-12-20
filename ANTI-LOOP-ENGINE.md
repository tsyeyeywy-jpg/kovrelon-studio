# Computer User 6.0 · Replay protection

## Where to look

`server/src/cu/engine.ts` checks transitions and measures progress. `chatComputer.ts` associates them with permissions and result checking. `windowsRuntime.js` is responsible for target selection, input, UI Automation and windows. `services/chatTools.ts` manages the Ollama thread. For the old single session API, `cu/manager.ts` retains its own cycle, deadline, step limit and limit of responses without a command.

## New cycle transitions

| State | Valid continuation |
| --- | --- |
| IDLE | PLANNING |
| PLANNING | ACTION_READY, WAITING_FOR_USER, RECOVERING, COMPLETED |
| ACTION_READY | EXECUTING, RECOVERING |
| EXECUTING | OBSERVING, WAITING_FOR_USER |
| OBSERVING | VERIFYING, WAITING_FOR_USER |
| VERIFYING | PLANNING, RECOVERING, COMPLETED, WAITING_FOR_USER |
| RECOVERING | PLANNING, WAITING_FOR_USER |
| WAITING_FOR_USER | PLANNING, EXECUTING, OBSERVING |
| COMPLETED, CANCELLED, FAILED | Completion without further transitions |

Any incomplete step can be stopped or failed. Before entering, the assistant resolves the target and verifies the window's identity. Once entered, it returns a new observation and the engine compares it with the previous one. The OBSERVING and VERIFYING stages deal with processing this result. The pause button holds the next operation. When control is returned, the previous snapshot is reset. Refusal to confirm terminates the current request. The model question and exhaustion of strategies require a new user message.

## Options

Open **Computer User → Settings → Replay Protection**. The parameters are saved via `PATCH /api/settings` to `computerUse.engine`. The changes are applied to the next task.

| Field | Start value | Range and meaning |
| --- | --- | --- |
| failures | 2 | 1–5 identical unsuccessful actions before diagnosis |
| stagnant | 3 | 1–10 steps without confirmed progress |
| recoveries | 2 | 1–5 recoveries per strategy |
| strategies | 3 | 1–3 Strategies Before Stopping |
| retreats | 2 | 0–4 repeated command requests beyond the first |
| reasoningTokens | 768 | 64–4096, local output budget per step |
| timeoutMs | 90000 | 1000–600000 ms for model response |

Individual parameters `computerUse.maxActions`, `maxMinutes` and `retries` limit the number of actions (25), duration (10 minutes) and repetition of a specific operation in Windows (2). A failure, timeout, or limit can stop the task early. The model constraint is passed as `num_predict`. Most profiles use up to 256 tokens, Qwen 3 up to 1024, always within budget. Before obtaining the final statistics, the stream is evaluated based on characters and repeated sentences. Token data is available if the server managed to send it.

## What counts as progress

- The action key takes into account ordered arguments, URLs, buttons, spaces in keyboard shortcuts, and numeric fields. The shortened hash is included in the log.
- Monitoring takes into account window, title, URL, image grid or available snapshot and UI Automation fields. UIA numbers are not included in the comparison. The appearance of a new number in itself does not prove anything.
- The story includes up to 32 action-observation pairs and 80 transitions. Cycles of length from two to four steps are checked. A score of 1 means a confirmed change, 0 means no new confirmation. The bar in the interface shows the consumption of the action limit.
- If an element is outdated, the engine requests a new snapshot; in case of other failures, it checks the window and updates the observation. The following strategies ask the model to check focus, use coordinates, keyboard, or forward navigation. There is no independent re-click after an error.
- Result codes include `SUCCESS`, `NO_CHANGE`, `WRONG_TARGET`, `TIMEOUT`, `PERMISSION_DENIED`, `STALE_ELEMENT`, `APPLICATION_CRASHED` and `UNKNOWN_FAILURE`. Individual codes are determined by the text of the assistant's response. Closing a window does not in itself prove that the process has failed.

## Challenges and privacy

The first native call stops generation and passes schema and permissions checks. The next action is selected based on the new state. Without tools support, one JSON object is allowed with the fields `name` and `arguments`, and the `<tool_call>` wrapper is also allowed. Bad input causes limited correction with JSON format. Only suggested operations are available. When an action is requested, simply viewing the list of windows does not confirm execution.

Old descriptions are truncated, leaving the last two results and only the last image. The desktop thread is hidden. The `logs/computer.jsonl` log in the data directory contains time, duration, classification and fingerprints. Rotation is performed at approximately 5 MiB, retaining one previous copy. The queue is limited to 128 entries. Memory history is limited to 24 chats and 200 chat actions. Messages and call cards in regular chat history can contain arguments and interface text. Please take this into account when working with personal data.
