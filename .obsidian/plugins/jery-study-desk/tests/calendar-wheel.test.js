const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// Exercise the plugin's actual wheel handler without opening a vault or a TickTick session.
const source = fs.readFileSync(require.resolve("../main.js"), "utf8");
const emptyClass = class {};
const obsidian = {Plugin:emptyClass, ItemView:emptyClass, MarkdownRenderChild:emptyClass, Modal:emptyClass};
test("the day, five-day and week grids allow one extra zoom step above the native scale", () => {
  const {Calendar, calendarHour} = vm.runInNewContext(source + "\n({Calendar:WeekCalendar,calendarHour})", {
    module:{}, require:id => id === "obsidian" ? obsidian : require(id)
  });
  assert.equal(calendarHour(360), 152);
  assert.equal(calendarHour(144), 144);
  assert.equal(calendarHour(10), 36);
  assert.equal(calendarHour(NaN), 44);
  const levels = [36,40,44,48,52,56,64,72,84,96,112,128,144,152];
  for (const count of [1,5,7]) {
    const calendar = Object.create(Calendar.prototype);
    calendar.range = {mode:count === 7 ? "week" : "multi", count};
    calendar.zoom = value => { calendar.hour = value; };
    calendar.hour = levels[0];
    for (const expected of levels.slice(1)) {
      calendar.stepZoom(1);
      assert.equal(calendar.hour, expected);
    }
    calendar.stepZoom(1);
    assert.equal(calendar.hour / 4, 38);
    for (const expected of levels.slice(0,-1).reverse()) {
      calendar.stepZoom(-1);
      assert.equal(calendar.hour, expected);
    }
    calendar.stepZoom(-1);
    assert.equal(calendar.hour / 4, 9);
  }
});

test("small wheel deltas accumulate between zoom levels and preserve the time under the pointer", () => {
  const storage = new Map(), props = {};
  const calendar = Object.create(vm.runInNewContext(source + "\nWeekCalendar", {
    module:{}, require:id => id === "obsidian" ? obsidian : require(id),
    localStorage:{setItem:(key,value)=>storage.set(key,value)}
  }).prototype);
  const body = {getBoundingClientRect:()=>({top:-viewport.scrollTop}),
    style:{setProperty:(key,value)=>{props[key]=value;}},dataset:{}};
  const viewport = {scrollTop:112,getBoundingClientRect:()=>({top:0,height:400}),querySelector:()=>body};
  calendar.week = {}; calendar.hour = 56;
  calendar.panel = {querySelector:s=>s===".wc-scroll"?viewport:null};
  calendar.plugin = {calendarBlocks:{sizeCaptions(){}}}; calendar.zoomLabel = {setText(){}};
  const wheel = {ctrlKey:true,deltaY:-1,deltaMode:0,clientY:112,
    target:{closest:()=>viewport},preventDefault(){},stopPropagation(){}};
  for (let i=0;i<6;i++) calendar.gestureWheel({...wheel,timeStamp:50+i});
  assert.equal(calendar.hour,64);
  assert.equal((wheel.clientY + viewport.scrollTop)/calendar.hour,4);
  assert.equal(storage.get("jery-week-hour"),"64");
  assert.equal(props["--wc-hour"],"64px");
});

