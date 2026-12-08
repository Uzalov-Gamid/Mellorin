process.env.TZ = "Europe/Moscow";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {blockMoveTarget} = require("../calendar-move");
const blocks = require("../calendar-blocks");
const calendarBulk = require("../calendar-bulk");
const calendarProjection = require("../calendar-projection");
const {CalendarOutbox} = require("../calendar-outbox");
const {calendarTaskForm} = require("../calendar-popover");

const date = "2026-12-08", nextDate = "2026-12-09";
const startOfDay = Date.parse(date + "T00:00:00+03:00");
const iso = minutes => new Date(startOfDay + minutes * 60_000).toISOString();
const manual = (id, start, end) => ({id, label: id, date, start, end, pid: "study"});

function fixture(t, saved, intervals) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mellorin-block-"));
  t.after(() => fs.rmSync(folder, {recursive: true, force: true}));
  const file = path.join(folder, "outbox.json");
  const reopen = () => new CalendarOutbox({}, {path: file});
  const outbox = reopen();
  const entries = [], tasks = {};
  for (const [id, start, end] of intervals) {
    entries.push({id, at: String(Date.parse(iso(start)) / 1000), start, end, allDay: false});
    tasks[id] = {id, pid: "study", title: id, status: 0, version: "v1",
      start: iso(start), end: iso(end), allDay: false, priority: 0};
  }
  const rawWeek = {projects: {study: "Study"}, days: [
    {date, entries, gaps: [], zones: []}, {date: nextDate, entries: [], gaps: [], zones: []}
  ]};
  const calendar = {
    tasks, rawTasks: tasks, rawWeek, week: blocks.project(rawWeek, saved, tasks),
    plugin: {calendarBlocks: blocks, calendarBulk, calendarProjection, calendarTaskForm,
      calendarOutbox: outbox, settings: {}},
    manualBlocks: () => outbox.state.blocks ?? saved,
    occurrenceForm: record => calendarTaskForm(record, tasks),
    enqueueEdits(edits, updateBlocks) {
      outbox.enqueueBatch(edits, updateBlocks && (rows => updateBlocks(rows ?? saved)));
    }
  };
  return {calendar, reopen, tree: blocks.timedTree(calendar.week.days[0])};
}

test("a block follows the pointer across days and snaps its displacement on drop", () => {
  const block = {start: 840, end: 915};
  const target = blockMoveTarget(block, "2026-12-31", "2027-01-01", 54);
  assert.deepEqual([target.days, target.minutes, target.drawMinutes], [1, 60, 54]);
  const reverse = blockMoveTarget(block, "2027-01-01", "2026-12-31", -54);
  assert.deepEqual([reverse.days, reverse.minutes, reverse.drawMinutes], [-1, -60, -54]);
});

test("the entire block fits on its destination day, even for an extreme pointer position", () => {
  const date = "2026-12-08";
  const block = {start: 840, end: 915};
  for (const [pointer, shift] of [[-1440, -840], [1440, 525], [0, 0]]) {
    const target = blockMoveTarget(block, date, date, pointer);
    assert.deepEqual([target.days, target.minutes, target.drawMinutes], [0, shift, shift]);
  }
});

test("moving a block persists both task times together with the nested local block", async t => {
  const saved = [manual("SQL", 840, 930), manual("Nested", 875, 920), manual("Other", 970, 1000)];
  const {calendar, reopen, tree} = fixture(t, saved, [
    ["query", 840, 870], ["review", 885, 900], ["crosses", 925, 940], ["unrelated", 970, 980]
  ]);
  const zone = tree.find(node => node.blockId === "SQL");
  await blocks.moveBlock(calendar, zone, date, {days: 1, minutes: 60});
  const reopened = reopen();
  assert.deepEqual(reopened.list().map(({op, req}) => [op, req.id, req.start, req.end]).sort(), [
    ["update", "query", iso(1440 + 900), iso(1440 + 930)],
    ["update", "review", iso(1440 + 945), iso(1440 + 960)]
  ]);
  assert.deepEqual(reopened.state.blocks, [
    {...saved[0], date: nextDate, start: 900, end: 990},
    {...saved[1], date: nextDate, start: 935, end: 980},
    saved[2]
  ]);
  const preview = calendarProjection.projectCalendar(calendar.rawWeek, calendar.rawTasks, reopened.list());
  const [before, after] = blocks.project(preview.week, reopened.state.blocks, preview.tasks).days;
  assert.deepEqual(before.entries.map(entry => entry.id).sort(), ["crosses", "unrelated"]);
  assert.deepEqual(after.entries.map(entry => [entry.id, entry.start, entry.end]).sort(), [
    ["query", 900, 930], ["review", 945, 960]
  ]);
  assert.equal(preview.tasks.query.pid, "study");
  assert.equal(preview.tasks.review.pid, "study");
});

test("a block containing no tasks can move without creating any TickTick tasks", async t => {
  const empty = manual("SQL", 840, 900);
  const {calendar, reopen, tree} = fixture(t, [empty], []);
  await blocks.moveBlock(calendar, tree[0], date, {days: 0, minutes: 30});
  const reopened = reopen();
  assert.deepEqual(reopened.list(), []);
  assert.deepEqual(reopened.state.blocks, [{...empty, start: 870, end: 930}]);
});

test("an automatic English block moves only its displayed occurrence of a repeating task", async t => {
  const {calendar, reopen} = fixture(t, [], [["lesson", 600, 660], ["words", 660, 675]]);
  calendar.tasks.lesson.repeatFlag = "RRULE:FREQ=DAILY";
  calendar.week = blocks.project(calendar.rawWeek, [], calendar.tasks, "study");
  const [english] = blocks.timedTree(calendar.week.days[0]);
  assert.equal(english.label, "English");
  const result = await blocks.moveBlock(calendar, english, date, {days: 0, minutes: 45});
  assert.deepEqual(result.errors, []);
  const reopened = reopen(), events = reopened.list();
  assert.equal(reopened.state.blocks, undefined);
  assert.equal(events.length, 2);
  const lesson = events.find(event => event.req.id === "lesson");
  assert.equal(lesson.op, "series-edit");
  assert.equal(lesson.req.scope, "one");
  assert.equal(lesson.req.at, calendar.rawWeek.days[0].entries[0].at);
  assert.deepEqual([lesson.req.changes.start, lesson.req.changes.end], [iso(645), iso(705)]);
});

test("when a local frame changes after pickup the entire task batch stays untouched", async t => {
  const block = manual("SQL", 840, 900);
  const {calendar, reopen, tree} = fixture(t, [block], [["one", 840, 870], ["two", 870, 900]]);
  const changed = {...block, end: 930};
  // Another renderer saved the frame before the calendar's refreshed snapshot arrived.
  reopen().enqueueBatch([], () => [changed]);
  const result = await blocks.moveBlock(calendar, tree[0], date, {days: 0, minutes: 60});
  assert.ok(result.errors.length);
  const reopened = reopen();
  assert.deepEqual(reopened.list(), []);
  assert.deepEqual(reopened.state.blocks, [changed]);
});
