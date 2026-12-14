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

test("Week always begins on Monday of the anchor's week, while Day and Multi-Day begin on the anchor", () => {
  for (const [anchor, monday] of [
    ["2026-12-07","2026-12-07"], ["2026-12-10","2026-12-07"], ["2027-01-03","2026-12-28"],
    ["2027-01-04","2027-01-04"], ["2024-03-01","2024-02-26"]
  ]) {
    assert.equal(startDate(preference({mode:"week"}), anchor), monday);
    for (const mode of ["day", "multi"]) assert.equal(startDate(preference({mode,count:7}), anchor), anchor);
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
