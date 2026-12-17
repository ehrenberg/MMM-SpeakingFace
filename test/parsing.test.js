const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseCommand, parseDuration } = require("../lib/timers");
const { parseClock, parseReminder, parseShopping } = require("../lib/reminders");

test("Dauer aus gesprochenen Zahlen", () => {
	assert.equal(parseDuration("eine stunde und zwanzig minuten"), 4800);
	assert.equal(parseDuration("neunzig sekunden"), 90);
	assert.equal(parseDuration("eine viertelstunde"), 900);
});

test("Timer mit Bezeichnung", () => {
	assert.deepEqual(parseCommand("stell einen timer auf zehn minuten für nudeln"), { action: "start", secs: 600, label: "Nudeln" });
});

test("Erinnerung relativ zur aktuellen Zeit", () => {
	const r = parseReminder("erinnere mich in zwanzig minuten an die wäsche");
	assert.equal(r.action, "add");
	assert.equal(r.text, "Wäsche");
	assert.ok(Math.abs(r.when - Date.now() - 20 * 60 * 1000) < 5000);
});

test("Uhrzeit und Einkaufsliste", () => {
	assert.deepEqual(parseClock("um achtzehn uhr"), { h: 18, min: 0, explicit: true });
	assert.deepEqual(parseShopping("setz milch und eier auf die einkaufsliste"), { action: "add", items: ["Milch", "Eier"] });
});
