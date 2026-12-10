const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const {CalendarOutbox} = require("../calendar-outbox");
const {calendarTaskForm} = require("../calendar-popover");
const calendarProjection = require("../calendar-projection");

const source = fs.readFileSync(require.resolve("../main.js"), "utf8");
const obsidian = Object.fromEntries(["Plugin", "ItemView", "MarkdownRenderChild", "Modal", "Notice"]
  .map(name => [name, class {}]));
const WeekCalendar = vm.runInNewContext(source + "\nWeekCalendar", {
  module: {}, require: name => name === "obsidian" ? obsidian : require(name)
});
const date = "2030-05-04", minute = 60_000;
const midnight = calendarProjection.wallTime(date, "00:00");
const iso = minutes => new Date(midnight + minutes * minute).toISOString();
const interval = task => [Date.parse(task.start), Date.parse(task.end), task.allDay];

function setup(t, startMinute = 847, beforeWrite = () => {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mellorin-move-undo-"));
  t.after(() => fs.rmSync(folder, {recursive: true, force: true}));
  const file = path.join(folder, "outbox.json");
  const original = {id: "example", pid: "work", title: "Read", body: "Notes", priority: 1,
    version: "original", status: 0, repeatFlag: "", allDay: false,
    start: iso(startMinute), end: iso(startMinute + 30)};
  const server = {...original};
  const writes = [], offers = [];
  const calendar = Object.create(WeekCalendar.prototype);
  const queue = new CalendarOutbox({}, {path: file, sendImmediately: () => false,
    async remote(op, req) {
      assert.equal(req.id, original.id);
      if (op === "inspect") return {...server};
      await beforeWrite(op);
      writes.push(op);
      if (op === "move") {
        server.start = new Date(Date.parse(req.start) + req.delta * minute).toISOString();
        server.end = new Date(Date.parse(req.end) + req.delta * minute).toISOString();
      } else {
        assert.equal(op, "update");
        assert.equal(req.version, server.version);
        for (const field of ["title", "body", "priority", "start", "end", "allDay"]) {
          if (Object.hasOwn(req, field)) server[field] = req[field];
        }
      }
      server.version = "revision-" + writes.length;
      return {id: server.id, pid: server.pid, operation: op, remoteVersion: server.version};
    }});
  t.after(() => queue.stop());
  calendar.plugin = {calendarOutbox: queue, calendarTaskForm, calendarProjection};
  calendar.withCalendarBlocks = week => week;
  calendar.showMoveUndo = token => offers.push(token);
  let snapshot = original;
  function refresh(record = snapshot) {
    snapshot = record;
    const epoch = Date.parse(record.start);
    const row = {id: record.id, at: String(epoch / 1000), start: (epoch-midnight)/minute,
      end: (Date.parse(record.end)-midnight)/minute, allDay: false};
    const week = {updated: iso(0), projects: {work: "Work"}, days: [{date, entries: [row], gaps: [], zones: []}]};
    calendar.setWeek(week, {[record.id]: record});
  }
  refresh();
  function current() {return calendar.tasks[original.id];}
  async function move(to, extra = {}) {
    const record = current(), entry = calendar.week.days[0].entries.find(e => e.id === original.id);
    const delta = (Date.parse(iso(to)) - Number(entry.at) * 1000) / minute;
    await calendar.moveTask(record, {delta, minutes: 30, allDay: false, ...extra}, entry);
    refresh();
  }
  return {calendar, queue, server, file, writes, original, offers, move, refresh, current};
}

for (const startMinute of [847, 847.5]) {
  test(`undo before sync restores minute ${startMinute} and leaves no pending write after restart`, async t => {
    const f = setup(t, startMinute);
    await f.move(870);
    assert.equal(f.offers.length, 1);
    assert.equal(f.queue.list()[0].op, Number.isInteger(startMinute) ? "move" : "update");
    assert.equal(Date.parse(f.current().start), Date.parse(iso(870)));
    assert.equal(f.queue.undoMove(f.offers[0], f.current()), true);
    f.refresh();
    assert.deepEqual(interval(f.current()), interval(f.original));
    assert.deepEqual(new CalendarOutbox({}, {path: f.file}).list(), []);
    assert.equal(f.queue.undoMove(f.offers[0], f.current()), false);
    assert.deepEqual(f.writes, []);
  });
}

test("an earlier Undo cannot consume a second drag, whose own Undo restores the previous drop", async t => {
  const f = setup(t);
  await f.move(870);
  await f.move(910);
  assert.equal(f.offers.length, 2);
  assert.equal(f.queue.undoMove(f.offers[0], f.current()), false);
  assert.equal(f.queue.undoMove(f.offers[1], f.current()), true);
  f.refresh();
  assert.deepEqual(interval(f.current()), [Date.parse(iso(870)), Date.parse(iso(900)), false]);
  f.queue.start(); await f.queue.flush();
  assert.deepEqual(interval(f.server), interval(f.current()));
});

test("an absolute drop that returns later cannot replace a newer move in another calendar window", async t => {
  const f = setup(t, 847.5);
  const secondWindow = Object.create(WeekCalendar.prototype);
  secondWindow.plugin = f.calendar.plugin;
  const other = {...f.original, id: "another", start: iso(800), end: iso(830)};
  secondWindow.tasks = {another: other};
  let latest;
  secondWindow.showMoveUndo = token => { latest = token; };
  const firstDrop = f.move(870);
  const secondDrop = secondWindow.moveTask(other, {delta: 30, minutes: 30, allDay: false},
    {id: other.id, at: String(Date.parse(other.start) / 1000), allDay: false});
  await Promise.all([firstDrop, secondDrop]);
  assert.ok(latest);
  assert.equal(f.queue.undoMove(latest, {...other, start: iso(830), end: iso(860)}), true);
  assert.deepEqual(f.queue.list().map(e => e.req.id), [f.original.id]);
});

for (const acknowledged of [false, true]) {
  test(`undo ${acknowledged ? "after snapshot acknowledgment" : "after sending"} keeps remote text and restores just the original schedule`, async t => {
    const f = setup(t);
    await f.move(870);
    f.queue.start(); await f.queue.flush();
    const [sent] = f.queue.list();
    assert.equal(sent.status, "sent");
    if (acknowledged) f.queue.acknowledge([sent.key], {example: {...f.server}}, iso(1));
    Object.assign(f.server, {title: "Edited on phone", body: "New notes", priority: 3, version: "phone"});
    f.refresh({...f.server});
    assert.equal(f.queue.undoMove(f.offers[0], f.current()), true);
    f.refresh();
    assert.deepEqual(interval(f.current()), interval(f.original));
    await f.queue.flush();
    assert.equal(f.writes.length, 2);
    assert.deepEqual(interval(f.server), interval(f.original));
    assert.deepEqual([f.server.title, f.server.body, f.server.priority], ["Edited on phone", "New notes", 3]);
  });
}

test("Undo refuses a different task, a changed schedule, a closed task or a new recurrence", async t => {
  for (const patch of [{id: "other"}, {start: iso(875), end: iso(905)}, {status: 2}, {deleted: true}, {repeatFlag: "RRULE:FREQ=DAILY"}]) {
    const f = setup(t);
    await f.move(870);
    const [intent] = f.queue.list();
    assert.equal(f.queue.undoMove(f.offers[0], {...f.current(), ...patch}), false, JSON.stringify(patch));
    assert.deepEqual(f.queue.list().map(e => e.key), [intent.key]);
  }
});

test("syncing an already queued Undo cannot overwrite a later phone reschedule", async t => {
  const f = setup(t);
  await f.move(870);
  f.queue.start(); await f.queue.flush();
  f.refresh({...f.server});
  assert.equal(f.queue.undoMove(f.offers[0], f.current()), true);
  Object.assign(f.server, {start: iso(920), end: iso(950), version: "phone-rescheduled"});
  await f.queue.flush();
  assert.deepEqual(f.writes, ["move"]);
  assert.equal(f.queue.list().at(-1).status, "conflict");
  assert.deepEqual(interval(f.server), [Date.parse(iso(920)), Date.parse(iso(950)), false]);
});

test("Undo during the first network write persists a compensating edit without losing the original", async t => {
  let markStarted, finishMove;
  const started = new Promise(resolve => { markStarted = resolve; });
  const sending = new Promise(resolve => { finishMove = resolve; });
  const f = setup(t, 847, async op => {
    if (op === "move") { markStarted(); await sending; }
  });
  await f.move(870);
  f.queue.start(); const flushing = f.queue.flush();
  await started;
  try {
    assert.equal(f.queue.undoMove(f.offers[0], f.current()), true);
    const restored = new CalendarOutbox({}, {path: f.file});
    assert.deepEqual(restored.list().map(e => e.op), ["move", "update"]);
    f.refresh();
    assert.deepEqual(interval(f.current()), interval(f.original));
  } finally { finishMove(); }
  await flushing;
  assert.deepEqual(f.writes, ["move"]);
  await f.queue.flush();
  assert.deepEqual(f.writes, ["move", "update"]);
  assert.deepEqual(interval(f.server), interval(f.original));
});

test("dragging a recurring task follows the occurrence editor without offering ordinary Undo", async t => {
  const f = setup(t);
  let scopeRequests = 0;
  f.calendar.editSeries = async () => { scopeRequests++; };
  f.refresh({...f.original, repeatFlag: "RRULE:FREQ=DAILY"});
  await f.move(870);
  assert.equal(scopeRequests, 1);
  assert.deepEqual(f.offers, []);
});

test("resizing an edge does not offer Undo for a move", async t => {
  const f = setup(t);
  await f.move(870, {edge: "end"});
  assert.equal(f.queue.list()[0].op, "update");
  assert.deepEqual(f.offers, []);
});
