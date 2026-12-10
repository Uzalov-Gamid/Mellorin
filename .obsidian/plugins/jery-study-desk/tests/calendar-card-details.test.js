const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"), os=require("node:os"), path=require("node:path");
const {CalendarOutbox}=require("../calendar-outbox");
const {projectCalendar,acknowledgedCalendarEntries}=require("../calendar-projection");
const {initialDetails,writeDetails}=require("../calendar-details");
const week={projects:{p:"Example"},days:[{date:"2026-12-09",entries:[],zones:[],gaps:[]}]};
const base={pid:"p",id:"id",title:"Test",body:"Body",priority:0,allDay:false,start:null,end:null};
function queue(t,remote){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mellorin-card-"));
  const box=new CalendarOutbox({},{path:path.join(dir,"queue"),remote});
  t.after(()=>{box.stop();fs.rmSync(dir,{recursive:true,force:true});});return box;
}
test("a detailed draft is immediately editable and reconciles stable checklist IDs",async t=>{
  const item={id:"stable",title:"One",status:1,external:{value:3}};
  const details={tags:["alpha"],columnId:"section",checklist:[item]};
  const box=queue(t,async(op,wire)=>{
    assert.deepEqual(wire.checklist,[item]);return {id:"real",pid:"p",operation:op};
  });
  const result=box.enqueue("create",{...base,...details});
  const local=projectCalendar(week,{},box.list()).tasks[result.id];
  assert.deepEqual(local.items,[{title:"One",done:true}]);assert.equal(local.kind,"CHECKLIST");
  const draft=initialDetails(local);draft.checklist[0].title="Two";assert.equal(local.checklist[0].title,"One");
  const change={};writeDetails(change,draft,local,false);
  assert.deepEqual(change,{checklist:[{...item,title:"Two"}]});
  box.start();await box.flush();
  const remote={...base,id:"real",ticktickSnapshot:{tags:["alpha"],columnId:"section",items:[item]}};
  assert.deepEqual(acknowledgedCalendarEntries(week,{real:remote},box.list()),[box.list()[0].key]);
  assert.deepEqual(acknowledgedCalendarEntries(week,{real:{...remote,columnId:"wrong"}},box.list()),[]);
});
test("conflicting mobile changes to checklist metadata are preserved, unrelated mobile fields survive save",async t=>{
  let writes=0, last;
  const item={id:"a",title:"Original",status:0,external:"old"};
  const detailBase={...base,tags:[],columnId:"",checklist:[item]};
  const box=queue(t,async(op,req)=>{
    if(op==="inspect")return {...detailBase,checklist:[{...item,external:"phone"}],body:"Phone",status:0,version:"v2"};
    writes++;last=req;return {id:base.id,pid:"p",operation:op};
  });
  box.enqueue("update",{...base,checklist:[{...item,title:"Mac"}],base:detailBase});box.start();await box.flush();
  assert.equal(writes,1);assert.equal(box.list()[0].status,"sent");
  assert.deepEqual(last.checklist,[{...item,title:"Mac",external:"phone"}]);
  box.enqueue("update",{...base,tags:["new"],base:detailBase});await box.flush();
  assert.equal(writes,2);assert.equal(last.body,"Phone");assert(!("checklist" in last));assert.deepEqual(last.detailsBefore,{tags:[]});
});
test("local templates persist across openings and create independent checklist items in the chosen slot",t=>{
  const {CalendarTemplates,applyTemplate}=require("../calendar-templates");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mellorin-templates-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store=new CalendarTemplates("sample",dir);
  const original={title:"A",body:"Body",priority:3,tags:["tag"],checklist:[{id:"old",status:1,title:"Step"}]};
  const template=store.save("Example",original,false);
  const reopened=new CalendarTemplates("sample",dir);
  assert.deepEqual(reopened.list(),[template]);
  const first={pid:"new list",columnId:"new section",from:"2026-12-10",fromTime:"09:45"};
  const second={};
  assert.equal(applyTemplate(first,template),false);applyTemplate(second,template);
  assert.equal(first.columnId,"new section");assert.equal(first.fromTime,"09:45");assert.equal(first.pid,"new list");
  assert.notEqual(first.checklist[0].id,second.checklist[0].id);assert.notEqual(first.checklist[0].id,"old");
  assert.equal(first.checklist[0].status,0);
  first.tags.push("changed");first.checklist[0].title="Changed";
  assert.deepEqual(reopened.list(),[template]);
  assert.throws(()=>store.save("X",{...original,checklist:[{title:" "}]},false),/title for every/);
  const note=store.save("Note",{...original,title:"Note"},true);
  assert(applyTemplate(first,note));assert.deepEqual(first.checklist,[]);assert.equal(first.priority,0);
});
test("custom schedule controls round-trip supported intervals and leave complex server settings intact",()=>{
  const {customReminder,customRule,editableReminder,editableRecurrence}=require("../calendar-popover");
  const rule="RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE",trigger="TRIGGER:-PT42M";
  assert.equal(customRule(editableRecurrence(rule)),rule);assert.equal(customReminder(editableReminder([trigger])),trigger);
  assert.equal(editableRecurrence(rule+";COUNT=4"),undefined);
  assert.equal(editableReminder([trigger,"TRIGGER:PT0S"]),undefined);
  assert.throws(()=>customRule({repeatEvery:0}));assert.throws(()=>customReminder({reminderEvery:""}));
});
test("local completion-based repeat displays the active occurrence and waits for matching recurrence mode",async t=>{
  const days=["2026-12-09","2026-12-10","2026-12-11","2026-12-12"].map(date=>({date,entries:[],zones:[],gaps:[]}));
  const multi={...week,days},r={...base,start:"2026-12-09T09:00:00+03:00",end:"2026-12-09T09:30:00+03:00",repeatFlag:"RRULE:FREQ=DAILY",repeatFrom:"1"};
  const box=queue(t,async(op,wire)=>{assert.equal(wire.repeatFrom,"1");return {id:"new",pid:"p",operation:op};});
  const result=box.enqueue("create",r), local=projectCalendar(multi,{},box.list());
  assert.equal(local.tasks[result.id].recurrence.repeatFrom,"1");assert.equal(local.week.days.flatMap(d=>d.entries).length,1);
  box.start();await box.flush();
  assert.deepEqual(acknowledgedCalendarEntries(multi,{new:{...r,repeatFrom:"0"}},box.list()),[]);
  assert.deepEqual(acknowledgedCalendarEntries(multi,{new:r},box.list()),[box.list()[0].key]);
});
test("a concurrent change to the recurrence base uses the local setting against the current rule",async t=>{
  const original={...base,repeatFlag:"RRULE:FREQ=DAILY",repeatFrom:"2"};
  let writes=0;
  const box=queue(t,async (op,wire)=>{
    if(op==="inspect")return {...original,id:base.id,repeatFrom:"0",series:true,status:0,version:"v2"};
    assert.equal(wire.repeatFrom,"1");assert.deepEqual(wire.basisBefore,{rule:original.repeatFlag,value:"0"});
    writes++;return {id:base.id,pid:base.pid,operation:op};
  });
  box.enqueue("update",{...original,repeatFrom:"1",series:true,base:original});box.start();await box.flush();
  assert.equal(writes,1);assert.equal(box.list()[0].status,"sent");
});

