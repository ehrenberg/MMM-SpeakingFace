#!/usr/bin/env python3
"""Lokaler Sprach-Daemon fuer MMM-SpeakingFace.

Hoert dauerhaft lokal (Vosk) auf "Spieglein, Spieglein an der Wand" oder "Hey Spiegel",
nimmt danach die Frage auf und spricht Antworten mit Piper.
Kommunikation mit dem node_helper ueber JSON-Zeilen auf stdin/stdout.
Es verlaesst kein Ton das Geraet.
"""
import array
import contextlib
import json
import math
import os
import queue
import re
import subprocess
import sys
import threading
import time
import warnings
import wave
from collections import deque

warnings.filterwarnings("ignore", category=DeprecationWarning)
import audioop  # noqa: E402

from piper import PiperVoice, SynthesisConfig  # noqa: E402
from vosk import KaldiRecognizer, Model, SetLogLevel  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.environ.get("MM_VOICE_MODELS", os.path.expanduser("~/mm-voice/models"))
MIC = os.environ.get("MM_VOICE_MIC", "plughw:CARD=USB")
OUT = os.environ.get("MM_VOICE_OUT", "default")
VOICE = os.environ.get("MM_VOICE_TTS", "de_DE-thorsten-medium.onnx")
VOICE_ALT = os.environ.get("MM_VOICE_ALT", "")  # zweite Stimme (andere Figur): wird im Hintergrund vorgeladen
HEY = os.environ.get("MM_VOICE_HEY", "1") == "1"  # "Hey Spiegel" als zweites Wakeword
RATE = 16000
CHUNK = 4000  # 125 ms

LISTEN_TIMEOUT = 8.0      # Sekunden, bis eine Frage beginnen muss
FOLLOWUP_TIMEOUT = 5.0    # Rueckfrage des Spiegels: so lange ohne Wakeword zuhoeren
MAX_QUESTION = 15.0       # maximale Frage-Laenge
END_SILENCE = 6           # Bloecke (je 125 ms) Stille nach der Frage = Frage fertig
WAKE_WINDOW = 32          # Bloecke (4 s), die fuer die Wakeword-Pruefung aufgehoben werden
VERIFY_TAIL = 5           # Bloecke nach dem Anschlagen der Grammatik, die mitgeprueft werden: sie meldet
                          # "hey spiegel" oft schon bei "hey spie...", die freie Erkennung braucht das ganze Wort
SENTENCE_PAUSE = 0.12     # Sekunden Pause zwischen gesprochenen Saetzen

# Stimme: etwas mehr Variation als die Voreinstellung des Modells klingt lebendiger
SYN = SynthesisConfig(
    length_scale=float(os.environ.get("MM_VOICE_SPEED", "1.05")),
    noise_scale=float(os.environ.get("MM_VOICE_NOISE", "0.6")),
    noise_w_scale=float(os.environ.get("MM_VOICE_NOISE_W", "0.7")),
)

# "Hey" hoert das kleine Modell meist als "hi" oder "hei"
HEY_WORDS = ("hey", "hei", "hi", "he", "hallo")

WAKE_RE = re.compile(
    r"(spiegel\w*\s+(\w+\s+){0,2}spiegel\w*)|(spiegel\w*.{0,30}\ban der wand\b)|(\b(hey|hei|hi|he|hallo)\s+spiegel\w*)"
)


WAKE_TAIL_RE = re.compile(r"^(\w+\s+){0,4}?an der wand\b\s*")
LEAD_RE = re.compile(r"^spiegel\w*\b\s*")  # Rest von "Hey Spiegel", wenn die Pruefung schon bei "hey" anschlug


def clean(text):
    text = WAKE_RE.sub("", text).strip()
    return LEAD_RE.sub("", WAKE_TAIL_RE.sub("", text).strip()).strip()


def wake_phrases(hey=HEY):
    # "Spieglein" kennt das kleine Modell nicht, es hoert es als eine dieser Varianten
    phrases = [
        "spiegel lein spiegel lein an der wand",
        "spiegel dein spiegel dein an der wand",
        "spiegel ein spiegel ein an der wand",
        "spiegel dein spiegel ein an der wand",
        "spiegel ein spiegel dein an der wand",
        "spiegel lein spiegel ein an der wand",
        "spiegel spiegel an der wand",
    ]
    if hey:
        phrases += [f"{w} spiegel" for w in HEY_WORDS if w != "hallo"]
    return phrases


