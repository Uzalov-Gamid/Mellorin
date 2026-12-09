// These fixtures express calendar days in UTC+3.
process.env.TZ = "Europe/Moscow";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {applyBulk} = require("../calendar-bulk");
const {CalendarOutbox} = require("../calendar-outbox");
const {calendarTaskForm} = require("../calendar-popover");

const noon = Date.parse("2026-11-25T12:00:00+03:00");
const iso = at => new Date(at).toISOString();
function row(id, extra = {}) {
  return {id, pid:"p", title:"Task " + id, start:iso(noon), end:iso(noon + 3600000), allDay:false,
    priority:0, status:0, version:"a", children:0, ...extra};
}
function item(record, offset = 0) {
  return {record, entry:{at:String(noon/1000 + offset * 86400), allDay:record.allDay}};
}
function series(id = "r") {
  return row(id, {repeatFlag:"RRULE:FREQ=DAILY", recurrence:{repeatFlag:"RRULE:FREQ=DAILY", timeZone:"Europe/Moscow"}});
}
function fixture(t, records) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "jery-bulk-regression-"));
  t.after(() => fs.rmSync(folder, {recursive:true, force:true}));
  const file = path.join(folder, "outbox.json"), queue = new CalendarOutbox({}, {path:file});
  const calendar = {tasks:Object.fromEntries(records.map(r => [r.id,r])), week:{projects:{p:"Personal", q:"College"}},
    plugin:{calendarTaskForm, calendarOutbox:queue},
    occurrenceForm(record, entry) {
      const form = calendarTaskForm(record, this.tasks);
      if (!form.series) return form;
      const at = Number(entry.at) * 1000;
      return {...form, start:iso(at), end:iso(at+3600000)};
    },
    enqueueEdit(op, req) { return queue.enqueue(op, {...req, baseTask:this.tasks[req.id]}); }
  };
  return {calendar, inspect:() => new CalendarOutbox({}, {path:file}).list()};
}

test("bulk moves use one durable update per task, preserve durations and all-day status", async t => {
  const timed = row("t"), day = row("d", {allDay:true, start:"2026-11-25T00:00:00+03:00", end:"2026-11-26T00:00:00+03:00"});
  const {calendar, inspect} = fixture(t, [timed,day]);
  const result = await applyBulk(calendar, [item(timed), item(timed), item(day)], {type:"date", value:"2026-12-04"});
  assert.deepEqual([result.applied,result.errors,result.remaining], [2,[],[]]);
  const [first, second] = inspect().map(e => e.req);
  assert.deepEqual([first.start, first.end], ["2026-12-04T09:00:00.000Z","2026-12-04T10:00:00.000Z"]);
  assert.deepEqual([second.start,second.end,second.allDay], ["2026-12-03T21:00:00.000Z","2026-12-04T21:00:00.000Z",true]);
  assert.equal(first.base.start,timed.start);
});

test("multiple dates of one series ask once at the earliest selected occurrence and preserve its baseline", async t => {
  const s = series(), r = row("n");
  const {calendar, inspect} = fixture(t, [s,r]);
  const selected = [item(s,2), item(r), item(s,1)];
  const result = await applyBulk(calendar, selected, {type:"list",value:"q"}, {chooseScope(record,entry,changes,count) {
    assert.deepEqual([record.id,entry.at,count,changes],[s.id,item(s,1).entry.at,2,{targetPid:"q"}]);
    return "future";
  }});
  assert.equal(result.applied,3);
  const entries = inspect();
  assert.deepEqual(entries.map(e => e.op),["series-edit","update"]);
  assert.equal(entries[0].req.base.recurrence.timeZone, "Europe/Moscow");
  assert.deepEqual(entries[0].req.changes, {targetPid:"q"});
  assert.equal(entries[0].req.at, item(s,1).entry.at);
});

test("cancelling a series prompt, conflicting scopes, and invalid tasks leave the whole group pending in the UI",async t=>{
  const a = row("a"), b = series();
  const {calendar,inspect} = fixture(t,[a,b]);
  const selected=[item(a),item(b),item(b,1)];
  const cancelled = await applyBulk(calendar, selected, {type:"priority",value:5},{chooseScope:()=>null});
  assert.equal(cancelled.cancelled,true);
  assert.equal(inspect().length,0);
  const restricted = await applyBulk(calendar,selected,{type:"priority",value:5},{chooseScope:()=>"one"});
  assert.match(restricted.errors[0],/one occurrence/);
  assert.equal(inspect().length,0);
  const invalid=await applyBulk(calendar,[item(a),item(row("gone"))],{type:"shift",minutes:15});
  assert.match(invalid.errors[0],/active/);
  assert.equal(inspect().length,0);
});

