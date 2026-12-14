process.env.TZ = "Europe/Moscow";
const test = require("node:test");
const assert = require("node:assert/strict");
const {taskGroups,taskTree,scheduleTarget} = require("../calendar-arrange");
const task=(id,extra={})=>({id,title:"Task "+id,status:0,pid:"p",priority:0,...extra});
const state={mode:"List",dates:"all",query:""};
test("Arrange shows only open undated items even with legacy saved filters",()=>{
  const tasks={a:task("a",{tags:["study","study","work"],priority:5}),b:task("b",{end:"2026-12-10",ticktickSnapshot:{tags:["work"]}}),
    c:task("c",{status:2}),d:task("d",{deleted:true}),e:task("e",{allDay:true}),
    f:task("f",{allDay:true,start:"2026-12-10",end:"2026-12-10"}),g:task("g",{start:"2026-12-10"}),
    h:task("h",{status:-1}),i:task("i",{ticktickSnapshot:{dueDate:"2026-12-10"}}),
    j:task("j",{startDate:"2026-12-10"}),k:task("k",{dueDate:"2026-12-10"}),l:task("l",{historyOnly:true})};
  const groups=(mode,patch)=>Object.fromEntries(taskGroups(tasks,{...state,mode,...patch},{p:"Personal"})
    .map(g=>[g.label,g.rows.map(r=>r.id)]));
  for(const dates of ["all","overdue","scheduled","undated-overdue","undated"])
    assert.deepEqual(groups("List",{dates}),{Personal:["a","e"]});
  assert.deepEqual(groups("Tag"),{study:["a"],work:["a"],"No tag":["e"]});
  assert.deepEqual(groups("Priority",{dates:"undated"}),{High:["a"],"No priority":["e"]});
  assert.deepEqual(groups("List",{query:"TASK B",dates:"scheduled"}),{});
});
test("parent groups preserve every task including a filtered orphan or cyclic source",()=>{
  const rows=[task("p"),task("b",{parent:"p",sortOrder:2}),task("a",{parent:"p",sortOrder:1}),task("orphan",{parent:"absent"}),
    task("c1",{parent:"c2"}),task("c2",{parent:"c1"})];
  const tree=taskTree(rows);
  assert.deepEqual(tree.find(n=>n.record.id==="p").children.map(n=>n.record.id),["a","b"]);
  assert.deepEqual(tree.map(n=>n.record.id).sort(),["c1","c2","orphan","p"]);
});
test("arranging reuses an existing duration, supports estimates and an all-day destination",()=>{
  const record=task("a",{start:"2026-12-08T11:00:00Z",end:"2026-12-08T11:45:00Z"});
  assert.deepEqual(scheduleTarget(record,null,"2026-12-10",1410),{
    start:"2026-12-10T20:30:00.000Z",end:"2026-12-10T21:15:00.000Z",allDay:false});
  assert.equal(scheduleTarget(task("b"),null,"2026-12-10",600,15).end,"2026-12-10T07:15:00.000Z");
  assert.equal(scheduleTarget(task("b"),null,"2026-12-10",600).end,"2026-12-10T07:30:00.000Z");
  assert.deepEqual(scheduleTarget(record,null,"2026-12-10",null),{
    start:"2026-12-09T21:00:00.000Z",end:"2026-12-09T21:00:00.000Z",allDay:true});
});

test("an open Arrange panel does not revive a recently completed, removed or newly scheduled row",()=>{
  const record=task("a",{tags:["week"]}),b=task("b"),c=task("c",{status:2});
  const recentCompletions=new Map([["a",{record,entry:{at:"old"}}]]);
  for(const tasks of [{b,c},{a:{...record,status:2},b,c},{a:{...record,start:"2026-12-09"},b,c}]){
    const groups=taskGroups(tasks,{...state,recentCompletions},{p:"Personal"});
    assert.deepEqual(groups[0].rows.map(r=>r.id),["b"]);
  }
  recentCompletions.clear();
  assert.deepEqual(taskGroups({b,c},{...state,recentCompletions},{p:"Personal"})[0].rows,[b]);
});


