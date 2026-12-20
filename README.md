<p align="center"><img src="docs/assets/icon.png" alt="Kovrelon Studio" width="80"></p>
<h1 align="center">Kovrelon Studio</h1>
<p align="center">Local environment for Ollama on Windows. Communicate with models, work on projects, and control your computer with explicit access control.</p>
<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0--rc.3-8055e9" alt="Version 1.0.0-rc.3">
  <img src="https://img.shields.io/badge/platform-Windows%2010%2F11-1486ad" alt="Windows 10 and 11">
  <img src="https://img.shields.io/badge/license-MIT-37a879" alt="MIT">
  <img src="https://img.shields.io/badge/models-Ollama-373a4a" alt="Ollama">
</p>
<p align="center"><a href="#quick-start">Quick start</a> · <a href="docs/README.md">Documentation</a> · <a href="TEST_REPORT.md">Tests</a> · <a href="KNOWN_ISSUES.md">Known issues</a></p>

![Chat Kovrelon Studio](docs/assets/studio-chat-current.png)

## Features

| Section | Features |
| --- | --- |
| Chat | Local models, Markdown, code, documents, images, and history |
| Projects | Files, search, reviewable edits, and command checks |
| Computer Use | Monitor windows, view activities, control access, pause and stop |
| Search | Page reading, sources, date checks, and backup providers |
| More | Skills, media, MCP, and Performance Lab |

### Computer Use

![Computer Use workspace](docs/assets/studio-computer-current.png)

The task is launched with the selected access level. The workspace shows the connection status and progress. File and desktop operations require appropriate permissions.

## Quick start

Requires Windows 10/11, [Node.js 22+](https://nodejs.org) and [Ollama](https://ollama.com/download). Models are downloaded separately.

```powershell
git clone https://github.com/tsyeyeywy-jpg/kovrelon-studio.git
Set-Location kovrelon-studio
.\INSTALL_KOVRELON.cmd
.\START_KOVRELON.cmd
```

Open `http://127.0.0.1:3210`. To stop, use `.\STOP_KOVRELON.cmd`. The desktop version can be built with the command `.\BUILD_STUDIO.ps1 -Reliability`. Installation and configuration instructions can be found in [documentation](docs/README.md).

## Development and testing

```powershell
.\INSTALL_KOVRELON.cmd --dev
npm run typecheck
npm test
npm run build
```

The last local test passed 457 server, 20 client and 8 integration tests with Ollama. The conditions and boundaries of the tests are described in [TEST_REPORT.md](TEST_REPORT.md). Integration tests require installed models and variables `NEXUS_TEST_MODEL` and `NEXUS_TEST_VISION_MODEL`.

## Documents

- [Architecture](ARCHITECTURE.md) and [development plan](AGENT_ROADMAP.md)
- [Known restrictions](KNOWN_ISSUES.md) and [change history](CHANGELOG.md)
- [Rules of participation](CONTRIBUTING.md), [license MIT](LICENSE) and [notices](NOTICE)

Kovrelon Studio works with a local server on `127.0.0.1`. Web search is enabled separately. Windows Installer is not yet signed, and live reading of Google results may require user verification.

