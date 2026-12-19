# Contributing

Kovrelon Studio is a local-first Windows app for Ollama.

## Setup

```bat
INSTALL_KOVRELON.cmd --dev
npm run build
npm test
```

## Rules

- Keep user data in `data/` and never commit it.
- Do not commit `.env`, tokens, or model files.
- Mark mock tests as mock. A passing mock test is not a live Windows or Ollama result.
- Computer Use changes need the Windows helper and a real desktop check.

## Pull requests

Describe what changed, how it was tested, and what was not tested.
