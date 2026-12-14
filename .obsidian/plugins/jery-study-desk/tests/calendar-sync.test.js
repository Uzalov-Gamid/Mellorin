const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { CalendarOutbox } = require("../calendar-outbox.js");
const { acknowledgedCalendarEntries, projectCalendar, wallTime } = require("../calendar-projection.js");

test("an offline list change survives a restart and merges with phone edits", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-sync-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const start = "2026-11-25T18:00:00+03:00";
  const end = "2026-11-25T18:45:00+03:00";
  const base = { id: "task", pid: "college", title: "Original", body: "", priority: 0,
    start, end, allDay: false, repeatFlag: "", status: 0, version: "v1" };
  const week = { updated: start, projects: {college: "College", personal: "Personal"}, colors: {},
    days: [{date: "2026-11-25", entries: [], gaps: [], zones: []}] };
  const server = {...base, version: "v2", title: "Edited on phone", body: "Keep this note"};
  let writes = 0;
  async function remote(operation, request) {
    if (operation === "inspect") return {...server};
    assert.equal(operation, "update");
    assert.equal(request.version, server.version);
    assert.equal(request.pid, "college");
    assert.equal(request.body, "Keep this note");
    server.pid = request.targetPid;
    server.title = request.title;
    server.version = "v3";
    writes++;
    return {operation, id: server.id, pid: server.pid, remoteVersion: server.version};
  }
  const options = {path: path.join(directory, "queue.json"), remote};
  const offline = new CalendarOutbox({}, options);
  offline.enqueue("update", {...base, base, title: "Edited on Mac", targetPid: "personal"});
  const reopened = new CalendarOutbox({}, options);
  const preview = projectCalendar(week, {task: server}, reopened.list());
  assert.equal(preview.tasks.task.pid, "personal");
  assert.equal(preview.tasks.task.body, server.body);
  assert.equal(preview.week.days[0].zones.length, 0);

  reopened.start();
  t.after(() => reopened.stop());
  await reopened.flush();
  assert.equal(writes, 1);
  assert.equal(server.title, "Edited on Mac");
  assert.equal(server.pid, "personal");
  assert.equal(reopened.list()[0].status, "sent");
  assert.deepEqual(acknowledgedCalendarEntries(week, {task: base}, reopened.list()), []);

  // Some server responses have no modification timestamp. A subsequent
  // read must agree with the snapshot before retiring the local overlay.
  Object.assign(server, {pid: "college", title: "Later phone edit", version: "v4"});
  await reopened.reconcileSnapshot({task: base});
  assert.equal(reopened.list().length, 1);
  await reopened.reconcileSnapshot({task: {...server}});
  assert.deepEqual(reopened.list(), []);
  assert.equal(writes, 1);
});

test("calendar sync recognizes conflicts in both languages and retries transport failures", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-sync-errors-"));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const cases = [
    ["Такая задача уже есть в этом списке на это время.", "conflict"],
    ["This task already exists in this list at this time.", "conflict"],
    ["Connection closed", "pending"],
    ["Service unavailable", "pending"]
  ];
  for (const [index, [reason, status]] of cases.entries()) {
    const queue = new CalendarOutbox({}, {path: path.join(directory, index + ".json"),
      remote: async () => { throw Error(reason); }});
    queue.enqueue("create", {pid: "study", id: "local-task", title: "Review"});
    queue.start();
    try {
      await queue.flush();
      assert.equal(queue.list()[0].status, status, reason);
    } finally {
      queue.stop();
    }
  }
});

function localQueue(t,remote){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"calendar-automatic-"));
  const file=path.join(dir,"outbox.json");
  const box=new CalendarOutbox({},{path:file,remote});
  t.after(()=>{box.stop();fs.rmSync(dir,{recursive:true,force:true});});
  return box;
}

const task={id:"stable",pid:"list",version:"initial",status:0,title:"Original",body:"Body",priority:0,
  start:"2030-01-03T10:00:00Z",end:"2030-01-03T11:00:00Z",allDay:false,repeatFlag:""};

