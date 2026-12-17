#!/usr/bin/env python3
"""Kamera-Daemon fuer MMM-SpeakingFace: Blickrichtung und Gesten, alles lokal.

Laeuft nur, solange jemand vor dem Spiegel ist (Bewegungsmelder) bzw. der Geist sichtbar ist.
- Blick: Gesicht (Haar-Kaskade), sonst Bewegungsschwerpunkt, ca. 8 Bilder/s
- Gesten: MediaPipe Gesture Recognizer, ca. 4 Bilder/s
  Daumen hoch/runter, Peace, offene Hand, Zeigefinger hoch, Faust, "I love you" (Rock),
  dazu Winken (offene Hand, die sich hin und her bewegt).
Ausgabe: JSON-Zeilen. Kein Bild wird gespeichert oder verschickt (ausser dem
Mini-Vorschaubild im Debug-Modus, das nur auf dem Spiegel angezeigt wird).
"""
import base64
import json
import os
import signal
import sys
import time
from collections import deque

# Der node_helper pausiert die Gesten waehrend eines Gespraechs (SIGUSR1) und setzt sie fort (SIGUSR2).
# Die Handler stehen vor den langsamen Imports: ein Signal in den ersten Sekunden wuerde den Prozess sonst beenden.
paused = False


def _pause(sig, _frame):
    global paused
    paused = sig == signal.SIGUSR1


signal.signal(signal.SIGUSR1, _pause)
signal.signal(signal.SIGUSR2, _pause)

import lifeline  # noqa: E402

lifeline.die_with_parent()

import cv2  # noqa: E402
import numpy as np  # noqa: E402
from picamera2 import Picamera2  # noqa: E402

import handshape  # noqa: E402

W, H = 160, 120
FLIP_X = os.environ.get("SF_GAZE_FLIP_X", "1") == "1"
DEBUG = os.environ.get("SF_GAZE_DEBUG", "0") == "1"
GESTURES = os.environ.get("SF_GESTURES", "1") == "1"
MODEL = os.path.expanduser(os.environ.get("SF_GESTURE_MODEL", "~/mm-voice/models/gesture_recognizer.task"))

NAMES = {
    "Thumb_Up": "daumen_hoch", "Thumb_Down": "daumen_runter", "Victory": "peace",
    "Open_Palm": "hand", "Pointing_Up": "zeigefinger", "Closed_Fist": "faust", "ILoveYou": "rock",
}

MIN_SCORE = 0.65    # schwaechere Erkennungen zaehlen nicht
SURE_SCORE = 0.85   # sehr sichere Erkennung: 2 von 4 Bildern reichen


def emit(**kw):
    sys.stdout.write(json.dumps(kw) + "\n")
    sys.stdout.flush()


def make_recognizer():
    if not GESTURES:
        return None
    try:
        import mediapipe as mp
        from mediapipe.tasks import python as mpt
        from mediapipe.tasks.python import vision
        opts = vision.GestureRecognizerOptions(
            base_options=mpt.BaseOptions(model_asset_path=MODEL),
            running_mode=vision.RunningMode.VIDEO, num_hands=1,
            min_hand_detection_confidence=0.45, min_hand_presence_confidence=0.45, min_tracking_confidence=0.4)
        return mp, vision.GestureRecognizer.create_from_options(opts)
    except Exception as e:  # noqa: BLE001
        print("Gesten aus:", e, file=sys.stderr, flush=True)
        return None


