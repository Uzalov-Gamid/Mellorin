const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { CalendarOutbox } = require("../calendar-outbox.js");
const { acknowledgedCalendarEntries, projectCalendar } = require("../calendar-projection.js");

test("an offline list change survives a restart and merges with phone edits", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-sync-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const start = "2026-11-25T18:00:00+03:00";
  const end = "2026-11-25T18:45:00+03:00";
  const base = { id: "task", pid: "college", title: "Original", body: "", priority: 0,
    start, end, allDay: false, repeatFlag: "", status: 0, version: "v1" };
  const week = { updated: start, projects: {college: "College", personal: "Personal"}, colors: {},
    days: [{date: "2026-11-25", entries: [], gaps: [], zones: []}] };
  const server = {...base, version: "v2", title: "Edited on phone", body: "Keep this note"};
  let writes = 0;
  async function remote(operation, request) {
    if (operation === "inspect") return {...server};
    assert.equal(operation, "update");
    assert.equal(request.version, server.version);
    assert.equal(request.pid, "college");
    assert.equal(request.body, "Keep this note");
    server.pid = request.targetPid;
    server.title = request.title;
    server.version = "v3";
    writes++;
    return {operation, id: server.id, pid: server.pid, remoteVersion: server.version};
  }
  const options = {path: path.join(directory, "queue.json"), remote};
  const offline = new CalendarOutbox({}, options);
  offline.enqueue("update", {...base, base, title: "Edited on Mac", targetPid: "personal"});
  const reopened = new CalendarOutbox({}, options);
  const preview = projectCalendar(week, {task: server}, reopened.list());
  assert.equal(preview.tasks.task.pid, "personal");
  assert.equal(preview.tasks.task.body, server.body);
  assert.equal(preview.week.days[0].zones.length, 0);

  reopened.start();
  t.after(() => reopened.stop());
  await reopened.flush();
  assert.equal(writes, 1);
  assert.equal(server.title, "Edited on Mac");
  assert.equal(server.pid, "personal");
  assert.equal(reopened.list()[0].status, "sent");
  assert.deepEqual(acknowledgedCalendarEntries(week, {task: base}, reopened.list()), []);

  // Some server responses have no modification timestamp. A subsequent
  // read must agree with the snapshot before retiring the local overlay.
  Object.assign(server, {pid: "college", title: "Later phone edit", version: "v4"});
  await reopened.reconcileSnapshot({task: base});
  assert.equal(reopened.list().length, 1);
  await reopened.reconcileSnapshot({task: {...server}});
  assert.deepEqual(reopened.list(), []);
  assert.equal(writes, 1);
});

test("calendar sync recognizes conflicts in both languages and retries transport failures", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-sync-errors-"));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const cases = [
    ["Такая задача уже есть в этом списке на это время.", "conflict"],
    ["This task already exists in this list at this time.", "conflict"],
    ["Connection closed", "pending"],
    ["Service unavailable", "pending"]
  ];
  for (const [index, [reason, status]] of cases.entries()) {
    const queue = new CalendarOutbox({}, {path: path.join(directory, index + ".json"),
      remote: async () => { throw Error(reason); }});
    queue.enqueue("create", {pid: "study", id: "local-task", title: "Review"});
    queue.start();
    try {
      await queue.flush();
      assert.equal(queue.list()[0].status, status, reason);
    } finally {
      queue.stop();
    }
  }
});
