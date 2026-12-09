const test=require("node:test");
const assert=require("node:assert/strict");
const {CalendarOutbox}=require("../calendar-outbox");
const {projectCalendar,acknowledgedCalendarEntries}=require("../calendar-projection");
const {isNote,completeTask,applyExtra}=require("../calendar-bulk-extra");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");

function createBox(t,remote){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"mellorin-note-"));
  const box=new CalendarOutbox({},{path:path.join(temp,"queue"),remote});
  t.after(()=>{box.stop();fs.rmSync(temp,{recursive:true,force:true});});
  return box;
}
const req={title:"Note",pid:"p",body:"My text",priority:0,allDay:false,start:null,end:null,kind:"NOTE"};
const week={projects:{p:"Example"},days:[{date:"2026-12-09",entries:[],zones:[],gaps:[]}]};

test("a new offline note is immediately a note, has no date and retains its real ID after sending",async t=>{
  const box=createBox(t,async(op,wire)=>{
    assert.deepEqual([op,wire.kind,wire.start,wire.end],["create","NOTE",null,null]);
    return {operation:op,id:"real-note",pid:"p",remoteVersion:"server-version"};
  });
  const result=box.enqueue("create",req);
  const local=projectCalendar(week,{},box.list());
  assert(isNote(local.tasks[result.id]));
  assert.equal(local.week.days[0].entries.length,0);
  assert.throws(()=>completeTask({tasks:local.tasks},local.tasks[result.id]),/Notes/);
  box.start();await box.flush();
  const after=projectCalendar(week,{},box.list());
  assert.deepEqual(Object.keys(after.tasks),["real-note"]);assert(isNote(after.tasks["real-note"]));
  assert.deepEqual(acknowledgedCalendarEntries(week,{"real-note":{...after.tasks["real-note"],kind:"TEXT"}},box.list()),[]);
  assert.deepEqual(acknowledgedCalendarEntries(week,after.tasks,box.list()),[box.list()[0].key]);
});

test("notes from older snapshots do not receive status actions via the task toolbar",async()=>{
  const record={id:"a",pid:"p",title:"Legacy note",status:0,ticktickSnapshot:{kind:"NOTE"}};
  assert(isNote(record));
  assert.throws(()=>completeTask({tasks:{a:record}},record),/Notes/);
  const batch=await applyExtra({tasks:{a:record}},[{record,entry:{id:"a"}}],{type:"abandon"});
  assert.equal(batch.applied,0);assert.match(batch.errors[0],/Notes/);
});

test("the locally edited note body wins while the mobile title comes through",async t=>{
  const writes=[];
  const box=createBox(t,async(op,wire)=>{
    if(op==="inspect")return {...req,id:"id",version:"new",status:0,body:"Edited on phone",title:"Mobile title"};
    writes.push(wire);return {operation:op,id:"id",pid:"p"};
  });
  box.enqueue("update",{...req,id:"id",body:"Edited on Mac",base:{...req,version:"old"}});
  box.start();await box.flush();
  assert.equal(writes.length,1);assert.equal(box.list()[0].status,"sent");
  assert.equal(writes[0].body,"Edited on Mac");assert.equal(writes[0].title,"Mobile title");
});

test("updates from older note cards retain note identity and reject a task that became a note",async t=>{
  let writes=0;
  const box=createBox(t,async op=>{
    if(op==="inspect")return {...req,id:"id",version:"new",status:0,body:"Phone edit"};
    writes++;return {id:"id",pid:"p",operation:op};
  });
  const {kind,...task}=req;
  box.enqueue("update",{...task,id:"id",body:"Mac edit",base:task,baseTask:{ticktickSnapshot:{kind:"NOTE"}}});
  box.start();await box.flush();
  assert.equal(box.list()[0].status,"sent");assert.equal(writes,1);
  box.enqueue("update",{...task,id:"id",body:"Mac edit",base:task,baseTask:{id:"id"}});
  await box.flush();
  assert.match(box.list()[1].error,/now a note/);assert.equal(writes,1);
});

test("a staged list item's recovery receipt survives an uncertain create until retry", async t=>{
  const sent=[];
  const box=createBox(t,async(op,wire)=>{
    sent.push(wire.request);
    if(sent.length===1)throw Error("List item creation started. TickTick ID 123. The task changed in TickTick.");
    return {operation:op,id:"123",pid:"p",remoteVersion:"new"};
  });
  box.enqueue("create",req);box.start();await box.flush();
  const entry=box.list()[0];assert.equal(entry.status,"pending");
  assert.ok(entry.nextTry>Date.now());assert.ok(box.listItemNeedsRecovery(entry));assert.throws(()=>box.discard(entry.key),/original entry/);
  box.change(state=>{state.entries[0].nextTry=0;return true;});
  await box.flush();assert.equal(box.list()[0].status,"sent");assert.deepEqual(sent,[entry.key,entry.key]);
});

test("untouched drafts and definitive pre-write rejections may be discarded", async t=>{
  const box=createBox(t,async()=>{throw Error("List item was not created. Check the title and priority.");});
  box.enqueue("create",req);box.discard(box.list()[0].key);
  const {kind,...task}=req;box.enqueue("create",task);box.start();await box.flush();
  const entry=box.list()[0];assert.equal(entry.status,"conflict");assert.ok(!box.listItemNeedsRecovery(entry));
  box.discard(entry.key);assert.equal(box.list().length,0);
});
