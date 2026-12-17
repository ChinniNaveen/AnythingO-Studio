"""Speech to text for Flows' microphone button, with Faster-Whisper on this PC.

Started once by Flows and kept running, so the model loads only once:

    python listen.py <model folder> [cpu|cuda]

Then Flows writes one WAV file path per line, and this answers one JSON line each:
{"text": "..."} or {"error": "..."}. It prints {"ready": true} once the model is loaded.
It runs on the processor by default, so it never competes with ComfyUI for the graphics card.
"""
import json
import sys


def say(data):
    sys.stdout.write(json.dumps(data, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main():
    if len(sys.argv) < 2:
        say({"error": "Usage: listen.py <model folder> [cpu|cuda]"})
        return 2
    folder = sys.argv[1]
    device = sys.argv[2] if len(sys.argv) > 2 else "cpu"
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        say({"error": "This Python does not have faster_whisper installed."})
        return 1
    try:
        model = WhisperModel(folder, device=device, compute_type="int8" if device == "cpu" else "float16")
    except Exception as error:  # noqa: BLE001 - shown to the person in plain words
        say({"error": f"Could not load the speech model: {error}"})
        return 1
    say({"ready": True})
    for line in sys.stdin:
        wav = line.strip()
        if not wav:
            continue
        try:
            segments, info = model.transcribe(wav, beam_size=1, vad_filter=True, condition_on_previous_text=False)
            text = " ".join(s.text.strip() for s in segments).strip()
            say({"text": text, "language": info.language})
        except Exception as error:  # noqa: BLE001
            say({"error": f"Could not hear that: {error}"})
    return 0


if __name__ == "__main__":
    sys.exit(main())
