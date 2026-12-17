/* MMM-SpeakingFace node_helper
 * Startet den lokalen Sprach-Daemon (Vosk + Piper) und fragt Claude.
 * Tokensparsam: kleines Modell, kurze Antworten, nur die letzten Wortwechsel als Kontext.
 */
const NodeHelper = require("node_helper");
const Log = require("logger");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { parseCommand, parseDuration, speakDuration, TimerStore } = require("./lib/timers");
const { parseReminder, speakWhen, parseShopping } = require("./lib/reminders");
const { PERSONAS, EMOTIONS, persona, systemPrompt, parseSwitch, parseHat, wearsHat, line } = require("./lib/persona");

function readEnvFile(file) {
	const env = {};
	try {
		for (const line of fs.readFileSync(file, "utf8").split("\n")) {
			const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
			if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
		}
	} catch { /* keine Datei */ }
	return env;
}

// Kleines Protokoll im RAM (tmpfs), weil Logs aus dem Electron-Prozess nicht immer im Journal landen
const LOGFILE = `/run/user/${process.getuid()}/speakingface.log`;
function flog(msg) {
	try {
		fs.appendFileSync(LOGFILE, `${new Date().toISOString().slice(11, 23)} ${msg}\n`);
	} catch { /* egal */ }
}
for (const lvl of ["info", "warn", "error"]) {
	const orig = Log[lvl].bind(Log);
	Log[lvl] = (...a) => {
		const msg = a.join(" ");
		if (msg.includes("SpeakingFace")) flog(msg);
		orig(...a);
	};
}

const MEMORY_FILE = path.join(os.homedir(), ".mm-voice-memory.json");

// Welche Figur zuletzt per Sprache gewählt wurde (ändert sich "avatar" in der config, gilt wieder die config)
// und ob die Mütze in diesem Jahr auf- oder abgesetzt wurde.
const STATE_FILE = path.join(os.homedir(), ".mm-voice-state.json");

// Antworten auf Gesten (lokal, ohne API-Kosten). Werden beim Start vorab gesprochen und zwischengespeichert.
function gestureReplies() {
	const h = new Date().getHours();
	return {
		daumen_hoch: ["freude", ["Daumen hoch zurück!", "Freut mich!", "Sehr gut!"]],
		daumen_runter: ["besorgt", ["Oh, nicht so gut? Das tut mir leid.", "Hm, das klingt nach keinem guten Tag."]],
		peace: ["verschmitzt", ["Peace!", "Frieden, Freude, Spiegelbild."]],
		rock: ["lachen", ["Rock on!", "Yeah!", "Skål!", "Laut aufdrehen!"]],
		mittelfinger: ["genervt", ["Na hör mal! Das hab ich gesehen.", "Ich bin ein Spiegel. Das zeigst du gerade dir selbst.", "Charmant wie immer."]],
		faust: ["ueberrascht", ["Ghettofaust!", "Faust? Ich bin unschuldig."]],
		winken: ["freude", [h < 11 ? "Guten Morgen!" : h >= 21 ? "Gute Nacht!" : "Hallo! Schön, dich zu sehen.", "Hey!"]],
		hand: ["ueberrascht", ["Hallo du!", "High five!"]]
	};
}
const EMOTION_TAG = new RegExp(`\\[(${EMOTIONS.join("|")})\\]`, "gi");
const GESTURE_SAYINGS = () => [...new Set([...Object.values(gestureReplies()).flatMap((r) => r[1]), "Guten Morgen!", "Gute Nacht!", "Hallo! Schön, dich zu sehen."])];

