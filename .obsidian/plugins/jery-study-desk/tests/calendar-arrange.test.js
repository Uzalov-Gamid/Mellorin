process.env.TZ = "Europe/Moscow";
const test = require("node:test");
const assert = require("node:assert/strict");
const {taskGroups,taskTree,scheduleTarget} = require("../calendar-arrange");
const task=(id,extra={})=>({id,title:"Task "+id,status:0,pid:"p",priority:0,...extra});
const state={mode:"List",dates:"all",query:""};
test("Arrange uses open tasks, all tags and the chosen schedule filter",()=>{
  const tasks={a:task("a",{tags:["study","study","work"],priority:5}),b:task("b",{end:"2026-12-10",ticktickSnapshot:{tags:["work"]}}),
    c:task("c",{status:2}),d:task("d",{deleted:true}),e:task("e")};
  const groups=(mode,patch)=>Object.fromEntries(taskGroups(tasks,{...state,mode,...patch},{p:"Personal"})
    .map(g=>[g.label,g.rows.map(r=>r.id)]));
  assert.deepEqual(groups("List"),{Personal:["a","b","e"]});
  assert.deepEqual(groups("Tag"),{study:["a"],work:["a","b"],"No tag":["e"]});
  assert.deepEqual(groups("Priority",{dates:"undated"}),{High:["a"],"No priority":["e"]});
  assert.deepEqual(groups("List",{query:"TASK B",dates:"scheduled"}),{Personal:["b"]});
});
test("parent groups preserve every task including a filtered orphan or cyclic source",()=>{
  const rows=[task("p"),task("b",{parent:"p",sortOrder:2}),task("a",{parent:"p",sortOrder:1}),task("orphan",{parent:"absent"}),
    task("c1",{parent:"c2"}),task("c2",{parent:"c1"})];
  const tree=taskTree(rows);
  assert.deepEqual(tree.find(n=>n.record.id==="p").children.map(n=>n.record.id),["a","b"]);
  assert.deepEqual(tree.map(n=>n.record.id).sort(),["c1","c2","orphan","p"]);
});
test("arranging reuses an existing duration, supports estimates and an all-day destination",()=>{
  const record=task("a",{start:"2026-12-08T11:00:00Z",end:"2026-12-08T11:45:00Z"});
  assert.deepEqual(scheduleTarget(record,null,"2026-12-10",1410),{
    start:"2026-12-10T20:30:00.000Z",end:"2026-12-10T21:15:00.000Z",allDay:false});
  assert.equal(scheduleTarget(task("b"),null,"2026-12-10",600,15).end,"2026-12-10T07:15:00.000Z");
  assert.equal(scheduleTarget(task("b"),null,"2026-12-10",600).end,"2026-12-10T07:30:00.000Z");
  assert.deepEqual(scheduleTarget(record,null,"2026-12-10",null),{
    start:"2026-12-09T21:00:00.000Z",end:"2026-12-09T21:00:00.000Z",allDay:true});
});

test("Arrange preserves checked rows and their original occurrence only for the open panel",()=>{
  const record=task("a",{start:"2026-12-08",tags:["week"]}),b=task("b"),c=task("c",{status:2});
  const recentCompletions=new Map([["a",{record,entry:{at:"old"}}]]);
  for(const tasks of [{b,c},{a:{...record,status:2},b,c},{a:{...record,start:"2026-12-09"},b,c}]){
    const groups=taskGroups(tasks,{...state,recentCompletions},{p:"Personal"});
    assert.deepEqual(groups[0].rows.map(r=>r.id).sort(),["a","b"]);
    assert.equal(groups[0].rows.find(r=>r.id==="a").start,"2026-12-08");
  }
  recentCompletions.clear();
  assert.deepEqual(taskGroups({b,c},{...state,recentCompletions},{p:"Personal"})[0].rows,[b]);
});


test("Hide notes includes older snapshots while keeping the tasks in each list",()=>{
  const tasks={a:task("a"),b:task("b",{kind:"NOTE"}),c:task("c",{ticktickSnapshot:{kind:"NOTE"}})};
  const visible=hideNotes=>taskGroups(tasks,{...state,hideNotes},{p:"Personal"})[0].rows.map(r=>r.id);
  assert.deepEqual(visible(false),["a","b","c"]);
  assert.deepEqual(visible(true),["a"]);
});
