const test=require("node:test");
const assert=require("node:assert/strict");
const {applyExtra,completeTask,completionState,mountCompletion,setTaskCompleted}=require("../calendar-bulk-extra");
const {projectCalendar,acknowledgedCalendarEntries}=require("../calendar-projection");
const {CalendarOutbox}=require("../calendar-outbox");
const fs=require("fs"),os=require("os"),path=require("path");
const start="2026-11-25T08:00:00+03:00",end="2026-11-25T09:00:00+03:00";
const at=String(Date.parse(start)/1000);
function setup(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"jery-meta-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,"queue"),rows=["a","b","c"].map(id=>({id,pid:"p",title:id,status:0,version:"old",
    ticktickSnapshot:{tags:["old"]},parent:null,start,end,children:0}));
  const tasks=Object.fromEntries(rows.map(r=>[r.id,r])),week={projects:{p:"Personal"},days:[{
    date:"2026-11-25",entries:rows.map(r=>({id:r.id,at,start:480,end:540,allDay:false})),zones:[],gaps:[]
  }]};
  const box=new CalendarOutbox({}, {path:file});
  const calendar={tasks,week,enqueueEdit:(op,r)=>box.enqueue(op,{...r,baseTask:tasks[r.id]})};
  const items=rows.slice(0,2).map(record=>({record,entry:{id:record.id,at}}));
  return {file,calendar,items,week,tasks,box};
}
test("tag intent projects offline, preserves phone tags and waits for a snapshot with the new tags",async t=>{
  const {calendar,items,week,tasks,file,box}=setup(t);
  const result=await applyExtra(calendar,[items[0],items[0]],{type:"tags",add:["new"],remove:["old"]});
  assert.equal(result.applied,2);assert.equal(box.list().length,1);
  const restarted=new CalendarOutbox({}, {path:file,remote:async(op,req)=>{
    assert.equal(op,"metadata");assert.deepEqual(req.action.add,["new"]);assert(!req.baseTask);
    return {operation:op,id:req.id,pid:"p",remoteVersion:"old"};
  }});
  tasks.a.ticktickSnapshot.tags.push("phone");
  const projected=projectCalendar(week,tasks,restarted.list());
  assert.deepEqual(projected.tasks.a.tags,["phone","new"]);
  restarted.start();await restarted.flush();restarted.stop();
  assert.deepEqual(acknowledgedCalendarEntries(week,tasks,restarted.list()),[]);
  const fresh={...tasks,a:{...tasks.a,ticktickSnapshot:{tags:["phone","new"]}}};
  assert.deepEqual(acknowledgedCalendarEntries(week,fresh,restarted.list()),[restarted.list()[0].key]);
});
test("bulk parent links update counters and prohibit selected ancestors and conflicting projects",async t=>{
  const {calendar,items,week,tasks,box}=setup(t);
  const bad=await applyExtra(calendar,items,{type:"parent",value:"a"});assert.equal(bad.errors.length,1);
  assert.equal(box.list().length,0);
  const good=await applyExtra(calendar,items,{type:"parent",value:"c"});
  assert.equal(good.applied,2);
  const projected=projectCalendar(week,tasks,box.list());
  assert.equal(projected.tasks.a.parent,"c");assert.equal(projected.tasks.c.children,2);
});
test("abandon and reopen require explicit consent and identify each selected series",async t=>{
  const {calendar,items,week,tasks,box}=setup(t);
  tasks.a.repeatFlag="RRULE:FREQ=DAILY"; tasks.b.status=2;
  const denied=await applyExtra(calendar,items,{type:"abandon"},{confirmStatus:()=>false});
  assert(denied.cancelled);assert.equal(box.list().length,0);
  const yes=await applyExtra(calendar,items,{type:"abandon"},{confirmStatus:targets=>{
    assert.deepEqual(targets,[{id:"a",title:"a",children:0,series:true}]);return true;
  }});
  assert.deepEqual([yes.applied,yes.unchanged],[1,1]);
  const entry=box.list()[0];
  assert.equal(entry.req.confirmedId,"a");assert(entry.req.series);
  const projected=projectCalendar(week,tasks,box.list());
  assert.equal(projected.tasks.a.status,-1);
  assert(!projected.week.days[0].entries.some(e=>e.id==="a"));
  assert.deepEqual(acknowledgedCalendarEntries(week,{b:tasks.b,c:tasks.c},[{...entry,status:"sent"}],{complete:true}),[entry.key]);
});

