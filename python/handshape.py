"""Handformen aus den 21 MediaPipe-Handpunkten, fuer Gesten, die der fertige Erkenner nicht kennt.

Der MediaPipe-Gesture-Recognizer kennt nur Daumen hoch/runter, Victory, offene Hand, Zeigefinger,
Faust und "I love you". Mittelfinger und Pommesgabel (Rock/Viking: Zeige- und kleiner Finger
gestreckt, Daumen egal) werden hier aus der Stellung der Finger bestimmt.
Rein rechnerisch und ohne Abhaengigkeiten, damit es sich ohne Kamera testen laesst.
"""
import math

WRIST = 0
# je Finger: Grundgelenk, Mittelgelenk, Endgelenk, Spitze
FINGERS = {
    "zeige": (5, 6, 7, 8),
    "mittel": (9, 10, 11, 12),
    "ring": (13, 14, 15, 16),
    "klein": (17, 18, 19, 20),
}


def _xy(p, aspect):
    # MediaPipe normiert x auf die Bildbreite und y auf die Bildhoehe: x mit dem Seitenverhaeltnis strecken
    return (p.x * aspect, p.y) if hasattr(p, "x") else (p[0] * aspect, p[1])


def _dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def finger_states(landmarks, aspect=1.0):
    """'up', 'down' oder None (unklar) fuer Zeige-, Mittel-, Ring- und kleinen Finger."""
    pts = [_xy(p, aspect) for p in landmarks]
    wrist = pts[WRIST]
    states = {}
    for name, (mcp, pip, dip, tip) in FINGERS.items():
        bones = _dist(pts[mcp], pts[pip]) + _dist(pts[pip], pts[dip]) + _dist(pts[dip], pts[tip])
        straight = _dist(pts[mcp], pts[tip]) / bones if bones else 0.0
        reach_tip, reach_pip = _dist(wrist, pts[tip]), _dist(wrist, pts[pip])
        if straight > 0.88 and reach_tip > reach_pip * 1.15:
            states[name] = "up"
        elif reach_tip < reach_pip * 1.02:
            states[name] = "down"
        else:
            states[name] = None
    return states


def classify(landmarks, aspect=1.0):
    """'mittelfinger', 'rock' oder None. aspect = Bildbreite / Bildhoehe."""
    s = finger_states(landmarks, aspect)
    if s["mittel"] == "up" and s["zeige"] == s["ring"] == s["klein"] == "down":
        return "mittelfinger"
    if s["zeige"] == s["klein"] == "up" and s["mittel"] == s["ring"] == "down":
        return "rock"
    return None
