# Development log

## 2026-12-17 — Alpha 0.1

**Solutions**
- **node:sqlite instead of better-sqlite3**: on Windows, no compiler or native assemblies are needed, installation is just `npm ci`. Requires Node 22.13+.
- **Fastify + SSE**: generation occurs through `POST /generate` and Server-Sent Events. Closing the tab or calling `/streams/:id/stop` interrupts the fetch to Ollama, and generation on the Ollama side actually stops (tested: the mock sees the connection being closed).
- **Partial answers** are saved every 1.5 s. A message that is stuck in the `streaming` status after crashing will receive the `interrupted` status upon startup.
- **Capabilities** are taken from `capabilities` to `/api/show`. Without this field (old Ollama), a conservative heuristic is used, marked `inferred`. Models without `vision` do not receive images, even if the user has attached them.
- **Images**: Ollama only reliably decodes PNG and JPEG, so other formats are converted in the browser. The server checks the signature and dimensions.
- **Web dependencies** are moved to devDependencies: they are just compiled into a bundle, and the runtime installation weighs about 36 MB.

**Errors found and corrected**
- SSE hung: `IncomingMessage` in Node emits `close` immediately after reading the request body, and not when the client disconnects. Disconnection is now tracked by `ServerResponse.close` and `writableFinished`.
- The global rule `:focus-visible` overlapped Tailwind utilities (outside the layer), causing the input field to have a double border. The rule has been moved to `@layer base`.
- In lucide 1.x there are no longer branded icons (`Github`), instead `GitBranch` is used.

**Limitations (honestly)**
- Ollama and GPU were missing in the development environment. All autotests in the CI environment are mocks. Real integration tests have been prepared, but have not been run.
- `.cmd` scripts were not executed on Windows.
- Sections “Projects”, “Media”, “GitHub” and “Performance Lab” - stubs with a plan. PLAN, BUILD and MEDIA are disabled until their tools appear.
- Tool calls models are displayed but not executed (agent planned for Alpha 0.4).
- There is no monitoring of GPU, VRAM and temperature yet. Only the model placement from `/api/ps` is shown, with an explicit note that this is not a GPU load.

**Next - Alpha 0.2**: documents (PDF, DOCX, CSV, logs), FFprobe and FFmpeg, frame extraction with timecodes, audio and transcription, media space.

## 2026-12-17 — Beta 0.5.0

**Solutions**
- **nvidia-smi on request**, in `-lms` mode: one long-lived process while there is a listener, instead of background polling. During gameplay, Kovrelon does not sample anything if the tab is closed.
- **Benchmark on Ollama counters**, not browser timer: eval_duration does not include networking and model loading. Warming up is done with the same num_ctx, otherwise Ollama reloads the model and the first run is wrong.
- **Frametime stored as Float64** in `data/perf/<id>.f64`: recalculation with a different frieze threshold does not require re-parsing the CSV.
- **Two definitions of 1% low** are shown side by side because the tools (CapFrameX, PresentMon, MangoHud) calculate differently.
- **Compatibility by model metadata** rather than by family name: `/api/show` of new Ollama versions reports `thinking.values`.

**Errors found and corrected**
- Routes without try/catch returned 500 for validation error zod → global error handler, 400.
- Real integration tests counted the mock server on 11434 as real Ollama → now skipped with version `*mock*`.
- FPS by seconds: a frame ending exactly on the second boundary fell into the next one.
- The first CPU measurement after the start of monitoring gave a false spike.

**Limitations (honestly)**
- GPU, nvidia-smi, Ollama and Windows are absent in the development environment: monitoring and benchmarks are tested on simulations, real numbers are only from an RTX 4050 laptop.
- Project memory - manual notes, without semantic search.