module.exports = NodeHelper.create({
	start() {
		this.config = null;
		this.history = [];
		this.lastTurn = 0;
		this.client = null;
		this.proc = null;
		this.gazeProc = null;
		this.voiceState = "idle";
		this.memory = this.loadMemory();
	},

	loadMemory() {
		try {
			return JSON.parse(fs.readFileSync(MEMORY_FILE, "utf8"));
		} catch {
			return [];
		}
	},

	saveMemory() {
		this.memory = this.memory.slice(-this.config.memoryMax);
		fs.writeFile(MEMORY_FILE, JSON.stringify(this.memory, null, 1), () => {});
	},

	applyTags(text) {
		for (const m of text.matchAll(/\[merken:\s*([^\]]{2,160})\]/gi)) {
			const fact = m[1].trim();
			if (!this.memory.some((x) => x.fact.toLowerCase() === fact.toLowerCase())) {
				this.memory.push({ fact, date: new Date().toISOString().slice(0, 10) });
				Log.info(`[MMM-SpeakingFace] Gemerkt: ${fact}`);
			}
		}
		for (const m of text.matchAll(/\[vergessen:\s*([^\]]{2,80})\]/gi)) {
			const key = m[1].trim().toLowerCase();
			const before = this.memory.length;
			this.memory = key.match(/^(alles|all)$/) ? [] : this.memory.filter((x) => !x.fact.toLowerCase().includes(key));
			Log.info(`[MMM-SpeakingFace] Vergessen: ${key} (${before - this.memory.length})`);
		}
		this.saveMemory();
	},

	// Bewegungsmelder: Bildschirm nach pirTimeout ohne Bewegung aus (DPMS), bei Bewegung oder Wakeword wieder an
	startPir() {
		if (!this.config.pirGpio) return;
		const p = spawn("/usr/bin/python3", ["-u", path.join(__dirname, "python", "pir.py")], { env: { ...process.env, SF_PIR_GPIO: String(this.config.pirGpio), SF_PARENT_PID: String(process.pid) }, stdio: ["ignore", "pipe", "pipe"] });
		readline.createInterface({ input: p.stdout }).on("line", (l) => {
			if (l.trim() === "1") this.presence("Bewegung");
		});
		readline.createInterface({ input: p.stderr }).on("line", (l) => {
			if (/error/i.test(l)) Log.warn(`[MMM-SpeakingFace pir] ${l}`);
		});
		p.on("exit", (code) => {
			Log.warn(`[MMM-SpeakingFace] PIR beendet (${code}), Neustart in 10 s`);
			setTimeout(() => this.startPir(), 10000);
		});
		this.pirProc = p;
		// Beim ersten Start den Bildschirm sicher einschalten: er kann vom letzten Lauf noch aus sein,
		// dann liefe sonst die Kamera bei dunklem Bildschirm
		if (this.screenOn === undefined) this.setScreen(true, "Start");
		this.presence("Start");
	},

	presence(why) {
		if (!this.config.pirGpio) return;
		clearTimeout(this.screenTimer);
		if (!this.screenOn) this.setScreen(true, why);
		this.screenTimer = setTimeout(() => this.setScreen(false, "keine Bewegung"), this.config.pirTimeout);
	},

	setScreen(on, why) {
		this.screenOn = on;
		const env = { ...process.env, WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY || "wayland-0", XDG_RUNTIME_DIR: `/run/user/${process.getuid()}` };
		spawn("wlopm", [on ? "--on" : "--off", this.config.screenOutput], { env, stdio: "ignore" }).on("error", () => {});
		Log.info(`[MMM-SpeakingFace] Bildschirm ${on ? "an" : "aus"} (${why})`);
		this.sendSocketNotification("SF_SCREEN", on);
		this.updateCamera();
	},

	// Kamera (Blick + Gesten) läuft, solange jemand da ist (Bewegungsmelder) bzw. ohne PIR, solange der Geist sichtbar ist
	wantCamera() {
		if (!this.config.camera) return false;
		if (Date.now() < (this.camDebugUntil || 0)) return true;
		return this.config.pirGpio ? this.screenOn : this.voiceState !== "idle";
	},

	updateCamera() {
		clearTimeout(this.camStop);
		if (this.wantCamera()) {
			if (!this.gazeProc) this.startCamera();
		} else if (this.gazeProc) {
			// Mit Bewegungsmelder sofort aus, wenn der Bildschirm ausgeht (Strom sparen);
			// ohne Melder kurz warten, weil auf ein Gespräch oft gleich das nächste folgt
			const delay = this.config.pirGpio ? 0 : 10000;
			this.camStop = setTimeout(() => { if (!this.wantCamera()) this.stopCamera(); }, delay);
		}
	},

	startCamera() {
		const debug = this.config.cameraDebug || Date.now() < (this.camDebugUntil || 0);
		const env = { ...process.env, SF_GAZE_DEBUG: debug ? "1" : "0", SF_GESTURES: this.config.gestures ? "1" : "0", SF_PARENT_PID: String(process.pid), GLOG_minloglevel: "2" };
		const py = this.config.visionPython.replace(/^~/, os.homedir());
		// niedrige Priorität: Stimme und Anzeige gehen vor
		const proc = spawn("nice", ["-n", "10", py, "-u", path.join(__dirname, "python", "vision.py")], { env, stdio: ["ignore", "pipe", "pipe"] });
		this.gazeProc = proc;
		this.gesturesPaused = false;
		this.cameraFrozen = false;
		let last = 0;
		readline.createInterface({ input: proc.stdout }).on("line", (l) => {
			let g;
			try {
				g = JSON.parse(l);
			} catch {
				return;
			}
			if (g.gesture) {
				this.onGesture(g.gesture);
				return;
			}
			const now = Date.now();
			// Schaut jemand in die Kamera (zweimal kurz hintereinander erkannt), zeigt sich das Gesicht auch ohne Wakeword
			if (g.kind === "face") {
				this.faceHits = now - (this.faceAt || 0) < 1500 ? (this.faceHits || 0) + 1 : 1;
				this.faceAt = now;
			}
			const faceThere = this.config.showOnFace && this.faceHits >= 2 && now - this.faceAt < 1500;
			// Blickdaten nur schicken, wenn der Geist sichtbar ist (spart Last im Anzeigeprozess)
			if (!g.thumb && ((this.voiceState === "idle" && !faceThere) || now - last < 150)) return;
			last = now;
			this.sendSocketNotification("SF_GAZE", g);
		});
		readline.createInterface({ input: proc.stderr }).on("line", (l) => {
			if (/Failed to acquire camera/.test(l)) this.cameraBusy = true;
			if (/Gesten aus|Error|Traceback/i.test(l)) Log.warn(`[MMM-SpeakingFace vision] ${l}`);
			else if (/^Takt/.test(l)) Log.info(`[MMM-SpeakingFace vision] ${l}`);
		});
		proc.on("exit", () => {
			if (this.gazeProc === proc) this.gazeProc = null;
			if (this.cameraBusy) {
				this.cameraBusy = false;
				// Kamera belegt, meist von einem hängengebliebenen Kameraprozess aus einem früheren Lauf: aufräumen
				// und neu starten (höchstens einmal pro Minute, falls ein ganz anderes Programm sie benutzt)
				if (Date.now() - (this.camHealAt || 0) > 60000) {
					this.camHealAt = Date.now();
					Log.warn("[MMM-SpeakingFace] Kamera belegt, beende alte Kameraprozesse");
					spawnSync("pkill", ["-KILL", "-f", "MMM-SpeakingFace/python/vision.py"]);
					setTimeout(() => this.updateCamera(), 1000);
					return;
				}
			}
			if (this.cameraRestart) {
				this.cameraRestart = false;
				setTimeout(() => this.updateCamera(), 300);
			}
		});
		Log.info(`[MMM-SpeakingFace] Kamera an${debug ? " (Testbild)" : ""}`);
	},

	// Während der Spiegel nachdenkt und spricht, ruht die Kamera ganz (SIGSTOP): die Stimme braucht jeden Kern.
	// Beim Zuhören laufen nur die Gesten nicht (SIGUSR1), der Blick folgt weiter der Person.
	pauseGestures(pause, freeze) {
		const p = this.gazeProc;
		if (!p) return;
		if (this.cameraFrozen !== freeze) {
			this.cameraFrozen = freeze;
			p.kill(freeze ? "SIGSTOP" : "SIGCONT");
		}
		if (this.gesturesPaused !== pause) {
			this.gesturesPaused = pause;
			p.kill(pause ? "SIGUSR1" : "SIGUSR2");
		}
	},

	stopCamera() {
		if (!this.gazeProc) return;
		if (this.cameraFrozen) this.gazeProc.kill("SIGCONT"); // ein angehaltener Prozess reagiert sonst nicht auf SIGTERM
		this.gazeProc.kill();
	},

	restartCamera() {
		if (this.gazeProc) {
			this.cameraRestart = true;
			this.stopCamera();
		} else {
			this.updateCamera();
		}
	},

	// Reaktionen auf Gesten: lokal, ohne API-Kosten
	onGesture(name) {
		const now = Date.now();
		if (this.voiceState === "thinking" || this.voiceState === "speaking" || now - (this.lastGesture || 0) < 3000) return;
		this.lastGesture = now;
		Log.info(`[MMM-SpeakingFace] Geste: ${name}`);
		if (this.stopRinging()) {
			this.sendSocketNotification("SF_GESTURE", name);
			this.say("Timer aus.", false);
			return;
		}
		this.presence("Geste");
		const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
		const R = gestureReplies();
		this.sendSocketNotification("SF_GESTURE", name);
		if (name === "zeigefinger") {
			// Zeigefinger hoch = "Ich habe eine Frage": zuhören ohne Wakeword
			this.sendSocketNotification("SF_EMOTION", "nachdenklich");
			this.send({ cmd: "listen" });
			return;
		}
		const r = R[name];
		// Offene Hand nur mit Mimik beantworten: sie wird beim Vorbeigehen am häufigsten falsch erkannt
		if (!r || name === "hand") return;
		this.sendSocketNotification("SF_EMOTION", r[0]);
		this.say(pick(r[1]), false);
	},

	socketNotificationReceived(notification, payload) {
		if (notification === "SF_CONFIG" && this.config) {
			this.sendSocketNotification("SF_AVATAR", this.figure()); // Anzeige neu geladen
		} else if (notification === "SF_CONFIG") {
			this.config = payload;
			const st = this.loadState();
			this.persona = persona(st.config === payload.avatar && st.avatar ? st.avatar : payload.avatar, payload.names);
			this.hat = typeof st.hat === "boolean" && st.hatYear === new Date().getFullYear() ? st.hat : null;
			Log.info(`[MMM-SpeakingFace] Figur: ${this.persona.name} (${this.persona.avatar})`);
			this.sendSocketNotification("SF_AVATAR", this.figure());
			this.setupClaude();
			this.startTimers();
			this.startVoice();
			this.startPir();
		} else if (notification === "SF_CONTEXT") {
			this.context = payload;
		} else if (notification === "SF_LOG") {
			Log.info(`[MMM-SpeakingFace] ${payload}`);
		} else if (notification === "SF_BRING_DONE") {
			const w = this.bringWait && this.bringWait[payload.rid];
			if (w) w(payload);
		} else if (notification === "SF_TIMERS_GET") {
			this.pushTimers();
		}
	},

	loadState() {
		try {
			return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
		} catch {
			return {}; // noch nichts gewählt
		}
	},

	saveState() {
		fs.writeFile(STATE_FILE, JSON.stringify({ avatar: this.persona.avatar, config: this.config.avatar, hat: this.hat, hatYear: new Date().getFullYear() }), () => {});
	},

	// Figur für die Anzeige: Aussehen und ob sie gerade die Weihnachtsmütze trägt
	figure() {
		return { ...this.persona, hat: wearsHat(this.hat, this.config.seasonal) };
	},

	// Mütze per Sprache auf- oder absetzen. Entspricht der Wunsch der Jahreszeit, gilt wieder die Automatik.
	setHat(on) {
		const was = wearsHat(this.hat, this.config.seasonal);
		this.hat = on === wearsHat(null, this.config.seasonal) ? null : on;
		this.saveState();
		this.sendSocketNotification("SF_AVATAR", this.figure());
		this.sendSocketNotification("SF_EMOTION", on ? "freude" : "verschmitzt");
		this.say(on === was ? (on ? "Die hab ich doch schon auf." : "Ich trag doch gar keine.") : on ? "Steht mir, oder?" : "Na gut, Mütze ab.", false);
	},

	// Figur wechseln: Aussehen, Stimme und Charakter. Der Gesprächsverlauf gehört zur alten Figur.
	switchAvatar(avatar) {
		if (avatar === this.persona.avatar) {
			this.sendSocketNotification("SF_EMOTION", "verschmitzt");
			this.say("Ich bin doch schon da.", false);
			return;
		}
		if (this.afterSpeech) return; // ein Wechsel läuft schon
		// Die alte Figur verabschiedet sich mit ihrer Stimme, erst danach wechseln Gesicht und Stimme
		const next = persona(avatar, this.config.names);
		const go = () => {
			clearTimeout(this.switchTimer);
			this.afterSpeech = null;
			this.persona = next;
			Log.info(`[MMM-SpeakingFace] Figur gewechselt: ${next.name}`);
			this.saveState();
			this.history = [];
			this.sendSocketNotification("SF_AVATAR", this.figure());
			this.send({ cmd: "voice", model: next.voice });
			this.sendSocketNotification("SF_EMOTION", "freude");
			this.say(line("hello", next, old), false);
			this.prewarm();
		};
		const old = this.persona;
		this.afterSpeech = go;
		this.switchTimer = setTimeout(go, 6000); // falls der Abschied nie zu Ende gemeldet wird
		this.sendSocketNotification("SF_EMOTION", "zwinkern");
		this.say(line("bye", old, next), false);
	},

	prewarm() {
		// Auch die Abschiedssätze der aktuellen Figur: so beginnt der Wechsel ohne Wartezeit
		const other = persona(this.persona.avatar === "female" ? "male" : "female", this.config.names);
		const byes = PERSONAS[this.persona.avatar].bye.map((b) => b.replace("{other}", other.name));
		this.send({ cmd: "prewarm", texts: [...byes, ...GESTURE_SAYINGS(), "Timer aus.", "Alles klar, Timer ist aus.", "Dein Timer ist abgelaufen.", "Gern geschehen.", "Es läuft gerade kein Timer.", "Wie lange soll der Timer laufen?"] });
	},

	setupClaude() {
		const env = readEnvFile(path.join(os.homedir(), ".mm-voice.env"));
		const apiKey = process.env.ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEY;
		if (!apiKey) {
			Log.warn("[MMM-SpeakingFace] Kein ANTHROPIC_API_KEY in ~/.mm-voice.env");
			return;
		}
		const mod = require("@anthropic-ai/sdk");
		const Anthropic = mod.default || mod;
		this.client = new Anthropic({ apiKey, maxRetries: 1, timeout: 20000 });
	},

	startVoice() {
		const c = this.config;
		const env = { ...process.env, MM_VOICE_MIC: c.mic, MM_VOICE_OUT: c.speaker, MM_VOICE_MODELS: c.modelDir.replace(/^~/, os.homedir()), MM_VOICE_TTS: this.persona.voice, MM_VOICE_ALT: persona(this.persona.avatar === "female" ? "male" : "female").voice, MM_VOICE_HEY: c.heySpiegel ? "1" : "0" };
		const py = c.python.replace(/^~/, os.homedir());
		this.proc = spawn(py, ["-u", path.join(__dirname, "python", "voice.py")], { env, stdio: ["pipe", "pipe", "pipe"] });
		readline.createInterface({ input: this.proc.stdout }).on("line", (l) => this.onVoice(l));
		readline.createInterface({ input: this.proc.stderr }).on("line", (l) => Log.info(`[MMM-SpeakingFace voice] ${l}`));
		this.proc.on("exit", (code) => {
			Log.warn(`[MMM-SpeakingFace] Sprach-Daemon beendet (${code}), Neustart in 5 s`);
			setTimeout(() => this.startVoice(), 5000);
		});
	},

	send(cmd) {
		if (this.proc && this.proc.stdin.writable) this.proc.stdin.write(`${JSON.stringify(cmd)}\n`);
	},

	onVoice(line) {
		let ev;
		try {
			ev = JSON.parse(line);
		} catch {
			return;
		}
		switch (ev.event) {
			case "ready":
				Log.info("[MMM-SpeakingFace] Sprach-Daemon bereit");
				this.prewarm();
				break;
			case "wake":
				this.stopRinging();
				this.presence("Wakeword");
				this.sendSocketNotification("SF_STATE", { state: "listening" });
				break;
			case "state":
				this.voiceState = ev.state;
				this.sendSocketNotification("SF_STATE", { state: ev.state });
				this.updateCamera();
				this.pauseGestures(ev.state !== "idle", ev.state === "thinking");
				if (ev.state !== "idle") this.presence("Gespräch");
				break;
			case "partial": this.sendSocketNotification("SF_TEXT", { question: ev.text }); break;
			case "question": this.answer(ev.text); break;
			case "speak":
				this.voiceState = "speaking";
				this.pauseGestures(true, true);
				this.sendSocketNotification("SF_SPEAK", ev);
				break;
			case "speak_end":
				this.sendSocketNotification("SF_SPEAK_END", {});
				if (this.afterSpeech) this.afterSpeech();
				break;
			default: break;
		}
	},

	async answer(question) {
		this.sendSocketNotification("SF_TEXT", { question });
		this.sendSocketNotification("SF_STATE", { state: "thinking" });
		Log.info(`[MMM-SpeakingFace] Frage: ${question}`);
		const sw = parseSwitch(question, this.config.names);
		if (sw) {
			this.switchAvatar(sw === "toggle" ? (this.persona.avatar === "female" ? "male" : "female") : sw);
			return;
		}
		const hat = parseHat(question);
		if (hat !== null) {
			this.setHat(hat);
			return;
		}
		if (this.handleReminder(question)) return;
		if (await this.handleShopping(question)) return;
		if (this.handleTimer(question)) return;
		if (/kamera/i.test(question) && /(zeig|test|prüf|bild)/i.test(question)) {
			// Kameratest per Sprache: 30 Sekunden Kamerabild mit Markierung unter dem Gesicht
			this.camDebugUntil = Date.now() + 30000;
			this.restartCamera(); // mit Testbild neu starten
			this.sendSocketNotification("SF_CAMDEBUG", 30000);
			this.sendSocketNotification("SF_EMOTION", "verschmitzt");
			this.say("Hier ist mein Kamerabild. Beweg dich mal nach links und rechts, der Kreis zeigt, wo ich dich sehe.", false);
			setTimeout(() => this.restartCamera(), 31000);
			return;
		}
		if (/^(danke|stopp?|tschüss|ende|gute nacht)\b/i.test(question)) {
			this.sendSocketNotification("SF_EMOTION", "freude");
			this.history = [];
			this.say("Gern geschehen.", false);
			return;
		}
		if (!this.client) {
			this.say("Mir fehlt noch der Schlüssel für meine Antworten.", false);
			return;
		}
		const now = Date.now();
		if (now - this.lastTurn > this.config.contextResetMs) this.history = [];
		this.lastTurn = now;

		const when = new Date().toLocaleString("de-DE", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
		const messages = [...this.history, { role: "user", content: question }];
		// Antwort streamen und jeden fertigen Satz sofort sprechen lassen
		const t0 = Date.now();
		let full = "";
		let pending = "";
		let spoken = 0;
		const flush = (force) => {
			// An Satzenden und Kommas teilen: kurze Happen = schneller erster Ton und keine Pausen dazwischen
			// Tags nicht sprechen: Gefühl am Anfang auswerten, offene [ ... abwarten
			if (!emotionDone) {
				const em = pending.match(/^\s*\[(\w+)\]\s*/);
				if (em) {
					this.sendSocketNotification("SF_EMOTION", em[1].toLowerCase());
					pending = pending.slice(em[0].length);
					emotionDone = true;
				} else if (/^\s*\[[^\]]*$/.test(pending) && !force) {
					return;
				} else {
					emotionDone = true;
				}
			}
			for (const em of pending.matchAll(EMOTION_TAG)) {
				this.sendSocketNotification("SF_EMOTION", em[1].toLowerCase());
			}
			pending = pending.replace(/\[[^\]]*\]/g, "");
			const open = pending.indexOf("[");
			let hold = "";
			if (open >= 0) {
				hold = force ? "" : pending.slice(open);
				pending = pending.slice(0, open);
			}
			// Ganze Sätze klingen natürlicher (Piper betont jeden Happen wie einen eigenen Satz).
			// Die ersten zwei Happen dürfen schon an einem Komma enden: dann kommt der erste Ton schnell
			// und der zweite ist fertig, bevor der erste verklungen ist.
			const re = force ? /^[\s\S]+$/ : spoken === 0 ? /^[\s\S]{12,}?[.!?…:;,–](?=\s)/ : spoken === 1 ? /^[\s\S]{20,}?[.!?…:;,–](?=\s)/ : /^[\s\S]{20,}?[.!?…](?=\s)/;
			let m;
			const next = () => {
				const hit = pending.match(re);
				if (hit || force || pending.length < 160) return hit;
				// sehr lange Sätze an einem Komma oder Wortende teilen
				const comma = pending.lastIndexOf(", ", 140);
				const cut = comma > 40 ? comma + 1 : pending.lastIndexOf(" ", 140);
				return cut > 20 ? [pending.slice(0, cut)] : null;
			};
			while ((m = next())) {
				const sentence = m[0].replace(/[*#_`]/g, "").trim();
				pending = pending.slice(m[0].length);
				if (sentence) {
					if (spoken === 0) Log.info(`[MMM-SpeakingFace] Erster Satz nach ${Date.now() - t0} ms`);
					spoken++;
					this.send({ cmd: "say", text: sentence, last: false, followup: false });
				}
				if (force) break;
			}
			pending += hold;
		};
		let emotionDone = false;
		const visible = () => full.replace(/\[[^\]]*\]?/g, "").replace(/[*#_`]/g, "").trim();
		try {
			const stream = this.client.messages.stream({
				model: this.config.model,
				max_tokens: this.config.maxTokens,
				output_config: { effort: "low" },
				// Ohne Nachdenken: kurze Plauderantworten brauchen es nicht, der erste Ton kommt früher,
				// und das Nachdenken zählt sonst auf maxTokens und kann die Antwort abschneiden
				thinking: { type: "disabled" },
				system: this.systemPrompt(when),
				messages
			});
			for await (const ev of stream) {
				if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
					full += ev.delta.text;
					pending += ev.delta.text;
					this.sendSocketNotification("SF_TEXT", { answer: visible() });
					flush(false);
				}
			}
			const res = await stream.finalMessage();
			if (res.stop_reason === "refusal") {
				pending = spoken ? "" : "Dazu sage ich lieber nichts.";
			} else if (!visible()) {
				pending = "Da bin ich gerade sprachlos.";
			}
			flush(true);
			// Ohne Wakeword weiter zuhören nur, wenn der Spiegel selbst etwas gefragt hat
			this.send({ cmd: "say", text: "", last: true, followup: /\?\s*$/.test(visible()) });
			Log.info(`[MMM-SpeakingFace] ${res.usage.input_tokens} in / ${res.usage.output_tokens} out Tokens, fertig nach ${Date.now() - t0} ms: ${full.replace(/\s+/g, " ").slice(0, 200)}`);
			this.applyTags(full);
			this.history = [...messages, { role: "assistant", content: full.trim() || "…" }].slice(-this.config.historyTurns * 2);
		} catch (e) {
			Log.error(`[MMM-SpeakingFace] Claude-Fehler: ${e.message}`);
			if (spoken) {
				this.send({ cmd: "say", text: "", last: true, followup: false });
			} else {
				this.say("Ich komme gerade nicht an mein Wissen heran.", false);
			}
		}
	},

	// ---------- Timer ----------
	startTimers() {
		this.timerStore = new TimerStore(path.join(os.homedir(), ".mm-timers.json"));
		clearInterval(this.timerTick);
		this.timerTick = setInterval(() => this.checkTimers(), 500);
		this.pushTimers();
	},

	pushTimers() {
		if (!this.timerStore) return;
		this.sendSocketNotification("SF_TIMERS", { now: Date.now(), timers: this.timerStore.timers });
	},

	checkTimers() {
		const now = Date.now();
		for (const t of this.timerStore.timers) {
			if (!t.ringing && t.end <= now) {
				t.ringing = true;
				t.rangAt = now;
				Log.info(`[MMM-SpeakingFace] Timer abgelaufen ${t.label || ""}`);
				this.presence("Timer");
				this.sendSocketNotification("SF_EMOTION", "ueberrascht");
				this.send({ cmd: "chime" });
				const msg = t.type === "reminder" ? `Erinnerung: ${t.label || "du wolltest an etwas erinnert werden"}.` : t.label ? `${t.label}: Dein Timer ist abgelaufen.` : "Dein Timer ist abgelaufen.";
				setTimeout(() => this.say(msg, true), 1300);
				t.nextChime = now + 6000;
				this.pushTimers();
			} else if (t.ringing && now >= t.nextChime) {
				if (now - t.rangAt > 2 * 60 * 1000) {
					this.timerStore.remove(t.id); // nach zwei Minuten von selbst aus
					this.pushTimers();
					return;
				}
				if (this.voiceState !== "speaking" && this.voiceState !== "thinking") this.send({ cmd: "chime" });
				t.nextChime = now + 3500;
			}
		}
	},

	stopRinging() {
		if (!this.timerStore) return false;
		const ringing = this.timerStore.timers.filter((t) => t.ringing);
		ringing.forEach((t) => this.timerStore.remove(t.id));
		if (ringing.length) this.pushTimers();
		return ringing.length > 0;
	},

	handleTimer(question) {
		const ringing = this.timerStore && this.timerStore.timers.some((t) => t.ringing);
		if (ringing && /\b(stopp?|aus|ok|okay|danke|ruhe|halt|ist gut|schon gut)\b/i.test(question)) {
			this.stopRinging();
			this.sendSocketNotification("SF_EMOTION", "freude");
			this.say("Alles klar, Timer ist aus.", false);
			return true;
		}
		let cmd = parseCommand(question);
		if (!cmd && Date.now() - (this.awaitTimer || 0) < 30000) {
			const secs = parseDuration(question);
			if (secs) cmd = { action: "start", secs, label: "" };
		}
		this.awaitTimer = 0;
		if (!cmd) return false;
		const list = this.timerStore.timers.filter((t) => !t.ringing && t.type !== "reminder");
		if (cmd.action === "start") {
			const t = this.timerStore.add(cmd.secs, cmd.label);
			this.pushTimers();
			this.sendSocketNotification("SF_EMOTION", "freude");
			this.say(`${t.label ? `${t.label}-Timer` : "Timer"} läuft, ${speakDuration(cmd.secs)}.`, false);
		} else if (cmd.action === "stop") {
			if (!list.length && !this.stopRinging()) {
				this.say("Es läuft gerade kein Timer.", false);
			} else {
				const gone = cmd.all ? list : list.sort((a, b) => a.end - b.end).slice(0, 1);
				gone.forEach((t) => this.timerStore.remove(t.id));
				this.pushTimers();
				this.say(gone.length > 1 ? "Alle Timer sind aus." : "Timer ist aus.", false);
			}
		} else if (cmd.action === "status") {
			if (!list.length) {
				this.say("Es läuft gerade kein Timer.", false);
			} else {
				const parts = list.sort((a, b) => a.end - b.end).map((t) => `${t.label ? `${t.label} ` : ""}noch ${speakDuration((t.end - Date.now()) / 1000)}`);
				this.say(`${parts.join(", ")}.`, false);
			}
		} else {
			this.sendSocketNotification("SF_EMOTION", "nachdenklich");
			this.awaitTimer = Date.now();
			this.say("Wie lange soll der Timer laufen?", true);
		}
		return true;
	},

	// ---------- Erinnerungen ----------
	handleReminder(question) {
		const r = parseReminder(question);
		if (!r) return false;
		const store = this.timerStore;
		const rems = store.timers.filter((t) => t.type === "reminder" && !t.ringing).sort((a, b) => a.end - b.end);
		if (r.action === "add") {
			store.timers.push({ id: Date.now(), end: r.when, secs: 0, label: r.text, type: "reminder", ringing: false });
			store.save();
			this.pushTimers();
			this.sendSocketNotification("SF_EMOTION", "freude");
			this.say(`Mach ich. Ich erinnere dich ${speakWhen(r.when)}${r.text ? ` an ${r.text}` : ""}.`, false);
		} else if (r.action === "list") {
			this.say(rems.length ? `${rems.slice(0, 4).map((t) => `${speakWhen(t.end)}${t.label ? `: ${t.label}` : ""}`).join(". ")}.` : "Du hast gerade keine Erinnerungen.", false);
		} else if (r.action === "clear") {
			const gone = r.all ? rems : rems.slice(0, 1);
			gone.forEach((t) => store.remove(t.id));
			this.pushTimers();
			this.say(gone.length ? (gone.length > 1 ? "Alle Erinnerungen sind gelöscht." : `Erinnerung ${gone[0].label ? `an ${gone[0].label} ` : ""}gelöscht.`) : "Da ist keine Erinnerung.", false);
		} else {
			this.sendSocketNotification("SF_EMOTION", "nachdenklich");
			this.say("Wann soll ich dich erinnern? Sag zum Beispiel: um achtzehn Uhr, oder in zwanzig Minuten.", true);
		}
		return true;
	},

	// ---------- Einkaufsliste (über das Bring!-Modul auf dem Spiegel) ----------
	bring(action, items) {
		this.bringWait = this.bringWait || {};
		const rid = `${Date.now()}${Math.random()}`;
		return new Promise((resolve) => {
			const done = (res) => {
				delete this.bringWait[rid];
				resolve(res);
			};
			this.bringWait[rid] = done;
			setTimeout(() => done({ ok: false, error: "timeout" }), 5000);
			this.sendSocketNotification("SF_BRING", { rid, action, items });
		});
	},

	async handleShopping(question) {
		const s = parseShopping(question);
		if (!s) return false;
		if (s.action !== "read" && !s.items.length) return false;
		const res = await this.bring(s.action, s.items || []);
		const join = (a) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} und ${a[a.length - 1]}` : a[0]);
		if (!res.ok) {
			this.sendSocketNotification("SF_EMOTION", "besorgt");
			this.say("Ich komme gerade nicht an die Einkaufsliste.", false);
		} else if (s.action === "add") {
			this.sendSocketNotification("SF_EMOTION", "freude");
			this.say(`${join(s.items)} ${s.items.length > 1 ? "stehen" : "steht"} auf der Liste.`, false);
		} else if (s.action === "remove") {
			if (res.removed.length) this.say(`${join(res.removed)} ${res.removed.length > 1 ? "sind" : "ist"} abgehakt.`, false);
			else this.say(`${join(s.items)} steht gar nicht auf der Liste.`, false);
		} else {
			this.say(res.list.length ? `Auf der Liste ${res.list.length > 1 ? "stehen" : "steht"}: ${join(res.list.slice(0, 12))}.` : "Die Einkaufsliste ist leer.", false);
		}
		return true;
	},

	systemPrompt(when) {
		const parts = [systemPrompt(this.persona, wearsHat(this.hat, this.config.seasonal)), `Jetzt: ${when}${this.config.location ? `, Ort: ${this.config.location}` : ""}.`];
		if (this.memory.length) parts.push(`GEDÄCHTNIS: ${this.memory.map((m) => m.fact).join("; ")}`);
		if (this.context) parts.push(`KONTEXT:\n${this.context}`);
		return parts.join("\n");
	},

	say(text, followup) {
		this.sendSocketNotification("SF_TEXT", { answer: text });
		this.send({ cmd: "say", text, last: true, followup });
	},

	stop() {
		if (this.proc) this.proc.kill();
		this.stopCamera();
		if (this.pirProc) this.pirProc.kill();
	}
});
