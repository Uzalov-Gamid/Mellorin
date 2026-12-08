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
  return {calendar, wheel, dates, viewport, idle:() => reset?.(), counts:() => ({animations, zooms})};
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

test("paging rotates only the departing column and keeps its date and task targets distinct", () => {
  const {calendar} = fixture();
  const keys = ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"];
  const moves = [];
  function part(date, type) {
    return {dataset:{date}, classList:{toggle(){}}, setAttribute(){}, removeAttribute(){},
      after(node){moves.push([type,"after",this.dataset.date,node.dataset.date]);},
      before(node){moves.push([type,"before",this.dataset.date,node.dataset.date]);}};
  }
  function column(date) {
    return {header:part(date,"header"), cell:part(date,"cell"), lane:part(date,"lane"), dateButton:{setText(){}},
      allKey:date,timedKey:date,prayerKey:date};
  }
  const slots = keys.slice(0,3).map(column);
  calendar.columns = new Map(slots.map((slot,i)=>[keys[i],slot]));
  const days = keys.map(date=>({date}));
  assert.ok(calendar.shiftColumn(days.slice(1), keys[2]));
  assert.deepEqual([...calendar.columns.keys()], keys.slice(1));
  assert.equal(calendar.columns.get(keys[1]), slots[1]);
  assert.equal(slots[1].timedKey, keys[1]);
  assert.equal(calendar.columns.get(keys[3]), slots[0]);
  assert.equal(slots[0].cell.dataset.date, keys[3]);
  assert.equal(slots[0].timedKey, null);
  assert.ok(calendar.shiftColumn(days.slice(0,3), keys[2]));
  assert.deepEqual([...calendar.columns.values()], slots);
  assert.deepEqual(moves.map(m=>m.slice(0,2)), ["after","before"].flatMap(how=>["header","cell","lane"].map(name=>[name,how])));
  assert.equal(calendar.shiftColumn([{date:keys[1]},{date:keys[0]},{date:"2027-02-01"}],keys[2]), false);
});

test("a cold history range keeps overlapping entries while local preview and server response are in flight", async () => {
  const {calendar,idle} = fixture();
  const dates = ["2026-12-30","2026-12-31","2027-01-01"];
  const pending = dates.map(date=>({date,pending:true,entries:[]}));
  const overlap = {date:dates[1],entries:[{id:"overlap"}],historyPreview:true};
  const cachedDay = {date:dates[2],entries:[{id:"cached"}]};
  const displayed=[]; let release;
  const forecast = {date:dates[0],forecast:true,entries:[{id:"recurrence"}]};
  calendar.rawWeek = {days:[forecast,overlap]}; calendar.rawTasks={overlap:{id:"overlap"}};
  calendar.rangeDayCount=()=>3; calendar.version=1; calendar.localModel={week:{}};
  calendar.setWeek=(week,tasks)=>{displayed.push({days:week.days,tasks})}; calendar.refreshGrid=()=>{};
  calendar.plugin={calendarHistory:{range:()=>({week:{days:[pending[0],pending[1],cachedDay]},tasks:{cached:{id:"cached"}},fresh:false}),
    revalidate:()=>{throw Error("a stale navigation must not reach network");}},command:()=>new Promise(resolve=>{release=resolve;})};
  const request=calendar.loadHistory(dates[0],1,false);
  assert.equal(displayed[0].days[0],pending[0]);
  assert.equal(displayed[0].days[1],overlap);
  assert.equal(displayed[0].tasks.overlap.id,"overlap");
  release({days:[{date:dates[0],entries:[],historyPreview:true},pending[1],pending[2]],tasks:{}});
  await new Promise(setImmediate);
  assert.equal(displayed[1].days[1],overlap);
  assert.equal(displayed[1].tasks.overlap.id,"overlap");
  assert.equal(displayed[1].days[2],cachedDay);
  calendar.version++;
  idle();
  await request;
  assert.equal(displayed.length,2);
});

function rangeFixture() {
  const {calendar} = fixture();
  const days = ["2026-12-07","2026-12-08","2026-12-09"].map(date=>({date,entries:[{id:"task"}]}));
  const model = {week:{days},tasks:{task:{id:"task",title:"Original"}}};
  const paints = [], commands = [];
  delete calendar.showDate;
  Object.assign(calendar, {
    range:{mode:"day",count:5},version:0,cache:new Map(),desk:{},countdownGrid:{enabled:false},localModel:model,
    setWeek(week,tasks){this.week=this.rawWeek=week;this.rawTasks=tasks;},
    refreshGrid(){paints.push(this.week);},toolbar:{setAttribute(){}},
    plugin:{
      calendarRange:require("../calendar-range"),calendarOutbox:{list:()=>[]},
      calendarProjection:{acknowledgedCalendarEntries:()=>[]},calendarHistory:{remember(){}},
      command:async args=>{
        commands.push(args);
        return {days:[{date:args[1],entries:[],forecast:true}],tasks:{}};
      }
    }
  });
  return {calendar,model,paints,commands};
}

test("swiping through a saved snapshot, including its last day, paints once without calling a command", async () => {
  const {calendar,model,paints,commands} = rangeFixture();
  calendar.showDate("2026-12-09");
  assert.equal(paints.length,1);
  assert.deepEqual(paints[0].days,[model.week.days[2]]);
  calendar.showDate("2026-12-08");
  assert.equal(paints.length,2);
  calendar.range={mode:"multi",count:2};
  await calendar.loadRange("2026-12-08");
  assert.deepEqual(paints[2].days,model.week.days.slice(1));
  assert.equal(commands.length,0);
});

test("incomplete and forecast columns remain previews until their range is loaded", async () => {
  const {calendar,model,commands} = rangeFixture();
  model.calendarSchema=4;
  for(const partial of [{forecast:true},{historyPreview:true},{pending:true},{entries:[{id:"missing"}]}]){
    const full=model.week.days[2];model.week.days[2]={...full,...partial};
    assert.equal(calendar.snapshotRange(full.date),null);
    model.week.days[2]=full;
  }
  await calendar.loadRange("2026-12-10");
  assert.equal(commands.length,1);
  assert.deepEqual([...commands[0]],["snapshot-week","2026-12-10","1"]);
  assert.ok(calendar.week.days[0].forecast);
  assert.equal(calendar.week.days[0].date,"2026-12-10");
  calendar.showDate("2026-12-09");
  assert.equal(commands.length,1);
  assert.equal(calendar.week.days[0],model.week.days[2]);
});

test("a snapshot arriving across a swipe updates tasks on the chosen date and ignores older reads", async () => {
  const {calendar,model,commands}=rangeFixture();
  const releases=[];
  calendar.plugin.readModel=()=>new Promise(resolve=>releases.push(resolve));
  const obsolete=calendar.fromSnapshot(),latest=calendar.fromSnapshot();
  calendar.showDate("2026-12-09");
  const revised={...model,tasks:{task:{id:"task",title:"Changed"}}};
  releases[1](revised);await latest;
  releases[0](model);await obsolete;
  assert.equal(calendar.rawTasks.task.title,"Changed");
  assert.equal(calendar.localModel,revised);
  assert.equal(calendar.week.days[0].date,"2026-12-09");
  assert.equal(commands.length,0);
});
