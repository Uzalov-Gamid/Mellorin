const test = require("node:test");
const assert = require("node:assert/strict");
const {project, timedTree, moveBlock} = require("../calendar-blocks");

const sport = "s", routine = "r", english = "e";
const tasks = {
  ready: {pid: routine, title: "Get ready to leave"},
  out: {pid: routine, title: "Driveway"},
  lift: {pid: sport, title: "Gym: Strength"},
  back: {pid: routine, title: "Driveway"},
  shower: {pid: routine, title: "Take a shower"},
  dinner: {pid: routine, title: "Dinner"},
  stretch: {pid: sport, title: "Зал: мобильность"},
  bag: {pid: sport, title: "Pack my gym bag", tags: ["gym"]},
  call: {pid: "work", title: "Gym: Call the front desk", tags: ["gym"]},
  errand: {pid: "personal", title: "Driveway", tags: ["commute"]},
  words: {pid: english, title: "Learn words"},
  lecture: {pid: "college", title: "Seminar"}
};
const entry = (id, start, end, at = start) => ({id, start, end, at});
const route = [
  entry("ready", 915, 930), entry("out", 930, 975), entry("lift", 975, 1065),
  entry("back", 1065, 1110), entry("shower", 1110, 1125)
];
const members = entries => entries.map(({id, at}) => [id, at]);
const day = (entries, zones = []) => ({date: "2032-03-01", entries, zones, gaps: []});
function render(days, blocks = []) {
  return project({days, colors: {[sport]: "#ac1550", [routine]: "#555555"}},
    blocks, tasks, english, sport, routine);
}

test("Gym uses the Sport color and groups only the five timed parts of the trip", () => {
  const unrelated = [entry("errand", 930, 975), entry("call", 975, 1065),
    {...entry("bag", 0, 1440), allDay: true}];
  const {days, colors} = render([day([...unrelated, ...route].reverse())]);
  assert.equal(days[0].zones.length, 1);
  const [gym] = days[0].zones;
  assert.deepEqual([gym.label, gym.pid, colors[gym.pid], gym.start, gym.end], ["Gym", sport, "#ac1550", 915, 1125]);
  assert.deepEqual(gym.members, members(route));
});

test("dinner immediately after the shower stays visible outside Gym", () => {
  const dinner = entry("dinner", 1125, 1140);
  const [session] = render([day([...route, dinner])]).days;
  const tree = timedTree(session);
  assert.deepEqual(tree.map(node => node.label || node.id), ["Gym", "dinner"]);
  assert.equal(tree[0].end, dinner.start);
  assert.deepEqual(tree[0].children, route);
  assert.deepEqual(tree[1], dinner);
});

test("each workout occurrence uses its own time and a rest day has no Gym block", () => {
  const later = entry("lift", 600, 660, "next-week");
  const rest = day([...route.filter(row => row.id !== "lift"), entry("call", 975, 1065),
    {...entry("stretch", 0, 1440), allDay: true}]);
  const {days} = render([day([route[2]]), {...rest, date: "2032-03-02"},
    {...day([later]), date: "2032-03-08"}]);
  assert.deepEqual(days.map(d => d.zones.map(z => [z.start, z.end, z.members])), [
    [[975, 1065, members([route[2]])]], [], [[600, 660, members([later])]]
  ]);
});

test("a gap before the shower ends Gym at the return trip", () => {
  const trip = route.slice(0, -1);
  const [gym] = render([day([...trip, entry("shower", 1125, 1140)])]).days[0].zones;
  assert.equal(gym.end, 1110);
  assert.deepEqual(gym.members, members(trip));
});

test("missing list settings never assign unrelated entries to Gym", () => {
  const week = {days: [day(route)]};
  assert.deepEqual(project(week, [], tasks, english).days[0].zones, []);
  const [gym] = project(week, [], tasks, english, sport).days[0].zones;
  assert.deepEqual(gym.members, members([route[2]]));
});

test("a saved Gym block covering only the workout takes precedence over the full trip", () => {
  const session = day(route);
  const saved = {id: "saved", date: session.date, label: "Gym", pid: sport, start: 975, end: 1065};
  const {zones} = render([session], [saved]).days[0];
  assert.deepEqual(zones.map(z => [z.blockId, z.members]), [["saved", members([route[2]])]]);
});

test("College and English retain their members during a concurrent Gym session", () => {
  const college = {label: "College", pid: "college", start: 930, end: 975,
    members: [["lecture", 930], ["out", 930]]};
  const session = day([...route, entry("lecture", 930, 975), entry("words", 1110, 1125)], [college]);
  const {zones} = render([session]).days[0];
  const byName = name => zones.find(z => z.label === name).members;
  assert.deepEqual(byName("College"), [["lecture", 930], ["out", 930]]);
  assert.deepEqual(byName("English"), [["words", 1110]]);
  assert.ok(byName("Gym").some(([id]) => id === "lift"));
  const ids = zones.flatMap(zone => zone.members.map(([id]) => id));
  assert.equal(new Set(ids).size, ids.length);
});

test("two workouts can share a transfer time without duplicating the ride", () => {
  const session = day([route[2], route[3], entry("stretch", 1110, 1200)]);
  const {zones} = render([session]).days[0];
  assert.equal(zones.length, 2);
  assert.deepEqual(zones.flatMap(zone => zone.members.map(([id]) => id)).sort(), ["back", "lift", "stretch"]);
});

test("dragging Gym leaves nested lessons, manual blocks and dinner in place", async () => {
  const session = day([...route, entry("words", 985, 1000), entry("call", 1010, 1020)]);
  const saved = {id:"manual", date:session.date, label:"Call", pid:"work", start:1010, end:1020};
  const week = render([session], [saved]);
  const gym = timedTree(week.days[0]).find(zone => zone.label === "Gym");
  assert.equal(gym.children.filter(row => row.children).length, 2);
  let selected;
  const calendar = {week, tasks, plugin:{calendarBulk:{
    applyBulk(_calendar, rows) { selected = rows.map(row => row.entry.id); }
  }}};
  await moveBlock(calendar, gym, session.date, {days:0, minutes:15});
  assert.deepEqual(selected, ["ready","out","lift","back","shower"]);
});
