# Context Engine - report (1.0.0-rc.2, 12/18/2026)

## Checks on Windows

Both the TypeScript checks and the build failed with code 0. The final run yielded 295 server tests and 11 UI tests. Real generations in Ollama 0.40.24 were tested separately. Test commands and boundaries are given in TEST_REPORT.md in the same folder.

## Roots of errors

| Error | The reason is in the code | What's done |
|---|---|---|
| `the prompt is longer than the context length currently available to the model` | 1) In a regular chat with tools enabled, each request included 16 tool descriptions ≈ 9.2 KB JSON (≈3 thousand tokens) + system prompt for tools ≈ 1.5 KB, and for Computer Use another ≈ 5.5 KB. 2) The ceiling of `contextCeiling` cut gemma4:26b until 2048. 3) The budget was calculated as 3 characters per token; for the Cyrillic alphabet it’s actually ≈ 2.2 - history was underestimated by ~25%. 4) Within one answer, the results of the tools were accumulated without recalculating the budget. 5) The error was not recognized (`http`). | Smart selection of tools; planner instead of ceiling; writing assessment + calibration according to `prompt_eval_count`; compression between rounds; error type `context_overflow` and one repetition with recalculation based on the actual context from `/api/ps`. |
| Conflict "requested 8192 / actual 2048" | Two notes in a row: tools preset `toolNumCtx` = 8192, then ceiling 2048. The model received 2048, and the interface showed 8192 as the target. | One selection point (`chooseContext`); in the inspector "requested/planned/actual from model (Ollama)". If Ollama has downloaded less than requested, a warning is given, and the following responses are counted after the fact. |
| `CUDA error: shared object initialization failed`, `llama-server process has terminated`, `0xc0000409` | According to the Ollama log: the Flash Attention core (`ggml_cuda_flash_attn_ext_mma_f16`) was unable to set dynamic shared memory at n_ctx 8192, when Ollama's automatic placement took up VRAM to ~126 MiB free. This is a runner glitch, not Kovrelon. | Kovrelon no longer allows Ollama to fill the map: if the model does not fit, it sends `num_gpu` (layers on the GPU) with extra VRAM (default 1 GiB). After a failure, write to the log; the next plan for this size puts ≤80% of the layers from the fallen configuration. Flash Attention is not affected. |

## How the context is selected

1. `/api/show` → geometry: layers, KV heads (including array by layers), K/V head size, sliding window (for gemma3/gemma4 without a template in GGUF - every 6th layer is global, as in llama.cpp).
2. KV cache = Σ by layers `kv_heads × (dK + dV) × ячейки × байт`; local layers are no larger than a window. KV type - from the setting (which is in `OLLAMA_KV_CACHE_TYPE` on the Ollama server).
3. Computation buffers: 320 MiB + working lines; without Flash Attention (or “unknown”) - plus a KQ matrix of one layer `ctx × batch × heads × 4`.
4. If weights + KV + buffers ≤ free VRAM (+ VRAM of loaded models that will be unloaded) − headroom → all on GPU, `num_gpu` is not sent.
5. Otherwise, layers on GPU = ⌊(available − buffers) / (weight of layer + KV of layer)⌋, the rest is in RAM; if the CPU needs more than free RAM - reserve (3 GiB), the size is not available with an explanation.
6. The profile decides which of the available ones: Auto - the smallest sufficient (from 4096), Fast - preferably entirely in VRAM, Balanced - from 8192, Long - the maximum stable, Eco - from 2048 and batch 256, Deep - as Balanced + budget reasoning.
7. The manually entered size is used as is, if there is enough RAM and not more than the maximum of the model; if memory cannot be assessed, it is launched at the user's discretion with a warning.

Expectation for `gemma4:26b` on RTX 3060 (calculation, not measured): with 13.6 GB of free RAM, 2048–8192 are available with ≈ half the layers on the GPU; 16384 is limited by RAM (on the CPU ≈ 10.7 GB). With ~20 GB of free RAM, 16384 is also available. The speed is lower than that of the model entirely in VRAM - this is the physics of 18 GB of weights on a 12 GB card.

## Recovery after a failure

`runner_crash` / `out_of_memory` before the first token: write to the log → unload the model (`keep_alive: 0`) → wait for Ollama response (up to 10 sec) → repeat 1: same context, 25% fewer layers on the GPU → repeat 2: smaller size if the request fits in it. Limit - setting (default 2). If part of the response has already arrived, it is saved; there is no automatic restart. In the tool cycle, only the fallen round is repeated: the results of already executed tools remain in history, actions are not performed a second time.

## Remaining restrictions

