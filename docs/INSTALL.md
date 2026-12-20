# Installation

## Requirements
- Windows 10/11 x64. Administrator rights are not needed.
- Node.js **22.13+** (LTS). The built-in `node:sqlite` eliminates the need for native modules and the compiler.
- Ollama: any current version. Kovrelon only accesses its API and does not configure anything in it.
- For video and audio (with Alpha 0.2) you will need FFmpeg: `winget install Gyan.FFmpeg`.

## Portable installation from archive
1. Unpack the archive into any folder, for example `D:\Kovrelon`.
2. Run `INSTALL_KOVRELON.cmd`. Script:
   - will check the version of Node.js and, if it is not there, will offer to install it via `winget` (only with your consent);
   - will install server dependencies via `npm ci --omit=dev` (about 36 MB). The web interface in the archive has already been assembled;
   - will find Ollama (`where ollama`, `%LOCALAPPDATA%\Programs\Ollama`, `D:\Ollama`) and check if it responds;
   - will report the value of `OLLAMA_MODELS`, but **will not change** it.
3. Run `START_KOVRELON.cmd`.

To build the project from sources, run `INSTALL_KOVRELON.cmd --dev`: dev dependencies will be installed and `npm run build` will be executed.

## Where the data is stored
Everything is in `<Kovrelon folder>\data\`:
| Path | What's there |
|---|---|
| `nexus.db` | SQLite: chats, messages, settings, overriding model capabilities |
| `uploads\` | Attached images |
| `logs\nexus.log`, `logs\console.log` | Server logs (secrets cut) |
| `backups\` | Database backups that UPDATE makes before each update |
| `config.json` | Optional configuration file (see CONFIGURATION.md) |

Ollama Kovrelon does not copy or move models: they remain where Ollama stores them (for example `D:\Ollama\Models`, if you specified `OLLAMA_MODELS`).

## Delete
Stop Kovrelon (`STOP_KOVRELON.cmd`) and delete the folder. Ollama and its models are not affected.
