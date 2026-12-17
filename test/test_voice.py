"""Tests fuer die reinen Text-Funktionen des Sprach-Daemons (ohne Vosk und Piper)."""
import importlib.util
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
