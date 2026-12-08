const test = require("node:test");
const assert = require("node:assert/strict");
const {applyChange, bindGrid, collection, emptyState, occurrence, paintGridEvents, parseState, storeFor, validRecord} = require("../calendar-countdown");

const makeEvent = (id, kind, date, title = "Example event") => ({id, kind, date, title});
const today = "2028-01-03";

test("one-off countdowns measure calendar days before, on and after the date", () => {
  for (const [date, days] of [["2027-12-30", -4], [today, 0], ["2028-02-01", 29]]) {
    assert.deepEqual(occurrence(makeEvent("a", "countdown", date), today), {date, days, age:null});
  }
});

test("yearless birthdays recur across January without inventing age", () => {
  const event = makeEvent("b", "birthday", "01-01");
  assert.deepEqual(occurrence(event, "2027-12-31"), {date:"2028-01-01", days:1, age:null});
  assert.deepEqual(occurrence(event, "2028-01-01"), {date:"2028-01-01", days:0, age:null});
  assert.deepEqual(occurrence(event, today), {date:"2029-01-01", days:364, age:null});
});

test("known birthdays show age at the displayed date; leap birthdays use February's final day", () => {
  const event = makeEvent("b", "birthday", "2008-02-29");
  assert.deepEqual(occurrence(event, "2027-02-28"), {date:"2027-02-28", days:0, age:19});
  assert.deepEqual(occurrence(event, "2027-03-01"), {date:"2028-02-29", days:365, age:20});
  assert.deepEqual(occurrence(event, "2028-02-28"), {date:"2028-02-29", days:1, age:20});
  assert.deepEqual(occurrence(event, "2007-12-31"), {date:"2008-02-29", days:60, age:0});
});

test("rejects malformed or partial dates except for a valid month/day birthday", () => {
  for (const date of ["", "0000-01-01", "2027-02-29", "04-31", "00-01", "02-00", "2-29", undefined]) {
    assert.equal(validRecord(makeEvent("b", "birthday", date)), false);
  }
  assert.equal(validRecord(makeEvent("b", "birthday", "02-29")), true);
  assert.equal(validRecord(makeEvent("b", "countdown", "02-29")), false);
  assert.equal(validRecord(makeEvent("b", "countdown", today, "  ")), false);
});

test("local edits, source updates and pinned ordering coexist even if IDs collide", () => {
  const imported = [makeEvent("same", "birthday", "01-01", "Course anniversary"), makeEvent("past", "countdown", "2027-01-01")];
  const local = makeEvent("same", "countdown", today, "Practice");
  let state = applyChange(emptyState(), "local", local.id, local);
  state = applyChange(state, "import", "same", {pinned:true});
  let rows = collection(imported, state, today);
  assert.deepEqual(rows.map(row => [row.source, row.id]), [["import","same"], ["local","same"], ["import","past"]]);
  assert.equal(rows[0].originalDate, "01-01");
  assert.equal(rows[0].date, "2029-01-01");
  assert.equal(rows[1].pinned, undefined);
  const updated = [{...imported[0], title:"Revised anniversary", date:"02-15"}];
  rows = collection(updated, state, today);
  assert.equal(rows[0].title, "Revised anniversary");
  assert.equal(rows[0].date, "2028-02-15");
  state = applyChange(state, "import", "same", {title:"Local title"});
  assert.equal(collection(updated, state, today)[0].title, "Local title");
  assert.deepEqual(collection([], state, today).map(row => row.title), ["Practice"]);
  assert.equal(updated[0].title, "Revised anniversary");
  assert.equal(imported[0].pinned, undefined);
});

function memoryVault() {
  const files = new Map(), folders = new Set(), listeners = new Map();
  function emit(event, file, oldName) {
    for (const ref of listeners.get(event) || []) ref.fn(file, oldName);
  }
  return {
    files, listeners, emit,
    getFileByPath:path => files.get(path),
    getAbstractFileByPath:path => files.get(path) || folders.has(path),
    async read(file) {return file.content;},
    async createFolder(path) {folders.add(path);},
    async create(path, content) {
      if (files.has(path)) throw Error("File exists");
      const file = {path, content};
      files.set(path, file);
      emit("create", file);
      return file;
    },
    async process(file, transform) {file.content = transform(file.content);emit("modify", file);},
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      const ref = {event, fn};
      listeners.get(event).add(ref);
      return ref;
    },
    offref(ref) {listeners.get(ref.event).delete(ref);}
  };
}

test("two windows refresh after local edits and external changes, without creating a file on open", async () => {
  const vault = memoryVault(), store = storeFor(vault), other = storeFor(vault);
  assert.equal(store, other);
  let notifications = 0;
  const unsub1 = store.subscribe(() => {});
  const unsub2 = other.subscribe(() => {notifications++;});
  await store.refresh();
  assert.equal(vault.files.size, 0);
  await Promise.all([
    store.write("local", "one", makeEvent("one", "countdown", today)),
    other.write("local", "two", makeEvent("two", "birthday", "04-15"))
  ]);
  assert.equal(vault.files.size, 1);
  const [file] = vault.files.values();
  assert.deepEqual(parseState(file.content).local.map(row => row.id), ["one","two"]);
  const external = applyChange(parseState(file.content), "local", "one", {title:"Updated elsewhere"});
  file.content = JSON.stringify(external);
  vault.emit("modify", file);
  await store.refresh();
  assert.equal(other.state.value.local[0].title, "Updated elsewhere");
  assert.ok(notifications >= 4);
  unsub1();
  unsub2();
  assert.ok([...vault.listeners.values()].every(group => !group.size));
});