const unavailable="Conflict: the original list is unavailable in TickTick.";

test("a definitely rejected draft follows one explicit move without repeating its old wire",async t=>{
  const calls=[];
  const box=localQueue(t,async(op,wire)=>{
    calls.push({op,wire});
    if(op==="create" && wire.pid==="list")throw Error("List item was not created. "+unavailable);
    if(op==="inspect")return {...task,id:"saved",pid:"new-list",body:"Phone note",version:"v1"};
    return {operation:op,id:"saved",pid:"new-list",remoteVersion:"v2"};
  });
  const {id}=box.enqueue("create",{...task});
  const {calendarTaskForm}=require("../calendar-popover");
  const form=calendarTaskForm({...task,id});
  assert.ok(!Object.hasOwn(form,"history"));
  box.enqueue("update",{...form,id,targetPid:"new-list",title:"New title"});
  box.start();await box.flush();
  assert.deepEqual(calls.map(c=>[c.op,c.wire.pid]),[
    ["create","list"],["create","new-list"],["inspect","new-list"],["update","new-list"]]);
  assert.notEqual(calls[0].wire.request,calls[1].wire.request);
  assert.equal(calls[1].wire.id,id);
  assert.equal(calls[3].wire.id,"saved");
  assert.equal(calls[3].wire.title,"New title");
  assert.equal(calls[3].wire.body,"Phone note");
  assert.equal(box.list()[1].req.targetPid,"new-list");
  assert.equal(box.state.aliases[id],"saved");
  assert.ok(box.list().every(e=>e.status==="sent"));
});

test("an uncertain timed create pauses only its own chain, preserving its receipt across restart",async t=>{
  const calls=[];
  let restored=false;
  const remote=async(op,wire)=>{
    calls.push({op,wire});
    if(wire.pid==="list" && !restored)throw Error("List item creation started. "+unavailable);
    if(op==="inspect")return {...task,id:"original"};
    return {operation:op,id:wire.pid==="other"?"other-id":"original",pid:wire.targetPid||wire.pid};
  };
  const box=localQueue(t,remote);
  const {id}=box.enqueue("create",{...task});
  box.enqueue("update",{...task,id,base:task,targetPid:"new-list"});
  box.enqueue("create",{...task,pid:"other"});
  box.start();await box.flush();box.stop();
  assert.deepEqual(calls.map(c=>c.wire.pid),["list","other"]);
  const entry=box.list()[0];
  assert.equal(entry.status,"conflict");
  assert.ok(box.listItemNeedsRecovery(entry));
  assert.throws(()=>box.discard(entry.key),/original entry/);
  const reopened=new CalendarOutbox({},{path:box.file,remote,sendImmediately:()=>false});
  t.after(()=>reopened.stop());
  reopened.start();await reopened.retry(undefined,false);
  assert.equal(calls.length,2);
  assert.equal(reopened.list()[1].req.targetPid,"new-list");
  restored=true;
  reopened.retryOriginalList(entry.key);
  await reopened.retry(undefined,false);
  assert.deepEqual(calls[2],calls[0]);
  assert.equal(calls.at(-1).wire.targetPid,"new-list");
  assert.equal(reopened.state.aliases[id],"original");
});

test("a missing list never reroutes a draft with a pending completion or deletion",async t=>{
  for(const op of ["metadata","delete"]){
    const calls=[];
    const box=localQueue(t,async(op,wire)=>{
      calls.push([op,wire.pid]);throw Error("List item was not created. "+unavailable);
    });
    const {id}=box.enqueue("create",{...task});
    box.enqueue("update",{...task,id,base:task,targetPid:"new-list"});
    box.enqueue(op,{id,pid:"new-list",confirmedId:id,action:{type:"complete"}});
    box.start();await box.flush();await box.retry(undefined,false);
    assert.deepEqual(calls,[["create","list"]]);
    assert.deepEqual(box.list().map(e=>e.status),["conflict","pending","pending"]);
  }
});