test("an explicit checkbox click persists once, previews completion, and acknowledges the verified result", t=>{
  const {calendar,items,week,tasks,file,box}=setup(t);
  calendar.plugin={calendarOutbox:box};
  const {record,entry}=items[0];
  assert.equal(completeTask(calendar,record,entry),true);
  assert.equal(completeTask(calendar,record,entry),true);
  const reopened=new CalendarOutbox({}, {path:file}), pending=reopened.list();
  assert.equal(pending.length,1);
  assert.equal(pending[0].req.confirmedId,record.id);
  assert.equal(projectCalendar(week,tasks,pending).tasks.a.status,2);
  const sent=pending.map(op=>({...op,status:"sent",remoteVersion:"completed"}));
  assert.deepEqual(acknowledgedCalendarEntries(week,tasks,sent),[]);
  assert.deepEqual(acknowledgedCalendarEntries(week,{...tasks,a:{...record,status:2}},sent),[sent[0].key]);
  const rescheduled={...tasks,a:{...record,start:"2026-11-26T08:00:00+03:00"}};
  assert.equal(projectCalendar(week,rescheduled,pending).tasks.a.status,0);
});

test("checking the current occurrence leaves future days open and a forecast cannot complete it", t=>{
  const {calendar,items,week,tasks,box}=setup(t);
  calendar.plugin={calendarOutbox:box};
  const {record,entry}=items[0];
  record.repeatFlag="RRULE:FREQ=DAILY";
  week.days.push({date:"2026-11-26",entries:[],zones:[],gaps:[]});
  const tomorrow={...entry,at:String(Number(at)+86400)};
  assert.match(completionState(record,tomorrow).reason,/occurrences in TickTick/i);
  assert.throws(()=>completeTask(calendar,record,tomorrow),/occurrences in TickTick/i);
  assert.deepEqual(box.list(),[]);
  completeTask(calendar,record,entry);
  const preview=projectCalendar(week,tasks,box.list());
  assert.equal(preview.tasks.a.status,0);
  assert.equal(preview.week.days[0].entries.find(e=>e.id==="a").completed,true);
  assert.ok(preview.week.days[1].entries.some(e=>e.id==="a" && !e.completed));
  assert.deepEqual(acknowledgedCalendarEntries(week,tasks,box.list().map(e=>({...e,status:"sent"}))),[]);
});

test("unchecking an unsent completion cancels only the matching occurrence and survives restart", t=>{
  const {calendar,items,week,tasks,box,file}=setup(t);
  calendar.plugin={calendarOutbox:box};
  const {record,entry}=items[0];
  record.repeatFlag="RRULE:FREQ=DAILY";
  completeTask(calendar,record,entry);
  const visible=projectCalendar(week,tasks,box.list()).week.days[0].entries.find(e=>e.id===record.id);
  assert.ok(visible.completed);
  setTaskCompleted(calendar,record,visible,false);
  assert.deepEqual(new CalendarOutbox({},{path:file}).list(),[]);
  assert.ok(!projectCalendar(week,tasks,box.list()).week.days[0].entries.find(e=>e.id===record.id).completed);
  completeTask(calendar,record,entry);
  assert.deepEqual(box.list().map(e=>e.req.action.type),["complete"]);
});

test("the eight-second repeat undo window survives restart and never delays another task",async t=>{
  let now=Date.now();
  t.mock.method(Date,"now",()=>now);
  const {calendar,items,box,file}=setup(t);
  calendar.plugin={calendarOutbox:box};
  items[0].record.repeatFlag="RRULE:FREQ=DAILY";
  for(const {record,entry} of items)completeTask(calendar,record,entry);
  const readyAt=now+8000, calls=[];
  assert.equal(box.list()[0].undoUntil,readyAt);
  now=readyAt-1;
  const restarted=new CalendarOutbox({},{path:file,remote:async(op,r)=>{
    calls.push(r.id);return {id:r.id,operation:op,pid:r.pid,remoteVersion:"v2"};
  }});
  t.after(()=>restarted.stop());
  restarted.start();await restarted.retry();
  assert.deepEqual(calls,["b"]);
  assert.equal(restarted.list()[0].nextTry,readyAt);
  now=readyAt;
  await restarted.flush();
  assert.deepEqual(calls,["b","a"]);
});

for(const undoAt of ["sending","sent"])test("undo while "+undoAt+" persists the inverse before a later redo",async t=>{
  const {calendar,items,week,tasks,box}=setup(t);
  calendar.plugin={calendarOutbox:box};
  const {record,entry}=items[0], calls=[];
  let release, started;
  const gate=new Promise(resolve=>{release=resolve;}), began=new Promise(resolve=>{started=resolve;});
  box.remote=async(op,wire)=>{
    calls.push(wire);
    if(calls.length===1){started();await gate;}
    return {id:record.id,operation:op,pid:record.pid,remoteVersion:"v"+calls.length};
  };
  t.after(()=>box.stop());
  completeTask(calendar,record,entry);
  box.start();const sending=box.flush();await began;
  if(undoAt==="sent"){release();await sending;}
  assert.equal(box.list()[0].status,undoAt);
  setTaskCompleted(calendar,record,entry,false);
  assert.equal(projectCalendar(week,tasks,box.list()).tasks.a.status,0);
  completeTask(calendar,record,entry);
  assert.equal(projectCalendar(week,tasks,box.list()).tasks.a.status,2);
  release();await sending;await box.flush();
  assert.deepEqual(calls.map(w=>w.action.type),["complete","undo-complete","complete"]);
  assert.equal(calls[1].action.completionRequest,calls[0].request);
});

