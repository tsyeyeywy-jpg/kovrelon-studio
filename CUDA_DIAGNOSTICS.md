#CUDA: measured 2026-12-18

## Device

- GPU: NVIDIA GeForce RTX 3060, 12288 MiB.
- Driver: 610.88.
- Free before loading the model: 10814 MiB. During the response to `num_ctx` 2048, 11988 MiB are occupied, 126 MiB are free.
- Runner in the log: `llama-server-cuda_v13` (Ollama build 0.40.24).
- The CPU mode was not specifically turned on and was not registered in the environment. The variables `OLLAMA_LLM_LIBRARY`, `OLLAMA_FLASH_ATTENTION`, `CUDA_VISIBLE_DEVICES` were not changed.

## Where the process died

File: `%USERPROFILE%\AppData\Local\Ollama\server.log`, 08:52:10.

```
CUDA error: shared object initialization failed
...\ggml-cuda.cu:115
function ggml_cuda_flash_attn_ext_mma_f16_case_impl
...\fattn-mma-f16.cuh:2194
cudaFuncSetAttribute(..., cudaFuncAttributeMaxDynamicSharedMemorySize, nbytes_shared_total)
exit status 0xc0000409
```

Before this, in the same run: `n_ctx = 8192`, warning `Gemma4Assistant requires ctx_other` (memory probe), main model and draft layers were loaded on the GPU. The `0xc0000409` code here coincides with a CUDA runner crash, rather than a separate buffer overflow in the Kovrelon code.

The Windows event log and WER dumps were not taken in this measurement: the stack is already in the Ollama log, and replay 8192 was not started.

## What answered without falling

| num_ctx | HTTP | Result |
|---|---|---|
| 2048 | 200 | slot created, 2 tokens, 20/80 CPU/GPU, free ~126 MiB VRAM |
| 4096 | 200 | text `pong`, thinking disabled by request, 2 tokens, loading 31.5 s |
| 8192 | 500 at 08:52 | process `llama-server` exited, see stack above |

The speed on 2048 was about 0.09 tokens/s per generation: the card is almost full, part of the model is in system memory. This is not an “entire model in VRAM”.
