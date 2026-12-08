const test = require("node:test");
const assert = require("node:assert/strict");
const {interval} = require("../calendar-list-timeline");
const day = time => new Date(time + 3*3600000).toISOString().slice(0, 10);
const number = date => Date.parse(date + "T00:00:00Z")/86400000;

test("timeline keeps a midnight end on the preceding local day", () => {
  const result = interval({start:"2027-01-02T18:00:00Z",end:"2027-01-02T21:00:00Z"},null,day);
  assert.deepEqual(result,{first:number("2027-01-02"),last:number("2027-01-02")});
});

test("timeline places the selected occurrence and keeps undated notes separate", () => {
  const task = {start:"2026-01-02T08:00:00Z",end:"2026-01-02T09:00:00Z"};
  const at = Date.parse("2027-02-01T20:50:00Z")/1000;
  assert.deepEqual(interval(task,{at,occurrenceMinutes:30},day),{first:number("2027-02-01"),last:number("2027-02-02")});
  assert.equal(interval({kind:"NOTE"},null,day),null);
});