test("Hide notes includes older snapshots while keeping the tasks in each list",()=>{
  const tasks={a:task("a"),b:task("b",{kind:"NOTE"}),c:task("c",{ticktickSnapshot:{kind:"NOTE"}})};
  const visible=hideNotes=>taskGroups(tasks,{...state,hideNotes},{p:"Personal"})[0].rows.map(r=>r.id);
  assert.deepEqual(visible(false),["a","b","c"]);
  assert.deepEqual(visible(true),["a"]);
});

test("available groups include the complete directory, task metadata, empty groups and the last choice",()=>{
  const {groupChoices,preferences}=require("../calendar-arrange");
  const tasks={a:task("a",{pid:"other",project:"Other",ticktickSnapshot:{tags:["work"]}}),
    b:task("b",{kind:"NOTE",tags:["study"]}),removed:task("removed",{deleted:true,tags:["deleted"]})};
  const directory={tags:{empty:{}},projectOrder:["empty","p"]},projects={p:"Personal",empty:"Empty"};
  const choices=(mode,selected)=>groupChoices(tasks,mode,projects,directory,[],selected).map(([key])=>key);
  assert.deepEqual(choices("Tag"),["empty","study","work",""]);
  assert.deepEqual(choices("Tag","temporarily missing"),["empty","study","temporarily missing","work",""]);
  assert.deepEqual(choices("Priority"),["5","3","1","0"]);
  assert.deepEqual(choices("List"),["empty","p","other"]);
  assert.equal(preferences({mode:"old",choices:{Priority:"-1"}}).choices.Priority,null);
  assert.equal(preferences({choices:{Tag:""}}).choices.Tag,"");
});

const {mount,STORE}=require("../calendar-arrange");
function fixture(storage=new Map(),configure=()=>{}){
  const copied=[],app={vault:{getName:()=>"Test vault"},loadLocalStorage:key=>storage.get(key),saveLocalStorage:(key,value)=>storage.set(key,value)};
  const doc={activeElement:null,documentElement:{clientWidth:400,clientHeight:320},
    defaultView:{CSS:{supports:()=>false},navigator:{clipboard:{writeText:async text=>copied.push(text)}}}};
  class Node {
    constructor(tag,opts={},parent=null){
      this.tag=tag;this.opts=opts;this.textContent=opts.text;this.attrs={...opts.attr};this.children=[];this.dataset={};
      this.style={setProperty(){}};this.ownerDocument=doc;this.parentElement=parent;this.scrollTop=0;
    }
    get childElementCount(){return this.children.length;}
    get isConnected(){return this===root||!!(this.parentElement?.children.includes(this)&&this.parentElement.isConnected);}
    getBoundingClientRect(){return {left:20,bottom:40,width:120,height:100};}
    matches(){return !!this.opened;}
    showPopover(){this.opened=true;}
    hidePopover(){this.opened=false;}
    querySelectorAll(selector){return [...this.walk()].filter(el=>el.tag===selector||selector.startsWith(".")&&el.opts.cls?.split(" ").includes(selector.slice(1)));}
    querySelector(selector){return this.querySelectorAll(selector)[0];}
    createEl(tag,opts){const el=new Node(tag,opts,this);this.children.push(el);return el;}
    createDiv(opts){return this.createEl("div",opts);}
    createSpan(opts){return this.createEl("span",opts);}
    setAttribute(key,value){this.attrs[key]=value;}
    addEventListener(){}
    appendText(){}
    focus(){doc.activeElement=this;}
    contains(el){for(;el;el=el.parentElement)if(el===this)return true;return false;}
    empty(){if(this.contains(doc.activeElement))doc.activeElement=null;this.children=[];}
    replaceChildren(){this.empty();}
    *walk(){for(const child of this.children){yield child;yield* child.walk();}}
  }
  const root=new Node("main"),pane=root.createDiv(),grid=root.createDiv();
  const tasks={a:task("a",{title:"Study note",tags:["study","work"],priority:5,kind:"NOTE"}),
    b:task("b",{title:"Other task",tags:["work"],priority:1})};
  const week={projects:{p:"Personal"},colors:{}},calendar={app,tasks,rawTasks:tasks,week,rawWeek:week,
    plugin:{settings:{}},localModel:{tasks,week,calendarPickers:{tags:{empty:{}}}},selectionController:new AbortController(),
    taskCheckbox:(line)=>line.createEl("input",{cls:"wc-complete-task"})};
  configure(calendar);
  const day=time=>new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(time));
  const view=calendar.arranger=mount(calendar,pane,grid,{setIcon(){},projectName:n=>n,day});view.render();
  const find=predicate=>[...pane.walk()].find(predicate);
  const field=label=>find(el=>el.attrs["aria-label"]===label);
  const mode=name=>find(el=>el.tag==="button"&&el.textContent===name).onclick();
  const pick=value=>{const el=field("Filter task group");el.value=value;el.onchange();};
  const search=value=>{const el=field("Search tasks");el.value=value;el.oninput();};
  const rows=()=>[...pane.walk()].filter(el=>el.opts.cls==="wc-arrange-task");
  const check=index=>[...pane.walk()].filter(el=>el.opts.attr?.type==="checkbox")[index];
  return {root,calendar,doc,view,find,field,mode,pick,search,rows,check,copied};
}