test("deletion confirms series and children; covered descendants are not deleted twice", async t => {
  const r = series(), parent = row("parent",{children:1}), child=row("child",{parent:"parent"});
  const {calendar,inspect} = fixture(t,[parent,child,r]);
  const selected = [item(child),item(parent),item(r),item(r,1)];
  const denied = await applyBulk(calendar,selected,{type:"delete"},{confirmDelete:()=>true});
  assert.match(denied.errors[0],/subtasks/);
  assert.equal(inspect().length,0);
  const allowed = await applyBulk(calendar,selected,{type:"delete"},{confirmDelete(targets){
    assert.equal(targets.length,3); assert(targets.find(t=>t.id==="r").series);
    assert.equal(targets.find(t=>t.id==="parent").children,1);
    return {includeChildren:true};
  }});
  assert.equal(allowed.applied,4);
  assert.deepEqual(inspect().map(e=>[e.req.confirmedId,e.req.includeChildren,e.req.series]),[["parent",true,false],["r",false,true]]);
});

test("a partial local storage failure retains the failed items so retry cannot repeat a shift",async t=>{
  const a=row("a"),b=row("b"),{calendar,inspect}=fixture(t,[a,b]);
  const write=calendar.enqueueEdit.bind(calendar);
  calendar.enqueueEdit=(op,req)=>{if(req.id==="b")throw Error("disk full");return write(op,req);};
  const result=await applyBulk(calendar,[item(a),item(b)],{type:"shift",minutes:30});
  assert.equal(result.applied,1);assert.equal(result.remaining[0].record.id,"b");
  calendar.enqueueEdit=write;
  await applyBulk(calendar,result.remaining,{type:"shift",minutes:30});
  assert.deepEqual(inspect().map(x=>x.req.start),[iso(noon+1800000),iso(noon+1800000)]);
});

test("copy preserves distinct selected occurrences and never writes to the outbox", async t=>{
  const a=row("a"),b=series(),{calendar,inspect}=fixture(t,[a,b]);let text;
  const r=await applyBulk(calendar,[item(a),item(b),item(b,1)],{type:"copy"},{copyText:s=>{text=s;}});
  assert.equal(text,"Task a\nTask r\nTask r");assert.equal(r.applied,3);assert.equal(inspect().length,0);
});

test("a refresh during confirmation cannot delete a newly edited task",async t=>{
  const a=row("a"),{calendar,inspect}=fixture(t,[a]);
  const res=await applyBulk(calendar,[item(a)],{type:"delete"},{confirmDelete:()=>{
    calendar.tasks.a={...a,version:"b",title:"Changed"};return true;
  }});
  assert.match(res.errors[0],/changed/);assert.equal(inspect().length,0);
});

test("an all-day task keeps both local midnights over a DST boundary",async t=>{
  const zone = "America/New_York";
  const a = row("a",{start:"2026-03-07T05:00:00Z",end:"2026-03-08T05:00:00Z",allDay:true,ticktickSnapshot:{timeZone:zone}});
  const timed = row("b",{start:"2026-03-07T16:00:00Z",end:"2026-03-07T16:30:00Z",ticktickSnapshot:{timeZone:zone}});
  const {calendar,inspect}=fixture(t,[a,timed]);
  await applyBulk(calendar,[item(a),item(timed)],{type:"shift",minutes:1440});
  const [day, event] = inspect().map(x=>x.req);
  assert.deepEqual([day.start,day.end],["2026-03-08T05:00:00.000Z","2026-03-09T04:00:00.000Z"]);
  assert.deepEqual([event.start,event.end],["2026-03-08T16:00:00.000Z","2026-03-08T16:30:00.000Z"]);
});

