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

test("a list-scoped block leaves concurrent tasks from other lists in their own lane", () => {
  const date = "2030-05-04", entries = ["first", "lunch", "finished"].map((id, i) =>
    ({id, at: "1200", start: 720 + i * 15, end: 735 + i * 15, completed: id === "finished"}));
  const tasks = {first: {pid: "project"}, lunch: {pid: "routine"}, finished: {pid: "project"}};
  const block = {id: "work", date, label: "Work", pid: "project", start: 720, end: 780, listOnly: true};
  const {days: [day]} = project({days: [{date, entries}]}, [block], tasks);
  assert.deepEqual(day.zones[0].members, [["first", "1200"], ["finished", "1200"]]);
  assert.equal(day.entries.length, 3);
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

test("block backgrounds span the day through independent parallel tasks without claiming their lanes", () => {
  const {backdropBands} = require("../calendar-blocks");
  const block = {label: "Class", start: 600, end: 825, children: [{id: "lesson", start: 605, end: 620}]};
  const crossing = {id: "outside", start: 590, end: 690};
  const short = {id: "reminder", start: 810, end: 825};
  const slots = [crossing, block, short].map((entry, index) => ({
    entry, top: entry.start, bottom: entry.end, lane: index === 1 ? 1 : 0, lanes: 2
  }));
  const original = structuredClone(slots);
  const bands = backdropBands(slots);
  assert.deepEqual(bands, [{block, top: 600, bottom: 825, index: 0, count: 1}]);
  assert.equal(bands[0].block, block);
  assert.deepEqual(slots, original);
  assert.deepEqual(backdropBands([slots[0], slots[2]]), []);
});

test("only simultaneous root blocks share their intersecting minutes, including day and touching edges", () => {
  const {backdropBands} = require("../calendar-blocks");
  const slot = (label, top, bottom, lane) => ({
    entry: {label, start: top, end: bottom, children: []}, top, bottom, lane, lanes: 4
  });
  const a = slot("A", 0, 60, 2), b = slot("B", 45, 75, 0), c = slot("C", 60, 90, 2);
  const closing = slot("Closing", 1425, 1440, 1);
  const bars = backdropBands([a, b, c, closing]);
  const intervals = bars.map(({block, top, bottom, index, count}) => [top, bottom, index, count, block.label])
    .sort((a,b) => a[0]-b[0] || a[2]-b[2]);
  assert.deepEqual(intervals, [
    [0,45,0,1,"A"], [45,60,0,2,"B"], [45,60,1,2,"A"],
    [60,75,0,2,"B"], [60,75,1,2,"C"], [75,90,0,1,"C"], [1425,1440,0,1,"Closing"]
  ]);
});

test("block captions can borrow only the clear part of consecutive lanes to their right", () => {
  const {captionClearance} = require("../calendar-blocks");
  const block = {top:600, bottom:810, lane:0, lanes:4};
  const slots = [block,
    {top:500, bottom:600, lane:1}, {top:610, bottom:720, lane:1},
    {top:820, bottom:900, lane:1}, {top:630, bottom:640, lane:1},
    {top:595, bottom:620, lane:2}];
  assert.deepEqual(captionClearance(slots, block), [10, 0, 210]);
  assert.deepEqual(captionClearance(slots, {...block, lane:3}), []);
});

test("zoom preserves a line for short first tasks without borrowing an occupied lane", () => {
  const {sizeCaptions} = require("../calendar-blocks");
  function caption(firstStartMinutes, blockMinutes) {
    const result = {firstStartMinutes, blockMinutes};
    result.parentElement = {classList: {toggle(name, active) { result[name] = active; }}};
    result.style = {setProperty(name, value) { result[name] = value; }};
    return result;
  }
  const short = caption(8, 15), hourLong = caption(60, 75), point = caption(0, 60);
  short.clearMinutes = [20, 0];
  for (const [hour, beside, extra] of [[48, true, "0"], [180, false, "1"], [90, true, "1"]]) {
    const style = {lineHeight: "18px", getPropertyValue: () => hour + "px"};
    sizeCaptions({querySelectorAll: () => [short, hourLong, point],
      ownerDocument: {defaultView: {getComputedStyle: () => style}}});
    assert.equal(short["wc-side-caption"], beside);
    assert.equal(short["wc-low-caption"], hour === 48);
    assert.equal(short["--wc-caption-extra"], extra);
    assert.equal(hourLong["wc-side-caption"], false);
    assert.equal(point["wc-side-caption"], true);
  }
});

test("nested and adjacent blocks place each caption before its first child or beside it", () => {
  const {sizeCaptions} = require("../calendar-blocks");
  function caption(firstStartMinutes, minutesFromParent = 0, parentCaption = null) {
    const css = {setProperty(key, value) { this[key] = value; }};
    return {firstStartMinutes, minutesFromParent, parentCaption, blockMinutes: 60, style:css,
      parentElement: {style:css, classList: {toggle(name, active) {css[name] = active;}}}};
  }
  const compact = caption(30), nested = caption(0, 30, compact);
  const simultaneous = caption(0), child = caption(30, 0, simultaneous);
  const empty = caption(Infinity);
  sizeCaptions({querySelectorAll: () => [compact, nested, simultaneous, child, empty], ownerDocument: {defaultView: {
    getComputedStyle: () => ({lineHeight: "19px", getPropertyValue: () => "36px"})
  }}});
  assert.equal(compact.style["--wc-caption-height"], "17px");
  assert.equal(compact.taskClearance, 18);
  assert.equal(nested.style["--wc-caption-offset"], "0px");
  assert.equal(nested.style["wc-side-caption"], true);
  assert.equal(simultaneous.style["wc-side-caption"], true);
  assert.equal(child.style["wc-side-caption"], false);
  assert.equal(child.style["--wc-caption-height"], "17px");
  assert.equal(empty.style["--wc-caption-height"], "19px");
});
