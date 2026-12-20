# Performance Lab

## Monitoring
- Source - `nvidia-smi --query-gpu=... -lms 1000`. The process starts only while the “Monitoring” tab is open or a benchmark is running, and stops immediately after. Nothing changes in the driver, Windows or Ollama.
- Shows GPU load, video memory, temperature, power, frequencies, CPU, RAM and models in Ollama memory with a share in VRAM.
- If nvidia-smi is not in PATH, specify the path in Settings (usually `C:\Windows\System32\nvidia-smi.exe`).
- The “Define” button in Settings offers a hardware preset based on VRAM capacity: up to 7 GB - RTX 4050 6 GB, up to 13 GB - RTX 3060 12 GB, up to 17 GB - 16 GB, more - 24 GB.

## Model benchmarks
- Warm-up (optional) loads the model with the same `num_ctx` as frozen so Ollama doesn't reload it.
- Each run: temperature 0, seed 42, reasoning disabled if the model allows it (otherwise the minimum level, marked).
- The speed of generation and processing of the prompt is from the counters of Ollama itself (`eval_count / eval_duration`, `prompt_eval_count / prompt_eval_duration`). Time until the first token is given by the hour. The result is the median of the runs.
- Peak VRAM, load, temperature and power are recorded, model share in VRAM, Ollama version. Measurements against the test server are marked MOCK.
- Close games and other GPU tasks: Kovrelon will warn you if there was generation in the chat during the measurement.

## Frame logs (frametime)
Supported formats (identified by title):
- **PresentMon / CapFrameX / OCAT** - column `MsBetweenPresents` (or `FrameTime`).
- **MangoHud** - CSV with a preamble about the system and a column `frametime`.
- **Custom CSV (CognacEngine)** - column `frametime`, `frame_time`, `frametime_ms`, `ft`, `ft_ms`, `frame_ms`, `ms`, `dt`, `delta`; or only time marks (`time`, `timestamp`, `TimeInSeconds`) - then the frame time is calculated as the difference of adjacent marks.
- Plain text: one number per line. Separators `,` `;` and tabs; with `;` and tabs, a decimal point is allowed.

Units: by column name, otherwise automatically by median (less than 0.5 → seconds, more than 2000 → microseconds), with a mark. They can be set manually.

The recommended format for CognacEngine is one line per frame:
```
frame,ft_ms
0,16.71
1,16.65
```

### How metrics are calculated
| Metric | Formula |
|---|---|
| Average FPS | number of frames ÷ total time (not average instant FPS) |
| 1% low | 1000 ÷ average time of worst 1% frames |
| 0.1% low | 1000 ÷ average time of worst 0.1% frames |
| FPS by P99 / P99.9 | 1000 ÷ 99th / 99.9th percentile frame time (second common definition of "1% low"; both are shown) |
| Percentiles | linear interpolation based on sorted frame times |
| Frieze | frame is longer than the median of 60 previous frames by N times (default 2) and at least by M ms (default 4) |
| FPS by second | number of frames completed in each second of recording |

The frame time graph is thinned out to 2000 points by a minimum-maximum strip, so single peaks remain visible. Each graph has a tabular view.

### Comparison
Up to 4 entries; The first one marked is the base. Percentages show the change relative to the base, and “better/worse” takes into account the direction: for FPS more is better, for frame time and freezes - less.
