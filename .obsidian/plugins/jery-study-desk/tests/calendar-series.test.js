// These fixtures express calendar days in UTC+3.
process.env.TZ = "Europe/Moscow";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {CalendarOutbox} = require("../calendar-outbox");
const {projectCalendar, acknowledgedCalendarEntries} = require("../calendar-projection");
const {seriesScopes} = require("../calendar-bulk");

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

test("the first open occurrence folds future into all even if it is displayed on another day",()=>{
  const first={at:epoch(at(25)),sourceAt:epoch(at(23))};
  const later={at:epoch(at(23)),sourceAt:epoch(at(25))};
  assert.deepEqual(seriesScopes(source,first),["one","all"]);
  assert.deepEqual(seriesScopes(source,later),["one","future","all"]);
  assert.deepEqual(seriesScopes({...source,start:null,end:iso(at(23))},{at:epoch(at(23))},true),["selected","all"]);
  assert.deepEqual(seriesScopes(source,{at:epoch(at(25))},true),["selected","future","all"]);
  assert.deepEqual(seriesScopes({...source,start:null,end:null},first),["one","future","all"]);
});

test("the broad choice at the first occurrence shifts all dates on the original ID and preserves later overrides",t=>{
  const {box}=setup(t);
  box.enqueue("occurrence-move",override(25,15));
  const [single,broad]=seriesScopes(source,{at:epoch(at(23))});
  assert.equal(single,"one");
  box.enqueue("series-edit",request(broad,23,{start:iso(at(23)+60*minute),end:iso(at(23)+90*minute),allDay:false}));
  const view=projectCalendar(week,{original:source},box.list());
  assert.deepEqual(Object.keys(view.tasks),[source.id]);
  assert.deepEqual(view.week.days.map(d=>d.entries.map(e=>[e.id,e.start,e.end])),
    week.days.map((_,i)=>[[source.id,i===2?675:660,i===2?705:690]]));
});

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
  assert.equal(box.list()[0].status,"pending");assert.throws(()=>box.discard(r.request),/started/);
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

for(const scope of ["one","future","all"]){
  test("a verified "+scope+" edit can be dragged again on a stale range before and after the full refresh",async t=>{
    const {box,file}=setup(t);
    const original={...source,pid:"q"};
    const query=request(scope,25,{start:iso(at(25)+60*minute),end:iso(at(25)+90*minute),allDay:false});
    Object.assign(query,{pid:"q",base:original,baseTask:original});
    const rows=[];
    function segment(id,day,offset,flag){
      const start=at(day)+offset*minute;
      const record={...original,id,start:iso(start),end:iso(start+30*minute),version:id+"-v1",
        repeatFlag:flag,recurrence:flag?{repeatFlag:flag}:undefined};
      rows.push({id,pid:"q",remoteVersion:record.version,record});
    }
    const selectedId=scope==="all"?original.id:"real-branch";
    if(scope==="all")segment(original.id,23,60,daily);
    else{
      segment(original.id,23,0,daily+";COUNT=2");
      segment(selectedId,25,60,scope==="future"?daily:"");
      if(scope==="one")segment("real-tail",26,0,daily);
    }
    const receipts=Object.fromEntries(rows.map(row=>[row.id,row.record]));
    box.remote=async()=>({operation:"series-edit",id:original.id,pid:"q",branchId:selectedId,
      tailId:scope==="one"?"real-tail":undefined,expected:rows});
    box.enqueue("series-edit",query);
    assert.throws(()=>box.enqueue("move",{id:original.id,pid:"q",delta:15}),/after syncing/);
    box.start();await box.flush();box.stop();
    const restarted=new CalendarOutbox({},{path:file});
    assert.equal(restarted.list().length,0);
    function rendered(){
      return projectCalendar(week,{original},restarted.previewEntries(week.updated));
    }
    let grid=rendered();
    const picked=grid.week.days[2].entries;
    assert.deepEqual(picked.map(e=>[e.id,e.start]),[[selectedId,660]]);
    const record=grid.tasks[selectedId];
    assert.equal(record.version,receipts[selectedId].version);
    assert.equal(record.seriesEditPending,undefined);
    assert.equal(record.status,0);
    assert.equal(grid.week.days[3].entries[0].start,scope==="one"?600:660);
    restarted.start();
    await restarted.reconcileSnapshot(receipts,iso(at(28)));
    restarted.stop();
    assert.equal(restarted.state.seriesRows,undefined);
    assert.equal(rendered().week.days[2].entries[0].id,selectedId);
    assert.deepEqual(restarted.previewEntries(iso(at(28))),[]);
    if(scope==="one"){
      restarted.enqueue("move",{id:selectedId,pid:record.pid,at:picked[0].at,start:record.start,
        end:record.end,baseTask:record,delta:15});
    }else{
      const {seriesEditRequest}=require("../calendar-bulk");
      const {calendarTaskForm}=require("../calendar-popover");
      const calendar={tasks:grid.tasks,rawTasks:{original},plugin:{calendarTaskForm,calendarOutbox:restarted}};
      const next=seriesEditRequest(calendar,record,picked[0],{start:iso(at(25)+75*minute),
        end:iso(at(25)+105*minute),allDay:false},calendarTaskForm(record,grid.tasks),"all");
      assert.equal(next.base.version,receipts[selectedId].version);
      restarted.enqueue("series-edit",{...next,baseTask:record});
    }
    grid=rendered();
    assert.equal(restarted.list()[0].req.id,selectedId);
    assert.equal(grid.week.days[2].entries[0].start,675);
    if(scope!=="one"){
      const nextRow={...record,version:"after-second-drag",start:iso(Date.parse(record.start)+15*minute),
        end:iso(Date.parse(record.end)+15*minute)};
      restarted.remote=async(op,wire)=>{
        assert.equal(wire.base.version,record.version);
        return {id:record.id,operation:op,pid:"q",branchId:record.id,
          expected:[{id:record.id,pid:"q",remoteVersion:nextRow.version,record:nextRow}]};
      };
      restarted.start();await restarted.flush();restarted.stop();
      const last=rendered();
      assert.equal(last.tasks[record.id].version,nextRow.version);
      assert.equal(last.tasks[record.id].seriesEditPending,undefined);
      assert.deepEqual(last.week.days[2].entries.map(e=>[e.id,e.start]),[[record.id,675]]);
    }else{
      const latest={...record,version:"after-single-move",start:iso(at(25)+75*minute),end:iso(at(25)+105*minute)};
      restarted.remote=async op=>op==="inspect"?record:{id:record.id,pid:"q",operation:op,remoteVersion:latest.version};
      restarted.start();await restarted.flush();restarted.stop();
      const observed={...receipts,[record.id]:latest};
      const keys=acknowledgedCalendarEntries(week,observed,restarted.list());
      assert.equal(keys.length,1);
      restarted.acknowledge(keys,observed);
      const last=rendered();
      assert.equal(last.tasks[record.id].version,latest.version);
      assert.deepEqual(last.week.days[2].entries.map(e=>[e.id,e.start]),[[record.id,675]]);
    }
  });
}