function fixture({gridWidth = 500, reducedMotion = true} = {}) {
  let reset, shift = 0, time = 0, animations = 0, zooms = 0;
  const Calendar = vm.runInNewContext(source + "\ncalendarDate = {format:()=>'2026-12-10'}; WeekCalendar", {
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
  calendar.range = {mode:"multi",count:7};
  calendar.week = {days:[{date:"2026-12-08"}]};
  calendar.chosenStart = calendar.week.days[0].date;
  calendar.hour = 68;
  calendar.showDate = date => { dates.push(date); calendar.chosenStart=date; calendar.week.days[0].date = date; };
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

test("a cold range keeps exact overlapping dates from both preview and confirmed history while paging",async t=>{
  const {calendar,idle}=fixture(),{CalendarHistory}=require("../calendar-history");
  const folder=fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(),"calendar-wheel-"));
  t.after(()=>fs.rmSync(folder,{force:true,recursive:true}));
  const dates=["2026-12-30","2026-12-31","2027-01-01"],model={week:{days:[{date:"2027-01-03"}],projects:{inbox1:"Inbox"}}};
  const day=(date,id)=>({date,entries:id?[{id}]:[],gaps:[],zones:[]});
  const history=new CalendarHistory("",folder),overlap={...day(dates[1],"overlap"),historyPreview:true};
  history.remember({days:[day(dates[2],"cached")],projects:{inbox1:"Inbox"},updated:new Date().toISOString()},{cached:{id:"cached"}});
  await history.loadPreview(model,[dates[1]],()=>({days:[overlap],tasks:{overlap:{id:"overlap"}}}));
  const displayed=[];let release;
  calendar.rangeDayCount=()=>3;calendar.version=1;calendar.localModel=model;
  calendar.rawWeek={days:[{...day(dates[0]),forecast:true}]};
  calendar.setWeek=(week,tasks)=>displayed.push({days:week.days,tasks});calendar.refreshGrid=()=>{};
  calendar.plugin={calendarHistory:history,command:([kind])=>{
    assert.equal(kind,"history-preview");
    return new Promise(resolve=>{release=resolve;});
  }};
  const request=calendar.loadHistory(dates[0],1,false);
  assert.equal(displayed[0].days[0].pending,true);
  assert.equal(displayed[0].days[1].entries[0].id,"overlap");
  assert.equal(displayed[0].tasks.overlap.id,"overlap");
  await Promise.resolve();
  release({days:[{...day(dates[0]),historyPreview:true}],tasks:{}});
  await new Promise(setImmediate);
  assert.equal(displayed[1].days[0].historyPreview,true);
  assert.equal(displayed[1].days[1].entries[0].id,"overlap");
  assert.equal(displayed[1].days[2].entries[0].id,"cached");
  calendar.version++;idle();await request;
  assert.equal(displayed.length,2);
});

function rangeFixture() {
  const {calendar} = fixture();
  const days = ["2026-12-07","2026-12-08","2026-12-09"].map(date=>({date,entries:[{id:"task"}]}));
  const model = {week:{days},tasks:{task:{id:"task",title:"Original"}}};
  const paints = [], commands = [];
  delete calendar.showDate;
  Object.assign(calendar, {
    range:{mode:"day",count:5},version:0,cache:new Map(),desk:{selectDate(date){this.date=date;},render(){}},
    countdownGrid:{enabled:false},localModel:model,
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

test("Week opens on the current Monday with a rolling snapshot, and keeps the chosen weekday across modes and reloads",async()=>{
  const {calendar,model}=rangeFixture();
  calendar.range={mode:"week",count:7};calendar.week=null;calendar.chosenStart=null;calendar.localModel=null;
  calendar.plugin.readModel=async()=>({...model,week:{days:[{date:"2026-12-09",entries:[]}]}});
  calendar.loadRange=first=>{calendar.week={days:[{date:first}]};};
  calendar.syncToolbar=()=>{};
  await calendar.fromSnapshot();
  assert.equal(calendar.week.days[0].date,"2026-12-07");
  assert.equal(calendar.datePosition().anchor,null);
  calendar.range.mode="multi";assert.equal(calendar.rangeStart(),"2026-12-10");
  calendar.range.mode="week";
  calendar.showDate("2027-01-03");
  assert.equal(calendar.week.days[0].date,"2026-12-28");
  assert.equal(calendar.desk.date,"2027-01-03");
  const saved=calendar.datePosition();
  calendar.pageDates(7);assert.equal(calendar.week.days[0].date,"2027-01-04");
  calendar.restoreDatePosition(saved);
  calendar.range.mode="multi";assert.equal(calendar.rangeStart(),"2027-01-03");
  calendar.range.mode="week";calendar.restoreDatePosition({date:"2027-01-01"});
  assert.equal(calendar.rangeStart(),"2026-12-28");
  calendar.showDate();assert.equal(calendar.week.days[0].date,"2026-12-07");
  calendar.range.mode="multi";assert.equal(calendar.rangeStart(),"2026-12-10");
});

test("a Week swipe advances one Monday-to-Sunday page",()=>{
  const f=fixture();
  f.calendar.range={mode:"week",count:7};
  f.calendar.chosenStart=null;
  f.calendar.week.days[0].date="2026-12-07";
  // showDate normally aligns the new anchor before loading the range.
  delete f.calendar.showDate;
  f.calendar.plugin={calendarRange:require("../calendar-range")};
  f.calendar.desk={selectDate(){}};
  f.calendar.loadRange=date=>{f.calendar.week.days[0].date=date;};
  f.wheel(60);
  assert.equal(f.calendar.week.days[0].date,"2026-12-14");
  assert.equal(f.calendar.chosenStart,"2026-12-17");
  f.wheel(-60);
  assert.equal(f.calendar.week.days[0].date,"2026-12-07");
  f.idle();
});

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

test("two windows share a pending adjacent preview; navigation and forcing refresh keep the latest confirmed date",async t=>{
  const first=fixture(),second=fixture(),{CalendarHistory}=require("../calendar-history");
  const folder=fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(),"calendar-window-history-"));
  t.after(()=>fs.rmSync(folder,{force:true,recursive:true}));
  const archive=new CalendarHistory("vault",folder),model={week:{days:[{date:"2027-01-03"}],projects:{inbox1:"Inbox"}}};
  const calls=[],visits=[[],[]],localDay="2026-12-29",next="2026-12-30",day=date=>({date,entries:[],gaps:[],zones:[]});
  let finishLocal;
  const command=async([action,start,count])=>{
    calls.push([action,start,count]);
    if(action==="history-preview")return new Promise(resolve=>{finishLocal=resolve;});
    return {days:[day(start)],tasks:{},projects:model.week.projects,updated:new Date().toISOString()};
  };
  for(const [index,{calendar}] of [first,second].entries()){
    calendar.version=1;calendar.rangeDayCount=()=>1;calendar.localModel=model;
    calendar.plugin={calendarHistory:archive,command};calendar.refreshGrid=()=>{};
    calendar.setWeek=week=>visits[index].push(week.days[0]);
  }
  const a=first.calendar.loadHistory(localDay,1,false),b=second.calendar.loadHistory(next,1,false);
  await Promise.resolve();assert.equal(calls.filter(([kind])=>kind==="history-preview").length,1);
  first.calendar.localModel={...model};first.calendar.version++;first.idle();
  second.idle();await Promise.all([a,b]);
  assert.deepEqual(calls.filter(([kind])=>kind==="week"),[["week",next,"1"]]);
  finishLocal({days:[localDay,next].map(date=>({...day(date),historyPreview:true})),tasks:{}});
  await new Promise(setImmediate);assert.equal(visits[0].length,1);assert.deepEqual(visits[1].at(-1),day(next));
  second.calendar.version++;
  const forced=second.calendar.loadHistory(next,2,true);second.idle();await forced;
  assert.equal(calls.filter(([kind])=>kind==="week").length,2);
});
