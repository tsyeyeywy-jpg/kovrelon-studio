# CUDA: замер 2026-12-18

## Устройство

- GPU: NVIDIA GeForce RTX 3060, 12288 МиБ.
- Драйвер: 610.88.
- Свободно до загрузки модели: 10814 МиБ. Во время ответа на `num_ctx` 2048 занято 11988 МиБ, свободно 126 МиБ.
- Раннер в логе: `llama-server-cuda_v13` (сборка Ollama 0.40.24).
- CPU-режим специально не включался и в окружение не прописывался. Переменные `OLLAMA_LLM_LIBRARY`, `OLLAMA_FLASH_ATTENTION`, `CUDA_VISIBLE_DEVICES` не менялись.

## Где умер процесс

Файл: `%USERPROFILE%\AppData\Local\Ollama\server.log`, 08:52:10.

```
CUDA error: shared object initialization failed
...\ggml-cuda.cu:115
function ggml_cuda_flash_attn_ext_mma_f16_case_impl
...\fattn-mma-f16.cuh:2194
cudaFuncSetAttribute(..., cudaFuncAttributeMaxDynamicSharedMemorySize, nbytes_shared_total)
exit status 0xc0000409
```

Перед этим в том же запуске: `n_ctx = 8192`, предупреждение `Gemma4Assistant requires ctx_other` (зонд памяти), слои основной модели и черновика грузились на GPU. Код `0xc0000409` здесь совпадает с аварийным завершением CUDA-раннера, а не с отдельным переполнением буфера в коде Kovrelon.

Журнал событий Windows и дампы WER в этом замере не снимались: стек уже есть в логе Ollama, а повтор 8192 не запускался.

## Что ответило без падения

| num_ctx | HTTP | Результат |
|---|---|---|
| 2048 | 200 | слот создан, 2 токена, 20/80 CPU/GPU, свободно ~126 МиБ VRAM |
| 4096 | 200 | текст `pong`, thinking выключен запросом, 2 токена, загрузка 31.5 с |
| 8192 | 500 в 08:52 | процесс `llama-server` завершился, см. стек выше |

Скорость на 2048 была около 0.09 токена/с на генерации: карта почти заполнена, часть модели в системной памяти. Это не «модель целиком в VRAM».
