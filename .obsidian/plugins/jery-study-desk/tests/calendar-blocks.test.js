const test = require("node:test");
const assert = require("node:assert/strict");
const {read, write, project, CHANGED} = require("../calendar-blocks");

test("local block storage preserves old campus visits and remembers explicit removals", () => {
  const date = "2026-11-28";
  const legacy = {id: "campus", date, start: 600, end: 720};
  const values = new Map([["jery-school21-visits", [legacy]]]);
  const events = [];
  const app = {loadLocalStorage: key => values.get(key), saveLocalStorage: (key, rows) => values.set(key, rows),
    workspace: {trigger: name => events.push(name)}};
  const projects = {x: "Campus club", y: "💻 School 21"};
  assert.deepEqual(read(app, projects), [{...legacy, label: "School 21", pid: "y"}]);
  assert.equal(values.size, 1);
  const edited = {...read(app, projects)[0], pid: "x", label: "Meetup"};
  write(app, [edited]);
  assert.deepEqual(read(app, projects), [edited]);
  write(app, []);
  assert.deepEqual(read(app, projects), []);
  assert.deepEqual(values.get("jery-school21-visits"), [legacy]);
  assert.deepEqual(events, [CHANGED, CHANGED]);
});

test("blocks use their list colors, split free windows, and never duplicate tasks across overlapping areas", () => {
  const date = "2026-11-28";
  const entry = (id, start, end, allDay = false) => ({id, at: "time", start, end, allDay});
  const college = {pid: "college", label: "College", start: 615, end: 635, members: [["class", "time"]]};
  const day = {date, entries: [entry("class", 615, 635), entry("paper", 650, 660), entry("code", 570, 690),
    entry("point", 705, 705), entry("later", 720, 750), entry("words", 0, 0, true)],
    gaps: [[0, 560], [640, 650], [750, 1440]], zones: [college]};
  const next = {date: "2026-11-29", entries: [], gaps: [[0, 1440]], zones: []};
  const week = {days: [day, next], projects: {a: "Asian languages", b: "Study"}};
  const blocks = [
    {id: "all", label: "Library", pid: "a", date, start: 540, end: 720},
    {id: "small", label: "Workshop", pid: "b", date, start: 600, end: 675}];
  const result = project(week, blocks);
  const [collegeResult, small, all] = result.days[0].zones;
  assert.equal(collegeResult, college);
  assert.deepEqual([small.label, small.pid, small.members], ["Workshop", "b", [["paper", "time"]]]);
  assert.deepEqual([all.label, all.pid, all.members], ["Library", "a", [["code", "time"], ["point", "time"]]]);
  assert.deepEqual(result.days[0].gaps, [[0, 540], [750, 1440]]);
  assert.equal(result.days[1], next);
  assert.deepEqual(week.days[0].zones, [college]);
});

test("nested blocks choose their nearest container and keep crossing or identical siblings independent", () => {
  const {timedTree} = require("../calendar-blocks");
  const block = (label, start, end, members = []) => ({label, start, end, members});
  const day = {zones: [
    block("School 21", 930, 1320, [["study", 1]]), block("English", 990, 1050, [["text", 1]]),
    block("Speaking", 990, 1020, [["mic", 1]]), block("Coding", 1045, 1110),
    block("Practice", 1045, 1110)],
    entries: ["text", "mic", "study", "outside"].map(id => ({id, at: 1})).concat([{id: "anytime", allDay: true}])};
  const [outer, outside] = timedTree(day);
  assert.equal(outside.id, "outside");
  assert.deepEqual(outer.children.map(x => x.label || x.id), ["English", "Coding", "Practice", "study"]);
  assert.deepEqual(outer.children[0].children.map(x => x.label || x.id), ["Speaking", "text"]);
  assert.deepEqual(outer.children[0].children[0].children, [{id: "mic", at: 1}]);
  assert.equal(day.zones[0].children, undefined);
});

test("English sessions follow timed list entries and reuse matching manual blocks", () => {
  const pid = "test-english-list", date = "2026-11-30";
  const tasks = {lesson: {pid}, words: {pid}, later: {pid}, anytime: {pid}, unrelated: {pid: "other"}};
  const entry = (id, start, end, allDay = false) => ({id, start, end, at: start, allDay});
  const week = {days: [{date, gaps: [], entries: [entry("words",660,675), entry("lesson",600,660),
    entry("later",790,810), entry("anytime",0,1440,true), entry("unrelated",720,750)]}]};
  const manual = {id: "saved", label: "English", pid, date, start: 600, end: 675};
  for (const blocks of [[], [manual]]) {
    const zones = project(week, blocks, tasks, pid).days[0].zones.sort((a,b)=>a.start-b.start);
    assert.deepEqual(zones.map(z=>[z.label,z.start,z.end]), [["English",600,675],["English",790,810]]);
    assert.deepEqual(zones[0].members.map(([id])=>id).sort(), ["lesson","words"]);
    assert.equal(zones[0].blockId, blocks[0]?.id);
  }
});
