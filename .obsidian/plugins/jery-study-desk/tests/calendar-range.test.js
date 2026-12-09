const test = require("node:test");
const assert = require("node:assert/strict");
const {preference, length, startDate} = require("../calendar-range");

test("calendar ranges keep the custom length when switching to Day and Week", () => {
  const saved = preference({mode:"multi", count:3});
  assert.equal(length(saved), 3);
  for (const [mode, days] of [["day", 1], ["week", 7], ["multi", 3]]) {
    const restored = preference({...saved, mode});
    assert.equal(length(restored), days);
    assert.equal(restored.count, 3);
  }
});

test("short views open from today, while a chosen or restored date anchors every mode", () => {
  const monday = "2026-12-07", today = "2026-12-09", picked = "2027-01-03";
  for (const mode of ["day", "multi", "week"]) {
    const range = preference({mode});
    assert.equal(startDate(range, monday, today), mode === "week" ? monday : today);
    assert.equal(startDate(range, monday, today, picked), picked);
  }
});

test("existing vaults open in Week and an unset or invalid multi-day length defaults to five", () => {
  assert.deepEqual(preference(null), {mode:"week", count:5});
  assert.deepEqual(preference({mode:"unknown", count:99}), {mode:"week", count:5});
  assert.equal(length(preference({mode:"multi", count:2.5})), 5);
  for (let count = 1; count <= 14; count++) {
    assert.equal(length(preference({mode:"multi", count})), count);
  }
});
