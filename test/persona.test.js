const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EMOTIONS, parseSwitch, parseHat, wearsHat, persona, systemPrompt, line } = require("../lib/persona");
const { readFileSync } = require("node:fs");

test("Figur per Sprache wechseln", () => {
	assert.equal(parseSwitch("Wechsel zu Jonas"), "male");
	assert.equal(parseSwitch("wechsle zur Frau"), "female");
	assert.equal(parseSwitch("schalte auf den Mann um"), "male");
	assert.equal(parseSwitch("Ich will mit Mira reden"), "female");
	assert.equal(parseSwitch("hol mir Mira zurück"), "female");
	assert.equal(parseSwitch("Wechsel zu Anna", { female: "Anna" }), "female");
	assert.equal(parseSwitch("wechsel zum man"), "male"); // so schreibt es die Spracherkennung
	assert.equal(parseSwitch("zeig mir den Mann"), "male");
	assert.equal(parseSwitch("Mira bitte"), "female");
	// Ziel nicht verstanden: zur jeweils anderen Figur
	assert.equal(parseSwitch("wechsel zum ihrer"), "toggle");
	assert.equal(parseSwitch("Wechseln bitte"), "toggle");
});

test("normale Fragen schalten nicht um", () => {
	assert.equal(parseSwitch("Wie heißt die Frau von Obama"), null);
	assert.equal(parseSwitch("zeig mir den Mann im Mond"), null);
	assert.equal(parseSwitch("Ich möchte eine Frau kennenlernen"), null);
	assert.equal(parseSwitch("Tausch mal die Batterien"), null);
	assert.equal(parseSwitch("wechsel bitte das Thema und erzähl mir was"), null);
	assert.equal(parseSwitch("wie wechselt man einen reifen"), null);
	assert.equal(parseSwitch("wie wechselt man in einen anderen tarif"), null);
});

test("Stimme und Charakter je Figur", () => {
	assert.equal(persona("male").voice, "de_DE-thorsten-medium.onnx");
	assert.equal(persona("unbekannt").avatar, "female");
	assert.equal(persona("female", { female: "Lena" }).name, "Lena");
	assert.match(systemPrompt(persona("female")), /^Du bist Mira\b/);
	assert.match(systemPrompt(persona("female")), /wechsel zu Jonas/);
});

test("jede wählbare Mimik hat einen Morph-Satz", () => {
	const src = readFileSync(`${__dirname}/../lib/avatar.js`, "utf8");
	const block = src.slice(src.indexOf("export const EMOTION_MORPHS"), src.indexOf("};", src.indexOf("export const EMOTION_MORPHS")));
	for (const e of EMOTIONS) assert.match(block, new RegExp(`\\b${e}:`), e);
	assert.match(systemPrompt(persona("female")), /lachen, verschmitzt, zwinkern/);
});

test("Abschied und Begrüßung beim Wechsel nennen die richtigen Namen", () => {
	const mira = persona("female");
	const jonas = persona("male", { male: "Ben" });
	assert.match(line("bye", mira, jonas), /Ben/);
	assert.match(line("hello", jonas, mira), /Ben/);
	assert.doesNotMatch(line("bye", mira, jonas), /[{}]/);
});

test("Weihnachtsmütze per Sprache und nach Jahreszeit", () => {
	assert.equal(parseHat("Setz die Mütze ab"), false);
	assert.equal(parseHat("nimm die weihnachts mütze runter"), false);
	assert.equal(parseHat("Mütze auf!"), true);
	assert.equal(parseHat("setz die mütze wieder auf"), true);
	assert.equal(parseHat("schöne mütze"), null);
	assert.equal(parseHat("wie sieht eine mütze aus die man im winter auf dem kopf trägt"), null);
	assert.equal(parseHat("wie wird das wetter"), null);
	assert.equal(wearsHat(null, true, new Date(2026, 11, 17)), true);
	assert.equal(wearsHat(null, true, new Date(2026, 11, 27)), false);
	assert.equal(wearsHat(null, false, new Date(2026, 11, 17)), false);
	assert.equal(wearsHat(false, true, new Date(2026, 11, 17)), false);
	assert.equal(wearsHat(true, true, new Date(2026, 6, 1)), true);
	assert.match(systemPrompt(persona("female"), true), /Weihnachtsmütze/);
	assert.doesNotMatch(systemPrompt(persona("female")), /Weihnachtsmütze/);
});
