# Setting

Order of precedence: default values < `data\config.json` < environment variables < settings in the interface (only for Ollama address and UI parameters).

## Environment variables
| Variable | Default | Description |
|---|---|---|
| `NEXUS_HOME` | launch folder | Installation root; the data is in `%NEXUS_HOME%\data` |
| `NEXUS_DATA_DIR` | `%NEXUS_HOME%\data` | Separate data folder |
| `NEXUS_PORT` | `3210` | Web interface port (START and STOP take this into account) |
| `NEXUS_HOST` | `127.0.0.1` | Binding address. Non-loopback address is rejected unless `NEXUS_ALLOW_LAN=1` |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Ollama Address |
| `NEXUS_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`, `silent` |
| `NEXUS_DEV_ORIGINS` | — | Additional allowed Origin separated by commas (for `vite dev`) |

## data\config.json
```json
{
  "port": 3210,
  "ollamaUrl": "http://127.0.0.1:11434",
  "maxImageBytes": 20971520,
  "maxImagesPerMessage": 8,
  "requestTimeoutMs": 15000,
  "logLevel": "info"
}
```

## Settings in the interface
- **Ollama address.** Saved in the database and overrides `OLLAMA_URL`.
- **Default model**, **keep-alive** (`5m`, `30s`, `0` - unload immediately, `-1` - keep in memory).
- **Language** (ru, uk, en), **theme**, **accent color**.
- **Low consumption mode.** Disables animations and background polling. Convenient to turn on during games or benchmarks.

## Model parameters in chat
Set for each chat in the right panel. An empty field means the model or Ollama default is used. Parameters that the model does not support are not shown as working and are not sent (for example, reasoning for models without thinking). `num_ctx` is limited to the maximum of the model from `/api/show`.

Presets: FAST CHAT (4k context), CODING (16k), DEEP ANALYSIS (32k + think), LOW MEMORY (2k, keep-alive 1m), VISION (8k), PROJECT AGENT (16k, low temperature). The Reset button returns the model to its default values.