test("an ambiguous accepted move is reconciled to its original target rather than applying the offset again",async t=>{
  let live={...task},moves=0,updates=0;
  let previousRequest;
  const box=localQueue(t,async(op,wire)=>{
    if(op==="inspect")return {...live};
    if(op==="move"){
      moves++;previousRequest=wire.request;
      Object.assign(live,{body:"Edited on phone",start:"2030-01-03T11:00:00.000Z",end:"2030-01-03T12:00:00.000Z",version:"phone"});
      throw Error("The previous change is awaiting confirmation. Refresh the calendar and check the task.");
    }
    assert.equal(op,"update");assert.notEqual(wire.request,previousRequest);
    assert.deepEqual([wire.start,wire.end,wire.body],[live.start,live.end,live.body]);updates++;
    return {operation:op,id:live.id,pid:live.pid,remoteVersion:"confirmed"};
  });
  box.enqueue("move",{...task,baseTask:task,delta:60,rule:""});box.start();await box.flush();
  assert.equal(moves,1);assert.equal(updates,1);assert.equal(box.list()[0].status,"sent");
});

test("clearing a schedule follows the task to its new list and title",async t=>{
  const writes=[];
  const box=localQueue(t,async(op,wire)=>{
    if(op==="inspect")return {...task,pid:"phone-list",version:"phone",title:"Mobile"};
    writes.push(wire);return {id:task.id,pid:"phone-list",operation:op};
  });
  box.enqueue("unschedule",{...task,base:task});box.start();await box.flush();
  assert.equal(box.list()[0].status,"sent");
  assert.deepEqual(writes.map(r=>[r.pid,r.version]),[["phone-list","phone"]]);
});

test("a verified deletion restores one pending ordinary edit and rebinds later edits and old aliases",async t=>{
  const sent=[];
  const box=localQueue(t,async(op,wire)=>{
    if(op==="inspect" && wire.id==="stable")return {id:wire.id,pid:wire.pid,deleted:true,confirmedDeleted:wire.verifyDeleted===true};
    if(op==="inspect")return {...task,id:"restored",title:"Mac",version:"r1"};
    sent.push([op,wire.id,wire.title,wire.priority]);
    return {id:"restored",operation:op,pid:task.pid,remoteVersion:op==="create"?"r1":"r2"};
  });
  box.change(s=>{s.aliases["local-first"]="stable";return true;});
  box.enqueue("update",{...task,id:"local-first",base:task,baseTask:task,title:"Mac"});
  const revised={...task,title:"Mac"};
  box.enqueue("update",{...revised,base:revised,baseTask:revised,priority:3});box.start();await box.flush();
  assert.deepEqual(sent.map(([op,,title,priority])=>[op,title,priority]),[["create","Mac",0],["update","Mac",3]]);
  assert.equal(sent[1][1],"restored");
  assert.deepEqual(box.state.aliases,{"local-first":"restored",stable:"restored"});
  assert.ok(box.list().every(e=>e.status==="sent"));
});

test("a later confirmed deletion supersedes an unsent edit to a task already gone",async t=>{
  const calls=[];
  const box=localQueue(t,async(op,wire)=>{
    calls.push(op);
    if(op==="inspect")return {id:wire.id,pid:wire.pid,deleted:true,confirmedDeleted:true};
    assert.equal(wire.confirmedId,task.id);return {id:task.id,pid:task.pid,operation:op};
  });
  box.enqueue("update",{...task,base:task,baseTask:task,title:"Mac"});
  box.enqueue("delete",{...task,base:task,baseTask:task,confirmedId:task.id});
  box.start();await box.flush();
  assert.deepEqual(calls,["inspect","delete"]);assert.equal(box.list()[0].status,"sent");
});

