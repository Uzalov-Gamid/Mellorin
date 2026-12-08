const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {CalendarHistory}=require("../calendar-history");
const {projectCalendar}=require("../calendar-projection");
function fixture(t) {
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),"mellorin-history-"));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const first="2026-11-30",checked=Date.parse("2026-12-08T10:00:00Z");
  const task={id:"a",pid:"p",status:0,title:"Fixture",start:first+"T10:00:00Z",end:first+"T10:30:00Z",allDay:false};
  const days=Array.from({length:7},(_,i)=>({date:new Date(Date.parse(first+"T00:00Z")+i*86400000).toISOString().slice(0,10),
    entries:i?[]:[{id:"a",at:String(Date.parse(task.start)/1000),start:600,end:630,allDay:false}],gaps:[],zones:[]}));
  return {folder,first,checked,tasks:{a:task},week:{days,updated:new Date(checked).toISOString(),projects:{p:"P"},colors:{p:"#ffffff"}}};
}
test("a full historical week survives restart and overlapping ranges reuse their known days",t=>{
  const {folder,first,checked,week,tasks}=fixture(t);
  const c=new CalendarHistory("",folder);c.remember(week,tasks);
  const reopened=new CalendarHistory("",folder),same=reopened.range(first,week,checked+100);
  assert.deepEqual(same.week.days,week.days);
  assert.equal(same.tasks.a.title,"Fixture");
  assert.equal(same.fresh,true);
  const latest={...week,updated:new Date(checked+3600000).toISOString()};
  assert.equal(reopened.range(first,latest).week.updated,week.updated);
  assert.equal(reopened.range(first,week,checked+3600000).fresh,false);
  const overlap=reopened.range("2026-12-03",week,checked+100);
  assert.deepEqual(overlap.week.days.map(d=>!!d.pending),[false,false,false,false,true,true,true]);
});
test("provisional, incomplete or stale results cannot overwrite the confirmed local history",t=>{
  const {folder,first,checked,week,tasks}=fixture(t),c=new CalendarHistory("",folder);
  c.remember(week,tasks);
  const later=JSON.parse(JSON.stringify(week));later.updated=new Date(checked+60e3).toISOString();
  Object.assign(later.days[0],{entries:[],historyPreview:true});
  later.days[1].entries=[{id:"missing"}];later.days[2].pending=true;later.days[3].forecast=true;
  c.remember(later,{});
  c.remember({...week,updated:new Date(checked-1).toISOString(),days:week.days.map(d=>({...d,entries:[]}))},{});
  assert.equal(c.read(first).day.entries.length,1);
  assert.deepEqual(week.days.slice(0,4).map(d=>c.read(d.date).checked),Array(4).fill(checked));
});
test("concurrent viewers share revalidation, and failure keeps the last snapshot for retry",async t=>{
  const {folder,first,week,tasks}=fixture(t),c=new CalendarHistory("",folder);
  let calls=0;
  const fetch=async()=>{calls++;return {...week,tasks};};
  await Promise.all([c.revalidate(first,fetch),c.revalidate(first,fetch)]);assert.equal(calls,1);
  await assert.rejects(c.revalidate(first,()=>{throw Error("offline");}));
  assert.deepEqual(c.read(first).tasks,tasks);
  await c.revalidate(first,fetch);assert.equal(calls,2);
});
test("pending moves are applied to a reopened history view without changing cached source times",t=>{
  const {folder,first,week,tasks}=fixture(t),c=new CalendarHistory("",folder);c.remember(week,tasks);
  const cached=new CalendarHistory("",folder).range(first,week);
  const row=tasks.a, projected=projectCalendar(cached.week,cached.tasks,[{op:"move",status:"pending",req:{
    id:row.id,pid:row.pid,start:row.start,end:row.end,delta:60,allDay:false,baseTask:row}}]);
  assert.equal(Date.parse(projected.tasks.a.start),Date.parse(row.start)+3600000);
  assert.equal(c.read(first).tasks.a.start,row.start);
  assert.equal(projected.week.days.flatMap(d=>d.entries).filter(e=>e.id==="a").length,1);
});

test("two-week history keeps each day and does not reuse an in-flight one-week read",async t=>{
  const {folder,first,week,tasks,checked}=fixture(t),history=new CalendarHistory("",folder);
  const days=Array.from({length:14},(_,index)=>({...week.days[0],
    date:new Date(Date.parse(first+"T00:00Z")+index*86400000).toISOString().slice(0,10)}));
  const reads=[];
  await Promise.all([7,14].map(count=>history.revalidate(first,async()=>{
    reads.push(count);
    return {...week,days:days.slice(0,count),tasks};
  },count)));
  assert.deepEqual(reads,[7,14]);
  const saved=history.range(first,week,checked+100,14);
  assert.equal(saved.fresh,true);
  assert.deepEqual(saved.week.days.map(d=>d.date),days.map(d=>d.date));
});