test("Arrange keeps an empty group selected across filters, restores vault settings and preserves focused rows",()=>{
  const storage=new Map();
  const f=fixture(storage);f.pick("g:p");f.mode("Tag");f.pick("g:study");
  const picker=f.field("Filter task group"),firstOption=picker.children[0];
  f.search("Other");assert.deepEqual(f.rows(),[]);assert.equal(picker.value,"g:study");assert.equal(picker.children[0],firstOption);
  f.search("");const hide=f.check(0);hide.checked=true;hide.onchange();assert.deepEqual(f.rows(),[]);
  const flat=f.check(1);flat.checked=true;flat.onchange();
  f.mode("Priority");f.pick("g:5");assert.deepEqual(f.rows(),[]);
  f.mode("Tag");assert.equal(picker.value,"g:study");f.mode("List");assert.equal(picker.value,"g:p");
  f.mode("Tag");f.pick("g:work");assert.deepEqual(f.rows().map(r=>r.dataset.task),["b"]);
  const row=f.find(el=>el.opts.cls==="wc-arrange-name");row.focus();
  const scroll=f.find(el=>el.opts.cls==="wc-arrange-scroll");scroll.scrollTop=73;
  f.view.render();assert.equal(f.doc.activeElement,row);
  const updated={...f.calendar.tasks,b:{...f.calendar.tasks.b,title:"New title"}};
  Object.assign(f.calendar,{tasks:updated,rawTasks:updated,localModel:{...f.calendar.localModel,tasks:updated}});
  f.view.catalogue();f.view.render();assert.equal(f.doc.activeElement.textContent,"New title");assert.equal(scroll.scrollTop,73);
  f.search("temporary");
  const {mode,choices,hideNotes,hideHierarchy}=storage.get(STORE);
  assert.deepEqual({mode,choices,hideNotes,hideHierarchy},{mode:"Tag",choices:{Tag:"work",List:"p",Priority:"5"},hideNotes:true,hideHierarchy:true});
  const second=fixture(storage);assert.equal(second.field("Filter task group").value,"g:work");assert.equal(second.field("Search tasks").value,"");
  assert.equal(second.calendar.arrangeState.filterOpen,false);
  assert.equal(second.check(0).checked,true);assert.equal(second.check(1).checked,true);
  second.mode("Priority");assert.equal(second.field("Filter task group").value,"g:5");
});

test("scheduling removes a row and clearing its date puts it back before either change syncs",()=>{
  const {projectCalendar}=require("../calendar-projection");
  const f=fixture(),{calendar}=f;
  const week={...calendar.rawWeek,days:[{date:"2031-02-02",entries:[],zones:[],gaps:[]}]};
  const tasks=calendar.rawTasks;
  calendar.rawWeek=calendar.localModel.week=week;
  const scheduled={key:"first",op:"update",status:"pending",req:{id:"b",pid:"p",baseTask:tasks.b,
    start:"2031-02-01T21:00:00Z",end:"2031-02-01T21:00:00Z",allDay:true}};
  const clear={key:"second",op:"unschedule",status:"pending",req:{id:"b",pid:"p",baseTask:tasks.b}};
  function draw(entries){
    Object.assign(calendar,projectCalendar(week,tasks,entries));
    f.view.render();
    return f.rows().map(row=>row.dataset.task);
  }
  assert.ok(draw([]).includes("b"));
  assert.ok(!draw([scheduled]).includes("b"));
  assert.ok(draw([scheduled,clear]).includes("b"));
  const remote={...tasks.b,ticktickSnapshot:{startDate:scheduled.req.start,dueDate:scheduled.req.end,isAllDay:true}};
  calendar.rawTasks=calendar.localModel.tasks={...tasks,b:remote};
  Object.assign(calendar,projectCalendar(week,calendar.rawTasks,[{...clear,req:{...clear.req,baseTask:remote}}]));
  f.view.render();
  assert.ok(f.rows().some(row=>row.dataset.task==="b"));
});

