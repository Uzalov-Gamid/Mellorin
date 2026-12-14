const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),vm=require("node:vm");
const {CalendarOutbox}=require("../calendar-outbox");
const obsidian=Object.fromEntries(["Plugin","ItemView","MarkdownRenderChild","Modal"].map(name=>[name,class {}]));
const {Calendar,Plugin}=vm.runInNewContext(fs.readFileSync(require.resolve("../main.js"),"utf8")+
  "\n({Calendar:WeekCalendar,Plugin:module.exports})",{module:{},setTimeout,require:name=>name==="obsidian"?obsidian:require(name)});

test("manual and half-hour queues persist edits without sending on enqueue, restart or reconnect",async t=>{
  for(const mode of ["manual","half-hour"]){
    const root=fs.mkdtempSync(path.join(os.tmpdir(),"calendar-delivery-"));
    const sent=[];
    const options={path:path.join(root,"outbox.json"),sendImmediately:()=>false,remote:async(operation,req)=>{
      sent.push(operation);return {id:"remote",pid:req.pid,operation,remoteVersion:"v2"};
    }};
    const before=new CalendarOutbox({},options);
    before.start();before.enqueue("create",{id:"local-task",pid:"list",title:mode,start:"2030-01-03T10:00:00Z",end:"2030-01-03T11:00:00Z"});
    assert.equal(before.timer,null);before.stop();
    const box=new CalendarOutbox({},options);
    t.after(()=>{box.stop();fs.rmSync(root,{recursive:true,force:true});});
    box.start();box.online();
    await new Promise(resolve=>setTimeout(resolve,5));
    assert.deepEqual(sent,[]);assert.equal(box.timer,null);assert.equal(box.list()[0].status,"pending");
    const plugin=Object.assign(Object.create(Plugin.prototype),{calendarSyncMode:mode,
      autoRefreshEnabled:true,calendarOutbox:box,async refreshDashboard(){sent.push("snapshot");},
      async readModel(){return {tasks:{remote:{version:"v2"}},week:{days:[]}};}});
    const first=plugin.syncCalendar();
    assert.equal(plugin.syncCalendar(),first);
    await first;
    assert.deepEqual(sent.slice(0,2),["create","snapshot"]);assert.equal(box.timer,null);
  }
});

test("half-hour frequency is shared by the timer, focus and reconnect; manual sync works between intervals",async()=>{
  const calls=[];
  const plugin=Object.assign(Object.create(Plugin.prototype),{
    autoRefreshEnabled:true,calendarSyncMode:"manual",
    calendarOutbox:{async retry(){calls.push("send");},async reconcileSnapshot(){calls.push("verify");}},
    async refreshDashboard(origin){this.lastRefreshStarted=Date.now();calls.push(origin);},
    async readModel(){return {tasks:{},week:{days:[{date:"2030-01-03"}]}};}
  });
  assert.equal(plugin.refreshAutomatically(),undefined);
  plugin.calendarSyncMode="half-hour";
  plugin.lastRefreshStarted=Date.now()-29*60000;
  assert.equal(plugin.refreshAutomatically(),undefined);assert.deepEqual(calls,[]);
  plugin.lastRefreshStarted-=60001;
  const first=plugin.refreshAutomatically();
  plugin.refreshAutomatically();await first;await plugin.refreshAutomatically();
  assert.deepEqual(calls,["send","auto","verify"]);
  await plugin.syncCalendar();
  assert.deepEqual(calls.slice(3),["send","manual","verify"]);
});

test("manual and half-hour sync refresh visible history before reporting delivery or reconciliation failures",async()=>{
  for(const mode of ["manual","half-hour"])for(const fail of ["retry","verify"]){
    const calls=[],origin=mode==="manual"?"manual":"auto";
    const view={panel:{offsetWidth:800},week:{days:[{date:"2030-01-07"}]},
      async fromSnapshot(){calls.push("repaint");},
      async loadRange(...args){calls.push(args);}};
    const plugin=Object.assign(Object.create(Plugin.prototype),{
      autoRefreshEnabled:true,calendarSyncMode:mode,calendarViews:new Set([view]),
      calendarOutbox:{
        async retry(){if(fail==="retry")throw Error("Unable to save queue");},
        async reconcileSnapshot(){calls.push("verify");if(fail==="verify")throw Error("Unable to verify");}
      },
      async readModel(){return {tasks:{},week:{days:[{date:"2030-01-10"}]}};},
      async refreshDashboard(source){calls.push(source);}
    });
    await assert.rejects(plugin.syncCalendar(origin),fail==="retry"?/Unable to save queue/:/Unable to verify/);
    assert.deepEqual(calls,[origin,"verify","repaint",["2030-01-07",true,true]]);
    assert.equal(plugin.syncingCalendar,null);
  }
});