test("docked drafts compare the original editable revision even without a remote version",()=>{
  const {draftSource}=require("../calendar-popover");
  const task={id:"one",pid:"list",title:"Plan",body:"Draft",start:null,status:0,tags:["b","a"],
    checklist:[{id:"item",title:"Subtask",status:0}]};
  const source=draftSource(task);
  assert.equal(draftSource({...task,tags:["a","b"],schedule:"No date",project:"List name"}),source);
  for(const delta of [{version:"new"},{title:"Updated"},{editBody:"Revised"},{tags:["b"]},
    {checklist:[]},{columnId:"next"},{status:2},{seriesEditPending:true},{repeatFrom:"1"}]){
    assert.notEqual(draftSource({...task,...delta}),source);
  }
  assert.equal(draftSource({...task,deleted:true}),null);
  assert.equal(draftSource(undefined),null);
});

test("a draft stays editable when the phone renames or moves the same one-off",()=>{
  const {sameEditableTask}=require("../calendar-popover");
  const task={id:"one",pid:"first",status:0,version:"before",title:"Old"};
  assert.equal(sameEditableTask(task,{...task,pid:"second",version:"new",title:"Phone"}),true);
  for(const delta of [{id:"other"},{status:2},{deleted:true},{historyOnly:true},{kind:"NOTE"},{repeatFlag:"DAILY"}])
    assert.equal(sameEditableTask(task,{...task,...delta}),false);
  const completed={...task,status:2,ticktickSnapshot:{completedTime:"same"}};
  assert.equal(sameEditableTask(completed,{...completed,title:"Phone"}),true);
  assert.equal(sameEditableTask(completed,{...completed,ticktickSnapshot:{completedTime:"next"}}),false);
});

test("an editor open through acknowledgement keeps newer mobile changes when saved offline after restart",async t=>{
  const stable={id:"stable",title:"Keys",status:0,sortOrder:10};
  const proposed={id:"new-local",title:"Map",status:0,sortOrder:11};
  const original={...base,checklist:[stable]};
  const normalized={...proposed,id:"new-server",sortOrder:42,timeZone:"Europe/Moscow"};
  let latest=original;
  const writes=[];
  const remote=async (op,req)=>{
    if(op==="inspect")return {...latest,version:"current",status:0};
    writes.push(req.checklist);
    return {operation:op,id:base.id,pid:base.pid,checklist:writes.length===1?[stable,normalized]:req.checklist,
      checklistAliases:writes.length===1?{[proposed.id]:normalized.id}:{}};
  };
  const box=queue(t,remote);
  box.enqueue("update",{...base,checklist:[stable,proposed],base:original});
  const oldForm=projectCalendar(week,{id:original},box.list()).tasks.id;
  box.start();await box.flush();
  const confirmed=projectCalendar(week,{id:original},box.list()).tasks.id;
  assert.deepEqual(confirmed.checklist,[stable,normalized]);
  box.acknowledge(box.list().map(e=>e.key));
  box.stop();

  const reopened=new CalendarOutbox({},{path:box.file,remote,sendImmediately:()=>false});
  t.after(()=>reopened.stop());
  latest={...base,checklist:[{...stable,title:"Spare keys"},{...normalized,title:"Phone name"}]};
  reopened.enqueue("update",{...base,base:oldForm,checklist:oldForm.checklist.map(item=>
    item.id===proposed.id?{...item,status:1}:item)});
  const expected=[latest.checklist[0],{...latest.checklist[1],status:1}];
  assert.deepEqual(projectCalendar(week,{id:latest},reopened.list()).tasks.id.checklist,expected);
  reopened.start();await reopened.flush();
  assert.deepEqual(writes[1],expected);

});
