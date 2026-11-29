// These fixtures express calendar days in UTC+3.
process.env.TZ = "Europe/Moscow";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {CalendarOutbox} = require("../calendar-outbox");
const {projectCalendar, acknowledgedCalendarEntries} = require("../calendar-projection");

const minute = 60000;
const daily = "RRULE:FREQ=DAILY";
const at = day => Date.UTC(2026, 10, day, 7);
const iso = ms => new Date(ms).toISOString();
const epoch = ms => String(ms / 1000);
const source = {id:"original", pid:"p", title:"original", body:"notes", priority:1, status:0,
  repeatFlag:daily, recurrence:{repeatFlag:daily}, start:iso(at(23)), end:iso(at(23)+30*minute), allDay:false, version:"v0"};
const week = {updated:source.start, projects:{p:"College", q:"Personal"}, days:Array.from({length:7},(_,i)=>({
  date:iso(at(23+i)).slice(0,10), entries:[{id:source.id,at:epoch(at(23+i)),allDay:false,start:600,end:630}], gaps:[], zones:[],
}))};
function setup(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"jery-series-fixture-"));
  const file=path.join(dir,"queue.json");
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const options={path:file,remote:async()=>{throw Error("offline");}};
  const box=new CalendarOutbox({},options);
  return {box,file,options};
}
function request(scope,day,changes){
  return {id:source.id,pid:source.pid,scope,request:"example-"+scope,at:epoch(at(day)),base:source,baseTask:source,changes};
}
function override(day,offset){
  return {id:source.id,pid:source.pid,sourceAt:epoch(at(day)),at:epoch(at(day)),delta:offset,baseTask:source};
}
function receipt(id,role){
  return {id,pid:role==="branch"?"q":"p",role,remoteVersion:id+"-version",remoteModified:iso(at(26))};
}
function modelRow(r,start){
  return {...source,id:r.id,pid:r.pid,start:iso(start),end:iso(start+30*minute),version:r.remoteVersion,modifiedTime:r.remoteModified};
}