test("an advanced series rejects undo visibly and leaves its next occurrence open",async t=>{
  const {calendar,items,week,tasks,box}=setup(t);
  calendar.plugin={calendarOutbox:box};
  const {record,entry}=items[0];
  record.repeatFlag="RRULE:FREQ=DAILY";
  const advanced={...record,start:"2026-11-26T08:00:00+03:00",end:"2026-11-26T09:00:00+03:00"};
  week.days.push({date:"2026-11-26",entries:[],zones:[],gaps:[]});
  const updates=[];
  box.onChange=kind=>updates.push(kind);
  box.remote=async()=>{throw Error("Open in TickTick: the recurring task has advanced beyond this occurrence.");};
  setTaskCompleted(calendar,record,{...entry,completed:true},false,"already-confirmed");
  box.start();t.after(()=>box.stop());await box.flush();
  const [undo]=box.list();
  assert.equal(undo.status,"conflict");
  assert.equal(updates.at(-1),"data");
  assert.deepEqual(box.discardImpact(undo.key),[undo.key]);
  const view=projectCalendar(week,{...tasks,a:advanced},box.list());
  assert.equal(view.tasks.a.start,advanced.start);
  assert.equal(view.tasks.a.localStatus,"conflict");
  assert.ok(!view.week.days[1].entries.some(e=>e.id===record.id&&e.completed));
  const redo={...undo,status:"pending",key:"redo",req:{...undo.req,before:{status:0,title:record.title},action:{type:"complete",at:Number(entry.at)}}};
  const blocked=projectCalendar(week,tasks,[undo,redo]);
  assert.equal(blocked.tasks.a.localStatus,"conflict");
  assert.ok(!blocked.week.days[0].entries.find(e=>e.id===record.id).completed);
  box.discard(undo.key);
  assert.deepEqual(box.list(),[]);
});

function checkbox(t) {
  const {calendar,items,tasks,week,box}=setup(t);
  calendar.plugin={calendarOutbox:box};
  calendar.rawWeek=week;calendar.rawTasks=tasks;
  calendar.setWeek=()=>Object.assign(calendar,projectCalendar(week,tasks,box.list()));
  const parent={createEl:()=>({setAttribute(key,value){this[key]=value;}})};
  const {record,entry}=items[0],choices=[],errors=[];
  const mount=()=>mountCompletion(calendar,parent,record,entry,{onToggle:(value,key)=>choices.push([value,key]),
    notify:error=>errors.push(error)});
  const click=input=>{assert.equal(input.disabled,false);input.checked=!input.checked;input.onchange();};
  return {mount,click,box,calendar,record,choices,errors};
}

test("complete, undo, redo in the same card before a network write",t=>{
  const {mount,click,box,calendar,choices,errors}=checkbox(t),input=mount();
  click(input);assert.equal(input.checked,true);assert.match(input["aria-label"],/Reopen/);
  const old=box.list()[0].key;
  click(input);assert.equal(input.checked,false);assert.equal(calendar.tasks.a.status,0);assert.deepEqual(box.list(),[]);
  click(input);assert.equal(input.checked,true);assert.equal(calendar.tasks.a.status,2);
  assert.notEqual(box.list()[0].key,old);
  assert.deepEqual(choices.map(([value])=>value),[true,false,true]);assert.deepEqual(errors,[]);
});

test("in-flight completion can be reversed immediately from the same card and after remount",async t=>{
  const {mount,click,box,calendar,choices,errors}=checkbox(t);
  let unblock,began;
  const started=new Promise(resolve=>{began=resolve;});
  box.remote=async(op,req)=>{
    if(req.action.type==="complete"){began();await new Promise(resolve=>{unblock=resolve;});}
    return {operation:op,id:req.id,pid:req.pid,remoteVersion:"server"};
  };
  const input=mount();click(input);
  box.start();t.after(()=>box.stop());const flush=box.flush();await started;
  click(input);assert.equal(input.checked,false);assert.equal(calendar.tasks.a.status,0);
  assert.equal(mount().checked,false);
  const entries=box.list();
  assert.equal(entries.length,2);
  assert.equal(entries[1].req.action.completionRequest,choices[0][1]);
  unblock();await flush;
  assert.equal(input.disabled,false);assert.deepEqual(errors,[]);
});

test("a completed task can be reopened directly from its card",t=>{
  const {mount,click,box,record,errors}=checkbox(t);
  record.status=2;record.ticktickSnapshot.completedTime="2026-11-25T10:01:02Z";
  const input=mount();assert.equal(input.checked,true);
  click(input);assert.equal(input.checked,false);assert.equal(box.list()[0].req.action.type,"undo-complete");
  assert.equal(box.list()[0].req.before.completedTime,record.ticktickSnapshot.completedTime);
  assert.deepEqual(errors,[]);
});
