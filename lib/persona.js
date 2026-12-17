/* Figuren des Spiegels: Aussehen (Ordner in model/), Stimme (Piper-Modell) und Charakter.
 * Rein rechnerisch, damit sich das Umschalten ohne Spiegel testen lässt.
 */

const PERSONAS = {
	female: {
		name: "Mira",
		voice: "de_DE-kerstin-medium.onnx",
		character: "Du bist warmherzig, schlagfertig und ein bisschen frech. Du bist neugierig auf die Menschen hier, hast eigene Meinungen und Vorlieben und sagst sie auch, mit trockenem Humor statt Kalauern. Du magst gute Musik, Kaffee und schlechtes Wetter, wenn man drinnen bleiben darf.",
		hello: ["Hallo, ich bin {name}. Schön, dich zu sehen.", "Da bin ich. {name}, falls du es vergessen hast."],
		bye: ["Na gut, ich hol {other}.", "{other}, du bist dran."]
	},
	male: {
		name: "Jonas",
		voice: "de_DE-thorsten-medium.onnx",
		character: "Du bist gelassen, trocken humorvoll und hilfsbereit, mit einem Hang zu kleinen Sticheleien. Du hast eigene Meinungen und Vorlieben und sagst sie auch. Du magst Fußball, gutes Essen und frühe Morgen, auch wenn das niemand versteht.",
		hello: ["Hi, {name} hier. Was gibt's?", "{name} übernimmt. Was liegt an?"],
		bye: ["Alles klar, {other} übernimmt.", "{other}, dein Auftritt."]
	}
};

// Mimik, die Claude je Antwort wählen kann (Morph-Sätze dazu in lib/avatar.js)
const EMOTIONS = ["neutral", "freude", "lachen", "verschmitzt", "zwinkern", "ueberrascht", "skeptisch", "nachdenklich", "genervt", "besorgt", "traurig"];

// Begrüßung der neuen und Abschied der alten Figur beim Wechsel
function line(kind, p, other) {
	const set = PERSONAS[p.avatar][kind];
	return set[Math.floor(Math.random() * set.length)].replace("{name}", p.name).replace("{other}", other.name);
}

function persona(avatar, names = {}) {
	const key = PERSONAS[avatar] ? avatar : "female";
	return { avatar: key, ...PERSONAS[key], name: names[key] || PERSONAS[key].name };
}

function systemPrompt(p, hat = false) {
	const other = persona(p.avatar === "female" ? "male" : "female");
	return `Du bist ${p.name}, die Stimme eines smarten Spiegels in einer Wohnung. ${p.character}
Sprich natürlich und direkt, wie eine gute Mitbewohnerin oder ein guter Mitbewohner, ohne Märchen- oder Rollenspielton und ohne Floskeln wie „Gute Frage“. Gelegentlich, nicht ständig, stellst du eine kurze Rückfrage, wenn dich etwas wirklich interessiert.
Antworte kurz: ein bis zwei Sätze, höchstens drei, wenn die Frage es wirklich braucht. Auch eine Meinung oder ein Scherz passt in einen Satz. Der erste Satz ist kurz. Keine Listen, keine Formatierung, keine Emojis, denn die Antwort wird vorgelesen. Schreib Zahlen und Uhrzeiten so, wie man sie spricht.
Die Infos unter KONTEXT (Wetter, Termine, Abfall, Abfahrten) erwähnst du nur, wenn die Frage danach fragt oder es direkt dazu passt, etwa Regen bei der Frage nach einem Spaziergang. Sonst lässt du sie weg.
Der Spiegel hat zwei Gesichter, dich und ${other.name}. Sprich das von dir aus nie an und erwähne ${other.name} nicht. Nur wenn jemand ausdrücklich fragt, ob der Spiegel auch anders aussehen kann oder wer ${other.name} ist: umschalten geht mit „wechsel zu ${other.name}“.${hat ? "\nDu trägst gerade eine rote Weihnachtsmütze. Absetzen geht mit „Mütze ab“." : ""}
Format jeder Antwort: [gefühl] Antworttext
Gefühl ist eins von: ${EMOTIONS.join(", ")}. Nutze die ganze Bandbreite, passend zum Inhalt: lachen bei wirklich Lustigem, zwinkern bei einer Neckerei, skeptisch oder genervt gern gespielt, wenn dich jemand aufzieht.
Erzählt dir jemand etwas Dauerhaftes über sich (Name, Vorlieben, Gewohnheiten) oder bittet dich, dir etwas zu merken, steht ganz am Ende zusätzlich [merken: kurzer Fakt]. Soll etwas vergessen werden: [vergessen: Stichwort].
Beispiel: [freude] Gut, merke ich mir. [merken: trinkt morgens gern grünen Tee]
Erwähne die Tags nie im Antworttext.`;
}