for(const scope of ["one","future"]) for(const day of [23,25]){
  test(scope+" from "+day+" stays local on drop, survives restart, and appears exactly once",t=>{
    const {box,file}=setup(t);
    box.enqueue("occurrence-move",override(27,15));
    const change={title:"selected",body:"new notes",priority:5,targetPid:"q",
      start:iso(at(day)+60*minute),end:iso(at(day)+110*minute),allDay:false};
    const r=request(scope,day,change);
    box.enqueue("series-edit",r);box.enqueue("series-edit",r);
    const restarted=new CalendarOutbox({},{path:file});
    const projected=projectCalendar(week,{original:source},restarted.list());
    const branch="local-series-"+r.request;
    const onDay=projected.week.days[day-23].entries;
    assert.deepEqual(onDay.map(x=>[x.id,x.start,x.end]),[[branch,660,710]]);
    assert.equal(projected.tasks[branch].pid,"q");
    assert.equal(projected.tasks[branch].editBody,"new notes");
    assert.equal(projected.tasks[branch].priority,5);
    assert(projected.tasks[branch].seriesEditPending && projected.tasks.original.seriesEditPending);
    assert.deepEqual(projected.week.days[4].entries.map(x=>[x.id,x.start]),[
      scope==="one" ? [source.id,615] : [branch,675],
    ]);
    assert.equal(projected.week.days.every(d=>d.entries.length===1),true);
    assert.throws(()=>restarted.enqueue("move",{id:branch,pid:"p",delta:1}),/after syncing/);
    assert.throws(()=>restarted.enqueue("move",{id:source.id,pid:"p",delta:1}),/after syncing/);
    restarted.enqueue("move",{id:"other",pid:"p",delta:1});
    assert.equal(restarted.list().filter(e=>e.op==="series-edit").length,1);
  });
}
test("a split replays one stable request after an uncertain send and settles every returned row",async t=>{
  const {box,file}=setup(t),r=request("one",25,{priority:5,targetPid:"q"});
  const calls=[],expected=[receipt("original","original"),receipt("branch","branch"),receipt("tail","tail")];
  const result={id:"original",operation:"series-edit",branchId:"branch",tailId:"tail",expected};
  box.enqueue("occurrence-move",override(25,10));box.enqueue("occurrence-move",override(27,15));
  box.enqueue("series-edit",r);
  box.remote=async(op,wire)=>{calls.push(wire);throw Error("connection reset");};
  box.start();await box.flush();box.stop();assert.throws(()=>box.discard(r.request),/started/);
  const restarted=new CalendarOutbox({},{path:file,remote:async(op,wire)=>{calls.push(wire);return result;}});
  restarted.start();await restarted.retry();restarted.stop();
  assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
  assert.equal(calls[1].request,r.request);assert(!calls[1].baseTask);assert.equal(calls[1].base.version,"v0");
  assert.equal(restarted.list().filter(x=>x.status==="sent").length,1);
  const partial={original:modelRow(expected[0],at(23)),branch:modelRow(expected[1],at(25))};
  assert.deepEqual(acknowledgedCalendarEntries(week,partial,restarted.list()),[]);
  const model=projectCalendar(week,partial,restarted.list());
  assert.equal(model.week.days[2].entries.length,1);assert(!model.tasks.branch);
  assert.throws(()=>restarted.enqueue("move",{id:"tail",pid:"p",delta:5}),/after syncing/);
  const all={...partial,tail:modelRow(expected[2],at(26))};
  const keys=acknowledgedCalendarEntries(week,all,restarted.list());
  assert.deepEqual(keys,[r.request]);restarted.acknowledge(keys,all);
  const [retained]=restarted.list();assert.equal(restarted.list().length,1);
  assert.equal(retained.op,"occurrence-move");assert.equal(retained.status,"local");assert.equal(retained.req.id,"tail");
  assert.equal(retained.req.sourceAt,epoch(at(27)));assert.equal(retained.req.delta,15);
});
test("unsafe partial failure retains its request; a clean preflight rejection can be dismissed",async t=>{
  const {box}=setup(t);const r=request("future",24,{priority:5});box.enqueue("series-edit",r);
  box.remote=async()=>{throw Error("Разделение серии начато. Состояние задачи изменилось.")};
  box.start();await box.flush();box.stop();
  assert.equal(box.list()[0].status,"conflict");assert.throws(()=>box.discard(r.request),/started/);
  const other=setup(t).box;other.enqueue("series-edit",r);
  other.remote=async()=>{throw Error("Открой в TickTick: неподдерживаемое правило.")};
  other.start();await other.flush();other.stop();other.discard(r.request);assert.equal(other.list().length,0);
});
test("changing the future rule to once leaves the past and the chosen task only",t=>{
  const {box}=setup(t);box.enqueue("series-edit",request("future",25,{repeatFlag:"",title:"once"}));
  const grid=projectCalendar(week,{original:source},box.list()).week;
  assert.deepEqual(grid.days.map(d=>d.entries.length),[1,1,1,0,0,0,0]);
});
test("a split of the first occurrence can use the original identity for the selected task",async t=>{
  const {box}=setup(t),r=request("one",23,{title:"first"}),expected=[receipt("original","original"),receipt("tail","tail")];
  box.enqueue("series-edit",r);
  box.remote=async()=>({id:"original",operation:"series-edit",branchId:"original",tailId:"tail",expected});
  box.start();await box.flush();box.stop();
  const raw={original:{...modelRow(expected[0],at(23)),title:"first",recurrence:undefined,repeatFlag:""}};
  const waiting=projectCalendar(week,raw,box.list());assert.equal(waiting.week.days[0].entries.length,1);
  assert.equal(waiting.week.days[1].entries.length,1);
  const previous=waiting.tasks[waiting.week.days[1].entries[0].id];
  assert.equal(previous.title,"original");
  assert.deepEqual(acknowledgedCalendarEntries(week,raw,box.list()),[]);
  raw.tail=modelRow(expected[1],at(24));
  assert.deepEqual(acknowledgedCalendarEntries(week,raw,box.list()),[r.request]);
});
test("all open occurrences move relative to a middle date; completed and independently split rows are preserved",async t=>{
  const {box}=setup(t), history={...source,id:"done",status:2,title:"completed",start:iso(at(23)),end:iso(at(23)+20*minute)};
  const previous={...source,id:"separate",title:"a different master"};
  const w=structuredClone(week);
  const historyEvent={id:"done",at:epoch(at(23)),start:600,end:620,allDay:false};
  w.days[0].entries.push(historyEvent,{...historyEvent,id:"separate"});
  const r=request("all",25,{start:iso(at(25)+45*minute),end:iso(at(25)+95*minute),allDay:false,title:"replanned",targetPid:"q",priority:5});
  box.enqueue("occurrence-move",override(24,15));
  box.enqueue("occurrence-move",override(25,30));
  box.enqueue("series-edit",r);
  const inputs={original:source,done:history,separate:previous};
  const projected=projectCalendar(w,inputs,box.list());
  const events=projected.week.days.map(d=>d.entries.filter(e=>e.id==="original"));
  assert.deepEqual(events.map(es=>es.map(e=>[e.start,e.end])),Array.from({length:7},(_,i)=>[[i===1?660:645,i===1?710:695]]));
  assert.equal(projected.tasks.original.start,iso(at(23)+45*minute));assert.equal(projected.tasks.original.title,"replanned");
  assert.equal(projected.tasks.original.priority,5);assert.equal(projected.tasks.original.pid,"q");assert(projected.tasks.original.seriesEditPending);
  assert.deepEqual(projected.tasks.done,history);assert.deepEqual(projected.tasks.separate,previous);
  assert.deepEqual(projected.week.days[0].entries.find(e=>e.id==="done"),historyEvent);
  assert(!Object.keys(projected.tasks).some(id=>id.startsWith("local-series")));
  const expected=[{...receipt("original","original"),pid:"q"}];
  box.remote=async(op,wire)=>{assert.equal(wire.scope,"all");assert.equal(wire.at,epoch(at(25)));
    return {id:"original",operation:"series-edit",branchId:"original",expected};};
  box.start();await box.flush();box.stop();
  const updated={...projected.tasks.original,version:expected[0].remoteVersion};
  const keys=acknowledgedCalendarEntries(w,{...inputs,original:updated},box.list());assert.deepEqual(keys,[r.request]);
  box.acknowledge(keys,{...inputs,original:updated});
  assert.equal(box.list().length,1);assert.equal(box.list()[0].req.sourceAt,epoch(at(24)+45*minute));
  const closed=projectCalendar(w,{...inputs,original:{...source,status:2}},[{op:"series-edit",status:"pending",key:r.request,req:r}]);
  assert.equal(closed.tasks.original.title,source.title);assert(!closed.tasks.original.seriesEditPending);
});
test("all uses the series time zone across a DST boundary and retains a finite bound",t=>{
  const {box}=setup(t),zone="America/New_York", first="2026-03-04T14:00:00Z";
  const repeatFlag="RRULE:FREQ=DAILY;COUNT=6",record={...source,start:first,end:"2026-03-04T15:00:00Z",repeatFlag,
    recurrence:{repeatFlag,timeZone:zone}};
  const selected=Date.parse("2026-03-07T14:00:00Z");
  const r={id:record.id,pid:record.pid,scope:"all",request:"dst",at:epoch(selected),base:record,baseTask:record,
    changes:{start:"2026-03-08T13:00:00Z",end:"2026-03-08T14:30:00Z",allDay:false}};
  box.enqueue("series-edit",r);
  const w={...week,days:Array.from({length:8},(_,i)=>({date:iso(Date.UTC(2026,2,i+4)).slice(0,10),entries:[],gaps:[],zones:[]}))};
  const grid=projectCalendar(w,{original:record},box.list());
  assert.equal(grid.tasks.original.start,"2026-03-05T14:00:00.000Z");
  assert.equal(grid.tasks.original.end,"2026-03-05T15:30:00.000Z");
  assert.deepEqual(grid.week.days.map(d=>d.entries.map(e=>e.start)),[[],[1020],[1020],[1020],[960],[960],[960],[]]);
});
test("future preview keeps the remaining count on a bounded series",t=>{
  const {box}=setup(t),repeatFlag="RRULE:FREQ=DAILY;COUNT=4",record={...source,repeatFlag,recurrence:{repeatFlag}};
  const r={...request("future",25,{title:"tail"}),base:record,baseTask:record};box.enqueue("series-edit",r);
  const result=projectCalendar(week,{original:record},box.list());
  assert.equal(result.tasks["local-series-"+r.request].repeatFlag,"RRULE:FREQ=DAILY;COUNT=2");
  assert.deepEqual(result.week.days.map(d=>d.entries.length),[1,1,1,1,0,0,0]);
});

