const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const {CalendarOutbox} = require("../calendar-outbox");
const projection = require("../calendar-projection");
const source = fs.readFileSync(require.resolve("../main.js"), "utf8");

function renderer() {
  const obsidian = Object.fromEntries(["Plugin", "ItemView", "MarkdownRenderChild", "Modal", "Notice"]
    .map(name => [name, class {}]));
  // The main document can receive zero animation frames while a separate window is in full screen.
  const background = {requestAnimationFrame: () => 1};
  const {Calendar, Plugin} = vm.runInNewContext(source + "\n({Calendar:WeekCalendar,Plugin:module.exports})", {
    module: {}, require: name => name === "obsidian" ? obsidian : require(name),
    queueMicrotask, window: background, requestAnimationFrame: background.requestAnimationFrame
  });
  const plugin=Object.create(Plugin.prototype);
  const changes=[];
  plugin.app={workspace:{trigger(name,kind){changes.push([name,kind]);}}};
  return {Calendar,plugin,changes};
}

test("a 15-minute move reaches a popout without a main-window frame or a remote response",async t=>{
  const {Calendar,plugin,changes}=renderer();
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"mellorin-popout-move-"));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const queue=new CalendarOutbox(plugin,{path:path.join(temp,"outbox.json"),onChange:kind=>plugin.notifyCalendarChange(kind)});
  plugin.calendarOutbox=queue;plugin.calendarProjection=projection;
  const hour=60*60*1000, date="2030-05-04", start=projection.wallTime(date,"20:00");
  const task={id:"test-event",pid:"test-list",title:"Example",status:0,version:"first",
    start:new Date(start).toISOString(),end:new Date(start+hour/4).toISOString(),allDay:false};
  const entry={id:task.id,at:String(start/1000),start:1200,end:1215,allDay:false};
  const week={updated:task.start,projects:{[task.pid]:"List"},days:[{date,entries:[entry],zones:[],gaps:[]}]};
  const calendar=Object.create(Calendar.prototype);
  calendar.plugin=plugin;calendar.withCalendarBlocks=week=>week;
  calendar.setWeek(week,{[task.id]:task});
  const trigger=plugin.app.workspace.trigger;
  plugin.app.workspace.trigger=(name,kind)=>{
    trigger(name,kind);
    if(name==="jery:calendar-local"&&kind==="data")calendar.setWeek(calendar.rawWeek,calendar.rawTasks);
  };
  await calendar.moveTask(task,{delta:120,minutes:15,allDay:false},entry);
  assert.deepEqual(changes,[["jery:calendar-local","data"]]);
  assert.equal(queue.list()[0].status,"pending");
  assert.equal(queue.list()[0].op,"move");
  assert.equal(calendar.tasks[task.id].status,0);
  assert.deepEqual(calendar.week.days[0].entries.map(row=>[row.start,row.end]),[[1320,1335]]);
});

test("data wins over status and cancelling a pending notification silences it",async()=>{
  const {plugin,changes}=renderer();
  for(const kind of ["status","data","data","status"])plugin.notifyCalendarChange(kind);
  await Promise.resolve();
  plugin.notifyCalendarChange("status");
  await Promise.resolve();
  assert.deepEqual(changes,[["jery:calendar-local","data"],["jery:calendar-local","status"]]);
  plugin.notifyCalendarChange("data");plugin.pendingCalendarChange=null;
  await Promise.resolve();
  assert.equal(changes.length,2);
});
