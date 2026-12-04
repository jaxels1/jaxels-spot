"""Recognize 16 kHz signed mono PCM arriving through stdin."""

import json
import re
import sys

from vosk import KaldiRecognizer, Model, SetLogLevel


def emit(**value):
    print(json.dumps(value), flush=True)


def main():
    model_dir, phrase = sys.argv[1:3]
    SetLogLevel(-1)
    model = Model(model_dir)
    phrase = " ".join(re.findall(r"[\w']+", phrase.lower()))

    def recognizer():
        grammar = json.dumps([phrase, "[unk]"]) if phrase else None
        return KaldiRecognizer(model, 16000, grammar) if grammar else KaldiRecognizer(model, 16000)

    recognition = recognizer()
    emit(ready=True)
    while data := sys.stdin.buffer.read1(3200):
        final = recognition.AcceptWaveform(data)
        if phrase:
            result = json.loads(recognition.Result() if final else recognition.PartialResult())
            words = result.get("text", result.get("partial", ""))
            if phrase in words and "[unk]" not in words:
                emit(wake=True)
                recognition.Reset()
        elif final:
            emit(text=json.loads(recognition.Result()).get("text", ""))
    if not phrase:
        emit(text=json.loads(recognition.FinalResult()).get("text", ""), done=True)


if __name__ == "__main__":
    main()
