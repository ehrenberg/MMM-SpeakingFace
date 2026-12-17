const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseSwitch, persona, systemPrompt } = require("../lib/persona");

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
