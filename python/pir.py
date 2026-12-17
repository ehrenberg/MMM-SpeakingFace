#!/usr/bin/env python3
"""Bewegungsmelder (PIR) fuer MMM-SpeakingFace: gibt bei jeder Aenderung "1" oder "0" aus."""
import os
import sys

import lifeline

lifeline.die_with_parent()

from gpiozero import MotionSensor  # noqa: E402

PIN = int(os.environ.get("SF_PIR_GPIO", "23"))

pir = MotionSensor(PIN, queue_len=1, sample_rate=10, threshold=0.5)


def out(v):
    sys.stdout.write(f"{v}\n")
    sys.stdout.flush()


pir.when_motion = lambda: out(1)
pir.when_no_motion = lambda: out(0)
out(1 if pir.motion_detected else 0)
from signal import pause  # noqa: E402

pause()
