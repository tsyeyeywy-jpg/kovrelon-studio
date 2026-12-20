#Voice

Recognition remains local whisper.cpp (ffmpeg + `whisper-cli` + ggml file). If they are not there, the panel directly says that recognition is not configured and does not send anything anywhere. Cloud STT is not connected. Faster-Whisper and Piper are not installed.

Voice acting - Windows voices (`speechSynthesis`). In the list of settings you can see which voice is local and which is marked by the system as network. Separate Russian, Ukrainian and English voices only appear if they are installed on Windows. The “Check Voice” button plays one phrase and does not prove recognition.

The microphone button in the input field opens the **Kovrelon Voice** panel. Recording occurs only while the panel is open and “Microphone” is pressed (or the word “Carpet” is turned on, and then only with the panel open). The recording file is stored in a temporary folder for the duration of recognition and is deleted. Level strips are taken from `AnalyserNode` of this microphone; They don't play on their own during idle time.

Modes:

- Dictation - the text goes into the field, the message does not go away on its own.
- Conversation - the text goes into the current chat, the finished answer is read aloud. The new recording interrupts the speech.
- Team - the same chat, with the tools and confirmations that are already included. Phrases like “open Steam” are not protected by the list. The words “stop”, “stop”, “cancel”, “return control”, `stop`, `cancel` are processed in the panel and stop generation without waiting for the model. “Take Back Control” additionally pauses the user’s Computer Use. Esc and Ctrl+Shift+F12 are not replaced by voice.

Wake word is disabled by default. While it is on, the panel writes this. There is no background recording when the panel is closed.

The live microphone, device change and phrases in three languages were not tested in this run: a report on them will appear only after the actual run.