test("checking an Arrange row around midnight records its Moscow click day, persists offline, and replays once",async t=>{
  const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
  const {CalendarOutbox}=require("../calendar-outbox");
  const {projectCalendar}=require("../calendar-projection");
  const {mountCompletion}=require("../calendar-bulk-extra");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mellorin-arrange-complete-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,"outbox.json");
  const queue=new CalendarOutbox({},{path:file});
  const day1="2031-02-02",day2="2031-02-03",midnight="2031-02-01T21:00:00.000Z";
  const now=t.mock.method(Date,"now",()=>Date.parse("2031-02-01T20:59:59Z"));
  const f=fixture(new Map(),calendar=>{
    calendar.rawWeek.days=[day1,day2].map(date=>({date,entries:[],zones:[],gaps:[]}));
    calendar.desk={date:"2031-01-01"};
    calendar.plugin.calendarOutbox=queue;
    calendar.enqueueEdit=(op,req)=>queue.enqueue(op,{...req,baseTask:calendar.tasks[req.id]});
    calendar.taskCheckbox=(parent,record,entry,opts)=>mountCompletion(calendar,parent,record,entry,opts);
    calendar.setWeek=(week,tasks)=>Object.assign(calendar,projectCalendar(week,tasks,queue.list()));
  });
  const item=f.rows().find(row=>row.dataset.task==="b").querySelector("input");
  now.mock.mockImplementation(()=>Date.parse("2031-02-01T21:01:00Z"));
  item.checked=true;item.onchange();
  // A stale duplicate input event from the old row must not enqueue another completion.
  item.checked=true;item.onchange();
  const [intent]=queue.list();
  assert.equal(queue.list().length,1);
  assert.equal(intent.req.action.arrangeDay,day1);
  assert.equal(intent.req.action.timeZone,"Europe/Moscow");
  assert.equal(f.calendar.tasks.b.status,2);
  assert.deepEqual([f.calendar.tasks.b.start,f.calendar.tasks.b.end,f.calendar.tasks.b.allDay],[midnight,midnight,true]);
  assert.ok(f.calendar.week.days[0].entries.some(e=>e.id==="b" && e.allDay && e.completed));
  assert.ok(!f.calendar.week.days[1].entries.some(e=>e.id==="b"));
  f.view.render();
  assert.ok(!f.rows().some(row=>row.dataset.task==="b"));
  now.mock.mockImplementation(()=>Date.parse("2031-02-02T21:01:00Z"));
  let sends=0;
  const restarted=new CalendarOutbox({},{path:file,sendImmediately:()=>false,remote:async(op,wire)=>{
    if(op==="inspect")return {...f.calendar.rawTasks.b,version:"open"};
    assert.equal(op,"metadata");
    assert.equal(wire.action.arrangeDay,day1);
    assert.equal(wire.request,intent.key);
    sends++;
    return {operation:op,id:wire.id,pid:wire.pid,remoteVersion:"closed",completedTime:"2031-02-02T21:01:00Z"};
  }});
  t.after(()=>restarted.stop());
  const projected=projectCalendar(f.calendar.rawWeek,f.calendar.rawTasks,restarted.list());
  assert.equal(projected.tasks.b.start,midnight);
  restarted.start();await restarted.flush();await restarted.flush();
  assert.equal(sends,1);
});

