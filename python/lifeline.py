"""Hilfsprozesse sterben mit dem Spiegel.

Endet der MagicMirror (Neustart oder Absturz), schickt der Kernel diesem Prozess SIGKILL. Das wirkt auch,
wenn er gerade angehalten ist (SIGSTOP, waehrend der Spiegel spricht), und gibt Kamera und GPIO sicher frei.
"""
import ctypes
import os
import signal

PR_SET_PDEATHSIG = 1


def die_with_parent():
    try:
        ctypes.CDLL("libc.so.6", use_errno=True).prctl(PR_SET_PDEATHSIG, signal.SIGKILL)
    except (OSError, AttributeError):
        return  # kein Linux: dann ohne
    # Ist der Spiegel schon vor dem Aufruf beendet worden, greift die Regel nicht mehr: dann gleich aufhoeren
    want = os.environ.get("SF_PARENT_PID")
    if want and os.getppid() != int(want):
        os._exit(0)
