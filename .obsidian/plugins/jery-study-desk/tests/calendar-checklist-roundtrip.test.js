const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {CalendarOutbox} = require("../calendar-outbox");
const {projectCalendar, acknowledgedCalendarEntries} = require("../calendar-projection");
const {initialDetails, writeDetails} = require("../calendar-details");
const {calendarTaskForm} = require("../calendar-popover");

const stableId = "a".repeat(24), localId = "b".repeat(24), assignedId = "c".repeat(24);
const week = {projects: {p: "Example"}, days: []};
const original = {id: "t", pid: "p", status: 0, kind: "CHECKLIST", title: "Pack", body: "Notes", priority: 1,
  start: null, end: null, allDay: false, version: "initial", ticktickSnapshot: {items: [
    {id: stableId, title: "ID card", status: 0, sortOrder: 10, timeZone: "Europe/Moscow", isAllDay: false}
  ]}};

function saveChecklist(box, record, change) {
  const form = calendarTaskForm(record), draft = initialDetails(record);
  change(draft.checklist);
  const req = {...form.base, base: {...form.base, ...initialDetails(record)}, id: record.id,
    version: form.version, baseTask: record};
  writeDetails(req, draft, record, false);
  box.enqueue("update", req);
}

for (const edit of ["mark done", "remove"]) {
  test(`queued ${edit} addresses the canonical TickTick item after adding offline and reopening the journal`, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mellorin-checklist-roundtrip-"));
    t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
    const file = path.join(dir, "queue.json"), server = structuredClone(original), writes = [];
    let markSent, returnReceipt;
    const sent = new Promise(resolve => { markSent = resolve; });
    const release = new Promise(resolve => { returnReceipt = resolve; });
    async function remote(op, req) {
      assert.equal(req.id, server.id);
      if (op === "inspect") return {...server, checklist: structuredClone(server.ticktickSnapshot.items)};
      assert.equal(op, "update");
      writes.push(structuredClone(req.checklist));
      if (edit === "mark done" && writes.length === 1) { markSent(); await release; }
      const checklist = req.checklist.map((row, i) => ({isAllDay: false, timeZone: "Europe/Moscow", sortOrder: (i+1)*10,
        ...row, id: row.id === localId ? assignedId : row.id})).sort((a,b) => a.sortOrder-b.sortOrder);
      server.version = "revision-" + writes.length;
      server.ticktickSnapshot = {items: [...checklist].reverse()};
      return {id: server.id, pid: server.pid, operation: op, remoteVersion: server.version, checklist,
        checklistAliases: writes.length === 1 ? {[localId]: assignedId} : {}};
    }
    function reopen() {
      const box = new CalendarOutbox({}, {path: file, remote, sendImmediately: () => false});
      t.after(() => box.stop());
      return box;
    }
    const offline = reopen();
    saveChecklist(offline, original, rows => rows.push({id: localId, title: "Map", status: 0}));
    let firstFlush;
    if (edit === "mark done") {
      offline.start(); firstFlush = offline.flush();
      await sent;
    }
    const local = projectCalendar(week, {t: original}, offline.list()).tasks.t;
    saveChecklist(offline, local, rows => {
      const index = rows.findIndex(row => row.id === localId);
      assert.notEqual(index, -1);
      if (edit === "remove") rows.splice(index, 1);
      else Object.assign(rows[index], {title: "Map with legend", status: 1, completedTime: "2031-02-01T22:00:00.000Z"});
    });
    assert.equal(offline.list().length, 2);
    if (firstFlush) {
      returnReceipt(); await firstFlush; offline.stop();
      assert.deepEqual(offline.list().map(e => e.status), ["sent", "pending"]);
    }
    const active = reopen(); active.start(); await active.flush();
    assert.deepEqual(active.list().map(e => e.status), ["sent", "sent"]);
    assert.equal(writes.length, 2);
    const expected = edit === "remove" ? [stableId] : [stableId, assignedId];
    assert.deepEqual(writes[1].map(row => row.id), expected);
    if (edit !== "remove") {
      const changed = writes[1].find(row => row.id === assignedId);
      assert.equal(changed.title, "Map with legend");
      assert.equal(changed.status, 1);
      assert.equal(changed.isAllDay, false);
      assert.equal(changed.timeZone, "Europe/Moscow");
    }
    const confirmed = reopen();
    // Older dashboard snapshots may lack a version. Require field confirmation against the real item data.
    const snapshot = {...server, version: undefined};
    const keys = acknowledgedCalendarEntries(week, {t: snapshot}, confirmed.list());
    assert.equal(keys.length, 2);
    confirmed.acknowledge(keys, {t: snapshot});
    assert.deepEqual(confirmed.list(), []);
    confirmed.start(); await confirmed.flush();
    assert.equal(writes.length, 2);
    assert.deepEqual(initialDetails(snapshot).checklist.map(row => row.id), expected);
  });
}