test("selected repeats preview exact moved intervals, replay once and preserve unselected local adjustments",async t=>{
  const {box,file}=setup(t),change=(day,minutes,span)=>({start:iso(at(day)+minutes*minute),end:iso(at(day)+(minutes+span)*minute),allDay:false});
  const occurrences=[{at:epoch(at(24)),changes:change(24,50,30)},{at:epoch(at(26)),changes:change(26,35,70)}];
  const r={...request("selected",24,occurrences[0].changes),ats:occurrences.map(x=>x.at),occurrences};
  for(const day of [23,24,25,27])box.enqueue("occurrence-move",override(day,15));
  box.enqueue("series-edit",r);
  assert.throws(()=>box.enqueue("move",{id:"local-series-"+r.request+"-"+r.at,pid:"p",delta:15}),/after syncing/);
  let preview=projectCalendar(week,{original:source},box.list());
  assert.deepEqual(preview.week.days.map(x=>x.entries.map(e=>[e.start,e.end])),
    [[[615,645]],[[650,680]],[[615,645]],[[635,705]],[[615,645]],[[600,630]],[[600,630]]]);
  assert(preview.tasks["local-series-"+r.request+"-"+epoch(at(26))].seriesEditPending);
  const parts=[["original",23,24,false],["p24",24,25,true],["middle",25,26,false],["p26",26,27,true],["tail",27,null,false]];
  const expected=parts.map(([id,from,to,selected])=>({...receipt(id,id),fromAt:epoch(at(from)),untilAt:to?epoch(at(to)):null,selected}));
  const answer={id:"original",operation:"series-edit",branchId:"p24",branches:[{id:"p24",at:r.at},{id:"p26",at:r.ats[1]}],expected};
  const calls=[];
  box.remote=async(op,wire)=>{calls.push(wire);throw Error("offline");};
  box.start();await box.flush();box.stop();
  const reopened=new CalendarOutbox({},{path:file,remote:async(op,wire)=>{calls.push(wire);return answer;}});
  reopened.start();await reopened.retry();reopened.stop();
  assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
  const partial={original:modelRow(expected[0],at(23)),p24:modelRow(expected[1],at(24))};
  assert.deepEqual(acknowledgedCalendarEntries(week,partial,reopened.list()),[]);
  preview=projectCalendar(week,partial,reopened.list());
  assert.equal(preview.week.days[1].entries.length,1);assert(!preview.tasks.p24);
  const all=Object.fromEntries(expected.map(row=>[row.id,modelRow(row,Number(row.fromAt)*1000)]));
  const keys=acknowledgedCalendarEntries(week,all,reopened.list());
  assert.deepEqual(keys,[r.request]);reopened.acknowledge(keys,all);
  const legacy=reopened.list();
  assert.deepEqual(legacy.map(e=>[e.req.id,e.req.sourceAt]),[["original",epoch(at(23))],["middle",epoch(at(25))],["tail",epoch(at(27))]]);
});

