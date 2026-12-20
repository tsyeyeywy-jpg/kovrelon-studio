# Kovrelon Studio for Windows · 1.0.0-rc.3

[Home](../README.md) · [Study and tests](assets/studio-tests.png) · [Plan Mode](assets/studio-plan.png)

## First steps

Run **Kovrelon Studio.exe** from the entire `win-unpacked` folder or install the program via `KovrelonStudio-Setup.exe`. Both options are collected in `desktop/release-studio`. Local responses require a running Ollama with the model loaded. To open websites you will need internet.

- Click on the model name in the banner to go to the models. Under the input field you can select a model and level of reflection. Support for reflection varies by model. The weights did not change.
- Above the input field, switch between chat, code, plan, build, review, optimization, vision and media. Tool rights are set separately.
- For your own instructions, open "Skills". The library of prompts is available from the start page. Press Ctrl+K to search for commands.

## Study and tests

Click "Open test" on the main page. There are Na Urok, Vseosvita, Classroom and Google Forms. You can paste another HTTPS link and save it under your own name. In the “Chat” mode, try “Open the test for the Lesson” or “Open the test https://example.org/quiz». Check the address before going. Authorization, entering the code and sending responses are performed on the site itself.

![Study section](assets/studio-tests.png)

For self-test, select a TXT or MD file with one pair per line.

```text
Capital of Ukraine? :: Kyiv
2 + 2 :: 4
```

In TSV, separate fields with tabs. For multiple choice questions, use JSON.

```json
{"questions":[{"prompt":"2 + 2","choices":["3","4","5"],"answer":"4"}]}
```

PDF and DOCX must contain the extracted text. If the text does not contain marked pairs, open it in chat for analysis. Scans without a text layer will need recognition. A limited fragment of text is transmitted to the chat.

## Computer management and projects

In the Computer Use section, open Precise Control, select a window, take a snapshot and specify the element on it. To search by description, you need a model with vision. Check the marker before confirming the click. If the content has changed, update the snapshot.

For code tests, open Projects → Project Tests. Specify a trusted folder, check the proposed command and confirm its launch. JavaScript, Rust, Python with pytest, Go, Maven and .NET projects are supported. You need installed tools for the appropriate language. Tests execute the project code on your computer.

## Build from source

The full version uses Electron, React and a local Node.js server. The `native` Rust module handles commands, local tests, running project checks, and a separate Windows control window. Browser mode without Electron is limited to the web interface.

Requires Windows x64, Node.js 22.13 or later, npm, stable Rust with support for the 2024 edition, and an appropriate C/C++ compiler for Windows. In PowerShell, from the root of the clean copy, run

```powershell
npm ci
npm ci --prefix desktop
.\BUILD_STUDIO.ps1
```

The script uses separate directories `desktop/studio-pack` and `desktop/release-studio`. Before rebuilding, close the version from `release-studio`. Installer without digital signature.

```powershell
npm run typecheck
npm test
cargo test --manifest-path native/Cargo.toml --release --locked
```

Checks with real Ollama and the desktop are run separately. For these, set `$env:KOV_MODEL` with the name of the installed model and add `-- --include-ignored --test-threads=1` to the cargo test command.

