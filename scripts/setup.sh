#!/usr/bin/env bash
# Installiert die Python-Umgebungen und Sprachmodelle für MMM-SpeakingFace auf einem Raspberry Pi (Bookworm).
# Aufruf aus dem Modulordner: bash scripts/setup.sh [--no-vision]
set -euo pipefail

BASE="${MM_VOICE_HOME:-$HOME/mm-voice}"
MODELS="$BASE/models"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
PIPER="https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE"

echo "Systempakete"
sudo apt-get install -y alsa-utils python3-venv python3-gpiozero python3-picamera2 python3-opencv opencv-data wlopm unzip

echo "Sprach-Umgebung in $BASE/venv"
python3 -m venv "$BASE/venv"
"$BASE/venv/bin/pip" install --upgrade pip
"$BASE/venv/bin/pip" install -r "$HERE/python/requirements.txt"

mkdir -p "$MODELS"
cd "$MODELS"
if [ ! -d vosk-model-small-de-0.15 ]; then
	echo "Vosk-Modell (Spracherkennung, ca. 45 MB)"
	curl -fL -o vosk.zip https://alphacephei.com/vosk/models/vosk-model-small-de-0.15.zip
	unzip -q vosk.zip && rm vosk.zip
fi
# je eine Stimme für die Frau (Kerstin) und den Mann (Thorsten)
for v in kerstin thorsten; do
	for f in "de_DE-$v-medium.onnx" "de_DE-$v-medium.onnx.json"; do
		[ -f "$f" ] || { echo "Piper-Stimme $f"; curl -fL -o "$f" "$PIPER/$v/medium/$f"; }
	done
done

if [ "${1:-}" != "--no-vision" ]; then
	echo "Kamera-Umgebung in $BASE/vision (Blick und Gesten)"
	python3 -m venv --system-site-packages "$BASE/vision"
	"$BASE/vision/bin/pip" install -r "$HERE/python/requirements-vision.txt"
	[ -f gesture_recognizer.task ] || curl -fL -o gesture_recognizer.task \
		https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/latest/gesture_recognizer.task
fi

if [ ! -f "$HOME/.mm-voice.env" ]; then
	umask 077
	echo "ANTHROPIC_API_KEY=" > "$HOME/.mm-voice.env"
	echo "Bitte den Claude-API-Schlüssel in ~/.mm-voice.env eintragen."
fi
echo "Fertig."
