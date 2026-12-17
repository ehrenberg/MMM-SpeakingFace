/* Erinnerungen und Einkaufsliste per Sprache: lokale Erkennung, keine API-Kosten */
const { parseDuration } = require("./timers");

const NUM = {
	null: 0,
	eins: 1,
	ein: 1,
	eine: 1,
	zwei: 2,
	zwo: 2,
	drei: 3,
	vier: 4,
	fünf: 5,
	sechs: 6,
	sieben: 7,
	acht: 8,
	neun: 9,
	zehn: 10,
	elf: 11,
	zwölf: 12,
	dreizehn: 13,
	vierzehn: 14,
	fünfzehn: 15,
	sechzehn: 16,
	siebzehn: 17,
	achtzehn: 18,
	neunzehn: 19,
	zwanzig: 20,
	einundzwanzig: 21,
	zweiundzwanzig: 22,
	dreiundzwanzig: 23,
	vierundzwanzig: 24,
	dreißig: 30,
	vierzig: 40,
	fünfzig: 50
};
const num = (w) => {
	if (w === undefined) return null;
	if (/^\d+$/.test(w)) return parseInt(w, 10);
	if (w in NUM) return NUM[w];
	const m = w.match(/^([a-zäöüß]+?)und(zwanzig|dreißig|vierzig|fünfzig)$/);
	return m && m[1] in NUM ? NUM[m[1]] + NUM[m[2]] : null;
};
const DAYS = ["sonntag", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag"];

// Uhrzeit aus Text: "um achtzehn uhr", "um halb acht", "um viertel nach sechs", "um sieben uhr dreißig", "um 7:30"
function parseClock(t) {
	let m = t.match(/\bum (\d{1,2})[:.](\d{2})\b/);
	if (m) return { h: +m[1], min: +m[2], explicit: +m[1] > 12 };
	m = t.match(/\bum halb ([a-zäöüß\d]+)/);
	if (m && num(m[1]) !== null) return { h: (num(m[1]) + 23) % 24, min: 30, explicit: num(m[1]) > 12 };
	m = t.match(/\bum viertel nach ([a-zäöüß\d]+)/);
	if (m && num(m[1]) !== null) return { h: num(m[1]), min: 15, explicit: num(m[1]) > 12 };
	m = t.match(/\bum (?:dreiviertel|viertel vor) ([a-zäöüß\d]+)/);
	if (m && num(m[1]) !== null) return { h: (num(m[1]) + 23) % 24, min: 45, explicit: num(m[1]) > 12 };
	m = t.match(/\bum ([a-zäöüß\d]+)(?: uhr)?(?: ([a-zäöüß\d]+))?/);
	if (m && num(m[1]) !== null && num(m[1]) <= 24) {
		const mm = num(m[2]);
		return { h: num(m[1]) % 24, min: mm !== null && mm < 60 ? mm : 0, explicit: num(m[1]) > 12 };
	}
	return null;
}

// "erinner mich um 18 uhr an den müll" -> { when, text }
function parseReminder(q, now = new Date()) {
	const t = q.toLowerCase().replace(/[.,!?]/g, " ").replace(/\s+/g, " ").trim();
	if (!/\berinner|\berinnerung\b/.test(t)) return null;
	if (/\berinnerung/.test(t) && /\b(lösch\w*|entfern\w*|weg|stopp)\b/.test(t)) return { action: "clear", all: /\balle\b/.test(t) };
	if (/\b(was|welche|zeig|liste)\b.*\berinnerung|\berinnerungen\b/.test(t) && !/\b(um|in|morgen)\b/.test(t)) return { action: "list" };
	// Text: nach " an " / " dass " / " zu "
	let text = "";
	const tm = t.match(/\b(?:an|dass|daran dass|zu)\b (?:den |die |das |dem |der |meinen |meine |mein )?(.+)$/);
	if (tm) text = tm[1].replace(/\b(um|in|morgen|übermorgen|heute|am)\b.*$/, "").trim();
	let when;
	const rel = t.match(/\bin (.+?)(?: an | dass |$)/);
	const secs = rel ? parseDuration(rel[1]) : null;
	if (secs && !/\bum\b/.test(t)) {
		when = new Date(now.getTime() + secs * 1000);
	} else {
		const clock = parseClock(t);
		if (!clock) return { action: "unclear", text };
		const d = new Date(now);
		d.setSeconds(0, 0);
		let dayFixed = false;
		const plusDays = /\bübermorgen\b/.test(t) ? 2 : /\bmorgen\b/.test(t) && !/\bmorgens\b/.test(t) ? 1 : 0;
		if (plusDays) {
			d.setDate(d.getDate() + plusDays);
			dayFixed = true;
		}
		const wd = DAYS.findIndex((x) => new RegExp(`\\b${x}\\b`).test(t));
		if (wd >= 0) {
			let add = (wd - d.getDay() + 7) % 7;
			if (add === 0) add = 7;
			d.setDate(d.getDate() + add);
			dayFixed = true;
		}
		let h = clock.h;
		if (/\b(abends|nachmittags|heute abend|am abend)\b/.test(t) && h < 12) h += 12;
		d.setHours(h, clock.min);
		if (!clock.explicit && !/\b(morgens|früh|vormittags)\b/.test(t) && h < 12) {
			// "um sieben": nächstes passendes 7:00 oder 19:00
			const pm = new Date(d);
			pm.setHours(h + 12);
			if (d <= now && pm > now && !dayFixed) d.setHours(h + 12);
		}
		if (d <= now && !dayFixed) d.setDate(d.getDate() + 1);
		when = d;
	}
	text = text.replace(/^(mich )/, "");
	if (/^ich /.test(text)) text = text.slice(4).replace(/e$/, "en"); // "dass ich mama anrufe" -> "mama anrufen"
	return { action: "add", when: when.getTime(), text: text ? text[0].toUpperCase() + text.slice(1) : "" };
}

function speakWhen(ts, now = new Date()) {
	const d = new Date(ts);
	const hm = d.getMinutes() ? `${d.getHours()} Uhr ${d.getMinutes()}` : `${d.getHours()} Uhr`;
	const day0 = new Date(now); day0.setHours(0, 0, 0, 0);
	const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - day0) / 86400000);
	if (diff === 0) return `heute um ${hm}`;
	if (diff === 1) return `morgen um ${hm}`;
	if (diff === 2) return `übermorgen um ${hm}`;
	return `am ${d.toLocaleDateString("de-DE", { weekday: "long" })} um ${hm}`;
}