test("completed one-offs keep their history in offline edits, acknowledgements and retries",async t=>{
  const completedTime="2026-11-25T12:05:11Z";
  const done=row("done",{status:2,ticktickSnapshot:{completedTime}}),active=row("active");
  const {calendar,inspect}=fixture(t,[done,active]);
  const box=calendar.plugin.calendarOutbox;
  const res=await applyBulk(calendar,[item(done),item(active)],{type:"priority",value:5});
  assert.equal(res.applied,2);
  const [historical,ordinary]=inspect();
  assert.deepEqual(historical.req.history,{completedTime});
  assert.equal(ordinary.req.history,undefined);
  const week={...calendar.week,days:[{date:"2026-11-25",entries:[],gaps:[],zones:[]}]};
  const {projectCalendar,acknowledgedCalendarEntries}=require("../calendar-projection");
  const preview=projectCalendar(week,calendar.tasks,[historical]);
  assert.equal(preview.tasks.done.priority,5);
  assert.equal(preview.tasks.done.status,2);
  assert.equal(preview.week.days[0].entries[0].id,"done");
  const reopened={...done,status:0};
  assert.equal(projectCalendar(week,{done:reopened},[historical]).tasks.done.priority,0);
  assert.equal(projectCalendar(week,{active:{...active,status:2}},[ordinary]).tasks.active.priority,0);
  const sent={...historical,status:"sent",remoteVersion:"next"};
  assert.deepEqual(acknowledgedCalendarEntries(week,{done:{...reopened,priority:5,version:"next"}},[sent]),[]);
  assert.deepEqual(acknowledgedCalendarEntries(week,{done:{...done,priority:5,version:"next"}},[sent]),[sent.key]);

  let live={...calendarTaskForm(done),id:done.id,version:done.version,status:2,completedTime};
  box.remote=async()=>live;
  assert.deepEqual((await box.prepare(historical)).history,{completedTime});
  assert.equal((await box.prepare({...historical,req:{...historical.req,version:"older"}})).version,live.version);
  for (const mismatch of [{status:0},{completedTime:"other"},{series:true}]) {
    const previous=live;
    live={...live,...mismatch};
    await assert.rejects(()=>box.prepare(historical),/Task history changed/);
    live=previous;
  }
  live={...active,status:2,completedTime};
  assert.deepEqual((await box.prepare(ordinary)).history,{completedTime});
  calendar.tasks.done={...done,repeatFlag:"RRULE:FREQ=DAILY"};
  const refused=await applyBulk(calendar,[item(calendar.tasks.done)],{type:"delete"});
  assert.match(refused.errors[0],/recurrence history/);
  assert.equal(inspect().length,2);
});

test("consecutive completed-task edits use the prior receipt as the next version",async t=>{
  const completedTime="2026-11-25T12:05:00Z",done=row("done",{status:2,ticktickSnapshot:{completedTime}});
  const {calendar,inspect}=fixture(t,[done]);
  const box=calendar.plugin.calendarOutbox;
  await applyBulk(calendar,[item(done)],{type:"priority",value:5});
  calendar.tasks.done={...done,priority:5,version:undefined};
  const second=await applyBulk(calendar,[item(calendar.tasks.done)],{type:"list",value:"q"});
  assert.equal(second.applied,1);
  assert.equal(inspect()[1].historyAfter,inspect()[0].key);
  let live={...calendarTaskForm(done),id:"done",version:"a",status:2,completedTime};
  const wrote=[];
  box.remote=async(op,wire)=>{
    if (op==="inspect") return {...live};
    assert.equal(wire.version,live.version);
    assert.deepEqual(wire.history,{completedTime});
    wrote.push(op);
    live={...live,priority:wire.priority,pid:wire.targetPid||live.pid,version:"v"+wrote.length};
    return {id:"done",operation:op,pid:live.pid,remoteVersion:live.version};
  };
  box.start();t.after(()=>box.stop());await box.flush();
  assert.deepEqual(wrote,["update","update"]);
  assert.equal(inspect()[1].wire.version,"v1");
  await box.reconcileSnapshot({});
  assert.deepEqual(inspect(),[]);
});

