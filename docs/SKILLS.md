#Skills

A skill is a named set of application tools and functions. The Skills page shows for each:

- **status** - calculated based on what is actually on the computer: models and their capabilities from Ollama, ffmpeg/ffprobe, whisper.cpp, nvidia-smi, login to GitHub, Windows for Computer Use;
- the necessary capabilities, tools and rights;
- switch - for all chats or only for the selected project.

| Status | Meaning |
|---|---|
| Ready | everything you need found |
| Need setup | there is not enough model or program, a hint is nearby |
| App only/Windows | works only in Kovrelon on Windows |

A disabled skill removes its tools from what is offered to the model (for example, turn off the Document Generator - the model will not receive `create_document` and `create_zip`).

## Built-in skills

File Creator, Code Editor, Project Analyzer, Document Generator, Build & Test, GitHub Integration, Image Analysis, Video Analysis, Audio Transcription, Document Analysis, Performance Analysis, Computer Use.

## Your skills

- “New skill”: name, description, instructions for the model and checkboxes of allowed tools.
- “Import file”: `.md` (with title or front matter `name/description`) or `.json` (`name`, `description`, `instructions`).
- If the skill file itself asks for tools or rights (`tools:`, `allowed-tools:`, `permissions`), **they are not issued**: Kovrelon shows what was requested, and you mark what you need.
- Skill instructions are added to the system prompt with the note "they do not give new rights and tools." Confirmations for deletions, commands and edits in projects remain.

Extension file format with version and permissions: [SKILL_EXTENSIONS.md](SKILL_EXTENSIONS.md).
