const test=require("node:test");
const assert=require("node:assert/strict");
const {viewData,preference}=require("../calendar-navigation");
const {taskGroups,taskTree}=require("../calendar-arrange");
const today="2026-12-10";
const week={projects:{inbox123:"Inbox",p:"Alpha",q:"Beta",u:"Unfiled"},days:[
  {date:today,entries:[{id:"rec",at:"2"},{id:"past",at:"3",completed:true},{id:"history",at:"4",historyOnly:true}]}
]};
const base={status:0,priority:0,pid:"p"};
const tasks=Object.fromEntries([["rec",{title:"Ёж",start:"2026-12-01",repeatFlag:"weekly"}],
  ["past",{title:"Done",status:2}],["history",{title:"Old",historyOnly:true}],["other",{title:"Second",pid:"q"}],
  ["in",{title:"Inbox task",pid:"inbox123"}]].map(([id,obj])=>[id,{...base,id,...obj}]));
const dir={inbox:"inbox123",folders:{f:"Folder"},projectFolders:{p:"f",q:"f"}};
const view=(selected,query="")=>viewData(tasks,week,dir,today,selected,query);
test("Calendar navigation searches scoped current records and preserves Today occurrences, Inbox and folder membership",()=>{
  assert.deepEqual(view("all").counts.get("all"),3);
  assert.deepEqual(view("today").results.map(r=>r.id),["rec"]);
  assert.equal(view("today").entries.get("rec").at,"2");
  assert.deepEqual(view("f/f").results.map(r=>r.id),["rec","other"]);
  assert.deepEqual(view("inbox").results.map(r=>r.id),["in"]);
  assert.deepEqual(view("undated").results.map(r=>r.id).sort(),["in","other"]);
  assert.deepEqual(view("p/p","ЕЖ").results.map(r=>r.id),["rec"]);
  assert.equal(view("p/p","Second").results.length,0);
  assert.equal(view("p/missing").selected,"all");
  assert.deepEqual(view("all").lists,["p","q","u"]);
});
test("Navigation preferences validate old or out-of-range values",()=>{
  assert.equal(preference(null).selected,"all");
  assert.equal(preference({width:42}).width,176);
  assert.equal(preference({width:800}).width,360);
  assert.deepEqual([...preference({collapsed:["A"],open:true}).collapsed],["A"]);
});
test("Arrange overdue observes timed deadlines and local all-day midnight, including the union with undated tasks",()=>{
  const now=Date.parse("2026-12-10T09:00:00Z"),midnight=Date.parse("2026-12-09T21:00:00Z");
  const rows=Object.fromEntries([
    ["no",{}],["past",{end:"2026-12-10T08:59:59Z"}],["future",{end:"2026-12-10T10:00:00Z"}],
    ["today",{allDay:true,start:"2026-12-09T21:00:00Z"}],["yesterday",{allDay:true,end:"2026-12-08T21:00:00Z"}],
    ["ongoing",{start:"2026-12-10T07:00:00Z",end:"2026-12-10T12:00:00Z"}],
    ["closed",{status:2,end:"2026-12-09T10:00:00Z"}]
  ].map(([id,r])=>[id,{...base,title:id,id,...r}]));
  const filtered=dates=>taskGroups(rows,{mode:"List",dates,query:""},{p:"List"},[],now,midnight)[0].rows.map(r=>r.id).sort();
  assert.deepEqual(filtered("overdue"),["past","yesterday"]);
  assert.deepEqual(filtered("undated-overdue"),["no","past","yesterday"]);
});
test("Hide task hierarchy keeps collapsed descendants as independent rows in the same list order",()=>{
  const rows=[{id:"b",title:"B",parent:"a",sortOrder:1},{id:"a",title:"A",sortOrder:2}];
  assert.deepEqual(taskTree(rows,true).map(n=>[n.record.id,n.children.length]),[["b",0],["a",0]]);
  assert.equal(taskTree(rows)[0].children[0].record.id,"b");
});
test("Folder feed follows list order, sections and actual parent links, retaining filtered orphans",()=>{
  const make=(id,title,sortOrder,columnId,extra={})=>({...base,id,title,ticktickSnapshot:{sortOrder,columnId},...extra});
  const records={
    c:make("c","Child",5,"",{parent:"z"}),
    a:make("a","Alpha",30,"first"),z:make("z","Zulu",10,"first"),
    n:make("n","Note",20,"first",{kind:"NOTE",columnId:"second"}),
    b:make("b","Loose",90,""),q:make("q","Other",10,"",{pid:"q"}),
    missing:make("missing","Missing list",1,"",{pid:"legacy"})
  };
  const pickers={...dir,sections:{p:{second:"Second",first:"First"}}};
  const go=(scope,query="")=>viewData(records,week,pickers,today,scope,query,["q","p"]);
  const groups=go("f/f").groups;
  assert.deepEqual(groups.map(g=>g.pid),["q","p"]);
  assert.deepEqual(groups[1].sections.map(s=>[s.label,s.roots.map(n=>n.record.id)]),
    [["",["b"]],["Second",["n"]],["First",["z","a"]]]);
  assert.deepEqual(groups[1].sections[2].roots[0].children.map(n=>n.record.id),["c"]);
  assert.deepEqual(go("all","Child").groups[0].sections[0].roots.map(n=>n.record.id),["c"]);
  assert.equal(go("all").groups.find(g=>g.pid==="legacy").sections[0].roots[0].record.id,"missing");
});
test("Today orders tasks within a section by occurrence, with saved order as a tie breaker",()=>{
  const records=Object.fromEntries(["a","b","z"].map((id,sortOrder)=>[id,{...base,id,title:id,sortOrder}]));
  const occurrences={...week,days:[{date:today,entries:[{id:"a",at:"20"},{id:"z",at:"10"},{id:"b",at:"20"}]}]};
  const result=viewData(records,occurrences,dir,today,"today","");
  assert.deepEqual(result.groups[0].sections[0].roots.map(n=>n.record.id),["z","a","b"]);
});
test("Recently completed occurrences stay actionable without inflating the open-task count",()=>{
  const previous=tasks.rec,entry=week.days[0].entries[0];
  const recent=new Map([["rec",{record:previous,key:"local",entry,today}]]);
  const closed={...tasks,rec:{...previous,status:2}};
  const nextWeek={...week,days:[{date:today,entries:[]}]};
  const shown=viewData(closed,nextWeek,dir,today,"today","",[],recent);
  assert.deepEqual(shown.results,[previous]);
  assert.equal(shown.entries.get("rec"),entry);
  assert.equal(shown.counts.get("all"),2);
  assert.equal(shown.counts.get("today")||0,0);
  assert.deepEqual(viewData(closed,nextWeek,dir,today,"today","").results,[]);
  assert.deepEqual(viewData({...closed,rec:{...previous,deleted:true}},nextWeek,dir,today,"all","",[],recent).results.map(r=>r.id),["other","in"]);
});

test("opening a tag from global search shows active tagged records across lists",()=>{
  const marked={...tasks,rec:{...tasks.rec,ticktickSnapshot:{tags:["demo"]}},other:{...tasks.other,tags:["demo"]}};
  const result=viewData(marked,week,dir,today,"t/demo","");
  assert.equal(result.selected,"t/demo");assert.deepEqual(result.results.map(r=>r.id),["rec","other"]);
  assert.equal(result.counts.get("t/demo"),2);
  assert.deepEqual(viewData(marked,week,{...dir,tags:{empty:{}}},today,"t/empty","").results,[]);
});
