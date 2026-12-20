# Problem solving

Start with the **Diagnostics** section (bottom left panel): it checks everything automatically.

| Symptom | Reason | What to do |
|---|---|---|
| "Ollama server is unavailable" | Ollama is not running | Launch the Ollama application (tray icon) or `ollama serve` |
| "Invalid Ollama address" | Typo in URL | Settings → Ollama Address → `http://127.0.0.1:11434` |
| "Model not installed" | Model deleted or not downloaded | Models → Download |
| "The model does not support images" | The model does not have the capability `vision` | Select vision model (`gemma3`, `qwen2.5vl`, `llava`) |
| "Not enough memory" | Model or context does not fit into RAM/VRAM | Decrease `num_ctx`, unload other models, take a smaller model or LOW MEMORY preset |
| Reply marked "Aborted" | Ollama crashed or restarted during generation | Partial answer saved, click “Regenerate” |
| Long first reply | The model is loaded into memory | The loading time is visible in the context ring and in the diagnostic panel (Ctrl+]). The model can be loaded in advance using the ▶ button in the “Models” section |
| The endpoint is labeled `missing` | Old version of Ollama | Update Ollama |
| `Port 3210 is already in use` | Kovrelon is already running or the port is busy | `STOP_KOVRELON.cmd` or specify `NEXUS_PORT` |
| START: “The server did not respond in 30 seconds” | Error at start | See `data\logs\console.log` |
| Build: `ComingSoon.tsx` ... TS2345 or other file that is not in this version | The new version is unpacked over the old folder, and the old file remains | `npm run build` itself migrates known old files to `data\stale-backup\`. It is safer to unpack the version into an empty folder |
| `npm` writes `EPERM` or searches `package.json` in `C:\WINDOWS\system32` | Command run from a PowerShell window on System32 | Launch `.cmd` by double clicking or first `cd /d D:\Kovrelon` (its own folder) |
| `BUILD_DESKTOP_APP.cmd`: `tsc` or `vite` not found | Only startup packages are installed (`INSTALL_KOVRELON.cmd` installs `--omit=dev`) | The script will now execute `npm ci`; manually: `npm ci` in the Kovrelon folder |
| Error: "Access to GitHub is disabled" or "Model downloading is disabled" | Disabled in Settings → Network | Turn on the switch |
| Nothing has changed after “Restore” | Restore occurs at next startup | Close and reopen Kovrelon. The previous base lies in `data\backups\nexus-pre-restore-…db` |
| I changed the models folder, but Ollama sees the old one | Ollama reads `OLLAMA_MODELS` at startup | Close Ollama via the tray icon (Quit) and launch it again. Models are not transferred: copy the folder manually |
| Text too small on 4K | Windows scale 100% | Settings → Appearance → Scale 125–150% |
| Model capabilities are incorrectly defined | Old Ollama without field `capabilities` | Models → ⓘ → mark the ones you need → “Override” |

| Computer Use in chat does not turn on | The checkbox is disabled or the assistant has not started | Settings → Computer Use in chat → check the box → “Test connection”. If “unavailable”, launch the Kovrelon application (not just the website in the browser) on Windows |
| Knowledge base searches only by words | No embedding model | `ollama pull nomic-embed-text`, then select it in the “Knowledge Base” and add the files again |
| Web search finds nothing | Disabled in settings or site unavailable | Settings → Network → Web Search; change source |
| Microphone: “Speech recognition is not configured” | No whisper.cpp, model or ffmpeg | Settings → Tools: specify whisper.cpp and model file |
| Update: "no SHA-256 amount" | Not in the release `SHA256SUMS.txt` | Attach it to the release; Kovrelon does not download the file without the amount |
| SmartScreen when installer starts | The installer is not signed | “More details” → “Run anyway” if the file is from your repository |

Logs: `data\logs\nexus.log` (JSON) and `data\logs\console.log`. Tokens, passwords and credentials in the URL are stripped before being written.