test("a reordered read-back with default item fields acknowledges only the exact saved checklist", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mellorin-checklist-receipt-"));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const stable = original.ticktickSnapshot.items[0];
  const mapped = {id: assignedId, title: "Map", status: 0, isAllDay: false,
    timeZone: "Europe/Moscow", sortOrder: 20, completedTime: null};
  const serverRows = [mapped, stable];
  const box = new CalendarOutbox({}, {path: path.join(dir, "queue.json"), sendImmediately: () => false,
    remote: async op => op === "inspect" ? {...original, checklist: [stable]} :
      {operation: op, id: original.id, pid: original.pid, checklist: [stable, mapped], checklistAliases: {[localId]: assignedId}}});
  t.after(() => box.stop());
  saveChecklist(box, original, rows => rows.push({id: localId, title: "Map", status: 0}));
  box.start(); await box.flush();
  const ack = rows => acknowledgedCalendarEntries(week, {t: {...original, version: undefined, ticktickSnapshot: {items: rows}}}, box.list());
  assert.deepEqual(ack([stable]), []);
  assert.deepEqual(ack([{...mapped, title: "Other"}, stable]), []);
  assert.deepEqual(ack([{...mapped, status: 1}, stable]), []);
  const keys = ack(serverRows);
  assert.deepEqual(keys, [box.list()[0].key]);
  box.acknowledge(keys);
  assert.deepEqual(box.list(), []);
});

test("an offline card and its first checklist item can both receive new TickTick IDs before the next edit", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mellorin-new-checklist-"));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, "queue.json"), offline = new CalendarOutbox({}, {path: file});
  const created = offline.enqueue("create", {pid: "p", title: "Pack", body: "Notes", priority: 1,
    start: null, end: null, allDay: false, checklist: [{id: localId, title: "Map", status: 0}]});
  const draft = projectCalendar(week, {}, offline.list()).tasks[created.id];
  saveChecklist(offline, draft, rows => { rows[0].title = "Map of the route"; });
  const canonical = {id: assignedId, title: "Map", status: 0, isAllDay: false, sortOrder: 10, timeZone: "Europe/Moscow"};
  const live = {...original, id: "confirmed-task", version: "created", checklist: [canonical]};
  let second;
  const reloaded = new CalendarOutbox({}, {path: file, sendImmediately: () => false, remote: async (op, req) => {
    if (op === "inspect") return structuredClone(live);
    if (op === "create") return {operation: op, pid: "p", id: live.id, remoteVersion: live.version,
      checklist: [canonical], checklistAliases: {[localId]: assignedId}};
    assert.equal(op, "update");
    second = req;
    live.checklist = structuredClone(req.checklist);
    return {operation: op, id: live.id, pid: "p", remoteVersion: "updated", checklist: live.checklist};
  }});
  t.after(() => reloaded.stop());
  reloaded.start(); await reloaded.flush();
  assert.deepEqual(reloaded.list().map(e => e.status), ["sent", "sent"]);
  assert.equal(second.id, live.id);
  assert.deepEqual(second.checklist.map(item => [item.id, item.title]), [[assignedId, "Map of the route"]]);
  assert.equal(second.checklist[0].sortOrder, 10);
});
