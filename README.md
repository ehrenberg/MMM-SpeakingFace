# MMM-SpeakingFace

A talking 3D face for [MagicMirror²](https://magicmirror.builders/). It wakes up when you say **“Spieglein, Spieglein an der Wand”** or **“Hey Spiegel”**, answers in German with a local voice, moves its lips in sync with the speech, shows emotions and looks at the person in front of the mirror.

Wake word, speech recognition, voice, gaze and gestures all run locally on the Raspberry Pi. Only the recognised question text is sent to the Claude API to get an answer.

![Screenshot](screenshot.png)

## Features

- **Local wake word** with [Vosk](https://alphacephei.com/vosk/): a small grammar listens all the time at almost no CPU cost, a second free-text pass confirms the phrase before the mirror reacts. This keeps false triggers from TV or conversations low.
- **Answers from Claude** (`claude-haiku-5-5` by default), streamed and spoken sentence by sentence, so the first words play about two seconds after you stop talking on a Raspberry Pi 4.
- **Two characters, switchable by voice**: Mira (female head, `de_DE-kerstin-medium` voice) and Jonas (male head, `de_DE-thorsten-medium` voice). Each has its own personality. Say “Wechsel zu Jonas”, “Wechsel zur Frau” or just “Wechseln”. Both voices stay loaded: the one that leaves says goodbye, then the other takes over.
- **Local voice** with [Piper](https://github.com/OHF-Voice/piper1-gpl), lip sync from Piper's phonemes.
- **Realistic head** rendered with three.js: morph targets for visemes and facial expressions, eyes with lid shadow and catchlight, skin with pores, natural blinking and wandering gaze, brows and nods on stressed syllables.
- **Expressions chosen by Claude** per answer: joy, laughing, mischievous, winking, surprised, sceptical, thoughtful, annoyed (with an eye roll), worried, sad.
- **Gaze and gestures** (optional) with the Pi camera: the face looks at you; thumbs up/down, peace, rock/horns (head-banging), middle finger (eye roll), fist, waving and “index finger up” (= listen without wake word) get local reactions.
- **Small extras**: a Santa hat in December (or any time: “Mütze auf”, “Mütze ab”), and a sleepy face with the occasional yawn at night.
- **Timers, reminders and the Bring! shopping list** by voice, parsed locally without API calls.
- **Short memory**: tell the mirror something about yourself and it remembers it in `~/.mm-voice-memory.json`.
- **Motion sensor** (optional): screen off after a while without motion, back on with motion, wake word or gesture.

## Requirements

- Raspberry Pi 4 (or faster) with Raspberry Pi OS Bookworm and MagicMirror² 2.30 or newer
- USB microphone and a speaker (3.5 mm jack or USB)
- An [Anthropic API key](https://console.anthropic.com/)
- WebGL in Electron: start MagicMirror with `ELECTRON_ENABLE_GPU=1`
- Optional: Raspberry Pi camera (gaze and gestures), PIR motion sensor on a GPIO pin

## Installation

```bash
cd ~/MagicMirror/modules
git clone https://github.com/ehrenberg/MMM-SpeakingFace.git
cd MMM-SpeakingFace
npm install --omit=dev
bash scripts/setup.sh            # Python environments and voice models, add --no-vision without a camera
nano ~/.mm-voice.env             # ANTHROPIC_API_KEY=...
```

The setup script installs the system packages it needs, creates `~/mm-voice/venv` (Vosk, Piper) and `~/mm-voice/vision` (MediaPipe), and downloads the models into `~/mm-voice/models`. The API key file is created with mode 600 and is never part of the module folder.

## Update

```bash
cd ~/MagicMirror/modules/MMM-SpeakingFace
git pull
npm install --omit=dev
```

## Configuration

Add the module to `config/config.js`:

```js
{
	module: "MMM-SpeakingFace",
	position: "middle_center",
	config: {
		speaker: "plughw:CARD=Headphones",
		location: "Hannover",
		camera: true,
		pirGpio: 23
	}
},
```

| Option | Default | Description |
| --- | --- | --- |
| `avatar` | `"female"` | Character shown at start: `"female"` or `"male"`. A switch by voice is remembered in `~/.mm-voice-state.json` until this option changes |
| `names` | `{ female: "Mira", male: "Jonas" }` | Names of the two characters. Pick names the speech model knows, otherwise switching by name does not work (switching with “Mann”/“Frau” always does) |
| `size` | `500` | Size of the face in pixels |
| `renderScale` | `0.8` | Internal render resolution, lower is faster |
| `mic` | `"plughw:CARD=USB"` | ALSA capture device. `"file:/path.wav"` plays a WAV file instead (for tests) |
| `speaker` | `"plughw:CARD=Headphones"` | ALSA playback device |
| `python` | `"~/mm-voice/venv/bin/python"` | Python of the voice environment |
| `visionPython` | `"~/mm-voice/vision/bin/python"` | Python of the camera environment |
| `modelDir` | `"~/mm-voice/models"` | Folder with the Vosk, Piper and gesture models |
| `model` | `"claude-haiku-5-5"` | Claude model |
| `maxTokens` | `350` | Upper limit for one answer |
| `historyTurns` | `3` | Previous question/answer pairs sent along |
| `contextResetMs` | `120000` | Forget the conversation after this pause |
| `location` | `""` | Place used for weather and local questions |
| `contextSelectors` | waste and departures | Label → CSS selector of other modules whose visible text is offered to Claude as context |
| `camera` | `false` | Use the Pi camera for gaze and gestures |
| `gestures` | `true` | Recognise hand gestures (needs `camera`) |
| `showOnFace` | `true` | Show the face silently while someone looks into the camera (needs `camera`) |
| `cameraDebug` | `false` | Show a small camera preview below the face |
| `seasonal` | `true` | Santa hat from 1 to 26 December. “Mütze ab” / “Mütze auf” overrides it for the rest of the year |
| `sleepy` | `true` | Heavy eyelids between 23:00 and 5:00 and an occasional yawn when woken |
| `pirGpio` | `0` | GPIO of a PIR motion sensor, `0` = off |
| `pirTimeout` | `120000` | Screen off after this time without motion |
| `screenOutput` | `"HDMI-A-1"` | Wayland output switched by `wlopm` |
| `showText` | `true` | Show question and answer below the face |
| `hideWhenIdle` | `true` | Fade the face out while nobody talks to it |
| `heySpiegel` | `true` | Also wake up on “Hey Spiegel”; turn off if it reacts to TV or conversations too often |
| `memoryMax` | `25` | Number of remembered facts |

The voice can be tuned with environment variables of the MagicMirror service: `MM_VOICE_SPEED` (Piper length scale, default `1.05`), `MM_VOICE_NOISE` (`0.6`), `MM_VOICE_NOISE_W` (`0.7`) and `MM_VOICE_THREADS` (`3`).

## How a conversation works

1. The wake word grammar triggers, then the last seconds of audio, plus a moment after the trigger, are decoded freely. Only if that contains “Spiegel…” and “Wand”, or “Spiegel” right after “hey”, does the face wake up. Rejected candidates are logged. The question can follow in the same breath (“Hey Spiegel, wie spät ist es?”) or after a pause.
2. The question is recognised locally. It ends after 0.75 s of silence.
3. Timers, reminders, shopping list, switching the character and a few fixed phrases are handled locally. Everything else goes to Claude together with the date, place, remembered facts and the context of other modules.
4. The answer is streamed. The first two chunks may end at a comma so the first sound comes quickly, later chunks are whole sentences because Piper sounds more natural that way.
5. Only when the answer ends with a question does the mirror keep listening for five seconds without the wake word.

While the mirror thinks and speaks, the camera process is paused so the voice gets all CPU cores. The helper processes end together with MagicMirror, even while paused, and a camera that is still held by an old process is freed automatically.

## Privacy

No audio and no camera image leaves the device. The question text, the remembered facts and the context lines are sent to the Anthropic API. The log is kept in RAM at `/run/user/<uid>/speakingface.log`.

## Troubleshooting

- **Look at the log:** `tail -f /run/user/$(id -u)/speakingface.log` shows wake word decisions, answer times and frame rate.
- **The face does not appear:** check that `ELECTRON_ENABLE_GPU=1` is set.
- **No gestures or gaze:** look for `Kamera belegt` or `Failed to acquire camera` in the log. Another program holds the camera; the module ends stale camera processes of its own once a minute at most.
- **It wakes up but does not answer:** the log line `Zuhören ohne Frage beendet … gehört: …` shows what the microphone picked up.
- **It reacts without the wake word:** the log line `Wakeword erkannt … | frei: …` shows what was heard. Gestures are logged as `Geste: …`; set `gestures: false` if the camera sees too much movement.

## Development

```bash
npm install
node --run lint          # ESLint for JS, CSS and Markdown
node --test "test/*.test.js"   # parser tests
uvx ruff check python tools
uvx --with audioop-lts pytest -q test
```

GitHub Actions runs the same checks plus [gitleaks](https://github.com/gitleaks/gitleaks) over the whole history. The head models in `model/female` and `model/male` are built with the scripts in `tools/avatar-build` (`SF_PROFILE=female` or `male`, looks are defined in `profiles.py`).

## Credits and licenses

- Code: MIT, see [LICENSE.md](LICENSE.md)
- Head model and textures: built from [MakeHuman](http://www.makehumancommunity.org/) CC0 assets
- [three.js](https://threejs.org/) (MIT), [Vosk](https://alphacephei.com/vosk/) (Apache 2.0), [Piper](https://github.com/OHF-Voice/piper1-gpl) with the [Thorsten voice](https://github.com/thorstenMueller/Thorsten-Voice) (CC0) and the Kerstin voice (CC0), [MediaPipe](https://ai.google.dev/edge/mediapipe) (Apache 2.0)
