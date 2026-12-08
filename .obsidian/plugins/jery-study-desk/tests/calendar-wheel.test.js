const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// Exercise the plugin's actual wheel handler without opening a vault or a TickTick session.
const source = fs.readFileSync(require.resolve("../main.js"), "utf8");
const emptyClass = class {};
const obsidian = {Plugin:emptyClass, ItemView:emptyClass, MarkdownRenderChild:emptyClass, Modal:emptyClass};
function fixture({gridWidth = 500, reducedMotion = true} = {}) {
  let reset, shift = 0, time = 0, animations = 0, zooms = 0;
  const Calendar = vm.runInNewContext(source + "\nWeekCalendar", {
    module:{}, require:id => id === "obsidian" ? obsidian : require(id),
    setTimeout:fn => { reset = fn; return 1; }, clearTimeout:() => { reset = null; }
  });
  const calendar = Object.create(Calendar.prototype);
  const grid = {offsetWidth:gridWidth};
  const viewport = {
    clientWidth:500, get scrollWidth() { return Math.max(gridWidth, 500 + shift); },
    querySelector:selector => selector === ".wc-grid" ? grid : null
  };
  const dates = [];
  calendar.week = {days:[{date:"2026-12-08"}]};
  calendar.hour = 68;
  calendar.showDate = date => { dates.push(date); calendar.week.days[0].date = date; };
  calendar.zoom = () => { zooms++; };
  calendar.panel = {
    style:{setProperty:(name, px) => { shift = parseFloat(px); }, removeProperty:() => { shift = 0; }},
    ownerDocument:{defaultView:{matchMedia:() => ({matches:reducedMotion})}},
    querySelector:selector => selector === ".wc-date" ? {offsetWidth:100} : null,
    querySelectorAll:() => [{animate:() => { animations++; }}]
  };
  function wheel(deltaX, {deltaY = 0, deltaMode = 0, ctrlKey = false, after = 8} = {}) {
    time += after;
    const e = {target:{closest:() => viewport}, timeStamp:time, deltaX, deltaY, deltaMode, ctrlKey,
      preventDefault() { this.handled = true; }, stopPropagation() {}};
    calendar.gestureWheel(e);
    return !!e.handled;
  }
  return {wheel, dates, viewport, idle:() => reset?.(), counts:() => ({animations, zooms})};
}

test("backward preview cannot turn into native scroll on its own transformed overflow", () => {
  const f = fixture({reducedMotion:false});
  assert.ok(f.wheel(-20));
  assert.ok(f.viewport.scrollWidth > f.viewport.clientWidth);
  for (const x of [-22,-24,-16,-9,-5,-2,-1]) assert.ok(f.wheel(x));
  assert.deepEqual(f.dates, ["2026-12-07"]);
  assert.equal(f.counts().animations, 1);
});

test("a fast reversal or a second impulse after decay opens the next date", () => {
  const f = fixture();
  f.wheel(60); f.wheel(10, {after:38}); f.wheel(60, {after:32}); f.wheel(5);
  for (const x of [-20,-22,-24,-16,-9,-5,-2,-1]) f.wheel(x);
  for (const x of [-20,-22,-24]) f.wheel(x);
  assert.deepEqual(f.dates, ["2026-12-09","2026-12-10","2026-12-09","2026-12-08"]);
});

test("momentum and direction jitter do not repage, and idle resets the gesture", () => {
  const f = fixture();
  for (const x of [70,62,54,30,17,9,5,3,-1,2,-1,1]) f.wheel(x);
  assert.deepEqual(f.dates, ["2026-12-09"]);
  f.idle(); f.wheel(60);
  assert.deepEqual(f.dates, ["2026-12-09","2026-12-10"]);
});

test("real overflow scrolls natively; vertical scroll, pinch and reduced motion keep their behavior", () => {
  const narrow = fixture({gridWidth:710});
  assert.equal(narrow.wheel(70), false); assert.deepEqual(narrow.dates, []);
  const f = fixture();
  assert.equal(f.wheel(3, {deltaY:30}), false);
  assert.ok(f.wheel(2, {deltaY:-3,ctrlKey:true}));
  assert.ok(f.wheel(4, {deltaMode:1}));
  assert.deepEqual(f.dates, ["2026-12-09"]);
  assert.deepEqual(f.counts(), {animations:0,zooms:1});
});
