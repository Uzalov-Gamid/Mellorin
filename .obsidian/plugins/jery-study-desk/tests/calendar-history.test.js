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
test("archiving a list keeps completed days without restoring the list in navigation or choices",t=>{
  const {viewData}=require("../calendar-navigation"),{groupChoices,taskGroups}=require("../calendar-arrange");
  const {folder,first,checked,week,tasks}=fixture(t),history=new CalendarHistory("",folder);
  tasks.a.status=2;
  history.remember(week,tasks);
  const model={week:{...week,projects:{w:"Work"}},calendarPickers:{archivedProjects:{p:"P"}}};
  const result=history.range(first,model.week,checked+100,7,model);
  assert.deepEqual(result.week.days,week.days);
  assert.deepEqual(result.week.projects,{w:"Work"});
  assert.deepEqual(result.tasks.a,{...tasks.a,historyOnly:true});
  const recent=new Map([["a",{record:{...tasks.a,status:0}}]]);
  assert.deepEqual(groupChoices(result.tasks,"List",result.week.projects,model.calendarPickers,[],"p",recent),[["w","Work"]]);
  const state={mode:"List",recentCompletions:recent,archivedProjects:model.calendarPickers.archivedProjects};
  assert.deepEqual(taskGroups(result.tasks,state,result.week.projects),[]);
  for(const completed of [false,true]){
    const data=viewData(result.tasks,result.week,model.calendarPickers,first,"p/p","",[],recent,completed);
    assert.equal(data.selected,"all");
    assert.deepEqual(data.lists,["w"]);
    assert.deepEqual(data.results,[]);
  }
  const restored=history.range(first,week,checked+100,7,{week});
  assert.deepEqual(restored.tasks.a,tasks.a);
  assert.deepEqual(restored.week.projects,week.projects);
});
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
  damaged.day.date="2026-10-01";
  fs.writeFileSync(path.join(folder,damaged.day.date+".json"),JSON.stringify(damaged));
  assert.equal(new CalendarHistory("",folder).read(damaged.day.date),undefined);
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

test("confirmed days use independent Inbox namespaces for equal timestamps, late replies and reopened windows",async t=>{
  const {folder,week,first,checked}=fixture(t),history=new CalendarHistory("vault",folder),observer=new CalendarHistory("vault",folder);
  const scope=account=>({week:{...week,projects:{[account]:"Inbox"}},calendarPickers:{inbox:account}});
  const a=scope("inbox10"),b=scope("inbox20");
  const reply=(model,key,time=checked)=>({...model.week,updated:new Date(time).toISOString(),
    days:[{...week.days[0],entries:[{id:key}]}],tasks:{[key]:{id:key,pid:model.calendarPickers.inbox}}});
  const read=(cache,model)=>Object.keys(cache.range(first,model.week,checked+100,1,model).tasks);
  await history.revalidate(first,()=>reply(a,"A"),1,a);
  assert.deepEqual(read(observer,a),["A"]);
  await history.revalidate(first,()=>reply(b,"B"),1,b);
  assert.deepEqual(read(history,b),["B"]);assert.deepEqual(read(observer,b),["B"]);
  let finish;
  const late=history.revalidate(first,()=>new Promise(resolve=>{finish=resolve;}),1,a);
  await history.revalidate(first,()=>reply(b,"B2",checked+1000),1,b);
  finish(reply(a,"A2",checked+2000));await late;
  const reopened=new CalendarHistory("vault",folder);
  assert.deepEqual(read(history,b),["B2"]);assert.deepEqual(read(observer,a),["A2"]);assert.deepEqual(read(observer,b),["B2"]);assert.deepEqual(read(reopened,b),["B2"]);assert.deepEqual(read(reopened,a),["A2"]);
  assert.equal(fs.readdirSync(path.join(folder,first)).filter(name=>name.startsWith("account-")).length,2);
  assert.equal(reopened.read(first),undefined);
});

test("legacy archives use verified Inbox or project IDs, retain original bytes, and never adopt unknown or foreign days",t=>{
  const {folder,week,first,checked}=fixture(t);
  const create=(date,projects,tasks,account)=>{
    const row={schema:1,checked,account,projects,tasks,colors:Object.fromEntries(Object.keys(projects).map(id=>[id,"#fff"])),
      day:{date,entries:Object.keys(tasks).map(id=>({id})),zones:[],gaps:[]}};
    const bytes=JSON.stringify(row);fs.writeFileSync(path.join(folder,date+".json"),bytes);return bytes;
  };
  const shared="507f1f77bcf86cd799439011",foreign="507f1f77bcf86cd799439012";
  const original=create(first,{[shared]:"Shared",[foreign]:"Retired private list"},{a:{id:"a",pid:shared}});
  const explicit="2026-12-01",unknown="2026-12-02",mixed="2026-12-03",ambiguous="2026-12-04";
  create(explicit,{inbox10:"Inbox",[shared]:"Retired"},{task:{id:"task",pid:shared}});
  create(unknown,{},{});
  create(mixed,{[shared]:"Shared",[foreign]:"Retired private list"},{other:{id:"other",pid:foreign}});
  create(ambiguous,{[shared]:"Shared"},{task:{id:"task",pid:shared}});
  const view=(date,account,projects,store=new CalendarHistory("",folder))=>{
    const model={week:{...week,projects},calendarPickers:{inbox:account}};
    return store.range(date,model.week,checked+1,1,model);
  };
  const own=view(first,"inbox10",{[shared]:"Renamed"});
  assert.deepEqual(Object.keys(own.tasks),["a"]);assert.equal(own.week.projects[foreign],undefined);
  assert.equal(fs.readFileSync(path.join(folder,first+".json"),"utf8"),original);
  assert.deepEqual(Object.keys(view(first,"inbox10",{}).tasks),["a"]);
  assert.equal(view(first,"inbox20",{[shared]:"Shared"}).week.days[0].pending,true);
  assert.equal(view(explicit,"inbox20",{[shared]:"Shared"}).week.days[0].pending,true);
  assert.deepEqual(Object.keys(view(explicit,"inbox10",{}).tasks),["task"]);
  assert.equal(view(unknown,"inbox10",{[shared]:"Shared"}).week.days[0].pending,true);
  assert.equal(view(mixed,"inbox10",{[shared]:"Shared"}).week.days[0].pending,true);
  const store=new CalendarHistory("",folder);
  store.remember({...week,projects:{inbox20:"Inbox",[shared]:"Shared"},days:[{date:ambiguous,entries:[],gaps:[],zones:[]}]},{});
  assert.equal(view(ambiguous,"inbox10",{[shared]:"Shared"},store).week.days[0].pending,true);
});

test("an Inbox in an authenticated task identifies its full range and disjoint project-only replies cannot claim it",async t=>{
  const {folder,week,first,tasks}=fixture(t),history=new CalendarHistory("",folder);
  const model={week,calendarPickers:{inbox:"inbox10"}};
  const records={a:{...tasks.a,pid:"inbox10"}};
  history.remember(week,records);
  const known=history.range(first,week,Date.now(),2,model);
  assert.equal(known.week.days[1].pending,undefined);
  const switched={...model,calendarPickers:{inbox:"inbox20"}};
  assert.equal(history.range(first,week,Date.now(),2,switched).week.days[1].pending,true);
  await assert.rejects(history.revalidate(first,()=>({...week,projects:{other:"Other"},tasks:{a:{...tasks.a,pid:"other"}}}),1,model),/account/);
  assert.deepEqual(history.range(first,week,Date.now(),1,model).tasks,records);
});