WAKE_PHRASES = wake_phrases()
WAKE_GRAMMAR = json.dumps(WAKE_PHRASES + ["[unk]"])
WAKE_SET = set(WAKE_PHRASES)


def make_chime(rate=22050):
    """Weicher Zwei-Ton-Gong (E6 -> C6) mit Obertönen und Ausklingen, als 16-bit PCM."""
    out = array.array("h")
    for f0, start, dur in ((1318.5, 0.0, 0.9), (1046.5, 0.32, 1.3)):
        n0, n = int(start * rate), int(dur * rate)
        while len(out) < n0 + n:
            out.append(0)
        for i in range(n):
            t = i / rate
            env = min(1.0, t / 0.008) * math.exp(-t * 3.2)
            w = 2 * math.pi * f0 * t
            s = math.sin(w) + 0.35 * math.sin(w * 2.01) * math.exp(-t * 5) + 0.15 * math.sin(w * 3) * math.exp(-t * 8)
            v = out[n0 + i] + int(9000 * env * s)
            out[n0 + i] = max(-32767, min(32767, v))
    return out.tobytes()


CHIME_RATE = 22050
CHIME = make_chime(CHIME_RATE)


def is_wake(text):
    words = [w for w in text.split() if w != "[unk]"]
    joined = " ".join(words)
    return any(p in joined for p in WAKE_SET) and len(words) <= 9


def confirms_wake(text):
    """Zweite Pruefung mit freier Erkennung: die Grammatik presst jedes Geraeusch in den Spruch,
    die freie Erkennung nicht. Echte Rufe ergeben z. B. "spiegel dein spiegel ein an der wand"
    oder "hi spiegel"."""
    words = text.split()
    if "wand" in words and any(w.startswith("spie") for w in words):
        return True
    # "Hey Spiegel" ist kurz: hier muss "spiegel" direkt auf den Gruss folgen
    return HEY and any(a in HEY_WORDS and b.startswith("spieg") for a, b in zip(words, words[1:], strict=False))


# Abkuerzungen und Zeichen, die Piper sonst buchstabiert oder verschluckt
SPOKEN = [
    (re.compile(r"(\d)\s?°C"), r"\1 Grad"), (re.compile(r"°"), " Grad"), (re.compile(r"(\d)\s?%"), r"\1 Prozent"),
    (re.compile(r"\bkm/h\b"), "Kilometer pro Stunde"), (re.compile(r"\bz\.\s?B\."), "zum Beispiel"),
    (re.compile(r"\bca\."), "circa"), (re.compile(r"\busw\."), "und so weiter"), (re.compile(r"\bbzw\."), "beziehungsweise"),
    (re.compile(r"\bd\.\s?h\."), "das heißt"), (re.compile(r"\bu\.\s?a\."), "unter anderem"), (re.compile(r"\s*&\s*"), " und "),
    (re.compile(r"(\d{1,2}):(\d{2})\s?Uhr"), r"\1 Uhr \2"),
]


def speakable(text):
    for pat, rep in SPOKEN:
        text = pat.sub(rep, text)
    return re.sub(r"\s+", " ", text).strip()


# Lautklassen fuer die Mundform (Piper liefert IPA-Phoneme, aber keine Zeitstempel;
# die Dauer wird grob geschaetzt: Vokale laenger, Pausen an Satzzeichen)
VISEME_OF = {}
for cls, chars in {
    "mbp": "mbp", "fv": "fv", "a": "aɐ", "e": "eɛəæ", "i": "iɪj",
    "o": "oɔøœ", "u": "uʊyʏw",
}.items():
    for ch in chars:
        VISEME_OF[ch] = cls