for(const scope of ["future","all"])test("broad "+scope+" drag retains an existing local offset on its anchor",t=>{
  const {box}=setup(t);
  box.enqueue("occurrence-move",override(25,15));
  const r={...request(scope,25,{start:iso(at(25)+30*minute),end:iso(at(25)+60*minute),allDay:false}),keepAnchorOverride:true};
  box.enqueue("series-edit",r);
  const model=projectCalendar(week,{original:source},box.list());
  assert.deepEqual(model.week.days.map(d=>d.entries.map(e=>e.start)),scope==="future" ?
    [[600],[600],[645],[630],[630],[630],[630]] : [[630],[630],[645],[630],[630],[630],[630]]);
});

test("fresh range snapshots hide partially written server branches by checkpoint ID",async t=>{
  const {box,file}=setup(t),change=day=>({start:iso(at(day)+20*minute),end:iso(at(day)+50*minute),allDay:false});
  const occurrences=[24,26].map(d=>({at:epoch(at(d)),changes:change(d)}));
  const r={...request("selected",24,change(24)),request:"b406e0e3-e8c4-4136-9e2f-5f02df49a0b4",ats:occurrences.map(o=>o.at),occurrences};
  box.enqueue("series-edit",r);
  box.start();await box.flush();box.stop();
  const receiptFile=path.join(path.dirname(file),"series-"+r.request+".json");
  fs.writeFileSync(receiptFile,JSON.stringify({source:{id:source.id},ranges:{"pick-xxx":{}},parts:{pick:{stageId:"partial"}}}));
  const other={...source,id:"unrelated",repeatFlag:"",recurrence:null};
  const partial={...other,id:"partial"};
  const result=projectCalendar(week,{original:source,partial,unrelated:other},box.previewEntries());
  assert(!result.tasks.partial);
  assert.deepEqual(result.tasks.unrelated,other);
  assert.equal(result.week.days[1].entries.length,1);
});
