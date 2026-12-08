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
  const damaged={...c.read(first),day:{...c.read(first).day,historyPreview:true}};
  fs.writeFileSync(path.join(folder,first+".json"),JSON.stringify(damaged));
  assert.equal(new CalendarHistory("",folder).read(first),undefined);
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

test("neighbouring windows coalesce a cold Day request and immediately reuse partial days without confirming free time",async t=>{
  const {folder,week}=fixture(t),history=new CalendarHistory("vault",folder),model={week,calendarPickers:{inbox:"inbox1"}};
  const day="2026-11-18",adjacent="2026-11-19",calls=[];let finish;
  const read=(first,count)=>{calls.push([first,count]);return new Promise(resolve=>{finish=resolve;});};
  const one=history.loadPreview(model,[day],read),two=history.loadPreview(model,[adjacent],read);
  await Promise.resolve();assert.deepEqual(calls,[["2026-11-15",7]]);
  const row=date=>({date,entries:[],historyPreview:true,zones:[],gaps:[[480,1440]]});
  finish({days:[row(day),row(adjacent),{...row("2026-11-20"),entries:[{id:"unresolved"}]}],tasks:{}});
  await Promise.all([one,two]);
  const range=(source=model,now=Date.now())=>history.range(day,week,now,3,source);
  const local=range();assert.equal(local.fresh,false);assert.equal(local.week.days[0].historyPreview,true);
  assert.deepEqual(local.week.days[1].gaps,[]);assert.equal(local.week.days[2].pending,true);
  assert.equal(history.read(day),undefined);
  assert.equal(range(model,Date.now()+61000).week.days[0].pending,true);
});

test("preview requests stay inside their snapshot and account, and the authenticated archive wins over provisional entries",async t=>{
  const {folder,week}=fixture(t),history=new CalendarHistory("vault",folder);
  const model={week,updated:"snapshot 1",calendarPickers:{inbox:"inbox1"}},next={...model,updated:"snapshot 2"},date="2026-11-20";
  const day=id=>({date,entries:[{id}],gaps:[],zones:[]}),partial=id=>({days:[{...day(id),historyPreview:true}],tasks:{[id]:{id}}});
  let finish;
  const previous=history.loadPreview(model,[date],()=>new Promise(resolve=>{finish=resolve;}));
  await history.loadPreview(next,[date],()=>partial("new"));
  finish(partial("old"));await previous;
  const view=source=>history.range(date,week,Date.now(),1,source);
  assert.equal(view(next).week.days[0].entries[0].id,"new");
  next.calendarPickers={inbox:"inbox2"};assert.equal(view(next).week.days[0].pending,true);
  await history.loadPreview(next,[date],()=>({...partial("wrong"),projects:{inbox1:"Inbox"}}));
  assert.equal(view(next).week.days[0].pending,true);
  await history.loadPreview(next,[date],()=>partial("current"));
  history.remember({...week,days:[day("private")],projects:{inbox1:"Inbox"}},{private:{id:"private"}});
  assert.equal(view(next).week.days[0].entries[0].id,"current");
  const confirmed={...week,updated:new Date(Date.parse(week.updated)+1000).toISOString(),days:[day("server")],projects:{inbox2:"Inbox"}};
  await history.revalidate(date,async()=>({...confirmed,tasks:{server:{id:"server"}}}),1,next);
  assert.deepEqual(view(next).week.days,[day("server")]);assert.deepEqual(view(next).tasks,{server:{id:"server"}});
  await assert.rejects(history.revalidate(date,()=>({...confirmed,projects:{inbox1:"Inbox"},tasks:{server:{id:"server"}}}),1,next),/account/);
});

test("partial batches stop at the snapshot boundary and a large range never requests more than fourteen dates",async t=>{
  const {folder,week}=fixture(t),history=new CalendarHistory("vault",folder),model={week},calls=[];
  const load=(start,count)=>{calls.push([start,count]);return {days:[],tasks:{}};};
  await history.loadPreview(model,["2026-11-29"],load);
  await history.loadPreview(model,["2026-11-16","2026-11-29"],load);
  assert.deepEqual(calls,[["2026-11-23",7],["2026-11-16",14]]);
  assert.equal(history.range("2026-11-29",week,Date.now(),1,model).week.days[0].pending,true);
});

test("a local edit cannot invent free time in a partially reconstructed historical day",t=>{
  const {week,tasks}=fixture(t);
  const partial={...week,days:week.days.map(day=>({...day,historyPreview:true,gaps:[]}))};
  const row=tasks.a,projected=projectCalendar(partial,tasks,[{op:"move",status:"pending",req:{
    id:row.id,pid:row.pid,start:row.start,end:row.end,delta:60,allDay:false,baseTask:row}}]);
  assert.deepEqual(projected.week.days[0].gaps,[]);
});
