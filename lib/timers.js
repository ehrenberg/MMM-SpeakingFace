/* Timer für den Spiegelgeist: Sprachbefehle erkennen, Zeiten verwalten, speichern */
const fs = require("node:fs");

const UNITS = { null: 0, ein: 1, eins: 1, eine: 1, einen: 1, einer: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9 };
const TEENS = { zehn: 10, elf: 11, zwölf: 12, dreizehn: 13, vierzehn: 14, fünfzehn: 15, sechzehn: 16, siebzehn: 17, achtzehn: 18, neunzehn: 19 };
const TENS = { zwanzig: 20, dreißig: 30, vierzig: 40, fünfzig: 50, sechzig: 60, siebzig: 70, achtzig: 80, neunzig: 90 };

// "einundzwanzig" -> 21, "fünf" -> 5, "45" -> 45, "anderthalb" -> 1.5, "halbe" -> 0.5
function wordToNumber(w) {
	w = w.toLowerCase().replace(/ß/g, "ß");
	if (/^\d+([.,]\d+)?$/.test(w)) return parseFloat(w.replace(",", "."));
	if (w === "anderthalb" || w === "eineinhalb") return 1.5;
	if (w === "zweieinhalb") return 2.5;
	if (w === "halbe" || w === "halben" || w === "halb") return 0.5;
	if (w === "viertel" || w === "viertelstunde") return 0.25;
	if (w === "dreiviertel") return 0.75;
	if (w in UNITS) return UNITS[w];
	if (w in TEENS) return TEENS[w];
	if (w in TENS) return TENS[w];
	if (w === "hundert" || w === "einhundert") return 100;
	const m = w.match(/^([a-zäöüß]+?)und([a-zäöüß]+)$/);
	if (m && m[1] in UNITS && m[2] in TENS) return UNITS[m[1]] + TENS[m[2]];
	return null;
}

// Dauer aus Text: "zehn minuten", "eine stunde und zwanzig minuten", "neunzig sekunden", "halbe stunde"
const TIME_UNITS = [[/^(stunde|stunden|std)$/, 3600], [/^(minute|minuten|min)$/, 60], [/^(sekunde|sekunden|sek)$/, 1]];

function parseDuration(text) {
	const words = text.toLowerCase().replace(/[^\wäöüß\s.,]/g, " ").split(/\s+/).filter(Boolean);
	let total = 0;
	let num = null;
	let found = false;
	for (let i = 0; i < words.length; i++) {
		const w = words[i];
		const unit = /^viertelstunde/.test(w) ? 900 : TIME_UNITS.find(([re]) => re.test(w))?.[1];
		if (unit) {
			total += unit === 900 ? 900 : (num ?? 1) * unit;
			found = true;
			num = null;
			continue;
		}
		const n = wordToNumber(w);
		if (n !== null) num = n === 0.5 ? (num && num > 1 ? num + 0.5 : 0.5) : n;
	}
	return found && total > 0 ? Math.round(total) : null;
}

const TIMER_WORD = /\b(t[ae]?[iy]m[ae]r?s?|teimer|taimer|countdown|wecker|kurzzeitwecker|eieruhr|stoppuhr)\b/i;

function parseCommand(q) {
	const t = q.toLowerCase();
	const timerish = TIMER_WORD.test(t) || /\berinner\w*\b.*\b(in|nach)\b/.test(t);
	if (!timerish) return null;
	if (/\b(aus|stopp?|stoppen|abbrechen|löschen|lösche|beenden|beende|weg)\b/.test(t)) {
		return { action: "stop", all: /\b(alle|sämtliche)\b/.test(t) };
	}
	const secs = parseDuration(t);
	if (secs) {
		// Bezeichnung: "für die nudeln", "für den tee"
		const lab = t.match(/\bfür (?:die |den |das |meine |meinen |mein )?([a-zäöüß]+)/);
		let label = lab && !/^(eine|einen|zehn|fünf|zwanzig|\d+)$/.test(lab[1]) ? lab[1] : "";
		if (/\b(minute|stunde|sekunde)/.test(label)) label = "";
		return { action: "start", secs, label: label ? label[0].toUpperCase() + label.slice(1) : "" };
	}
	if (/\b(wie lange|wieviel|wie viel|noch|status|läuft)\b/.test(t)) return { action: "status" };
	return { action: "unclear" };
}

function speakDuration(secs) {
	secs = Math.max(0, Math.round(secs));
	const h = Math.floor(secs / 3600);
	const m = Math.floor((secs % 3600) / 60);
	const s = secs % 60;
	const parts = [];
	if (h) parts.push(h === 1 ? "eine Stunde" : `${h} Stunden`);
	if (m) parts.push(m === 1 ? "eine Minute" : `${m} Minuten`);
	if (s && !h && m < 5) parts.push(s === 1 ? "eine Sekunde" : `${s} Sekunden`);
	if (!parts.length) parts.push("wenige Sekunden");
	return parts.join(" und ");
}

class TimerStore {
	constructor(file) {
		this.file = file;
		this.timers = [];
		try {
			this.timers = JSON.parse(fs.readFileSync(file, "utf8")).filter((x) => x.end > Date.now() - 5 * 60 * 1000);
		} catch { /* noch keine */ }
	}

	save() {
		try { fs.writeFileSync(this.file, JSON.stringify(this.timers)); } catch { /* egal */ }
	}

	add(secs, label) {
		const t = { id: Date.now(), end: Date.now() + secs * 1000, secs, label, ringing: false };
		this.timers.push(t);
		this.save();
		return t;
	}

	remove(id) {
		this.timers = this.timers.filter((x) => x.id !== id);
		this.save();
	}
}

module.exports = { parseCommand, parseDuration, speakDuration, TimerStore };
