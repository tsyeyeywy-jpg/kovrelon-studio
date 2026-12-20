# Media: video, audio, transcription

## What needs to be installed
| Program | Why | How to put |
|---|---|---|
| FFmpeg + ffprobe | metadata, stills, clips, previews, WAV | `winget install Gyan.FFmpeg` |
| whisper.cpp (`whisper-cli.exe`) + model `ggml-*.bin` | local transcription | releases at github.com/ggml-org/whisper.cpp; models `ggml-base.bin` (fast) or `ggml-small.bin` (more accurate) |
| Tesseract OCR (optional) | PDF scan recognition | installer UB Mannheim; `pdftoppm` from poppler is also needed |

Paths can be specified in **Settings → Media and Documents**; empty field - search in PATH. Kovrelon runs these programs without a shell and does not send anything to the network.

## Working with video
- Upload up to 8 GB. MP4/WebM are played in the browser; MKV/AVI are shown frame by frame, the “Create MP4 Preview” button makes a playable copy.
- The frame-by-frame step follows the frame rate of the **container**. These are not FPS games: the video recording frequency does not say anything about the rendering frequency. For FPS, use frame logs in Performance Lab.
- Background tasks (previews, clips, analysis) go one at a time. The “Pause background tasks” switch in Settings stops new tasks, for example, while playing.

## Frame analysis by model
- You need a vision model (for example `gemma3:4b`, `gemma3:12b`, `qwen2.5vl:7b`). Without vision, the analysis does not start.
- The model receives **individual frames** with timecodes, not video. The report says so, and also indicates whether audio transcription was involved.
- Modes: fast, balanced, detailed, interval, manually selected frames; search for scene changes; the "gameplay" mode asks you to list suspicious rendering artifacts with confidence.
- The more frames, the longer: on the RTX 3060 you should start with the “fast” mode.

## Transcription
- Audio is extracted to WAV 16 kHz mono and transferred to whisper.cpp. Language: auto, ru, uk, en.
- The result can be edited, searched for, clicked on a segment to jump to the moment, and exported to SRT, VTT or TXT.

## Limitations
- Hardware decoding is not used.
- whisper.cpp and tesseract did not run in the development environment; their work is tested on your PC.