test("an old sent split recovers every branch by real ID, even outside the refreshed range", async t=>{
  const {box,file}=setup(t);
  const req=request("one",25,{priority:5}), ids=["original","selected-once","rest"];
  const expected=ids.map((id,i)=>receipt(id,["original","branch","tail"][i]));
  box.enqueue("series-edit",req);
  box.remote=async()=>({operation:"series-edit",id:"original",branchId:ids[1],tailId:ids[2],expected});
  box.start();await box.flush();box.stop();
  assert.equal(box.list()[0].status,"sent");
  const original={...modelRow(expected[0],at(23)),repeatFlag:daily+";COUNT=2",recurrence:undefined};
  const moved={...modelRow(expected[1],at(25)+75*minute),version:"phone-v2",pid:"q",repeatFlag:"",recurrence:undefined};
  const reads=[];
  let offline=true;
  const r=new CalendarOutbox({},{path:file,remote:async(op,wire)=>{
    assert.equal(op,"inspect");
    assert.equal(wire.calendarRecord,true);
    reads.push(wire.id);
    if(wire.id===ids[1] && offline)throw Error("offline");
    if(wire.id===ids[2])throw Error("Task not found in TickTick.");
    const record=wire.id===ids[0]?original:moved;
    return {id:record.id,pid:record.pid,version:record.version,status:record.status,record};
  }});
  r.start();
  try{
    await r.reconcileSnapshot({original});
    assert.equal(r.list()[0].status,"sent");
    assert.equal(r.state.seriesRows,undefined);
    offline=false;
    await r.reconcileSnapshot({original,[ids[1]]:{id:ids[1],version:"older-local"}});
    assert.deepEqual(reads,[ids[0],ids[1],...ids]);
    assert.deepEqual(r.list(),[]);
    const projected=projectCalendar(week,{original:source},r.previewEntries(week.updated));
    assert.deepEqual(projected.week.days[2].entries.map(e=>[e.id,e.start]),[[ids[1],675]]);
    assert.equal(projected.tasks[ids[1]].version,"phone-v2");
    assert.equal(projected.tasks[ids[2]],undefined);
    r.enqueue("move",{id:ids[1],pid:moved.pid,at:epoch(at(25)+75*minute),delta:15,start:moved.start,end:moved.end,baseTask:moved});
    r.stop();
    const reloaded=new CalendarOutbox({},{path:file});
    assert.equal(projectCalendar(week,{original:source},reloaded.previewEntries()).week.days[2].entries[0].start,690);
  }finally{r.stop();}
});

test("dragging an unsent single occurrence twice keeps one durable edit with the last slot",async t=>{
  const {box,file}=setup(t);
  const slot=offset=>({start:iso(at(25)+offset*minute),end:iso(at(25)+(offset+15)*minute),allDay:false});
  const first=request("one",25,{...slot(15),title:"Revised"});
  box.enqueue("series-edit",first);
  const reopened=new CalendarOutbox({},{path:file});
  const grid=()=>projectCalendar(week,{original:source},reopened.list());
  const id="local-series-"+first.request;
  const picked=grid().tasks[id];
  assert.equal(picked.pendingMoveKey,first.request);
  reopened.moveUnsentOccurrence(picked,slot(45));
  assert.deepEqual(grid().week.days[2].entries.map(e=>[e.start,e.end]),[[645,660]]);
  assert.equal(grid().week.days[3].entries[0].start,600);
  assert.throws(()=>reopened.moveUnsentOccurrence(picked,slot(60)),/changed/);
  const saved=new CalendarOutbox({},{path:file});
  assert.equal(saved.list().length,1);
  assert.equal(saved.list()[0].key,first.request);
  assert.deepEqual(saved.list()[0].req.changes,{...slot(45),title:"Revised"});
  let attempts=0;
  saved.remote=async(op,wire)=>{
    assert.equal(op,"series-edit");assert.equal(wire.scope,"one");
    assert.deepEqual(wire.changes,{...slot(45),title:"Revised"});
    attempts++;throw Error("Offline");
  };
  saved.start();try{await saved.flush();}finally{saved.stop();}
  assert.equal(attempts,1);
  const inFlight=projectCalendar(week,{original:source},saved.list());
  assert.equal(inFlight.tasks[id].pendingMoveKey,undefined);
  assert.throws(()=>saved.moveUnsentOccurrence(grid().tasks[id],slot(60)),/changed/);
});