test("legacy completed cards bind their missing completion time only to the same server version",async t=>{
  const done=row("archived",{status:2});
  const {calendar,inspect}=fixture(t,[done]);
  const box=calendar.plugin.calendarOutbox;
  const result=await applyBulk(calendar,[item(done)],{type:"shift",minutes:30});
  assert.equal(result.applied,1);
  const entry=inspect()[0];
  let live={...calendarTaskForm(done),id:done.id,status:2,completedTime:"2026-11-25T13:22:00Z"};
  box.remote=async()=>live;
  assert.deepEqual((await box.prepare(entry)).history,{completedTime:live.completedTime});
  live={...live,version:"newer"};
  await assert.rejects(()=>box.prepare(entry),/Task history changed/);
});

test("dragging a mixed group preserves offsets, all-day local boundaries and distinct durations",async t=>{
  const timed=row("a"),other=row("b",{start:iso(noon+1800000),end:iso(noon+2700000)});
  const day=row("d",{allDay:true,start:"2026-03-07T05:00:00Z",end:"2026-03-08T05:00:00Z",timeZone:"America/New_York"});
  const {calendar,inspect}=fixture(t,[timed,other,day]);
  const selection=[item(timed),item(other),item(day),item(timed)];
  const result=await applyBulk(calendar,selection,{type:"drag",minutes:2*1440+45,days:2,anchorAllDay:false});
  assert.equal(result.applied,3);
  const [a,b,d]=inspect().map(e=>e.req);
  assert.deepEqual([Date.parse(a.start)-noon,Date.parse(b.start)-Date.parse(a.start),
    Date.parse(b.end)-Date.parse(b.start)],[(2*1440+45)*60000,1800000,900000]);
  assert.deepEqual([d.start,d.end,d.allDay],["2026-03-09T04:00:00.000Z","2026-03-10T04:00:00.000Z",true]);
  const still=await applyBulk(calendar,[item(day)],{type:"drag",minutes:45,days:0,anchorAllDay:false});
  assert.equal(still.unchanged,1);assert.equal(inspect().length,3);
});

test("multi-date drag plans one selected-scope intent and can cancel before any writes",async t=>{
  const normal=row("a"),s=series(),{calendar,inspect}=fixture(t,[normal,s]);
  const items=[item(normal),item(s,3),item(s,1),item(s,1)];
  const action={type:"drag",minutes:15,days:0,anchorAllDay:false};
  const cancelled=await applyBulk(calendar,items,action,{chooseScope:()=>null});
  assert(cancelled.cancelled);assert.equal(inspect().length,0);
  const result=await applyBulk(calendar,items,action,{chooseScope:(_r,_e,_c,n)=>{assert.equal(n,2);return "selected";}});
  assert.equal(result.applied,3);
  const req=inspect()[1].req;
  assert.equal(req.scope,"selected");
  assert.deepEqual(result.dragged,[{id:normal.id,at:String(noon/1000+900)},
    ...req.occurrences.map(occ=>({id:"local-series-"+req.request+"-"+occ.at,at:String(Date.parse(occ.changes.start)/1000)}))]);
  assert.deepEqual(req.ats,[1,3].map(days=>String(noon/1000+days*86400)));
  assert.deepEqual(req.occurrences.map(x=>x.changes.start),[1,3].map(days=>iso(noon+days*86400000+900000)));
  assert(req.occurrences.every(x=>Date.parse(x.changes.end)-Date.parse(x.changes.start)===3600000));
});

test("drag persists the whole group in one journal update, including failure rollback and retry", async t=>{
  const a=row("a"),b=row("b"),{calendar,inspect}=fixture(t,[a,b]),box=calendar.plugin.calendarOutbox;
  let updates=0;
  box.onChange=()=>updates++;
  calendar.enqueueEdits=edits=>box.enqueueBatch(edits);
  const selected=[item(a),item(b)],action={type:"drag",days:0,minutes:30,anchorAllDay:false};
  const append=box.appendEdit.bind(box);
  box.appendEdit=(state,op,req)=>{
    if(req.id==="b")throw Error("Тестовый сбой второго блока.");
    return append(state,op,req);
  };
  const failure=await applyBulk(calendar,selected,action);
  assert.equal(failure.applied,0);assert.equal(failure.remaining.length,2);
  assert.equal(inspect().length,0);assert.equal(updates,0);
  box.appendEdit=append;
  const result=await applyBulk(calendar,failure.remaining,action);
  assert.equal(result.applied,2);assert.equal(inspect().length,2);assert.equal(updates,1);
});
