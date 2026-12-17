# Changelog

All notable changes to this project are documented in this file.

## [1.4.0] - 2026-12-17

### Added

- “Hey Spiegel” as a second wake word (option `heySpiegel`), the question can follow in the same breath
- The face shows up silently with a short smile while someone looks into the camera, and fades out a few seconds after (option `showOnFace`)

### Fixed

- Gestures and gaze stopped working after MagicMirror was restarted while the mirror was speaking: the paused camera process kept the camera. Helper processes now end together with MagicMirror, and a camera held by a stale process is freed automatically
- The camera process could die when the mirror started listening right after the camera was switched on
- A pause after “an der Wand” no longer ends listening before the question

## [1.3.0] - 2026-12-17

### Added

- More expressions Claude can pick per answer: laughing, winking, sceptical and annoyed (with an eye roll), next to the existing ones
- Gesture reactions with more character: head-banging for the horns, an eye roll and a slow head shake for the middle finger, a head tilt when you wave
- The character that leaves says goodbye in its own voice before the other one takes over (“Jonas, du bist dran.”)
- Santa hat from 1 to 26 December (option `seasonal`), put on or taken off by voice at any time (“Mütze auf”, “Mütze ab”)
- Sleepy at night (option `sleepy`): heavy eyelids between 23:00 and 5:00 and now and then a yawn when woken

### Changed

- Eyes: shadow of the upper lid, darker corners, a catchlight, slight convergence and less saturated iris colours; they no longer mirror the blue rim light
- Skin: the face is cut out of the full-body texture at its original resolution (twice as sharp at about the same memory), pores and fine wrinkles are shaded from the texture, a warm transition into the shadow side, glossier lips
- Hair: a soft highlight on the long hair and a hairline that dissolves into fine strands instead of ending in a hard edge, for both heads
- Jonas has slightly more open eyes
- Motion: blinks close fast and open slowly, sometimes twice, and accompany larger gaze shifts; the eyes keep wandering a little during eye contact; eyelids follow the gaze; brows and a small nod mark stressed syllables; a slightly different head pose per sentence
- Teeth, tongue and eyelashes are shaded matt and warm instead of picking up the blue rim light

### Fixed

- The eyes moved up when the head moved down (vertical gaze was inverted): they now look at a person standing lower or higher, and up while thinking

## [1.2.0] - 2026-12-17

### Added

- Female head (Mira) with long hair as the new default, next to the male head (Jonas)
- Switch between the two by voice (“Wechsel zu Jonas”, “Wechsel zur Frau”, “Wechseln”) or with the `avatar` option; look, voice and personality change together
- Female voice `de_DE-kerstin-medium`; both voices are kept loaded, so switching needs no restart and no waiting
- Personalities with a name, opinions and humour; options `avatar` and `names`
- Livelier face: slight resting smile, head tilt while listening and thinking, a smile after speaking

### Changed

- Head models moved to `model/female` and `model/male`
- The build scripts take the look from `tools/avatar-build/profiles.py`
- Answers are requested without model thinking: the first words come sooner and an answer can no longer be cut off by the token limit
- The recognised question is written to the log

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

[1.4.0]: https://github.com/ehrenberg/MMM-SpeakingFace/releases/tag/v1.4.0
[1.3.0]: https://github.com/ehrenberg/MMM-SpeakingFace/releases/tag/v1.3.0
[1.2.0]: https://github.com/ehrenberg/MMM-SpeakingFace/releases/tag/v1.2.0
[1.1.0]: https://github.com/ehrenberg/MMM-SpeakingFace/releases/tag/v1.1.0
[1.0.0]: https://github.com/ehrenberg/MMM-SpeakingFace/releases/tag/v1.0.0
