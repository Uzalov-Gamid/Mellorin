const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {CalendarOutbox}=require("../calendar-outbox");
const {projectCalendar,acknowledgedCalendarEntries}=require("../calendar-projection");
const {controller}=require("../calendar-board");

const pid="project",projectId=pid;
const record={id:"stable",pid,status:0,title:"Test",body:"Body",priority:0,version:"v1",start:null,end:null,allDay:false,columnId:"a"};
const week={projects:{[pid]:"Project"},colors:{},days:[],updated:"2030-01-03T10:00:00Z"};
function fixture(t,remote){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"mellorin-board-sync-")),file=path.join(temp,"outbox.json");
  const open=()=>new CalendarOutbox({},{path:file,remote});
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));return {open};
}
test("a section created and renamed offline accepts both a drag and quick input after restart",async t=>{
  const log=[];let newTaskSection;
  const {open}=fixture(t,async(op,wire)=>{
    log.push([op,wire.action,wire.request]);
    if(op==="board"){
      if(wire.action==="createSection")return {id:"remote-section",name:wire.name};
      assert.equal(wire.columnId,"remote-section");
      if(wire.action==="moveCard"){
        assert.equal(wire.taskId,"stable");
        return {id:wire.taskId,columnId:wire.columnId,sortOrder:wire.sortOrder};
      }
      return {id:wire.columnId,name:wire.name};
    }
    assert.equal(op,"create");newTaskSection=wire.columnId;return {id:"new-task",pid,operation:op};
  });
  const dir={sections:{[pid]:{a:"Original"}}};
  const offline=open();
  const [{id:section}]=offline.enqueueBoard([{action:"createSection",projectId,name:"Temporary"}]);
  assert.match(section,/^local-section-/);
  offline.enqueueBoard([{action:"renameSection",projectId,columnId:section,name:"Work"},
    {action:"moveCard",projectId,columnId:section,taskId:"stable",sortOrder:100,baseTask:record}]);
  offline.enqueue("create",{pid,columnId:section,title:"Quick",body:"",priority:0,start:null,end:null,allDay:false});
  assert.equal(offline.boardDirectory(dir).sections[pid][section],"Work");
  const initial=projectCalendar(week,{stable:record},offline.previewEntries(week.updated));
  assert.equal(initial.tasks.stable.columnId,section);assert.equal(initial.tasks.stable.ticktickSnapshot.sortOrder,100);
  assert.equal(Object.keys(initial.tasks).length,2);
  assert.equal(log.length,0);
  const reopened=open();reopened.start();t.after(()=>reopened.stop());await reopened.flush();
  assert.equal(newTaskSection,"remote-section");
  assert.deepEqual(log.map(([op,action])=>action||op),["createSection","renameSection","moveCard","create"]);
  assert.ok(reopened.list().every(e=>e.status==="sent"));
  assert.deepEqual(reopened.boardDirectory(dir).sections[pid],{a:"Original","remote-section":"Work"});
  const sent=projectCalendar(week,{stable:record},reopened.previewEntries(week.updated));
  assert.equal(sent.tasks.stable.columnId,"remote-section");
  await reopened.reconcileSnapshot({},new Date(0).toISOString(),dir);
  assert.equal(reopened.list().filter(e=>e.op==="board").length,3);
  const latest={...record,columnId:"a",sortOrder:400,version:"phone-version"};
  await reopened.reconcileSnapshot({stable:latest},new Date(Date.now()+1).toISOString(),{sections:{[pid]:{"remote-section":"Mobile",a:"Original"}}});
  assert.equal(reopened.list().filter(e=>e.op==="board").length,0);
  assert.equal(projectCalendar(week,{stable:latest},reopened.previewEntries()).tasks.stable.columnId,"a");
});

test("board drags serialize with task creation and text edits and honor both rank and section when acknowledging",async t=>{
  let section="a",sortOrder=0;const ops=[];
  const {open}=fixture(t,async(op,wire)=>{
    if(op==="inspect")return {...record,id:"new",columnId:section,sortOrder,version:"v2"};
    ops.push(op);
    if(op==="board"){
      assert.equal(wire.taskId,"new");section=wire.columnId;sortOrder=wire.sortOrder;
      return {id:"new",columnId:section,sortOrder};
    }
    if(op==="update")assert.equal(wire.id,"new");
    return {id:"new",pid,operation:op};
  });
  const queue=open(),pending=queue.enqueue("create",{...record,id:undefined});
  queue.enqueueBoard([{action:"moveCard",projectId,columnId:"b",taskId:pending.id,sortOrder:15}]);
  queue.enqueue("update",{...record,id:pending.id,title:"Edited",base:record,baseTask:record});
  queue.start();t.after(()=>queue.stop());await queue.flush();
  assert.deepEqual(ops,["create","board","update"]);
  const board=queue.list().filter(e=>e.op==="board");
  assert.deepEqual(acknowledgedCalendarEntries(week,{new:{...record,columnId:"b",sortOrder:0}},board),[]);
  assert.deepEqual(acknowledgedCalendarEntries(week,{new:{...record,columnId:"b",sortOrder:15}},board),[board[0].key]);
});

test("a dense drop enters one durable batch and shifts only one neighbouring rank",async()=>{
  const moving={...record,id:"moving",columnId:"a",sortOrder:9};
  const before={...record,id:"before",columnId:"b",sortOrder:19},after={...before,id:"after",sortOrder:20};
  const columns=[{key:"a",roots:[{record:moving}]},{key:"b",roots:[{record:before},{record:after}]}];
  const storage=new Map(),app={loadLocalStorage:key=>storage.get(key),saveLocalStorage:(key,v)=>storage.set(key,v),workspace:{trigger(){}}};
  const batches=[];
  await controller(app,pid,columns,undefined,true,reqs=>batches.push(reqs)).moveCard(moving,"a","b","before",true);
  assert.equal(batches.length,1);assert.equal(batches[0].length,2);
  const ranks=new Map([[before.id,19],[after.id,20]]);
  for(const req of batches[0]){assert.equal(req.columnId,"b");ranks.set(req.taskId,req.sortOrder);}
  assert.deepEqual([...ranks.keys()].sort((a,b)=>ranks.get(a)-ranks.get(b)),["before","moving","after"]);
});