test("switching to manual during an automatic preflight keeps the move queued",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"calendar-mode-change-"));
  const task={id:"saved",pid:"list",version:"v1",title:"Meeting",body:"",status:0,priority:0,
    start:"2030-01-03T10:00:00Z",end:"2030-01-03T10:15:00Z",allDay:false,repeatFlag:""};
  const writes=[];let immediate=true,inspected,release;
  const inspecting=new Promise(done=>{inspected=done;});
  const gate=new Promise(done=>{release=done;});
  const box=new CalendarOutbox({},{path:path.join(root,"outbox.json"),sendImmediately:()=>immediate,remote:async(op,req)=>{
    if(op==="inspect"){inspected();await gate;return {...task};}
    writes.push(op);return {id:req.id,pid:req.pid,operation:op,remoteVersion:"v2"};
  }});
  t.after(()=>{box.stop();fs.rmSync(root,{recursive:true,force:true});});
  box.enqueue("move",{...task,baseTask:task,delta:15,rule:""});box.start();
  const pending=box.flush(box.sendImmediately);await inspecting;
  immediate=false;box.schedule(0);release();await pending;
  assert.deepEqual(writes,[]);assert.equal(box.list()[0].status,"pending");assert.equal(box.timer,null);
  await box.retry(undefined,false);
  assert.deepEqual(writes,["move"]);
});

test("an edit queued during a manual batch waits for another Sync now",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"calendar-manual-batch-"));
  const writes=[];let sending,release;
  const started=new Promise(done=>{sending=done;});
  const gate=new Promise(done=>{release=done;});
  const box=new CalendarOutbox({},{path:path.join(root,"outbox.json"),sendImmediately:()=>false,remote:async(op,req)=>{
    writes.push(req.title);sending();await gate;
    return {id:"remote-"+req.title,pid:req.pid,operation:op,remoteVersion:"v2"};
  }});
  t.after(()=>{box.stop();fs.rmSync(root,{recursive:true,force:true});});
  function add(title){
    box.enqueue("create",{id:"local-"+title,pid:"list",title,start:"2030-01-03T10:00:00Z",end:"2030-01-03T10:15:00Z"});
  }
  box.start();add("first");
  const batch=box.retry(undefined,false);await started;
  add("second");release();await batch;
  assert.deepEqual(writes,["first"]);assert.equal(box.list()[1].status,"pending");
  await box.retry(undefined,false);assert.deepEqual(writes,["first","second"]);
});

test("Week uses local history between syncs and refreshes the visible Monday on Sync now",async()=>{
  const operations=[],monday="2030-01-07",model={tasks:{},week:{days:[{date:"2030-01-10"}]}};
  const week={days:[{date:monday,pending:true}]};
  const history={snapshot:()=>model,range:()=>({fresh:false,week,tasks:{}}),
    async loadPreview(_model,_days,read){await read(monday,1);return false;},
    async revalidate(_date,read){await read();return {...week,tasks:{}};}};
  const plugin=Object.assign(Object.create(Plugin.prototype),{calendarSyncMode:"manual",autoRefreshEnabled:true,
    calendarHistory:history,async command(args){operations.push(args[0]);},
    calendarOutbox:{retry:async()=>{},reconcileSnapshot:async()=>{}},readModel:async()=>model,refreshDashboard:async()=>{}});
  const view=Object.assign(Object.create(Calendar.prototype),{plugin,localModel:model,version:0,
    rangeDayCount:()=>7,setWeek(w){this.week=w;},refreshGrid(){},fromSnapshot:async()=>{},panel:{offsetWidth:800}});
  plugin.calendarViews=new Set([view]);
  await view.loadRange(monday);await view.loadRange(monday,true);
  assert.deepEqual(operations,["history-preview","history-preview"]);
  await plugin.syncCalendar();
  assert.deepEqual(operations.slice(2),["history-preview","week"]);
});
