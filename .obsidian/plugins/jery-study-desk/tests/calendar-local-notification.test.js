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
  obsidian.setIcon=(element,name)=>{element.icon=name;};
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

test("a conflict marks the task title and keeps its accessible explanation outside the free-time preview",()=>{
  const {Calendar}=renderer(),calendar=Object.create(Calendar.prototype);
  const record={id:"class",pid:"college",status:0,title:"Practical Training",project:"College"};
  calendar.week={colors:{}};calendar.tasks={class:record};calendar.selectableEntries=new WeakMap();
  function element({cls,attr={}}={}){
    return {cls,attr,children:[],dataset:{},
      createEl(_tag,opts){const el=element(opts);this.children.push(el);return el;},
      createSpan(opts){return this.createEl("span",opts);},
      append(text){this.children.push(text);},
      hasClass(name){return this.cls===name;},
      setAttribute(key,value){this.attr[key]=value;}
    };
  }
  function draw(localStatus){
    return calendar.eventButton(element(),{id:"class",start:940,end:1030,at:"1800000000",localStatus});
  }
  const task=draw("conflict"),title=task.children[0];
  assert.equal(task.cls,"wc-event");
  assert.equal(task.dataset.sync,"conflict");
  assert.match(task.attr["aria-description"],/Needs review/);
  assert.equal(title.cls,"wc-title");
  assert.equal(title.children[0].icon,"triangle-alert");
  assert.equal(title.children[0].attr["aria-hidden"],"true");
  assert.equal(title.children[1],record.title);
  assert.deepEqual(draw("pending").children[0].children,[record.title]);
  assert.deepEqual(draw().children[0].children,[record.title]);
});

test("the unchanged time slot repaints when the record enters or leaves sync conflict",()=>{
  const {Calendar}=renderer(),calendar=Object.create(Calendar.prototype);
  const record={id:"class",pid:"college",status:0,title:"Practical Training"};
  const column={date:"2026-12-08",entries:[{id:"class",at:"1800000000",start:940,end:1030}],zones:[],gaps:[]};
  const paints=[];
  const parts={meta:{textContent:""},count:{textContent:"0"},lane:{empty(){}},list:{empty(){}}};
  Object.assign(calendar,{week:{colors:{}},tasks:{class:record},drawTimed:()=>paints.push(record.localStatus),paintPrayerMarks(){},paintCountdownColumn(){}});
  const draw=()=>calendar.paintColumn(parts,column,"2026-12-09");
  draw();record.localStatus="conflict";draw();draw();delete record.localStatus;draw();
  assert.deepEqual(paints,[undefined,"conflict",undefined]);
});

test("complete, rename and drag before sync use the same completed occurrence across a restart",async t=>{
  const {Calendar,plugin}=renderer(),calendar=Object.create(Calendar.prototype);
  const {calendarTaskForm}=require("../calendar-popover");
  const {completeTask}=require("../calendar-bulk-extra");
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"mellorin-completed-drag-"));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const file=path.join(temp,"outbox.json");
  plugin.calendarOutbox=new CalendarOutbox(plugin,{path:file});
  Object.assign(plugin,{calendarTaskForm,calendarProjection:projection});
  calendar.plugin=plugin;calendar.withCalendarBlocks=week=>week;
  const start="2030-05-04T10:00:00Z",end="2030-05-04T10:30:00Z",completedTime="2030-05-04T10:31:09Z";
  const task={id:"t",pid:"p",title:"Example",status:0,version:"open",start,end,allDay:false,ticktickSnapshot:{completedTime:null}};
  const entry={id:"t",at:String(Date.parse(start)/1000),start:600,end:630,allDay:false};
  const week={updated:start,projects:{p:"Example"},days:[{date:"2030-05-04",entries:[entry],zones:[],gaps:[]}]};
  const refresh=()=>calendar.setWeek(week,{t:task});
  refresh();completeTask(calendar,task,entry);refresh();
  const done=calendar.tasks.t, form=calendar.occurrenceForm(done,entry);
  assert.equal(done.status,2);
  assert.deepEqual(form.history,{});
  await calendar.saveCalendarForm("update",{id:"t",pid:"p",title:"Revised",base:form.base,
    start,end,allDay:false},done,entry,form);
  refresh();
  await calendar.moveTask(calendar.tasks.t,{delta:60,minutes:30,allDay:false},entry);
  const entries=plugin.calendarOutbox.list();
  assert.equal(entries.length,3);
  assert.equal(entries[1].historyAfter,entries[0].key);
  assert.equal(entries[2].historyAfter,entries[1].key);
  let live={...task},writes=[];
  const queue=new CalendarOutbox(plugin,{path:file,remote:async(op,wire)=>{
    if(op==="inspect")return {...live};
    writes.push(op);
    if(op==="metadata")Object.assign(live,{completedTime,status:2,version:"done"});
    else{
      assert.equal(wire.version,live.version);
      assert.deepEqual(wire.history,{completedTime});
      Object.assign(live,{title:wire.title,start:wire.start,end:wire.end,version:"v"+writes.length});
    }
    return {id:"t",pid:"p",operation:op,remoteVersion:live.version,completedTime};
  }});
  queue.start();t.after(()=>queue.stop());await queue.flush();
  assert.deepEqual(writes,["metadata","update","update"]);
  assert.deepEqual([live.title,live.status,live.start,live.end,live.completedTime],
    ["Revised",2,"2030-05-04T11:00:00.000Z","2030-05-04T11:30:00.000Z",completedTime]);
});

