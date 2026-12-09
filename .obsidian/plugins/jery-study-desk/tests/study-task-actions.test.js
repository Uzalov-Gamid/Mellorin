const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const vm=require("node:vm");
const projection=require("../calendar-projection");
const {CalendarOutbox}=require("../calendar-outbox");
const {calendarTaskForm}=require("../calendar-popover");
const {timeZone}=require("../vault-settings");

function fixture(t) {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"mellorin-study-actions-"));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const queue=new CalendarOutbox({},{path:path.join(temp,"outbox.json"),remote:()=>assert.fail("Unexpected TickTick call")});
  const obsidian=Object.fromEntries(["Plugin","ItemView","MarkdownRenderChild","Modal","Notice"].map(key=>[key,class {}]));
  const source=fs.readFileSync(require.resolve("../main.js"),"utf8");
  const Desk=vm.runInNewContext(source+'\nzone=fixtureZone;calendarDate=new Intl.DateTimeFormat("sv-SE",{timeZone:zone});gridTime=projection.wallTime;Desk;',
    {module:{},require:id=>id==="obsidian"?obsidian:require(id),fixtureZone:timeZone,projection});
  const desk=Object.create(Desk.prototype);
  const start=Date.now()+86400000;
  const date=new Intl.DateTimeFormat("sv-SE",{timeZone}).format(new Date(start));
  const iso=clock=>new Date(projection.wallTime(date,clock)).toISOString();
  const task=(id,from,to)=>({id,pid:"p",title:"Task "+id,status:0,version:"v1",priority:0,body:"",allDay:false,
    start:from&&iso(from),end:to&&iso(to),reminders:["TRIGGER:-PT15M"]});
  const tasks={a:task("a","10:00","10:45"),b:task("b",null,null),exam:task("exam","14:00","15:00")};
  const first={id:"a",at:String(Date.parse(tasks.a.start)/1000),start:600,end:645,allDay:false};
  const exam={id:"exam",at:String(Date.parse(tasks.exam.start)/1000),start:840,end:900,allDay:false};
  desk.plugin={calendarProjection:projection,calendarOutbox:queue,calendarTaskForm};
  desk.data={tasks,week:{updated:new Date().toISOString(),projects:{p:"Example"},days:[{date,entries:[first,exam],zones:[],gaps:[]}]}};
  return {desk,queue,iso};
}

test("study steps book against the projected local calendar while TickTick is offline",t=>{
  const {desk,queue,iso}=fixture(t),step=id=>({key:"step-"+id,step:1,tick:{id}});
  desk.saveStudyTask(step("a"),{start:iso("12:00"),end:iso("12:45")});
  const scheduled=desk.studyCalendar().tasks.a;
  assert.equal(scheduled.start,iso("12:00"));
  assert.equal(scheduled.end,iso("12:45"));
  assert.deepEqual(scheduled.reminders,["TRIGGER:-PT15M","TRIGGER:PT0S"]);
  assert.throws(()=>desk.saveStudyTask(step("b"),{start:iso("12:15"),end:iso("12:45")}),/slot changed/);
  desk.saveStudyTask(step("b"),{start:iso("10:00"),end:iso("10:45")});
  assert.equal(desk.studyCalendar().tasks.b.start,iso("10:00"));
  assert.deepEqual(queue.list().map(e=>[e.req.id,e.op,e.status]),[["a","update","pending"],["b","update","pending"]]);
});

test("a study assessment reminder is durable and preserves the other reminders",t=>{
  const {desk,queue}=fixture(t),assessment={key:"assessment",kind:"Сдача",tick:{id:"exam"}};
  desk.saveStudyTask(assessment);
  desk.saveStudyTask(assessment);
  const receipt=queue.list()[0];
  assert.equal(queue.list().length,1);
  assert.deepEqual(receipt.req.reminders,["TRIGGER:-PT15M","TRIGGER:PT0S"]);
  assert.deepEqual(desk.studyCalendar().tasks.exam.reminders,receipt.req.reminders);
  assert.equal(receipt.req.start,desk.data.tasks.exam.start);
  assert.equal(receipt.status,"pending");
});