def main():
    cascade = cv2.CascadeClassifier("/usr/share/opencv4/haarcascades/haarcascade_frontalface_default.xml")
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(4, 4))
    rec = make_recognizer()
    cam = Picamera2()
    cam.configure(cam.create_video_configuration(main={"size": (320, 240), "format": "RGB888"}, controls={"FrameRate": 10}))
    cam.start()
    t_start = time.time()
    bg = None
    last = (0.0, 0.0)
    last_emit = last_thumb = 0.0
    frame_no = 0
    hist = deque(maxlen=4)        # letzte Gesten-Erkennungen
    hand_seen = 0.0               # wann zuletzt eine Hand im Bild war
    last_motion = 0.0             # wann sich zuletzt etwas im Bild bewegt hat
    t_gest = t_loop = 0.0
    n_gest = n_loop = 0
    palm_x = deque(maxlen=10)     # Handposition fuer Winken
    fired = {}                    # Abklingzeit je Geste
    while True:
        t0 = time.time()
        rgb = cam.capture_array("main")  # BGR-Reihenfolge laut picamera2 "RGB888"
        gray = cv2.cvtColor(rgb, cv2.COLOR_BGR2GRAY)
        frame_no += 1

        # ---- Bewegung (billig, jedes Bild): Grundlage fuer Blick und fuer die Entscheidung, ob Gesten gesucht werden ----
        g = cv2.resize(gray, (W, H), interpolation=cv2.INTER_AREA)
        gb = cv2.GaussianBlur(g, (5, 5), 0).astype(np.float32)
        if bg is None:
            bg = gb
        diff = cv2.absdiff(gb, bg)
        cv2.accumulateWeighted(gb, bg, 0.08)
        mask = diff > 12
        moving = int(mask.sum()) > W * H * 0.01
        if moving:
            last_motion = time.time()

        # ---- Gesten: jedes Bild, solange eine Hand da ist ----
        hand = None
        hand_active = time.time() - hand_seen < 1.5
        # Handsuche ist der groesste Stromverbraucher: ohne Hand nur, wenn sich gerade etwas bewegt
        # (eine Geste beginnt immer mit einer Bewegung), und dann nur jedes 2. Bild
        recent_motion = time.time() - last_motion < 1.5
        run_gest = rec and not paused and (hand_active or (recent_motion and frame_no % 2 == 0))
        if run_gest:
            tg = time.time()
            mp, r = rec
            img = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb[:, :, ::-1]))
            res = r.recognize_for_video(img, int((time.time() - t_start) * 1000))
            name = shape = None
            if res.gestures and res.gestures[0]:
                g = res.gestures[0][0]
                if g.score >= MIN_SCORE and g.category_name in NAMES:
                    name = NAMES[g.category_name]
                lm = res.hand_landmarks[0] if res.hand_landmarks else None
                if lm:
                    hand = (lm[9].x, lm[9].y)
                    hand_seen = time.time()
                    # Mittelfinger und Pommesgabel kennt der Erkenner nicht (Mittelfinger haelt er oft
                    # fuer "Zeigefinger hoch"): die Fingerstellung hat deshalb Vorrang
                    shape = handshape.classify(lm, aspect=320 / 240)
                    name = shape or name
            t_gest += time.time() - tg
            n_gest += 1
            hist.append(name)
            # Winken: offene Hand, die mindestens zweimal die Richtung wechselt
            if name == "hand" and hand:
                palm_x.append(hand[0])
            elif name != "hand":
                palm_x.clear()
            now = time.time()
            if len(palm_x) >= 5:
                xs = list(palm_x)
                d = np.diff(xs)
                turns = int(np.sum(np.sign(d[1:]) != np.sign(d[:-1])))
                if (max(xs) - min(xs)) > 0.08 and turns >= 2 and now - fired.get("winken", 0) > 6:
                    fired["winken"] = fired["hand"] = now
                    palm_x.clear()
                    emit(gesture="winken")
            # stabile Geste: in 3 der letzten 4 Erkennungen gleich, bei sehr sicherer Erkennung in 2.
            # Zeigefinger startet das Zuhoeren und braucht deshalb immer 3 von 4.
            seen = list(hist).count(name) if name else 0
            sure = name and not shape and res.gestures[0][0].score >= SURE_SCORE and name != "zeigefinger"
            if name and name != "hand" and (seen >= 3 or (sure and seen >= 2)) and now - fired.get(name, 0) > 6:
                fired[name] = now
                emit(gesture=name)
            elif name == "hand" and list(hist).count("hand") >= 3 and len(palm_x) < 5 and now - fired.get("hand", 0) > 8:
                fired["hand"] = now
                emit(gesture="hand")

        # ---- Blick ----
        pos, kind = None, None
        # Gesichtssuche kostet viel Rechenzeit: während eine Hand erkannt wird oder sich nichts bewegt,
        # nur jedes 3. Bild
        if (hand_active or not recent_motion) and frame_no % 3:
            faces = ()
        else:
            faces = cascade.detectMultiScale(clahe.apply(cv2.resize(gray, (240, 180))), scaleFactor=1.15, minNeighbors=4, minSize=(22, 22))
            faces = [(int(x * 4 / 3), int(y * 4 / 3), int(w * 4 / 3), int(h * 4 / 3)) for x, y, w, h in faces]
        if len(faces):
            fx, fy, fw, fh = max(faces, key=lambda f: f[2] * f[3])
            pos, kind = ((fx + fw / 2) / 2, (fy + fh / 2) / 2), "face"
        elif moving:
            ys, xs = np.nonzero(mask)
            pos, kind = (float(xs.mean()), float(ys.mean())), "motion"
        thumb = None
        if DEBUG and time.time() - last_thumb > 0.4:
            last_thumb = time.time()
            img = cv2.cvtColor(g, cv2.COLOR_GRAY2BGR)
            if pos:
                cv2.circle(img, (int(pos[0]), int(pos[1])), 6, (0, 255, 0) if kind == "face" else (0, 160, 255), 2)
            if hand:
                cv2.circle(img, (int(hand[0] * W), int(hand[1] * H)), 4, (255, 0, 255), -1)
            if hist and hist[-1]:
                cv2.putText(img, hist[-1], (3, H - 5), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (255, 0, 255), 1)
            ok, jpg = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 60])
            thumb = base64.b64encode(jpg.tobytes()).decode() if ok else None
        out = {}
        if pos:
            x = (pos[0] / W) * 2 - 1
            y = (pos[1] / H) * 2 - 1
            if FLIP_X:
                x = -x
            last = (last[0] * 0.5 + x * 0.5, last[1] * 0.5 + y * 0.5)
            out = {"x": round(last[0], 3), "y": round(last[1], 3), "kind": kind}
        elif time.time() - last_emit > 4 or thumb:
            out = {"x": 0.0, "y": 0.0, "kind": "none"}
        if out:
            if thumb:
                out["thumb"] = thumb
            emit(**out)
            last_emit = time.time()
        t_loop += time.time() - t0
        n_loop += 1
        if n_loop >= 100:
            print(f"Takt {t_loop / n_loop * 1000:.0f} ms, Gesten {t_gest / max(1, n_gest) * 1000:.0f} ms", file=sys.stderr, flush=True)
            t_loop = t_gest = 0.0
            n_loop = n_gest = 0
        # waehrend eines Gespraechs reicht ein langsamerer Blick-Takt (spart Rechenzeit fuer die Stimme)
        period = 0.25 if paused else 0.1 if hand_active else 0.2
        time.sleep(max(0.0, period - (time.time() - t0)))


if __name__ == "__main__":
    main()
