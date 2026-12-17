"""Tests fuer die reinen Text-Funktionen des Sprach-Daemons (ohne Vosk und Piper)."""
import importlib.util
import json
import pathlib
import sys
import types

# Vosk und Piper werden fuer diese Tests nicht gebraucht
sys.modules["vosk"] = types.SimpleNamespace(KaldiRecognizer=None, Model=None, SetLogLevel=None)
sys.modules["piper"] = types.SimpleNamespace(PiperVoice=None, SynthesisConfig=lambda **kw: kw)
spec = importlib.util.spec_from_file_location("voice", pathlib.Path(__file__).parent.parent / "python" / "voice.py")
voice = importlib.util.module_from_spec(spec)
spec.loader.exec_module(voice)


def test_wake_grammar_hit():
    assert voice.is_wake("spiegel lein spiegel ein an der wand")
    assert not voice.is_wake("spiegel spiegel")


def test_second_stage_rejects_lookalikes():
    assert voice.confirms_wake("spiegel dein spiegel ein an der wand")
    assert not voice.confirms_wake("ein spiegel spiegel da hängt an der tür")
    assert not voice.confirms_wake("spiel spiel an der band")


def test_wake_words_removed_from_question():
    assert voice.clean("spiegel lein spiegel ein an der wand wie spät ist es") == "wie spät ist es"


def test_speakable():
    assert voice.speakable("Es sind 4°C, z.B. am Morgen.") == "Es sind 4 Grad, zum Beispiel am Morgen."
    assert voice.speakable("Um 18:30 Uhr") == "Um 18 Uhr 30"


def test_hey_spiegel_grammar_hit():
    # Vosk hoert "Hey Spiegel" meist als "hi spiegel" oder "hei spiegel"
    assert voice.is_wake("hei spiegel")
    assert voice.is_wake("hi spiegel")
    assert voice.is_wake("hey spiegel")
    assert not voice.is_wake("spiegel")


def test_hey_spiegel_second_stage():
    assert voice.confirms_wake("hi spiegel")
    assert voice.confirms_wake("hi spiegel wie spät ist es")
    assert voice.confirms_wake("hallo spiegel")
    assert not voice.confirms_wake("der spiegel ist schmutzig")
    assert not voice.confirms_wake("die spiegel hängen schief")
    assert not voice.confirms_wake("hi wie geht's")


def test_hey_spiegel_removed_from_question():
    assert voice.clean("hi spiegel wie spät ist es") == "wie spät ist es"
    assert voice.clean("hey spiegel") == ""


def test_hey_spiegel_can_be_switched_off():
    assert not any("hi spiegel" in p for p in voice.wake_phrases(hey=False))
    assert any("hi spiegel" in p for p in voice.wake_phrases(hey=True))


class FakeRec:
    """Liefert nacheinander die vorgegebenen Ergebnisse wie ein KaldiRecognizer."""

    def __init__(self, results):
        self.results = list(results)
        self.last = ""

    def AcceptWaveform(self, _data):  # noqa: N802 (Name wie bei Vosk)
        final, self.last = self.results.pop(0)
        return final

    def Result(self):  # noqa: N802
        return json.dumps({"text": self.last})

    def PartialResult(self):  # noqa: N802
        return json.dumps({"partial": self.last})

    def FinalResult(self):  # noqa: N802
        return json.dumps({"text": self.last})


def listening_voice(results, monkeypatch):
    events = []
    monkeypatch.setattr(voice, "emit", lambda **kw: events.append(kw))
    monkeypatch.setattr(voice, "log", lambda *a: None)
    v = voice.Voice.__new__(voice.Voice)
    v.state, v.floor, v.silent, v.heard, v.last_partial = "listening", 100.0, 0, False, ""
    v.q_started = voice.time.time()
    v.deadline = v.q_started + voice.LISTEN_TIMEOUT
    v.rec, v.ring = FakeRec(results), voice.deque()
    v._new_rec = lambda: FakeRec([])
    return v, events


def test_rest_of_wake_phrase_keeps_listening(monkeypatch):
    # Pause nach "an der Wand": Vosk schliesst den Rest des Weckrufs als eigene Aeusserung ab.
    # Das darf das Zuhoeren nicht beenden, die Frage kommt erst danach.
    v, events = listening_voice([(True, "an der wand"), (False, "wie spät"), (True, "wie spät ist es")], monkeypatch)
    for _ in range(3):
        v._feed(bytes(4000))
    assert {"event": "question", "text": "wie spät ist es"} in events


def test_silence_after_wake_still_times_out(monkeypatch):
    v, events = listening_voice([(True, "")], monkeypatch)
    v.q_started -= voice.LISTEN_TIMEOUT + 1
    v.deadline = v.q_started + voice.LISTEN_TIMEOUT
    v._feed(bytes(4000))
    assert v.state == "idle"
    assert not any(e.get("event") == "question" for e in events)