- Estimation for MoE and CUDA buffers is approximate. If Ollama returns an incomplete model size, the engine takes into account the previous placement for the matching context. If it is impossible to build a plan during idle time, the chat repeats the measurement after unloading this model.
- Kovrelon does not see Ollama server environment variables: KV type and Flash Attention are specified manually in the settings.
- Agent, Computer Use, Pipeline, Tool Test and Benchmark receive placement parameters from ContextEngine. Changing the context may cause a reload.
- The recall_history tool searches for words in the collapsed part of the current chat. Its call is tested with a mock model.
- Calibration starts with correction 1.0; the first responses of the new model are calculated using heuristics.

## Measurements

December 18, 2026, Windows 11, Ryzen 7 5700X, 32 GiB RAM, RTX 3060 12 GiB, Ollama 0.40.24, `gemma4:26b` Q4_K_M, ID `001e5dafc3c7`. Real generation via HTTP API Kovrelon. The context was set through the chat parameters. Time to first token (TTFT) and speed are taken from the inspector. The total time is measured from the generation request until the thread is closed. The minimums of free memory were obtained by sampling at the beginning, every 1.5 s and at the end. Short-term peaks between readings are possible.

### Before correction

One response at 2048 in 28,494 ms, then 9 scheduler failures before sending the request to the model. The first failure when trying 4096 after 177 ms - “The gemma4:26b model does not fit into the memory of this computer even with context 2048: Not enough RAM: ≈17.3 GB will be used on the CPU, 5.4 GB free (3.0 GB spare).” This is a local estimation error. There is no record of a runner falling for such a failure.

### After fixing memory accounting

Each request returned `pong`. The context from `/api/ps` matched the requested one. Parameters `think=false`, `temperature=0`, `num_predict=24`. Each response has 357 input tokens and only 2 output tokens, so these short responses are poorly suited for comparing long-running generation rates.

| Query and fact | num_gpu | Total, ms | TTFT, ms | current/s | Free VRAM, MiB | Free RAM, MiB | SIZE from ollama ps |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 2048 | 15 | 29014 | 26622 | 11,8 | 1601 | 6508 | 993 MB |
| 4096 | 14 | 28846 | 28406 | 12,9 | 1602 | 6088 | 961 MB |
| 8192 | 14 | 28848 | 28444 | 12,1 | 1976 | 5945 | 998 MB |
| 16384 | 13 | 29805 | 29364 | 11,9 | 2066 | 5583 | 1.0 GB |

For all four runs, `ollama ps` showed `100% GPU` at about 1 GB for a model of about 18 GB. These figures do not reflect the full placement of the scales. `num_gpu` - number of requested layers. The exact shares of CPU/GPU memory are not determined from these data. The result 16384 confirms the ability to work with the current load. Conditions for other sessions may vary.

### Additional live scenarios

- “Hello” in auto mode gave 4096, `num_gpu=14`, `tools.count=0`, TTFT 28,393 ms, 21.3 current/s.
- A story of 99 synthetic messages and a question. The compression worked, the answer is “VEGA”. The code has been repeated throughout history. Rechecking with the available history tool took 61,548 ms, 4096, `num_gpu=15`. The search call itself is not confirmed here.
- Auto-continue at `num_predict=16`. At first, at the border of the parts it turned out to be “1415”. After correction, three continuations in 4099 ms produced numbers 1–24 with spaces without gaps, repeats, or splices.
- A message of 75,000 characters at 2048 was rejected before generation in 236 ms with `request_too_large`. Estimated 23,064 text tokens and 339 instruction tokens. The original request is not truncated.
- Created a PDF of 105 pages. Found code `RIVER-729` from page 93 in 4824 ms at 4096.
- File tools at 8192 created `hello.txt` and `bye.txt` in the test chat folder in 36,041 ms. The contents were read from disk and matched `hello` and `bye`. There are 14 tool definitions in the query. The call to `request_tools` is not fixed in this scenario.
- After launching the updated application on 3210, the control chat at 4096 and `num_gpu=15` received `pong` in 30,649 ms (5361 MiB free before request) and `ok` in 887 ms (6714 MiB). TTFT 28,263 and 582 ms respectively. In both cases, the actual context is 4096. The diagnostic chat has been moved to the archive.
- Checking a long history with 9040 characters in the old answer at 4096 and the auto-compression threshold of 95% in the test database. While the estimate has 3032 tokens, Ollama's response only has 370 input tokens. Received `pong`, only `ok` in the log. This test does not prove that the old answer was completely included in the model. There was no recovery from the error in this launch.

## Mock tests and recovery verification

`node recovery-test.mjs simulated_crash` caused one synthetic error `runner_crash` before the first token in the test client on 33327. The replay was indeed performed on the local Gemma. Journal in chronological order - `runner_crash (4096, 15) → recovery (4096, 11) → recovered (4096, 11) → ok (4096, 11)`. Reply `pong` in 32,140 ms, TTFT 29,809 ms, 11.6 current/s. Free memory minimums are 1581 MiB VRAM and 4686 MiB RAM. The context remained 4096. There was no real crash in CUDA. The working client on 3210 was not replaced.