test("Arrange context actions use the floating task, reopen the exact grouped row after repaint and keep filters intact",async()=>{
  const {root,calendar,doc,view,mode,search,rows,copied,find}=fixture();
  const opens=[],schedules=[];
  calendar.desk={date:"2031-02-01"};
  calendar.openCalendarTask=options=>{opens.push(options);return {openSchedule:()=>schedules.push(options)};};
  mode("Tag");search("Study");
  const list=find(el=>el.opts.cls==="wc-arrange-scroll");
  list.scrollTop=47;
  const name=row=>row.children.find(el=>el.opts.cls==="wc-arrange-name");
  const menu=()=>root.querySelector(".wc-board-card-menu");
  const option=text=>menu().children.find(el=>el.textContent===text);
  const event=(key,shiftKey=false)=>({key,shiftKey,preventDefault(){},stopPropagation(){}});
  const old=name(rows()[1]);
  old.onkeydown(event("F10",true));
  assert.equal(menu().attrs["aria-label"],"Note actions");assert.ok(option("Copy link"));assert.equal(option("Priority"),undefined);
  const next={...calendar.tasks,a:{...calendar.tasks.a,title:"Study note refreshed"}};
  calendar.tasks=calendar.rawTasks=calendar.localModel.tasks=next;
  view.render();
  assert.equal(old.isConnected,false);
  menu().onkeydown(event("Escape"));
  const restored=name(rows()[1]);assert.equal(doc.activeElement,restored);assert.equal(restored.dataset.arrangeFocus,old.dataset.arrangeFocus);
  assert.equal(list.scrollTop,47);assert.equal(calendar.arrangeState.query,"Study");
  rows()[1].oncontextmenu(event());option("Open").onclick();await new Promise(setImmediate);
  assert.equal(opens[0].anchor,restored);assert.equal(opens[0].record,next.a);assert.equal(opens[0].dock,undefined);
  restored.onkeydown(event("ContextMenu"));option("Copy link").onclick();await new Promise(setImmediate);
  assert.equal(new URL(copied[0]).searchParams.get("jeryTask"),"a");
  assert.equal(opens[0].returnFocus(),restored);
  search("Other");const taskName=name(rows()[0]);taskName.onclick();assert.equal(opens[1].anchor,taskName);
  taskName.onkeydown(event("ContextMenu"));assert.equal(menu().attrs["aria-label"],"Task actions");assert.ok(option("Priority"));
  option("Date and time").onclick();await new Promise(setImmediate);
  assert.equal(opens[2].record,next.b);assert.equal(opens[2].anchor,taskName);assert.equal(opens[2].dock,undefined);
  assert.deepEqual(schedules,[opens[2]]);assert.equal(calendar.arrangeState.query,"Other");
});

test("returning from a task window restores the same Arrange group after its row was replaced",async()=>{
  const {openTaskWindow}=require("../calendar-board"),targetWindow=new EventTarget();
  const events=new Map(),restored=[];
  const old={isConnected:true,dataset:{arrangeFocus:"work-sample"},closest:()=>({dataset:{task:"sample"}})};
  const replacement={focus:options=>restored.push(options)},sourceDoc={hasFocus:()=>true,defaultView:{focus(){},CSS:{escape:k=>k}}};
  const source={view:{containerEl:{ownerDocument:sourceDoc,isConnected:true}}};
  const panel={ownerDocument:sourceDoc,isConnected:true,querySelector(selector){
    assert.equal(selector,'[data-arrange-focus="work-sample"]');return replacement;
  }};
  const targetDoc={defaultView:targetWindow,hasFocus:()=>true};
  const leaf={view:{containerEl:{ownerDocument:targetDoc},getViewType:()=>"jery-task-detail"},setViewState:async()=>{}};
  const workspace={activeLeaf:source,containerEl:{ownerDocument:sourceDoc},getLeavesOfType:()=>[],
    getLeaf:()=>leaf,revealLeaf:async selected=>{workspace.activeLeaf=selected;},setActiveLeaf:selected=>restored.push(selected),
    on:(key,handler)=>{events.set(key,handler);return key;},offref:key=>events.delete(key)};
  await openTaskWindow({app:{workspace},panel},task("sample"),undefined,old);
  old.isConnected=false;
  events.get("window-close")(null,targetWindow);await Promise.resolve();
  assert.deepEqual(restored,[source,{preventScroll:true}]);
});