test("only an unsent legacy edit made against the completed revision can be recovered",async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"mellorin-retry-completed-"));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const file=path.join(temp,"queue.json"),queue=new CalendarOutbox({},{path:file});
  const record={id:"t",pid:"p",title:"Task",version:"v",status:2,ticktickSnapshot:{completedTime:"stamp"}};
  queue.enqueue("update",{id:"t",pid:"p",base:{title:"Task"},baseTask:record,version:"v",title:"Updated"});
  queue.change(state=>{Object.assign(state.entries[0],{status:"conflict",error:"The task was closed or deleted in TickTick."});return true;});
  const [entry]=queue.list();
  assert.equal(queue.canRetryCompletedEdit(entry),true);
  assert.equal(queue.canRetryCompletedEdit({...entry,wire:{}}),false);
  assert.equal(queue.canRetryCompletedEdit({...entry,req:{...entry.req,baseTask:{...record,status:0}}}),false);
  const restarted=new CalendarOutbox({},{path:file,remote:async(op,wire)=>{
    if(op==="inspect")return {...record,completedTime:"stamp"};
    assert.deepEqual(wire.history,{completedTime:"stamp"});
    return {id:"t",pid:"p",operation:op};
  }});
  restarted.start();t.after(()=>restarted.stop());await restarted.flush();
  assert.equal(restarted.list()[0].status,"sent");
});

test("a later phone completion or deletion clears a sent active-task overlay outside the index",async t=>{
  for(const remoteState of [{status:2},{status:-1},{deleted:true},{status:0}]){
    const folder=fs.mkdtempSync(path.join(os.tmpdir(),"mellorin-reconcile-receipt-"));
    t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
    const box=new CalendarOutbox({},{path:path.join(folder,"queue.json"),remote:async(op,req)=>{
      assert.equal(op,"inspect");
      assert.equal(req.verifyDeleted,true);
      return {id:"t",pid:"p",version:"from-phone",...remoteState};
    }});
    box.change(state=>{
      state.entries=[{key:"one",op:"update",status:"sent",remoteId:"t",remoteVersion:"sent-v",
        req:{id:"t",pid:"p",title:"Saved on Mac"}}];return true;
    });
    box.enabled=true;t.after(()=>box.stop());
    await box.reconcileSnapshot({});
    assert.equal(box.list().length,remoteState.status===0?1:0);
  }
});

