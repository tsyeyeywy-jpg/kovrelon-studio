# Inference compatibility

## gemma4:26b on Ollama 0.40.24

Card `/api/show` (not a guess):

- architecture `gemma4`, 25.2B, Q4_K_M, card context 262144;
- capabilities: completion, vision, tools, thinking with values only `false` and `true`, default `true`;
- there is a CLIP projector (~573M) and a draft `gemma4-assistant` in the Modelfile (`DRAFT`).

This model does not have six levels of reasoning. Ultra and Maximum remain additional Kovrelon passes and now have their own ceiling `num_predict` (8192) rather than an unlimited output. High - 12288, Medium - 8192, Low - 4096. Off does not set the ceiling.

## What Kovrelon does after editing

If the model file is greater than 92% of measured VRAM:

- ratio ≥ 1.4 (18 GB to 12 GB) → `num_ctx` not higher than 2048;
- less → not higher than 4096;
- the replacement is written in the response notes, and not silently;
- other loaded models are unloaded, other processes are not affected;
- if the runner still died, but there was no text yet and the context was greater than 2048, one repeat for 2048. There is no third;
- the picture still does not go to the model without the capability `vision` (`buildCompatibleRequest`).

If nvidia-smi is silent, the model larger than 14 GB is limited to 4096 with an explicit note that VRAM is not measured.

## Other models

In `ollama list` there was only `gemma4:26b` on this machine. Qwen, Gemma 3 and the smaller Gemma 4 were not downloaded or raced. It is impossible to say that the drop is common for all models: log 08:52 refers to the `gemma4:26b` blob.

## Limitation

The context 8192 for this model on this card was already dropped by CUDA today. The app no ​​longer selects it itself for 18GB by 12GB. If the user manually cannot get 8192, this is a consequence of the measurement, and not a hidden ban “forever for all GPUs”: on a map where the weights are included entirely, the ceiling of 2048 is not set.
