"""Tests fuer die Handformen (Mittelfinger, Pommesgabel) mit kuenstlichen Handpunkten."""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "python"))
import handshape  # noqa: E402

UP = (0.60, 0.50, 0.43, 0.36)     # y von Grundgelenk bis Spitze: gestreckt nach oben
DOWN = (0.60, 0.52, 0.58, 0.64)   # eingerollt zur Handflaeche


def hand(zeige, mittel, ring, klein):
    pts = [(0.5, 0.9)] + [(0.40, 0.75)] * 4  # Handgelenk, Daumen (egal)
    for x, ys in zip((0.42, 0.48, 0.54, 0.60), (zeige, mittel, ring, klein), strict=True):
        pts += [(x, y) for y in ys]
    return pts


def test_middle_finger():
    assert handshape.classify(hand(DOWN, UP, DOWN, DOWN)) == "mittelfinger"


def test_horns():
    assert handshape.classify(hand(UP, DOWN, DOWN, UP)) == "rock"


def test_other_shapes_are_left_to_mediapipe():
    assert handshape.classify(hand(UP, DOWN, DOWN, DOWN)) is None   # Zeigefinger
    assert handshape.classify(hand(UP, UP, DOWN, DOWN)) is None     # Victory
    assert handshape.classify(hand(UP, UP, UP, UP)) is None         # offene Hand
    assert handshape.classify(hand(DOWN, DOWN, DOWN, DOWN)) is None  # Faust