def visemes_for(phonemes, duration):
    items = []
    for ph in phonemes:
        if ph in "ˈˌ̧":
            continue
        if ph == "ː":
            if items:
                items[-1][1] += 0.8
            continue
        if ph in " ":
            items.append(["rest", 0.4])
        elif ph in ",.;:!?–":
            items.append(["rest", 1.8])
        else:
            cls = VISEME_OF.get(ph, "td")
            items.append([cls, 1.3 if cls in ("a", "e", "i", "o", "u") else 0.9])
    total = sum(w for _, w in items) or 1
    out, t = [], 0.0
    for cls, w in items:
        if not out or out[-1][1] != cls:
            out.append([round(t * duration / total, 3), cls])
        t += w
    return out


def emit(**kw):
    sys.stdout.write(json.dumps(kw, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def load_tts(name):
    """Piper-Stimme mit eigener ONNX-Sitzung laden und aufwaermen."""
    import onnxruntime as ort
    from piper.config import PiperConfig
    path = os.path.join(MODELS, name)
    with open(path + ".json", encoding="utf-8") as f:
        config = PiperConfig.from_dict(json.load(f))
    # Volle Graph-Optimierung und 3 Threads sind auf dem Pi 4 gut doppelt so schnell wie die
    # Voreinstellung und lassen einen Kern fuer die Anzeige frei
    so = ort.SessionOptions()
    so.intra_op_num_threads = int(os.environ.get("MM_VOICE_THREADS", "3"))
    so.inter_op_num_threads = 1
    # Kein Warten im Leerlauf-Takt: Anzeige und Kamera teilen sich die Kerne mit der Stimme
    so.add_session_config_entry("session.intra_op.allow_spinning", os.environ.get("MM_VOICE_SPIN", "0"))
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    tts = PiperVoice(session=ort.InferenceSession(path, sess_options=so, providers=["CPUExecutionProvider"]), config=config)
    # Aufwaermen: der erste Durchlauf ist deutlich langsamer
    for _ in tts.synthesize("Hallo, schön dich zu sehen.", syn_config=SYN):
        pass
    return tts


class Voice:
    def __init__(self):
        SetLogLevel(-1)
        self.model = Model(os.path.join(MODELS, "vosk-model-small-de-0.15"))
        self.voice = VOICE
        self.voices = {VOICE: load_tts(VOICE)}
        self.tts = self.voices[VOICE]
        self.voice_lock = threading.Lock()
        self.speaking = threading.Event()
        self.state = "idle"
        self.fed = False
        self.deadline = 0.0
        self.q_started = 0.0
        self.floor, self.active_until, self.pre = None, 0.0, []
        self.ring = deque(maxlen=WAKE_WINDOW)   # letzte Sekunden im Ruhezustand, fuer die Wakeword-Pruefung
        self.backlog = []                       # Ton, der waehrend der Pruefung ankommt
        self.verdict = None
        self.verify_rec, self.verify_used = None, 0
        self.silent = 0
        self.heard = False
        self.last_partial = ""
        self.rec = self._new_rec()
        self.texts = queue.Queue()
        self.prewarm = queue.Queue()
        self.audio = queue.Queue(maxsize=50)
        self.t_question = 0.0

    def _new_rec(self):
        # Im Ruhezustand nur eine kleine Grammatik pruefen: ca. 5x weniger CPU als freie Erkennung
        r = KaldiRecognizer(self.model, RATE, WAKE_GRAMMAR) if self.state == "idle" else KaldiRecognizer(self.model, RATE)
        r.SetWords(False)
        return r

    # ---------- Aufnahme ----------
    def file_loop(self, path):
        """Testmodus: spielt eine WAV-Datei statt des Mikrofons ein (MM_VOICE_MIC=file:/pfad.wav)."""
        with wave.open(path) as w:
            d = audioop.ratecv(w.readframes(w.getnframes()), 2, 1, w.getframerate(), RATE, None)[0]
        silence = bytes(CHUNK)
        time.sleep(3)
        for i in range(0, len(d), CHUNK):
            self.feed(d[i:i + CHUNK])
            time.sleep(CHUNK / 2 / RATE)
        while True:
            self.feed(silence)
            time.sleep(CHUNK / 2 / RATE)

    def mic_loop(self):
        if MIC.startswith("file:"):
            return self.file_loop(MIC[5:])
        while True:
            proc = subprocess.Popen(
                ["arecord", "-q", "-D", MIC, "-f", "S16_LE", "-r", str(RATE), "-c", "1", "-t", "raw"],
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            )
            try:
                while True:
                    data = proc.stdout.read(CHUNK)
                    if not data:
                        break
                    self.feed(data)
            finally:
                proc.kill()
            log("Mikrofon weg, neuer Versuch in 3 s")
            emit(event="error", message="mic")
            time.sleep(3)

    def set_state(self, s, timeout=0.0):
        self.state = s
        self.rec = self._new_rec()
        now = time.time()
        self.deadline = now + timeout if timeout else 0.0
        self.q_started = now
        self.silent = 0
        self.heard = False
        self.last_partial = ""
        if s == "idle":
            self.ring.clear()
        emit(event="state", state=s)

    def gate(self, data):
        """Einfacher Lautstaerke-Filter: Vosk rechnet nur, wenn es im Raum Geraeusche gibt.
        Spart im Ruhezustand fast die ganze CPU-Last."""
        rms = self.level(data)
        if self.floor is None:
            self.floor = rms
        # Grundrauschen langsam nachfuehren (steigt langsam, faellt schnell)
        self.floor = self.floor * 0.995 + rms * 0.005 if rms > self.floor else self.floor * 0.9 + rms * 0.1
        now = time.time()
        if self.loud(rms):
            self.active_until = now + 1.5
        if now < self.active_until:
            out, self.pre = self.pre + [data], []
            return out
        self.pre = (self.pre + [data])[-4:]  # 0,5 s Vorlauf merken
        if self.state == "idle" and self.fed:
            self.fed = False
            self.rec = self._new_rec()
            self.ring.clear()  # nach einer Pause beginnt eine neue Aeusserung
        return []

    @staticmethod
    def level(data):
        samples = array.array("h", data)[::8]
        return (sum(s * s for s in samples) / max(1, len(samples))) ** 0.5

    def loud(self, rms):
        return rms > (self.floor or 0.0) * 2.2 + 150

    def feed(self, data):
        if self.speaking.is_set() or self.state == "thinking":
            return  # eigene Stimme und Wartezeit ignorieren
        if self.state == "verifying":
            if self.verdict is None:
                self.backlog.append(data)
                return
            self.after_verify()
        chunks = self.gate(data) if self.state == "idle" else [data]
        for c in chunks:
            self.fed = True
            self._feed(c)
            if self.state != "idle":
                break

    # Wakeword in zwei Stufen: die kleine Grammatik schlaegt an (billig, laeuft dauernd),
    # dann prueft die freie Erkennung die letzten Sekunden (teurer, nur in diesem Moment)
    def start_verify(self, grammar_text):
        head = b"".join(self.ring)
        self.state, self.backlog, self.verdict = "verifying", [], None

        def work():
            t_end = time.time() + 1.5
            while len(self.backlog) < VERIFY_TAIL and time.time() < t_end:
                time.sleep(0.03)
            n = len(self.backlog)
            rec = KaldiRecognizer(self.model, RATE)
            rec.SetWords(False)
            final = rec.AcceptWaveform(head + b"".join(self.backlog[:n]))
            text = json.loads(rec.Result()).get("text", "") if final else json.loads(rec.PartialResult()).get("partial", "")
            ok = confirms_wake(text)
            log("Wakeword {}: {} | frei: {}".format("erkannt" if ok else "verworfen", grammar_text, text))
            # Die Erkennung kennt jetzt den ganzen Weckruf: sie hoert gleich die Frage weiter,
            # dann zerschneidet nichts ein Wort wie bei "Hey Spiegel, wie spaet ist es?"
            self.verify_rec, self.verify_used = rec, n
            self.verdict = ok

        threading.Thread(target=work, daemon=True).start()

    def after_verify(self):
        backlog, self.backlog = self.backlog[self.verify_used:], []
        rec, self.verify_rec = self.verify_rec, None
        if not self.verdict:
            self.state = "idle"
            self.rec = self._new_rec()
            self.ring.clear()
            return
        emit(event="wake")
        self.set_state("listening", LISTEN_TIMEOUT)
        self.rec = rec
        for c in backlog:  # was waehrend der Pruefung schon gesagt wurde
            if self.state not in ("listening", "followup"):
                break
            self._feed(c)

    def finish(self, text):
        raw, text = text, clean(text)
        if self.state == "followup" and len(text.split()) < 2:
            text = ""  # einzelne Woerter nach einer Antwort sind fast immer Raumgeraeusche
        if text:
            self.t_question = time.time()
            emit(event="question", text=text)
            self.set_state("thinking")
        else:
            log(f"Zuhören ohne Frage beendet ({self.state}, {time.time() - self.q_started:.1f} s, gehört: {raw!r})")
            self.set_state("idle")

    def _feed(self, data):
        now = time.time()
        final = self.rec.AcceptWaveform(data)
        if self.state == "idle":
            self.ring.append(data)
            text = json.loads(self.rec.Result() if final else self.rec.PartialResult()).get(
                "text" if final else "partial", "")
            if text and is_wake(text):
                self.start_verify(text)
            elif final:
                self.rec = self._new_rec()
            return
        # listening / followup
        self.silent = 0 if self.loud(self.level(data)) else self.silent + 1
        if final:
            text = json.loads(self.rec.Result()).get("text", "")
            if not clean(text) and self.state == "listening" and now - self.q_started < LISTEN_TIMEOUT:
                # Nur der Rest des Weckrufs (wer nach "an der Wand" kurz wartet) oder ein Geraeusch:
                # weiter auf die eigentliche Frage warten
                self.heard, self.silent = False, 0
                self.deadline = self.deadline or self.q_started + LISTEN_TIMEOUT
                return
            return self.finish(text)
        partial = clean(json.loads(self.rec.PartialResult()).get("partial", ""))
        if partial:
            self.deadline = 0.0  # es wird gesprochen
            self.heard = True
            if partial != self.last_partial:
                self.last_partial = partial
                emit(event="partial", text=partial)
        # Eigenes Satzende: schneller als Vosks eigene Erkennung (ca. 1,2 s Stille)
        if (self.heard and self.silent >= END_SILENCE) or (self.deadline and now > self.deadline) \
                or now - self.q_started > MAX_QUESTION:
            self.finish(json.loads(self.rec.FinalResult()).get("text", ""))

    # ---------- Sprechen ----------
    # Antworten kommen satzweise. Ein Thread synthetisiert, ein zweiter spielt ab,
    # damit der erste Satz schon klingt, waehrend der naechste noch entsteht.
    def synth_loop(self):
        # Kurze, wiederkehrende Sätze (Gesten, Timer) werden zwischengespeichert: dann klingt die Antwort sofort
        caches = {}
        while True:
            cache = caches.setdefault(self.voice, {})
            try:
                text, last, followup = self.texts.get(timeout=0.3)
            except queue.Empty:
                # Leerlauf: vorab berechnen, aber nur wenn niemand spricht oder fragt
                if self.state != "idle" or self.speaking.is_set():
                    continue
                try:
                    text, last, followup = self.prewarm.get_nowait()
                except queue.Empty:
                    continue
            if followup == "switch":  # andere Stimme (Avatar gewechselt)
                if self.use_voice(text):
                    self.voice, self.tts = text, self.voices[text]
                    log("Stimme:", text)
                continue
            if last is None:  # nur vorab berechnen
                if text not in cache:
                    try:
                        cache[text] = [self.render(ch) for ch in self.tts.synthesize(speakable(text), syn_config=SYN)]
                    except Exception as e:  # noqa: BLE001
                        log("TTS-Fehler:", e)
                continue
            t = time.time()
            try:
                if text in cache:
                    for pcm, sr, vis in cache[text]:
                        self.audio.put((pcm, sr, False, followup, vis))
                else:
                    parts = []
                    for chunk in self.tts.synthesize(speakable(text), syn_config=SYN) if text.strip() else []:
                        log(f"Satz synthetisiert in {time.time() - t:.2f} s ({len(text)} Zeichen)")
                        part = self.render(chunk)
                        parts.append(part)
                        self.audio.put((part[0], part[1], False, followup, part[2]))
                        t = time.time()
                    if parts and len(text) <= 60:
                        if len(cache) > 80:
                            cache.pop(next(iter(cache)))
                        cache[text] = parts
            except Exception as e:  # noqa: BLE001
                log("TTS-Fehler:", e)
            if last:
                self.audio.put((b"", 0, True, followup, []))

    def use_voice(self, name):
        """Stimme bereitstellen (laden, falls noch nicht geschehen). False, wenn das Modell fehlt."""
        with self.voice_lock:
            if name not in self.voices:
                try:
                    self.voices[name] = load_tts(name)
                except Exception as e:  # noqa: BLE001
                    log("Stimme nicht geladen:", name, e)
                    return False
        return True

    @staticmethod
    def render(chunk):
        """PCM mit kurzer Pause am Satzende, Abtastrate und Mundformen eines Piper-Abschnitts."""
        sr = chunk.sample_rate
        vis = visemes_for(chunk.phonemes or [], len(chunk.audio_int16_bytes) / 2 / sr)
        return chunk.audio_int16_bytes + bytes(int(sr * SENTENCE_PAUSE) * 2), sr, vis

    def play_loop(self):
        player, offset = None, 0.0
        while True:
            pcm, sr, last, followup, vis = self.audio.get()
            if vis is None:
                # reiner Ton (Timer-Gong): ohne Mundbewegung und ohne Zustandswechsel
                if player is None:
                    subprocess.run(["aplay", "-q", "-D", OUT, "-t", "raw", "-f", "S16_LE", "-r", str(sr), "-c", "1"],
                                   input=pcm, stderr=subprocess.DEVNULL)
                continue
            if pcm:
                if player is None:
                    player = subprocess.Popen(
                        ["aplay", "-q", "-D", OUT, "-t", "raw", "-f", "S16_LE", "-r", str(sr), "-c", "1", "-B", "150000"],
                        stdin=subprocess.PIPE, stderr=subprocess.DEVNULL)
                    offset = 0.0
                    log("Erster Ton nach %.2f s" % (time.time() - self.t_question) if self.t_question else "Ton")
                samples = array.array("h", pcm)
                step = max(1, sr // 25)  # 40 ms Fenster fuer Mundbewegung
                env = [round(min(1.0, audioop.rms(pcm[i * 2:(i + step) * 2], 2) / 5000.0), 3)
                       for i in range(0, len(samples), step)]
                emit(event="speak", envelope=env, fps=25, offset=round(offset, 3), visemes=vis)
                offset += len(samples) / sr
                try:
                    player.stdin.write(pcm)
                    player.stdin.flush()
                except (BrokenPipeError, OSError):
                    pass
            if last:
                if player is not None:
                    with contextlib.suppress(OSError):
                        player.stdin.close()
                    player.wait()
                    player = None
                time.sleep(0.25)
                self.speaking.clear()
                self.t_question = 0.0
                emit(event="speak_end")
                self.set_state("followup" if followup else "idle", FOLLOWUP_TIMEOUT if followup else 0)

    def cmd_loop(self):
        for line in sys.stdin:
            try:
                c = json.loads(line)
            except ValueError:
                continue
            if c.get("cmd") == "say":
                self.speaking.set()
                self.texts.put((c.get("text", ""), c.get("last", True), c.get("followup", True)))
            elif c.get("cmd") == "listen" and self.state == "idle" and not self.speaking.is_set():
                emit(event="wake")
                self.set_state("listening", LISTEN_TIMEOUT)
            elif c.get("cmd") == "idle":
                self.set_state("idle")
            elif c.get("cmd") == "prewarm":
                for t in c.get("texts", []):
                    self.prewarm.put((t, None, None))
            elif c.get("cmd") == "voice" and c.get("model"):
                self.texts.put((c["model"], None, "switch"))
            elif c.get("cmd") == "chime":
                self.audio.put((CHIME, CHIME_RATE, True, None, None))
        os._exit(0)


def main():
    v = Voice()
    for fn in (v.cmd_loop, v.synth_loop, v.play_loop):
        threading.Thread(target=fn, daemon=True).start()
    emit(event="ready")
    if VOICE_ALT and VOICE_ALT != VOICE:
        # zweite Stimme vorladen: dann dauert das Umschalten der Figur keine Sekunden
        threading.Thread(target=v.use_voice, args=(VOICE_ALT,), daemon=True).start()
    v.mic_loop()


if __name__ == "__main__":
    main()
