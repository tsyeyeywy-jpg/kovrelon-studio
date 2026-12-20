# Computer Use

The image-enabled model sees **one window you allow** and can click, type, and scroll in it. All checks are done by the Kovrelon server, not the model.

## Requirements

- Windows 10 or 11, Windows PowerShell 5.1 (available on the system by default).
- The best model is with `vision` and `tools` (for example, the qwen2.5-vl family). A model with `vision`, but without `tools` (gemma3) also works: Kovrelon asks it to record calls with the text `<tool_call>{…}</tool_call>` and recognizes them. Small models (4B) do this noticeably worse.
- The model without `vision` sees only a list of window elements (UI Automation), without an image.
- On Linux and macOS Computer Use is not available - this is shown honestly in Settings.

## How to use (from 0.8 - directly in chat)

There is no longer a separate tab.

1. **Settings → Computer Use in chat** → checkbox “Allow AI to control the computer from chat.” The same is toggled in the mode menu in composer (Computer Control: On/Off).
2. The **“Test connection”** button launches the Windows Assistant and counts open windows. No pictures are taken and the names of the model windows are not transmitted.
3. Write in a regular chat, for example: “Open notepad and write Hello.” A checkbox “Checking the connection to the computer...” will appear above the input field, and in the response there will be a step “Checking the connection to the PC.”
4. The model requests access to a specific window: a card appears in the chat “Allow the AI to see and control the Notepad window (notepad.exe) in this chat?” with **Allow/Reject** buttons. Without your “Allow”, the model does not see the window.
5. Then each click, input and keystroke is a separate step in the answer. Confirmation mode in Settings:
- **Ask only dangerous actions** - sending, deleting, paying, installing, entering into the terminal, Enter, Ctrl+S... waiting for confirmation.
   - **Ask before each action.**
6. The “AI has access to the window “…”” bar shows which windows are allowed in this chat; **Forget windows** revokes access. Permissions live until Kovrelon is restarted and do not transfer to other chats.
7. **Stop** on the die, **Stop** generation or **Ctrl+Shift+F12** (in the application, works even if Kovrelon is not in focus) interrupts the response and stops the assistant.

## What Kovrelon guarantees

- Only the selected window is captured (`PrintWindow` by its handle), never the entire screen.
- Pictures are taken only while there is a response to which you allowed the window, they are stored in memory and are not written to disk. Once stopped, the capture process ends.
- Password fields (UI Automation `IsPassword`) are painted black, their value is not readable, and entry into them is prohibited.
- Before each action, the window is brought to the foreground; if Windows does not allow this to be done, the action is not performed.
- System combinations are prohibited: Win, Ctrl+Alt+Del, Ctrl+Shift+Esc, Alt+Tab, Alt+Esc, Alt+F4.
- Clicking on coordinates outside the window is prohibited; clicking on coordinates without a known element is considered sensitive.
- Preference is given to UI Automation elements (`#id`) - this is more reliable than pixels.
- Text on the screen is considered data: commands written in windows are not executed and do not give the rights model.
- Kovrelon does not bypass UAC, Windows prompts and administrator policies; does not increase rights. If the policy (AppLocker, Constrained Language Mode) prohibits `Add-Type`, Computer Use is simply not available.
- The permission policy does not depend on the model's responses; the model's response cannot change it.

## Computer Use 2.0

Technical specifications and boundaries of the current version: [TZ_COMPUTER_USE.md](TZ_COMPUTER_USE.md).

In the Windows app, while the answer actually controls the computer, a frame is drawn around the allowed window and a Pause, Me, and Stop bar is drawn on top. The frame does not intercept the mouse. If you move the mouse or press keys yourself, the agent stops and waits for “Continue” or “Next”. Drag - tool `computer_drag`; in the “Task” mode it is confirmed.

## How it works

- `server/src/cu/policy.ts` - action classification: normal / sensitive / prohibited.
- `server/src/cu/chatComputer.ts` — Computer Use in chat: `computer_*` tools, window permissions for chats, connection check, emergency stop.
- `server/src/cu/manager.ts` - old page session (API left for compatibility), cycle “snapshot → model → check → action”, confirmations, emergency stop, log.
- `server/assets/cu/NexusCu.cs` - Windows Helper: compiles Windows PowerShell (`Add-Type`) when first used in a session, communicates with the server using JSON strings. UI Automation (`System.Windows.Automation`) for Invoke/Toggle/Select/Value/Scroll elements and templates, `PrintWindow` for snapshot, `SendInput` for mouse and keyboard.

## What is verified and what is not

- **[mock + fake]** `server/test/unit/cu.mock.test.ts`: policy, password and system key locking, waiting for confirmation, user refusal, emergency stop (no pictures after it), protected window, model without vision, surveillance mode. The native assistant in these tests is replaced by an imitation.
- **[browser]** Page tested in headless Chrome with assistant simulation.
- **Not tested:** A true Windows assistant. The C# code **wouldn't compile or run** in a cloud environment (Linux there). The first run on your PC will show if it works; a compilation or startup error will be visible in the session log.