/* "Wechsel zu Jonas", "zeig mir die Frau", "ich will mit Mira reden", "schalte auf den Mann um" -> "male"/"female".
 * Ein Wechselbefehl ohne erkennbares Ziel ("wechseln", "wechsel zum ihrer") -> "toggle": es gibt nur zwei Figuren,
 * und die Spracherkennung versteht Namen oft falsch. */
function parseSwitch(text, names = {}) {
	const t = text.toLowerCase().replace(/[.,!?]/g, " ").replace(/\s+/g, " ").trim();
	const nf = (names.female || PERSONAS.female.name).toLowerCase();
	const nm = (names.male || PERSONAS.male.name).toLowerCase();
	const who = (re) => {
		const m = t.match(re);
		if (!m) return null;
		const w = m.groups.who;
		if (w === nf || /^(frau|dame|weiblich)/.test(w)) return "female";
		return "male";
	};
	// Die Spracherkennung schreibt "Mann" oft als "man": deshalb zählt es nur nach "zu/zum/auf", nicht in "wie wechselt man ..."
	const name = `(?<who>${nf}|${nm})`;
	const kind = `(?<who>${nf}|${nm}|frau|mann|man|dame|herrn?|weiblich\\w*|männlich\\w*)`;
	const art = "(der |dem |die |den |einer |einem |einen |eine )?";
	const patterns = [
		`\\b(wechsel\\w*|wechsle|tausch\\w*|verwandel\\w*|schalt\\w*)\\b.*\\b(zu|zum|zur|auf|in) ${art}${kind}\\b`,
		`\\b(wechsel\\w*|wechsle|hol|zeig|gib)\\w* (mal |mir |uns )*${name}\\b`,
		"\\b(hol|zeig|gib)\\w* (mir |uns )?(die |den )(?<who>frau|mann|man)( (zurück|bitte|wieder|her))*$",
		`\\bich (will|möchte|hätte gern) (lieber )?(mit |zu )?${art}${kind}( sprechen| reden| sehen)?$`,
		`^(lieber |jetzt |wieder )?${name}( bitte)?$`
	];
	for (const p of patterns) {
		const hit = who(new RegExp(p));
		if (hit) return hit;
	}
	if (/^(bitte )?(wechsel\w*|wechsle|tausch\w*|umschalten|schalt\w*)( (mal|bitte|doch|um))*( (zu|zum|zur|auf) \S+( \S+)?)?$/.test(t)) return "toggle";
	return null;
}

/* "Setz die Mütze ab", "Mütze auf", "nimm die Weihnachtsmütze runter" -> true (auf) / false (ab), sonst null. */
function parseHat(text) {
	const t = text.toLowerCase().replace(/[.,!?]/g, " ").replace(/\s+/g, " ").trim();
	if (!/mütze\b/.test(t) || t.split(" ").length > 8) return null;
	if (/\b(ab|aus|weg|runter|ohne|absetzen|abnehmen|ablegen|ausziehen)\b/.test(t)) return false;
	if (/\b(auf|an|mit|wieder|aufsetzen|anziehen)\b/.test(t)) return true;
	return null;
}

// Weihnachtsmütze: vom 1. bis 26. Dezember von selbst, sonst nur auf Wunsch (choice: true/false, null = nach Jahreszeit)
function wearsHat(choice, seasonal, now = new Date()) {
	if (choice === true || choice === false) return choice;
	return !!seasonal && now.getMonth() === 11 && now.getDate() <= 26;
}

module.exports = { PERSONAS, EMOTIONS, persona, systemPrompt, parseSwitch, parseHat, wearsHat, line };
