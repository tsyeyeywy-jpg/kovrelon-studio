# Разбор падения Gemma 4 26B

Дата замера: 2026-12-18. Модели и чаты не удалялись.

## Исходная ошибка

На скриншоте Ollama сразу две строки:

1. `llama_init_from_model: failed to initialize the context: Gemma4Assistant requires ctx_other to be set (this warning is normal during memory fitting)`
2. `CUDA error: shared object initialization failed` и завершение `llama-server` с кодом `0xc0000409`.

Это не одна ошибка. Первая — зонд подбора памяти в llama.cpp: у Gemma 4 есть отдельный черновик assistant/MTP, и он отказывается создавать контекст, пока нет контекста основной модели. В [llama.cpp #24343](https://github.com/ggml-org/llama.cpp/issues/24343) это описано как сообщение зонда. Параметра `ctx_other` в `/api/chat` нет, и Kovrelon его не отправляет.

Вторая строка — смерть процесса. Код `0xc0000409` на Windows часто означает аварийный `abort` в CRT, а не доказанную дыру в приложении Kovrelon. В логе Ollama место падения указано явно:

`ggml_cuda_flash_attn_ext_mma_f16_case_impl` → `cudaFuncSetAttribute(..., cudaFuncAttributeMaxDynamicSharedMemorySize, nbytes_shared_total)`.

То есть CUDA не смогла выставить динамическую разделяемую память ядра Flash Attention и оборвала раннер. Тот же класс сбоев описан в [ollama #18232](https://github.com/ollama/ollama/issues/18232) и [llama.cpp #26246](https://github.com/ggml-org/llama.cpp/issues/26246).

## Что было на машине до правок

| | |
|---|---|
| ОС | Windows NT 10.0.26300 |
| Node.js | 24.19.0 |
| Electron в `desktop/node_modules` | 45.8.1 |
| Ollama | 0.40.24 (новее 0.40.4, которым закрывали другой симптом `gemma4:12b`) |
| Драйвер NVIDIA | 610.88 |
| GPU | RTX 3060, 12288 МиБ, свободно на старте 10814 МиБ |
| RAM | 31.9 ГБ, свободно 13.6 ГБ |
| Модель | `gemma4:26b`, 25.2B, Q4_K_M, файл около 18 ГБ |
| Контекст в карточке модели | 262144 |
| Возможности `/api/show` | completion, vision, tools, thinking только вкл/выкл, по умолчанию thinking включён |
| Modelfile | `RENDERER gemma4`, `PARSER gemma4`, есть `DRAFT` (assistant) и проектор CLIP |
| Загруженные модели до замера | нет |

Ollama на 12 ГБ сам ставит запасной контекст 4096 (`vram-based default context` в `server-1.log`). Kovrelon до этой правки мог подставить больший `num_ctx` из пресета инструментов (8192) и не объяснял падение раннера отдельно от обычной HTTP-ошибки.

## Что повторилось

Нативный `POST /api/chat`, `think: false`, `num_predict` 16–32, короткий текст «Reply with exactly: pong».

- **2048.** HTTP 200 за ~60 с. В логе слот `n_ctx = 2048`, 18 токенов промпта, 2 токена ответа, ~0.8 ток/с на промпте и ~0.09 ток/с на генерации. `ollama ps`: 20% CPU / 80% GPU. `nvidia-smi`: занято 11988 МиБ, свободно 126 МиБ. Предупреждение `ctx_other` в этом же запуске было, и процесс после него продолжил работу.
- **4096.** HTTP 200 за 32 с, ответ ровно `pong`, thinking пустой, `eval_count` 2, загрузка 31.5 с. Слот `n_ctx = 4096`.
- **8192.** В этой сессии заново не запускался. В `%USERPROFILE%\AppData\Local\Ollama\server.log` сегодня в 08:52 загрузка с `n_ctx = 8192` закончилась `CUDA error: shared object initialization failed` и `exit status 0xc0000409`, HTTP 500 на `/api/chat` через 1 мин 20 с. Повторять этот запуск не стали: он уже уронил раннер на этой же связке.

CLI `ollama run` отдельно не гонялся: Kovrelon ходит в тот же `/api/chat`, а не в OpenAI-совместимый слой. Слой OpenAI приложением не используется.

## Вывод

Падение принадлежит раннеру Ollama/llama.cpp на CUDA, когда Flash Attention инициализирует ядро при нехватке видеопамяти. Веса 18 ГБ не входят в 12 ГБ, часть слоёв живёт в RAM (на 2048 это было 20% CPU). Контекст 8192 в таком режиме сегодня уронил процесс. Контекст 2048 и 4096 в этом замере ответили.

Kovrelon не является источником `ctx_other` и не может починить ядро CUDA. Он может не просить заведомо опасный контекст и не делать вид, что падение процесса — обычная ошибка HTTP.

Гипотезы, которые замер не подтвердил как единственную причину: «Kovrelon шлёт `ctx_other`», «виноват только текст предупреждения assistant», «любой запрос к Gemma 4 26B на этой карте мёртв».
