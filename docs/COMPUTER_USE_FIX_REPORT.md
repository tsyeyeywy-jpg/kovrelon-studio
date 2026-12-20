# Computer Use: breaking the loop of reasoning

Date: December 18, 2026.

## Root cause

The model with reasoning mode wrote the same plan in `thinking` and in the text and did not submit `tool_calls`. Runtime considered this text the answer.

Three places confirmed this:

- While there was no call to `computer_*` in the chat, the “call the tool” reminder was not sent.
- If the generation reached the token limit, the plan automatically continued as a new text.
- The full list of project tools was included in the request along with Computer Use, and the model reasoned about choosing a tool instead of just one action.

The name of the instrument in the sentence has not been fulfilled before. Now such text also breaks off: a short requirement is sent to the model to make one real call, without a copy of the old plan.

## What's changed

- `server/src/cu/loopGuard.ts` - sentence repetition, plan repetition, tail without new meaning, reasoning length budget.
- `server/src/services/chatTools.ts` - interruption of the current generation through a separate `AbortSignal` (user stop is not this), no more than two such restarts, then a fair stop. Before the model's first response, runtime itself calls `computer_status` and opens a session, so the framework does not depend on the model guessing the first tool.
- `server/src/services/chat.ts` - in the Computer Use task, the model is not given file tools and auto-continuation based on the token limit.
- `server/src/cu/aliases.ts` - `computer_mouse_click`, double and right click, drag and drop, `computer_keypress`, `computer_hotkey`, `computer_focus_window` are performed as existing actions. Mentioning a name in text still does not count as a challenge.
- `server/src/cu/chatComputer.ts`, `server/assets/cu/NexusCu.cs` — `computer_mouse_move` moves the system cursor (`SendInput`, absolute coordinates). `computer_find_element` looks for the element in the last snapshot. The Win key opens the Start menu; Win+ combinations... are still prohibited.
- `web/src/components/ToolSteps.tsx` - step signatures are taken from the actual call: “Click”, “Run”, “Move cursor”, application name or key. The reasoning panel remains separate and collapsible.

## Checks

Passed unit tests without live desktop: `loopGuard`, `cu`, `cu09`, `cu-chat`, `clickTarget`, `launchResolve`, `chat-tools`. The TypeScript server is being built.

Not performed in this run: Opening Start Menu, Chrome, Classroom, Steam, Notepad, Calculator, and Explorer using agent hands. These are actions on the user's live desktop and cannot be confirmed by a mock test.

## Limitations

- Two forced restarts, then stop. There is no endless “try again.”
- The model without normal tool calls is still weaker: it needs one structured call, not a paragraph of plan.
- Click and move the cursor to an already enabled window. Coordinates outside this window are rejected.
- Submission, submission, payment and deletion still require confirmation if the item is named as such.
- The installer did not get ready for this pass: `desktop\release\win-unpacked` is occupied by the already running `Kovrelon Studio.exe` (EPERM/EBUSY error). Close the application and execute `npm run dist:win` in the `desktop` folder. Before this, the update is launched from the sources: `cd C:\kovrelon-studio-main\desktop` and `npm start`.
