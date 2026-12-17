# Changelog

All notable changes to this project are documented in this file.

## [1.1.0] - 2026-12-17

### Added

- Middle finger and horns (rock/viking) gestures, classified from the hand landmarks because the MediaPipe recognizer does not know them.

### Changed

- With a motion sensor the camera stops as soon as the screen goes off, and the screen is switched on explicitly at start.
- The camera only searches for hands while something moves in the picture, and runs face detection less often in a still room (about a quarter of the CPU load before).

## [1.0.0] - 2026-12-17

First public release (previously a private module called MMM-MirrorFace).

### Added

- Two-stage wake word: the small Vosk grammar triggers, a free-text pass over the last four seconds confirms it.
- Own end-of-question detection (0.75 s of silence instead of about 1.2 s).
- Spoken text normalisation (°C, %, z. B., times) before Piper.
- Configurable context selectors instead of hard-coded module names.
- ESLint, Ruff, unit tests, gitleaks and a GitHub Actions workflow.

### Changed

- The mirror only keeps listening without the wake word when its answer ends with a question.
- Answers are spoken in whole sentences (only the first two chunks may end at a comma), with a short pause between sentences and livelier Piper settings.
- The camera process is frozen while the mirror thinks and speaks, and gestures pause during a conversation, so the voice gets the CPU.
- Gestures need 3 of 4 matching frames (2 of 4 above 0.85 confidence); an open hand no longer triggers a spoken greeting.

### Removed

- The unused `gaze.py` (replaced by `vision.py`).

[1.1.0]: https://github.com/ehrenberg/MMM-SpeakingFace/releases/tag/v1.1.0
[1.0.0]: https://github.com/ehrenberg/MMM-SpeakingFace/releases/tag/v1.0.0
