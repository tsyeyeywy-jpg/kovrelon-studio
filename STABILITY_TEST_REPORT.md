# Inspection report 2026-12-18

The living and the dummy are separated.

## Living iron

Made on this Windows machine, Ollama 0.40.24, RTX 3060 12 GB, `gemma4:26b`:

- `POST /api/chat`, `num_ctx` 2048, `think: false` - HTTP 200, runner remained alive, placement 20% CPU / 80% GPU.
- `POST /api/chat`, `num_ctx` 4096, `think: false` - HTTP 200, response body `pong`, `eval_count` 2.
- The fall to 8192 was not repeated. It is taken from today's `server.log` (08:52, same Ollama process, `n_ctx = 8192`, Flash Attention, `0xc0000409`).

Not done, therefore not considered passed:

- separate `ollama run` in the console;
- chat through the Electron window after this edit;
- web search and Computer Use with snapshot;
- microphone, dictation, Ukrainian and English phrases, Steam voice;
- long run for RAM/VRAM leaks.

## Assembly

`npm run build` passed: the interface is assembled by Vite, the server is compiled, `server/dist/services/contextBudget.js` contains `contextCeiling`. TypeScript server and interface without errors. Inference and reasoning mock tests: 13 passed, 0 failed.

`npm run dist:win` and repeating to a clean folder `desktop/release-fresh` did not build the installer. electron-builder 26.18.0 stopped at unpacking Electron 45.8.1: `EBUSY` / `EPERM` when renaming `win-unpacked.tmp`, file `resources\default_app.asar` is busy. The application code was assembled. The installer and portable were not created in this run. You can repeat this after closing the already running Kovrelon and checking that the antivirus does not support new asar: `BUILD_DESKTOP_APP.cmd`. Before packaging, the updated application is launched like this: stop the old server, then `npm start --prefix desktop`.

## Mock tests

`server/test/unit/inference.mock.test.ts`:

- the text of the `llama-server` / `0xc0000409` / CUDA fall becomes `runner_crash`, and not the general `http`;
- 18 GB by 12 GB gives a ceiling of 2048, 14 GB by 12 GB - 4096, the 5 GB model does not cut request 8192;
- long repetition of a phrase is stopped, repetition of a short API name is not;
- the model without vision does not accept the picture.

Plus the updated `reasoning.test.ts`: for the boolean model, Medium sets `num_predict` 8192, Off does not set it.

These tests do not run the model or prove that Gemma is responsive.