test("one-off completion uses the current title and date when the phone changed only those fields",async t=>{
  const calls=[];
  const moved={...task,version:"phone",title:"Mobile",start:"2030-01-03T14:00:00Z"};
  const box=localQueue(t,async(op,wire)=>{
    if(op==="inspect")return moved;
    calls.push(wire);
    if(calls.length===1)throw Error("Confirm completion of the selected task.");
    assert.equal(wire.before.title,"Mobile");assert.equal(wire.action.at,Date.parse(moved.start)/1000);
    return {operation:op,id:task.id,pid:task.pid,remoteVersion:"closed",completedTime:"stamp"};
  });
  box.enqueue("metadata",{id:task.id,pid:task.pid,confirmedId:task.id,rule:"",series:false,
    before:{status:0,title:task.title},action:{type:"complete",at:Date.parse(task.start)/1000}});
  box.start();await box.flush();
  assert.equal(calls.length,2);assert.equal(box.list()[0].status,"sent");
});

test("an ambiguous accepted field edit uses a new receipt and keeps the mobile description on replay",async t=>{
  let live={...task},writes=[];
  const box=localQueue(t,async(op,wire)=>{
    if(op==="inspect")return {...live};
    writes.push(wire);
    if(writes.length===1){
      live={...task,title:"Another edit",body:"Phone",version:"phone"};
      throw Error("The previous change is awaiting confirmation. Refresh the calendar and check the task.");
    }
    return {operation:op,id:task.id,pid:task.pid,remoteVersion:"confirmed"};
  });
  box.enqueue("update",{...task,base:task,baseTask:task,title:"Local title"});box.start();await box.flush();
  assert.equal(writes.length,2);assert.notEqual(writes[1].request,writes[0].request);
  assert.deepEqual([writes[1].title,writes[1].body,writes[1].version],["Local title","Phone","phone"]);
  assert.equal(box.list()[0].status,"sent");
});

test("a saved confirmed deletion with an uncertain receipt is recovered at startup with the identical wire",async t=>{
  const sent=[];
  const box=localQueue(t,async(op,req)=>{sent.push([op,req]);return {id:req.id,pid:req.pid,operation:op};});
  const wire={id:task.id,pid:task.pid,confirmedId:task.id,request:"receipt",version:"old"};
  box.enqueue("delete",wire);
  box.change(s=>{Object.assign(s.entries[0],{status:"conflict",wire,error:"The previous change is awaiting confirmation. Refresh the calendar and check the task."});return true;});
  box.start();await box.flush();
  assert.deepEqual(sent,[["delete",wire]]);assert.equal(box.list()[0].status,"sent");
});

test("acknowledging a timed move in one window keeps an older range at the dropped slot",async t=>{
  const before=wallTime("2030-01-03","10:00"), after=before+15*60_000;
  const toISO=time=>new Date(time).toISOString();
  const original={...task,start:toISO(before),end:toISO(after)};
  const moved={...original,version:"moved",start:toISO(after),end:toISO(after+15*60_000)};
  const oldWeek={updated:toISO(before),projects:{list:"Work"},days:[{date:"2030-01-03",
    entries:[{id:task.id,at:String(before/1000),start:600,end:615,allDay:false}],zones:[],gaps:[]}]};
  const verifiedAt=toISO(before+60_000);
  const queue=localQueue(t,async op=>op==="inspect"?original:{operation:"move",id:task.id,pid:"list",remoteVersion:"moved"});
  queue.enqueue("move",{id:task.id,pid:"list",start:original.start,end:original.end,allDay:false,
    rule:"",delta:15,baseTask:original});
  queue.start();await queue.flush();
  const slots=()=>projectCalendar(oldWeek,{[task.id]:original},queue.previewEntries(oldWeek.updated))
    .week.days[0].entries.map(row=>Number(row.at)*1000);
  assert.deepEqual(slots(),[after]);
  const tasks={[task.id]:moved};
  const keys=acknowledgedCalendarEntries({...oldWeek,updated:verifiedAt},tasks,queue.list(),{complete:true});
  assert.equal(keys.length,1);
  queue.acknowledge(keys,tasks,verifiedAt);
  assert.equal(queue.list().length,0);
  assert.deepEqual(slots(),[after]);
  assert.deepEqual(queue.previewEntries(verifiedAt),[]);
});