test("a corrupt or newer local file stays untouched when a change is attempted", async () => {
  const vault = memoryVault(), store = storeFor(vault);
  const raw = '{"version":2,"local":[],"overrides":[]}';
  const file = await vault.create("JERY/dashboard/countdown-local.json", raw);
  await store.refresh();
  assert.ok(store.state.error);
  await assert.rejects(store.write("local", "one", makeEvent("one", "countdown", today)), /unsupported format/);
  assert.equal(file.content, raw);
});

test("a competing first creation preserves both writers", async () => {
  const vault = memoryVault(), store = storeFor(vault), create = vault.create;
  vault.create = async (path, content) => {
    const external = applyChange(emptyState(), "local", "external", makeEvent("external", "countdown", today));
    await create.call(vault, path, JSON.stringify(external));
    return create.call(vault, path, content);
  };
  await store.write("local", "local", makeEvent("local", "birthday", "04-15"));
  assert.deepEqual(store.state.value.local.map(row => row.id), ["external", "local"]);
});

test("the optional all-day layer follows both windows, persists, and puts anniversaries in the viewed year", async () => {
  const vault=memoryVault(), workspace=memoryVault(), prefs=new Map();
  workspace.trigger=workspace.emit;
  const app={vault,workspace,loadLocalStorage:key=>prefs.get(key),saveLocalStorage:(key,value)=>prefs.set(key,value)};
  const calendar={app,localModel:{countdown:[
    makeEvent("leap","birthday","2008-02-29"),makeEvent("yearless","birthday","01-01"),
    makeEvent("once","countdown","2028-01-03")
  ]}};
  let changes=0;
  const grid=bindGrid(calendar,()=>changes++),other=bindGrid(calendar,()=>changes++);
  assert.equal(grid.enabled,false);
  assert.deepEqual(grid.onDate(today),[]);
  assert.equal(vault.files.size,0);
  assert.equal(vault.listeners.size,0);
  grid.toggle(); const store=storeFor(vault);await store.refresh();
  assert.ok(other.enabled);
  assert.equal(vault.files.size,0);
  assert.deepEqual(grid.onDate("2007-02-28"),[]);
  assert.equal(grid.onDate("2027-02-28")[0].age,19);
  assert.deepEqual(grid.onDate("2028-02-28"),[]);
  assert.equal(grid.onDate("2028-02-29")[0].originalDate,"2008-02-29");
  assert.equal(grid.onDate("2028-01-01")[0].originalDate,"01-01");
  assert.deepEqual(grid.onDate("2029-01-03"),[]);
  assert.equal(other.onDate(today)[0].id,"once");
  const refreshed=changes;
  await store.write("import","once",{date:"2028-01-04",title:"Rescheduled"});
  assert.ok(changes>=refreshed+2);
  assert.deepEqual(grid.onDate(today),[]);
  assert.equal(other.onDate("2028-01-04")[0].title,"Rescheduled");
  calendar.localModel={countdown:[makeEvent("new","countdown",today)]};
  assert.equal(grid.onDate(today)[0].id,"new");
  assert.deepEqual(other.onDate("2028-01-04"),[]);
  grid.dispose();other.dispose();
  const afterRestart=bindGrid(calendar,()=>{});
  assert.equal(afterRestart.enabled,true);
  afterRestart.toggle();
  assert.deepEqual(afterRestart.onDate(today),[]);
  assert.ok([...vault.listeners.values()].every(group=>!group.size));
  afterRestart.dispose();
});

test("all-day chips retain tasks, avoid duplicate imported IDs, and open their own Countdown",()=>{
  function element(opts) {
    return {children:[],attr:opts?.attr||{},textContent:opts?.text||"",
      createDiv(o){return this.createEl("div",o);},createSpan(o){return this.createEl("span",o);},
      createEl(type,o){const child=element(o);child.cls=o.cls;child.parentElement=this;this.children.push(child);return child;},
      getAttribute(key){return this.attr[key];},setAttr(key,value){this.attr[key]=value;},setText(value){this.textContent=value;},
      remove(){this.parentElement.children=this.parentElement.children.filter(el=>el!==this);this.parentElement=null;}
    };
  }
  const parts={list:element(),count:element()};
  const task=parts.list.createEl("button",{cls:"wc-event"});
  const column={date:today,entries:[{id:"task",allDay:true},{id:"timed",start:480,end:510}]};
  const rows=["task","birthday","timed","trip"].map(id=>({...makeEvent(id,id==="birthday"?"birthday":"countdown",today),source:"import"}));
  const options={setIcon:(el,icon)=>{el.icon=icon;},open:row=>opened.push(row)};
  const opened=[];
  paintGridEvents(parts,column,rows,options);
  assert.equal(parts.list.children[0],task);
  assert.equal(parts.count.textContent,"3");
  const [birthday,countdown]=parts.countdownRows.children;
  assert.equal(birthday.children[0].icon,"cake");
  assert.equal(countdown.children[0].icon,"calendar-heart");
  assert.equal(birthday.cls,"wc-countdown-chip");
  birthday.onclick();assert.equal(opened[0],rows[1]);
  paintGridEvents(parts,column,rows,options);
  assert.equal(parts.countdownRows.children[0],birthday);
  paintGridEvents(parts,column,[],options);
  assert.deepEqual(parts.list.children,[task]);
  assert.equal(parts.count.textContent,"1");
  assert.equal(parts.count.getAttribute("aria-label"),"All-day tasks: 1");
  assert.deepEqual(column.entries,[{id:"task",allDay:true},{id:"timed",start:480,end:510}]);
});