test("Finish lesson persists a local completion offline, shows it on the calendar and syncs once after restart",async t=>{
  const {plugin}=renderer(),folder=fs.mkdtempSync(path.join(os.tmpdir(),"mellorin-lesson-offline-"));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const file=path.join(folder,"outbox.json"),request=require("node:crypto").randomUUID();
  const start="2030-05-04T10:00:00Z",end="2030-05-04T10:30:00Z",at=Date.parse(start)/1000;
  const task={id:"lesson",pid:"english",title:"Read with tutor",start,end,allDay:false,status:0,version:"open"};
  const model={week:{updated:start,projects:{english:"English"},days:[{date:"2030-05-04",entries:[{id:task.id,at:String(at),start:600,end:630,allDay:false}],zones:[],gaps:[]}]},tasks:{lesson:task}};
  Object.assign(plugin,{calendarOutbox:new CalendarOutbox(plugin,{path:file}),calendarProjection:projection,
    calendarBulkExtra:require("../calendar-bulk-extra"),calendarReceipts:folder,readModel:async()=>model,
    command(){throw Error("Finishing a lesson must not run a remote command");}});
  const legacy={id:task.id,pid:task.pid,start:task.start,title:task.title};
  assert.match(await plugin.finishLessonTask(legacy,request),/completed in the calendar/);
  const local=projection.projectCalendar(model.week,model.tasks,plugin.calendarOutbox.list());
  assert.equal(local.tasks.lesson.status,2);
  assert.equal(plugin.calendarOutbox.list()[0].status,"pending");
  const sends=[];
  const queue=new CalendarOutbox(plugin,{path:file,remote:async(op,wire)=>{
    sends.push(wire);return {operation:op,id:wire.id,pid:wire.pid,remoteVersion:"completed",completedTime:end};
  }});
  plugin.calendarOutbox=queue;
  await plugin.finishLessonTask(legacy,request);
  assert.equal(queue.list().length,1);
  queue.start();t.after(()=>queue.stop());await queue.flush();
  assert.equal(sends.length,1);
  assert.equal(sends[0].request,request);assert.equal(sends[0].confirmedId,task.id);
  assert.deepEqual(sends[0].action,{type:"complete",at});
  queue.acknowledge([request]);
  fs.writeFileSync(path.join(folder,"metadata-"+request+".json"),JSON.stringify({result:{id:task.id},completedOccurrence:at}));
  assert.match(await plugin.finishLessonTask(legacy,request),/already synced/);
  assert.equal(queue.list().length,0);
});

test("a lesson completes only its selected repeat and recognizes a receipt from an older client",async t=>{
  const {plugin}=renderer(),folder=fs.mkdtempSync(path.join(os.tmpdir(),"mellorin-lesson-repeat-"));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const request=require("node:crypto").randomUUID(),file=path.join(folder,"queue.json");
  const start="2030-05-04T10:00:00Z",at=Date.parse(start)/1000,repeatFlag="RRULE:FREQ=DAILY";
  const record={id:"words",pid:"english",title:"Learn words",status:0,version:"one",start,end:start,repeatFlag};
  const day=(date,time)=>({date,entries:[{id:"words",at:String(time),start:600,end:600,allDay:false}],zones:[],gaps:[]});
  const model={week:{updated:start,projects:{english:"English"},days:[day("2030-05-04",at),day("2030-05-05",at+86400)]},tasks:{words:record}};
  const queue=new CalendarOutbox(plugin,{path:file});
  Object.assign(plugin,{calendarOutbox:queue,calendarProjection:projection,calendarBulkExtra:require("../calendar-bulk-extra"),calendarReceipts:folder,readModel:async()=>model});
  const binding={id:record.id,pid:record.pid,title:record.title,start,repeatFlag};
  const fromOldClient=require("node:crypto").randomUUID();
  fs.writeFileSync(path.join(folder,"lesson-"+fromOldClient+".json"),JSON.stringify({message:"Task completed in TickTick."}));
  assert.equal(await plugin.finishLessonTask(binding,fromOldClient),"Task completed in TickTick.");
  assert.equal(queue.list().length,0);
  assert.match(await plugin.finishLessonTask({...binding,start:"2030-05-03T10:00:00Z"},request),/occurrence changed/);
  assert.equal(queue.list().length,0);
  await plugin.finishLessonTask(binding,request);
  const rendered=projection.projectCalendar(model.week,model.tasks,queue.list());
  assert.equal(rendered.tasks.words.status,0);
  assert.equal(rendered.week.days[0].entries[0].completed,true);
  assert.equal(!!rendered.week.days[1].entries[0].completed,false);
});

test("an off-minute or second-week drop sends the exact absolute interval to the task editor",async()=>{
  const {Calendar,plugin}=renderer();
  plugin.calendarTaskForm=require("../calendar-popover").calendarTaskForm;
  const calendar=Object.create(Calendar.prototype);
  calendar.plugin=plugin;
  for(const [delta, start] of [[15.5,"2030-05-04T10:14:30Z"], [8*1440,"2030-05-04T10:15:00Z"]]){
    const at=Date.parse(start), next=at+delta*60_000;
    const task={id:"sample",pid:"list",version:"first",title:"Sample",status:0,
      allDay:false,start,end:new Date(at+15*60_000).toISOString()};
    calendar.tasks={sample:task};
    let saved;
    calendar.saveCalendarForm=async(op,req)=>{saved={op,req};};
    await calendar.moveTask(task,{delta,minutes:15,allDay:false},{id:task.id,at:String(at/1000),allDay:false});
    assert.equal(saved.op,"update");
    assert.equal(Date.parse(saved.req.start),next);
    assert.equal(Date.parse(saved.req.end),next+15*60_000);
  }
});
