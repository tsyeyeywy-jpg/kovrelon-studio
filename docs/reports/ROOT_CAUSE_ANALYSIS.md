# Analysis of the fall of Gemma 4 26B

Measurement date: 2026-12-18. Models and chats were not deleted.

## Original error

There are two lines in the Ollama screenshot:

1. `llama_init_from_model: failed to initialize the context: Gemma4Assistant requires ctx_other to be set (this warning is normal during memory fitting)`
2. `CUDA error: shared object initialization failed` and completion of `llama-server` with code `0xc0000409`.

This is not one mistake. The first is the memory selection probe in llama.cpp: Gemma 4 has a separate assistant/MTP draft and refuses to create a context unless there is a main model context. In [llama.cpp #24343](https://github.com/ggml-org/llama.cpp/issues/24343) this is described as a probe message. There is no `ctx_other` parameter in `/api/chat`, and Kovrelon does not send it.

The second line is the death of the process. The code `0xc0000409` on Windows often means an emergency `abort` in the CRT, and not a proven hole in the Kovrelon application. In the Ollama log, the crash location is clearly indicated:

`ggml_cuda_flash_attn_ext_mma_f16_case_impl` → `cudaFuncSetAttribute(..., cudaFuncAttributeMaxDynamicSharedMemorySize, nbytes_shared_total)`.

That is, CUDA was unable to set the dynamic shared memory of the Flash Attention kernel and terminated the runner. The same class of failures is described in [ollama #18232](https://github.com/ollama/ollama/issues/18232) and [llama.cpp #26246](https://github.com/ggml-org/llama.cpp/issues/26246).

## What was on the car before the changes

| | |
|---|---|
| OS | Windows NT 10.0.26300 |
| Node.js | 24.19.0 |
| Electron in `desktop/node_modules` | 45.8.1 |
| Ollama | 0.40.24 (newer than 0.40.4, which was used to cover another symptom `gemma4:12b`) |
| NVIDIA Driver | 610.88 |
| GPU | RTX 3060, 12288 MiB, free at launch 10814 MiB |
| RAM | 31.9 GB, free 13.6 GB |
| Model | `gemma4:26b`, 25.2B, Q4_K_M, file about 18 GB |
| Context in the model card | 262144 |
| Features `/api/show` | completion, vision, tools, thinking only on/off, thinking on by default |
| Modelfile | `RENDERER gemma4`, `PARSER gemma4`, there is `DRAFT` (assistant) and CLIP projector |
| Loaded models before measuring | no |

Ollama on 12 GB itself places a spare context 4096 (`vram-based default context` in `server-1.log`). Before this edit, Kovrelon could substitute a larger `num_ctx` from the tools preset (8192) and did not explain the crash of the runner separately from a regular HTTP error.

## What happened again

Native `POST /api/chat`, `think: false`, `num_predict` 16–32, short text “Reply with exactly: pong”.

- **2048.** HTTP 200 in ~60 s. In the log there is slot `n_ctx = 2048`, 18 prompt tokens, 2 response tokens, ~0.8 current/s on prompt and ~0.09 current/s on generation. `ollama ps`: 20% CPU / 80% GPU. `nvidia-smi`: 11988 MiB occupied, 126 MiB free. There was a warning `ctx_other` in the same run, and the process continued to work after it.
- **4096.** HTTP 200 in 32 s, response exactly `pong`, thinking empty, `eval_count` 2, loading 31.5 s. Slot `n_ctx = 4096`.
- **8192.** Did not restart in this session. In `%USERPROFILE%\AppData\Local\Ollama\server.log` today at 08:52 the download from `n_ctx = 8192` ended with `CUDA error: shared object initialization failed` and `exit status 0xc0000409`, HTTP 500 on `/api/chat` after 1 min 20 s. They did not repeat this launch: he had already dropped the runner on the same bunch.

CLI `ollama run` did not run separately: Kovrelon goes to the same `/api/chat`, and not to the OpenAI-compatible layer. The OpenAI layer is not used by the application.

## Conclusion

The crash belongs to the Ollama/llama.cpp runner on CUDA when Flash Attention initializes the kernel when there is insufficient video memory. Weights of 18 GB are not included in 12 GB; some of the layers live in RAM (at 2048 it was 20% CPU). Context 8192 in this mode dropped the process today. Context 2048 and 4096 responded in this measurement.

Kovrelon is not the source of `ctx_other` and cannot fix the CUDA kernel. It may not ask for a known dangerous context and not pretend that the process crash is a normal HTTP error.

Hypotheses that the measurement did not confirm as the only reason: “Kovrelon sends `ctx_other`”, “only the assistant warning text is to blame”, “any request to Gemma 4 26B on this card is dead.”