// ---------- Einkaufsliste ----------
function cleanItems(s) {
	return s.replace(/\b(bitte|noch|mal|doch|auch|ein paar|etwas|einen|eine|ein|den|die|das|mir|uns)\b/g, " ")
		.split(/\s*(?:,|\bund\b|\bsowie\b)\s*/)
		.map((x) => x.replace(/\b(zwei|drei|vier|fünf|sechs|zehn|\d+)\b/g, " ").replace(/\s+/g, " ").trim())
		.filter((x) => x && x.length > 1 && !/^(liste|einkaufsliste)$/.test(x))
		.map((x) => x.split(" ").map((w) => w[0].toUpperCase() + w.slice(1)).join(" "));
}

function parseShopping(q) {
	const t = q.toLowerCase().replace(/[.!?]/g, " ").replace(/\s+/g, " ").trim();
	const list = /\b(einkaufsliste|einkaufszettel|bring liste|bringliste|liste)\b/;
	if (/\b(was|welche|wieviel|wie viel)\b.*\b(steht|stehen|ist|sind|brauchen|kaufen)\b/.test(t) && list.test(t)) return { action: "read" };
	if (/\bwas (muss|soll) ich (noch )?(einkaufen|kaufen|besorgen)\b/.test(t)) return { action: "read" };
	let m = t.match(/^(?:setz|setze|schreib|schreibe|pack|packe|tu|tue|füg|füge)\s+(.+?)\s+(?:auf|zur|in|zu)\s+(?:die |den |der )?(?:einkaufsliste|einkaufszettel|bring liste|bringliste|liste)\b/);
	if (!m) m = t.match(/^(.+?)\s+auf\s+(?:die )?(?:einkaufsliste|liste)\b/);
	if (!m) m = t.match(/^(?:wir brauchen|ich brauche|es fehlt|es fehlen|uns fehlt|uns fehlen)\s+(.+)$/);
	if (m) return { action: "add", items: cleanItems(m[1]) };
	m = t.match(/^(?:nimm|streich|streiche|lösch|lösche|entfern|entferne)\s+(.+?)\s+(?:von|aus)\s+(?:der |dem )?(?:einkaufsliste|einkaufszettel|liste)\b/);
	if (!m) m = t.match(/^(.+?)\s+(?:ist|sind|hab ich|habe ich)\s+gekauft\b/);
	if (m) return { action: "remove", items: cleanItems(m[1]) };
	return null;
}

module.exports = { parseReminder, speakWhen, parseShopping, parseClock };
