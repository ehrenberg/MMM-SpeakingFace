/* MMM-SpeakingFace – der Spiegelgeist
 * Erwacht auf "Spieglein, Spieglein an der Wand", spricht lippensynchron,
 * zeigt Mimik passend zur Antwort und schaut die Person vor dem Spiegel an.
 */
Module.register("MMM-SpeakingFace", {
	defaults: {
		avatar: "female", // "female" oder "male"; per Sprache umschaltbar ("wechsel zu Jonas")
		names: { female: "Mira", male: "Jonas" },
		size: 500,
		renderScale: 0.8, // interne Auflösung (spart Rechenzeit auf dem Pi)
		mic: "plughw:CARD=USB",
		speaker: "plughw:CARD=Headphones",
		python: "~/mm-voice/venv/bin/python",
		modelDir: "~/mm-voice/models",
		model: "claude-haiku-5-5",
		maxTokens: 350,
		historyTurns: 3,
		contextResetMs: 2 * 60 * 1000,
		location: "", // Ort für Wetter- und Ortsfragen, z. B. "Hannover"
		camera: false, // Pi-Kamera für Blickkontakt und Gesten
		pirGpio: 0, // GPIO des Bewegungsmelders (z. B. 23); 0 = aus
		pirTimeout: 2 * 60 * 1000, // Bildschirm aus nach so langer Zeit ohne Bewegung
		screenOutput: "HDMI-A-1",
		gestures: true, // Daumen hoch/runter, Peace, Winken, Zeigefinger hoch (= zuhören), Rock, Mittelfinger, Faust
		heySpiegel: true, // "Hey Spiegel" als zweites Wakeword neben "Spieglein, Spieglein an der Wand"
		showOnFace: true, // Gesicht still einblenden, solange jemand in die Kamera schaut (braucht camera: true)
		sleepy: true, // nachts (23 bis 5 Uhr) müde Augen und ab und zu ein Gähnen
		seasonal: true, // vom 1. bis 26. Dezember Weihnachtsmütze; per Sprache auch sonst ("Mütze auf", "Mütze ab")
		visionPython: "~/mm-voice/vision/bin/python",
		cameraDebug: false, // true: kleines Kamerabild mit Markierung unter dem Gesicht
		showText: true,
		hideWhenIdle: true,
		memoryMax: 25,
		contextSelectors: {
			Abfall: ".MMM-AhaAbfuhr .module-content",
			Abfahrten: ".MMM-PublicTransportHafas"
		}
	},

	getStyles() {
		return ["MMM-SpeakingFace.css"];
	},

	start() {
		this.state = "idle";
		this.question = "";
		this.answer = "";
		this.emotion = "neutral";
		this.gaze = { x: 0, y: 0 };
		this.sendSocketNotification("SF_CONFIG", this.config);
		this.sendSocketNotification("SF_TIMERS_GET");
		this.timers = [];
		this.clockSkew = 0;
		setInterval(() => this.renderTimers(), 250);
	},

	// Einkaufsliste: über das Bring!-Modul auf dem Spiegel (gleiche Anmeldung, Anzeige aktualisiert sich selbst)
	bringAction({ rid, action, items }) {
		const bm = MM.getModules().withClass("MMM-Bring")[0];
		const reply = (r) => this.sendSocketNotification("SF_BRING_DONE", { rid, ...r });
		if (!bm || !bm.currentList) return reply({ ok: false });
		const listId = bm.currentList.uuid;
		const current = (bm.currentList.purchase || []).map((p) => p.name);
		const norm = (s) => s.toLowerCase().replace(/[^a-zäöüß]/g, "");
		if (action === "add") {
			for (const name of items) {
				if (current.some((c) => norm(c) === norm(name))) continue;
				bm.sendSocketNotification("PURCHASED_ITEM", { name, purchase: false, listId });
			}
			return reply({ ok: true });
		}
		if (action === "remove") {
			const removed = [];
			for (const name of items) {
				const hit = current.find((c) => norm(c) === norm(name)) || current.find((c) => norm(c).includes(norm(name)) || norm(name).includes(norm(c)));
				if (hit) {
					bm.sendSocketNotification("PURCHASED_ITEM", { name: hit, purchase: true, listId });
					removed.push(hit);
				}
			}
			return reply({ ok: true, removed });
		}
		return reply({ ok: true, list: current });
	},

	// Timer-Anzeige: läuft auch, wenn der Geist schläft
	renderTimers() {
		if (!this.dom) return;
		const box = this.dom.timers;
		if (!this.timers.length) {
			if (box.childElementCount) box.replaceChildren();
			return;
		}
		const now = Date.now() + this.clockSkew;
		const fmt = (ms) => {
			const s = Math.max(0, Math.ceil(ms / 1000));
			const h = Math.floor(s / 3600);
			const m = Math.floor((s % 3600) / 60);
			const ss = String(s % 60).padStart(2, "0");
			return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
		};
		const sorted = [...this.timers].sort((a, b) => a.end - b.end);
		const rows = [];
		// Erinnerungen: kleine Zeilen mit Uhrzeit (nur die nächsten 24 h), klingelnde groß
		for (const t of sorted.filter((x) => x.type === "reminder" && (x.ringing || x.end - now < 24 * 3600 * 1000)).slice(0, 3)) {
			const el = document.createElement("div");
			el.className = `sf-reminder${t.ringing ? " sf-ringing" : ""}`;
			const d = new Date(t.end);
			const today = d.toDateString() === new Date(now).toDateString();
			const when = `${today ? "" : d.toLocaleDateString("de-DE", { weekday: "short" }) + " "}${d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}`;
			const icon = document.createElement("i");
			icon.className = "fa fa-bell";
			const tm = document.createElement("span");
			tm.className = "sf-reminder-time";
			tm.textContent = when;
			const tx = document.createElement("span");
			tx.className = "sf-reminder-text";
			tx.textContent = t.label || "Erinnerung";
			el.append(icon, tm, tx);
			rows.push(el);
		}
		box.replaceChildren(...rows, ...sorted.filter((x) => x.type !== "reminder").map((t) => {
			const el = document.createElement("div");
			const left = t.end - now;
			el.className = `sf-timer${t.ringing ? " sf-ringing" : left < 60000 ? " sf-soon" : ""}`;
			const ring = document.createElement("div");
			ring.className = "sf-timer-bar";
			ring.style.width = `${t.ringing ? 100 : Math.min(100, Math.max(0, 100 - (left / (t.secs * 1000)) * 100))}%`;
			const time = document.createElement("span");
			time.className = "sf-timer-time";
			time.textContent = t.ringing ? "0:00" : fmt(left);
			const lab = document.createElement("span");
			lab.className = "sf-timer-label";
			lab.textContent = t.label || "Timer";
			el.append(lab, time, ring);
			return el;
		}));
	},

	getDom() {
		const outer = document.createElement("div");
		const timers = document.createElement("div");
		timers.className = "sf-timers";
		const w = document.createElement("div");
		w.className = "sf-wrap sf-idle";
		w.style.width = `${this.config.size}px`;
		const stage = document.createElement("div");
		stage.className = "sf-stage";
		stage.style.height = `${this.config.size}px`;
		const q = document.createElement("div");
		q.className = "sf-question";
		const a = document.createElement("div");
		a.className = "sf-answer";
		const cam = document.createElement("img");
		cam.className = "sf-cam";
		cam.style.display = "none";
		w.append(stage, cam, q, a);
		outer.append(timers, w);
		this.dom = { w, stage, q, a, cam, timers };
		this.initScene();
		return outer;
	},

	// Kopf laden (beim Start und beim Wechsel der Figur). Der alte Kopf wird erst entsorgt, wenn der neue steht.
	async loadAvatar() {
		const want = this.persona && this.persona.avatar;
		const accessory = this.persona && this.persona.hat ? "santa" : "";
		if (this.av && want === this.avatarShown) this.av.setAccessory(accessory);
		if (!this.lib || !want || want === this.avatarShown || this.avatarLoading) return;
		this.avatarLoading = true;
		try {
			const av = await this.lib.createAvatar(this.THREE, this.dom.stage, { size: this.config.size, pixelRatio: this.config.renderScale, base: `/${this.file(`model/${want}`)}`, accessory });
			if (this.av) this.av.dispose();
			this.av = av;
			this.avatarShown = want;
		} catch (e) {
			Log.error(`[MMM-SpeakingFace] Kopf ${want} konnte nicht geladen werden`, e);
			this.avatarShown = want; // nicht endlos neu versuchen
		}
		this.avatarLoading = false;
		this.loadAvatar(); // falls inzwischen erneut gewechselt wurde
	},

	async initScene() {
		this.THREE = await import(`/${this.file("node_modules/three/build/three.module.js")}`);
		this.lib = await import(`/${this.file("lib/avatar.js")}`);
		const { VISEME_MORPHS, EMOTION_MORPHS } = this.lib;
		this.loadAvatar();

		let shown = this.config.hideWhenIdle ? 0 : 1;
		const blink = { at: performance.now() + 2500, dur: 150, twice: false };
		const curVis = {};
		const curEmo = {};
		const look = { x: 0, y: 0 }; // Kopf: folgt träge
		const eye = { x: 0, y: 0 }; // Augen: springen schnell
		let saccade = { x: 0, y: 0, until: 0 };
		let micro = { x: 0, y: 0, until: 0 };
		let lastGx = 0;
		let tilt = 0;
		let ampSlow = 0;
		let emph = 0;
		const pose = { x: 0, y: 0, z: 0 };
		const rest = { x: 0, y: 0, z: 0 };
		let sleepy = 0;
		let sleepyAt = 0;
		const lerpSet = (cur, target, k) => {
			for (const n in target) if (!(n in cur)) cur[n] = 0;
			for (const n in cur) cur[n] += ((target[n] || 0) - cur[n]) * k;
		};

		const tick = (t) => {
			requestAnimationFrame(tick);
			if (t - (this.lastFrame || 0) < 30) return; // ca. 30 fps
			this.lastFrame = t;
			const camDebug = performance.now() < (this.camDebugUntil || 0);
			if (!camDebug && !this.config.cameraDebug && this.dom.cam.style.display !== "none") this.dom.cam.style.display = "none";
			// still sichtbar, solange jemand in die Kamera schaut, und noch ein paar Sekunden danach
			const faceThere = this.config.showOnFace && performance.now() - (this.faceSeen || -1e9) < 6000;
			const target = !this.config.hideWhenIdle || this.state !== "idle" || camDebug || faceThere ? 1 : 0;
			// beim stillen Erscheinen ein kurzes Lächeln statt eines Worts
			if (target && !this.wasShown && this.state === "idle") this.smileUntil = t + 2500;
			this.wasShown = !!target;
			shown += (target - shown) * 0.08;
			this.dom.w.style.opacity = shown.toFixed(3);
			if ((shown < 0.01 && target === 0) || !this.av) return; // unsichtbar: nichts rendern
			const s = t / 1000;

			// Laut und Lautstärke -> Mundform
			let vis = "rest";
			let amp = 0;
			if (this.speech) {
				const el = (t - this.speech.t0) / 1000;
				amp = this.speech.env[Math.floor(el * this.speech.fps)] || 0;
				const vl = this.speech.vis;
				let lo = 0;
				let hi = vl.length - 1;
				while (lo < hi) {
					const mid = (lo + hi + 1) >> 1;
					if (vl[mid][0] <= el) lo = mid;
					else hi = mid - 1;
				}
				if (vl.length && vl[lo][0] <= el) vis = vl[lo][1];
			}
			const gain = vis === "mbp" ? 1 : Math.min(1, 0.35 + amp * 1.6);
			const visT = {};
			for (const [n, w] of Object.entries(VISEME_MORPHS[vis] || {})) visT[n] = w * gain;
			lerpSet(curVis, visT, 0.5);
			const speaking = !!this.speech;
			// Betonung: lautere Silben heben kurz die Brauen und lassen den Kopf mitnicken
			ampSlow += (amp - ampSlow) * 0.04;
			emph += (Math.max(0, Math.min(1, (amp - ampSlow - 0.06) * 5)) - emph) * 0.3;
			// je Satz eine etwas andere Kopfhaltung, statt die ganze Antwort starr geradeaus zu sprechen
			const poseT = speaking && this.speakPose ? this.speakPose : rest;
			for (const a of ["x", "y", "z"]) pose[a] += (poseT[a] - pose[a]) * 0.05;
			// nachts müde (einmal pro Minute nachsehen)
			if (t > sleepyAt) {
				const h = new Date().getHours();
				sleepy = this.config.sleepy && (h >= 23 || h < 5) ? 1 : 0;
				sleepyAt = t + 60000;
			}
			const emoT = { ...(EMOTION_MORPHS[this.emotion] || {}) };
			// Charakter: ein leichtes Grundlächeln, nach dem Sprechen kurz ein freundliches Nachlächeln
			const smile = t < (this.smileUntil || 0) ? 0.32 : 0.1;
			emoT["mouth-corner-puller"] = Math.max(emoT["mouth-corner-puller"] || 0, smile);
			if (speaking) for (const n of ["mouth-corner-puller", "mouth-depression", "mouth-compression"]) if (emoT[n]) emoT[n] *= 0.55; // Mimik beim Sprechen dezenter
			lerpSet(curEmo, emoT, 0.08);

			// Blick: Person vor dem Spiegel, sonst kleine Sakkaden. Beim Nachdenken nach oben zur Seite.
			if (t > saccade.until) saccade = { x: (Math.random() - 0.5) * 0.35, y: (Math.random() - 0.5) * 0.2, until: t + 800 + Math.random() * 2200 };
			// Auch beim Blickkontakt stehen Augen nie still: sie wandern zwischen Augen und Mund des Gegenübers
			if (t > micro.until) micro = { x: (Math.random() - 0.5) * 0.09, y: (Math.random() - 0.3) * 0.07, until: t + 450 + Math.random() * 1500 };
			const think = this.state === "thinking";
			const seen = this.gazeSeen && t - this.gazeSeen < 3000;
			const gx = think ? 0.35 : seen ? this.gaze.x : saccade.x;
			const gy = think ? -0.5 : seen ? this.gaze.y : saccade.y;
			look.x += (gx - look.x) * 0.12;
			look.y += (gy - look.y) * 0.12;
			let ex = gx + (think ? 0 : micro.x);
			let ey = gy + (think ? 0 : micro.y);
			const rot = {
				x: look.y * 0.12 + Math.sin(s * 0.37) * 0.02 - amp * 0.02 + emph * 0.03 + pose.x,
				y: look.x * 0.28 + Math.sin(s * 0.5) * 0.03 + pose.y,
				z: Math.sin(s * 0.3) * 0.015 + (this.emotion === "nachdenklich" ? 0.05 : this.emotion === "skeptisch" ? -0.045 : 0) + pose.z
			};
			// Kopfhaltung: beim Zuhören leicht geneigt und zugewandt, beim Nachdenken zur Seite gelegt
			const listening = this.state === "listening" || this.state === "followup";
			tilt += ((think ? 0.07 : listening ? -0.045 : 0) - tilt) * 0.05;
			rot.z += tilt;
			rot.x += listening ? 0.03 : 0;
			let bob = Math.sin(s * 0.8) * 0.003;

			// Reaktion auf Gesten: Nicken, Kopfschütteln, Zwinkern, Headbangen, Leuchtpuls
			let winkR = 1;
			let burst = 0;
			if (this.gestureAnim) {
				const k = (t - this.gestureAnim.t0) / 1600;
				if (k >= 1) {
					this.gestureAnim = null;
				} else {
					const g = this.gestureAnim.name;
					burst = Math.sin(k * Math.PI);
					if (g === "daumen_hoch" || g === "hand") rot.x += Math.sin(k * 18) * 0.08 * (1 - k);
					if (g === "winken") {
						rot.z += Math.sin(k * Math.PI) * 0.07;
						rot.x += Math.sin(k * 14) * 0.04 * (1 - k);
					}
					if (g === "daumen_runter") rot.y += Math.sin(k * 20) * 0.1 * (1 - k);
					if (g === "mittelfinger") rot.y += Math.sin(k * 10) * 0.06 * (1 - k); // langsames Kopfschütteln, dazu rollt sie die Augen
					if (g === "rock") rot.x += Math.max(0, Math.sin(k * Math.PI * 6)) * 0.15 * (1 - k * 0.4); // drei kräftige Nicker
					if (g === "peace" && k < 0.45) winkR = 0;
					if (g === "faust") bob -= Math.sin(k * Math.PI) * 0.01;
				}
			}

			// Mimik mit Bewegung: Lachen schüttelt den Kopf, genervt rollt die Augen, Zwinkern, Zurückzucken, Gähnen
			let lidMax = 1 - sleepy * 0.16;
			const extra = {};
			if (this.emoAnim) {
				const k = (t - this.emoAnim.t0) / 1000;
				const n = this.emoAnim.name;
				if (k > 2.4) {
					this.emoAnim = null;
				} else if (n === "lachen" && k < 1.5) {
					const d = Math.sin(k / 1.5 * Math.PI);
					rot.x += (-0.035 + Math.sin(k * 34) * 0.014) * d;
					bob += Math.sin(k * 34) * 0.0025 * d;
				} else if (n === "genervt" && k < 1.1) {
					const a = k / 1.1 * Math.PI;
					ex = -Math.cos(a) * 0.6;
					ey = -Math.sin(a) * 1.15;
					rot.z += Math.sin(a) * 0.04;
				} else if (n === "zwinkern" && k > 0.25 && k < 0.6) {
					winkR = 0;
				} else if (n === "ueberrascht" && k < 0.6) {
					rot.x -= Math.sin(k / 0.6 * Math.PI) * 0.04;
				} else if (n === "gaehnen") {
					const d = Math.sin(Math.min(1, k / 2.4) * Math.PI) ** 0.7;
					extra["mouth-open"] = 0.85 * d;
					extra["eyebrows-left-inner-up"] = 0.5 * d;
					extra["eyebrows-right-inner-up"] = 0.5 * d;
					lidMax = Math.min(lidMax, 1 - d * 0.95);
					rot.x -= 0.07 * d;
				}
			}
			eye.x += (ex - eye.x) * 0.45;
			eye.y += (ey - eye.y) * 0.45;

			// Blinzeln: schnell zu, langsamer auf; manchmal doppelt, und bei jedem größeren Blickwechsel
			if (Math.abs(gx - lastGx) > 0.3 && t < blink.at - 250) blink.at = t;
			lastGx = gx;
			let lid = 1;
			if (t > blink.at) {
				const b = (t - blink.at) / blink.dur;
				lid = b < 0.35 ? 1 - b / 0.35 : b < 1 ? (b - 0.35) / 0.65 : 1;
				if (b >= 1) {
					blink.twice = !blink.twice && Math.random() < 0.18;
					blink.at = t + (blink.twice ? 90 : 1900 + Math.random() * 4300);
					blink.dur = 150 + sleepy * 110 + Math.random() * 60;
				}
			}
			lid = Math.min(lid, lidMax);
			const listen = this.state === "listening" || this.state === "followup";
			const emo = { ...curEmo };
			for (const n in extra) emo[n] = Math.max(emo[n] || 0, extra[n]);
			// Lider gehen mit dem Blick: nach unten senken sie sich, nach oben öffnen sie sich
			for (const side of ["left", "right"]) {
				emo[`eye-${side}-closure`] = Math.max(0, eye.y) * 0.3;
				emo[`eye-${side}-opened-up`] = (emo[`eye-${side}-opened-up`] || 0) + Math.max(0, -eye.y) * 0.45;
				emo[`eyebrows-${side}-up`] = (emo[`eyebrows-${side}-up`] || 0) + emph * 0.3 + Math.max(0, -eye.y - 0.6) * 0.5;
				if (sleepy) emo[`eyebrows-${side}-down`] = (emo[`eyebrows-${side}-down`] || 0) + 0.12;
			}
			if (listen) {
				emo["eyebrows-left-up"] = (emo["eyebrows-left-up"] || 0) + 0.25;
				emo["eyebrows-right-up"] = (emo["eyebrows-right-up"] || 0) + 0.25;
			}
			if (think) {
				emo["eyebrows-left-down"] = (emo["eyebrows-left-down"] || 0) + 0.2;
				emo["eyebrows-right-inner-up"] = (emo["eyebrows-right-inner-up"] || 0) + 0.25;
			}
			const pulse = listen ? 0.5 + Math.sin(s * 4) * 0.3 : think ? 0.4 + Math.sin(s * 6) * 0.3 : 0.15 + amp * 0.6;
			// Bildrate gelegentlich protokollieren (Leistungskontrolle auf dem Pi)
			this.fpsN = (this.fpsN || 0) + 1;
			if (t - (this.fpsT || 0) > 10000) {
				if (this.fpsT && shown > 0.5) this.sendSocketNotification("SF_LOG", `Bildrate ${(this.fpsN * 1000 / (t - this.fpsT)).toFixed(1)} fps (${this.state})`);
				this.fpsT = t;
				this.fpsN = 0;
			}
			this.av.update({ emo, viseme: curVis, lookX: eye.x, lookY: eye.y, lid, winkR, glow: pulse + burst, headRot: rot, bob });
		};
		requestAnimationFrame(tick);
	},

	// Kontext für Claude: Wetter und Termine aus Benachrichtigungen, Abfall und Bahn aus der Anzeige
	notificationReceived(n, payload) {
		const d = (x) => new Date(x).toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "numeric" });
		const r = (x) => (x === null || x === undefined ? "?" : Math.round(x));
		if (n === "WEATHER_UPDATED" && payload) {
			if (payload.currentWeather) this.ctxNow = `Wetter jetzt ${r(payload.currentWeather.temperature)}°C ${payload.currentWeather.weatherType || ""}`;
			if (payload.forecastArray && payload.forecastArray.length) {
				this.ctxForecast = `Vorhersage: ${payload.forecastArray.slice(0, 3).map((f) => `${d(f.date)} ${r(f.minTemperature)} bis ${r(f.maxTemperature)}°C ${f.weatherType || ""}`).join("; ")}`;
			}
		} else if (n === "CALENDAR_EVENTS" && Array.isArray(payload)) {
			this.ctxCal = `Termine: ${payload.slice(0, 4).map((e) => `${d(Number(e.startDate))} ${e.title}`).join("; ")}`;
		}
	},

	collectContext() {
		// Weitere Module, deren angezeigter Text als Kontext dient (Bezeichnung -> CSS-Selektor)
		const extra = Object.entries(this.config.contextSelectors).map(([label, sel]) => {
			const parts = [...document.querySelectorAll(sel)].map((el) => el.innerText.replace(/\s+/g, " ").trim()).filter(Boolean);
			return parts.length ? `${label}: ${parts.join(" | ").slice(0, 300)}` : "";
		});
		return [this.ctxNow, this.ctxForecast, this.ctxCal, ...extra].filter(Boolean).join("\n");
	},

	socketNotificationReceived(n, payload) {
		if (n === "SF_AVATAR") {
			this.persona = payload;
			if (this.dom) this.loadAvatar();
			return;
		}
		if (!this.dom) return;
		if (n === "SF_STATE") {
			this.state = payload.state;
			if (payload.state === "listening") {
				this.question = "";
				this.answer = "";
				this.emotion = "neutral";
				this.sendSocketNotification("SF_CONTEXT", this.collectContext());
				// nachts zur Begrüßung erst einmal gähnen, aber nicht bei jeder Frage
				const h = new Date().getHours();
				if (this.config.sleepy && (h >= 23 || h < 5) && Date.now() - (this.yawnAt || 0) > 20 * 60 * 1000) {
					this.yawnAt = Date.now();
					this.emoAnim = { name: "gaehnen", t0: performance.now() };
				}
			}
			if (payload.state === "idle") this.emotion = "neutral";
			this.dom.w.className = `sf-wrap sf-${this.state}`;
		} else if (n === "SF_TEXT") {
			if (payload.question !== undefined) this.question = payload.question;
			if (payload.answer !== undefined) this.answer = payload.answer;
		} else if (n === "SF_BRING") {
			this.bringAction(payload);
		} else if (n === "SF_TIMERS") {
			this.timers = payload.timers;
			this.clockSkew = payload.now - Date.now();
			this.renderTimers();
		} else if (n === "SF_GESTURE") {
			this.gestureAnim = { name: payload, t0: performance.now() };
		} else if (n === "SF_CAMDEBUG") {
			this.camDebugUntil = performance.now() + payload;
		} else if (n === "SF_EMOTION") {
			this.emotion = payload || "neutral";
			this.emoAnim = { name: this.emotion, t0: performance.now() };
		} else if (n === "SF_GAZE") {
			this.gaze = payload;
			if (payload.kind !== "none") this.gazeSeen = performance.now();
			if (payload.kind === "face") this.faceSeen = performance.now();
			if (payload.thumb && (this.config.cameraDebug || performance.now() < (this.camDebugUntil || 0))) {
				this.dom.cam.src = `data:image/jpeg;base64,${payload.thumb}`;
				this.dom.cam.style.display = "block";
			}
		} else if (n === "SF_SPEAK") {
			// Satzweise ankommende Hüllkurven und Laute zu einer Zeitleiste zusammensetzen
			this.state = "speaking";
			if (!this.speech) this.speech = { env: [], vis: [], fps: payload.fps, t0: performance.now() - payload.offset * 1000 };
			this.speakPose = { x: (Math.random() - 0.5) * 0.05, y: (Math.random() - 0.5) * 0.13, z: (Math.random() - 0.5) * 0.06 };
			const start = Math.round(payload.offset * payload.fps);
			payload.envelope.forEach((x, i) => { this.speech.env[start + i] = x; });
			for (const [vt, vc] of payload.visemes || []) this.speech.vis.push([payload.offset + vt, vc]);
		} else if (n === "SF_SPEAK_END") {
			this.speech = null;
			this.smileUntil = performance.now() + 2500;
		}
		if (this.config.showText) {
			this.dom.q.textContent = this.question ? `„${this.question}“` : "";
			this.dom.a.textContent = this.answer;
		}
	}
});
