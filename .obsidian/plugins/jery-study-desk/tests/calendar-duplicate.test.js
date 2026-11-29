const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {CalendarOutbox}=require("../calendar-outbox");
const {projectCalendar,acknowledgedCalendarEntries}=require("../calendar-projection");
const {duplicateSelection}=require("../calendar-duplicate");
const {calendarTaskForm}=require("../calendar-popover");

test("duplicates project as a single open independent master offline, then reconcile on the verified copy ID",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"jery-duplicate-"));
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  const file=path.join(dir,"queue.json");
  const start="2026-11-25T08:00:00Z",end="2026-11-25T09:00:00Z",rule="RRULE:FREQ=DAILY;COUNT=2";
  const row={id:"master",pid:"p",version:"v1",title:"Diary",priority:3,kind:"CHECKLIST",body:"body",
    items:[{title:"one",done:true}],start,end,allDay:false,reminders:["TRIGGER:PT0S"],repeatFlag:rule,
    recurrence:{repeatFlag:rule,repeatFrom:"2",timeZone:"Europe/Moscow"},status:0};
  const week={projects:{p:"Study"},days:["2026-11-25","2026-11-26"].map((date,i)=>({date,entries:[{
    id:"master",at:String(Date.parse(start)/1000+86400*i),allDay:false,start:660,end:720}],gaps:[],zones:[]}))};
  const items=week.days.map(d=>({record:row,entry:d.entries[0]}));
  const tasks={master:row};
  const box=new CalendarOutbox({},{path:file});
  const cal={tasks,plugin:{calendarOutbox:box,calendarTaskForm}};
  const result=duplicateSelection(cal,items);
  assert.deepEqual([result.applied,result.errors,result.remaining],[1,[],[]]);
  let after=new CalendarOutbox({},{path:file});
  const id=after.list()[0].req.id;
  assert.match(id,/^local-/);
  const projected=projectCalendar(week,tasks,after.list());
  assert.deepEqual(projected.tasks[id].items,row.items);
  assert.equal(projected.tasks[id].recurrence.timeZone,"Europe/Moscow");
  assert.deepEqual(projected.week.days.map(d=>d.entries.map(e=>e.id).sort()),[[id,"master"],[id,"master"]]);
  let sent;
  after.remote=async(op,wire)=>{sent=wire;throw Error("connection lost")};
  after.start();await after.flush();after.stop();
  const retried=new CalendarOutbox({},{path:file,remote:async(op,wire)=>{
    assert.deepEqual(wire,sent);assert.equal(wire.duplicateOf.id,"master");assert.equal(op,"create");
    return {id:"copy",pid:"p",operation:"create",remoteVersion:"v-copy"};
  }});
  retried.start();await retried.retry();retried.stop();
  const beforeSnapshot=projectCalendar(week,tasks,retried.list());
  assert(beforeSnapshot.tasks.copy);assert(!beforeSnapshot.tasks[id]);assert(beforeSnapshot.tasks.master);
  const updated={master:row,copy:{...row,id:"copy",version:"v-copy"}};
  const keys=acknowledgedCalendarEntries(week,updated,retried.list());
  assert.deepEqual(keys,[sent.request]);retried.acknowledge(keys,updated);
  assert.equal(retried.list().length,0);
});

test("completed sources create open copies; a selected unsupported parent remains selected",()=>{
  const original={id:"a",title:"done",pid:"p",kind:"TEXT",status:2,version:"v",priority:1};
  const parent={...original,id:"b",title:"parent",children:1};
  const items=[original,parent].map(record=>({record,entry:{id:record.id}})), requests=[];
  const result=duplicateSelection({tasks:{a:original,b:parent},plugin:{calendarTaskForm,
    calendarOutbox:{enqueue:(op,req)=>requests.push(req)}}},items);
  assert.equal(result.applied,1);assert.deepEqual(result.remaining,[items[1]]);
  assert.equal(requests[0].duplicateOf.sourceStatus,2);assert.equal(requests[0].baseTask.status,0);
});

test("an offline draft and its duplicate sync in order using the server-assigned source ID",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"jery-copy-draft-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const calls=[],form={pid:"p",title:"Plan",priority:0,body:"note",allDay:false,
    start:"2026-11-25T09:00:00Z",end:"2026-11-25T09:15:00Z",repeatFlag:""};
  const box=new CalendarOutbox({},{path:path.join(dir,"outbox.json"),remote:async(op,wire)=>{
    calls.push(wire);
    return {id:calls.length===1?"real-source":"real-copy",operation:op,pid:"p",remoteVersion:"v"+calls.length};
  }});
  const {id}=box.enqueue("create",form);
  const row={...form,id,status:0};
  const cal={tasks:{[id]:row},plugin:{calendarTaskForm,calendarOutbox:box}};
  assert.equal(duplicateSelection(cal,[{record:row,entry:{id}}]).applied,1);
  assert.equal(box.candidates().length,1);
  box.start();await box.flush();box.stop();
  assert.equal(calls.length,2);
  assert.equal(calls[1].duplicateOf.id,"real-source");
  assert.deepEqual(box.list().map(r=>r.remoteId),["real-source","real-copy"]);
});

test("selecting a parent and a descendant never enqueues a partial subtree",()=>{
  const make=(id, fields={})=>({id,title:id,status:0,pid:"p",priority:0,...fields});
  const tasks={
    outer:make("outer",{ticktickSnapshot:{childIds:["middle","archived"]}}),
    middle:make("middle",{parent:"outer"}),
    leaf:make("leaf",{parent:"middle"}),
    other:make("other")
  };
  const items=["leaf","other","outer"].map(id=>({entry:{id},record:tasks[id]}));
  const calls=[];
  const result=duplicateSelection({tasks,plugin:{calendarTaskForm,
    calendarOutbox:{enqueue:(op,req)=>calls.push(req.duplicateOf.id)}}},items);
  assert.deepEqual(calls,["other"]);
  assert.deepEqual(result.remaining,[items[0],items[2]]);
  assert.equal(result.errors.length,1);
  assert.match(result.errors[0],/subtasks/);
});
