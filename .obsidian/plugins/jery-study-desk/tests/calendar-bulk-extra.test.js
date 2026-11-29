const test=require("node:test");
const assert=require("node:assert/strict");
const {applyExtra}=require("../calendar-bulk-extra");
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
