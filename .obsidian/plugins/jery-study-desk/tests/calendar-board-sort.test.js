const test=require("node:test");
const assert=require("node:assert/strict");
const sort=require("../calendar-board-sort");
const board=require("../calendar-board");
const {viewOptions,preference}=require("../calendar-navigation");

const node=(id,fields={},children=[])=>({record:{id,pid:"p",status:0,title:id,...fields},children});
const ids=nodes=>nodes.map(n=>n.record.id);

test("Date sorts by deadline inside every sibling level and keeps missing dates last in both directions",()=>{
  const childA=node("child-a",{end:"2026-07-01"}),childB=node("child-b",{ticktickSnapshot:{dueDate:"2026-03-01"}});
  const span=node("span",{start:"2025-01-01",end:"2026-05-01"},[childA,childB]);
  const missing=node("missing",{start:null,end:null,ticktickSnapshot:{dueDate:"2020-01-01"}});
  const oneday=node("day",{start:"2026-04-01"});
  const source=[{key:"one",roots:[span,missing,oneday]},{key:"two",roots:[]}];
  const ascending=sort.columns(source,{field:"date"}),descending=sort.columns(source,{field:"date",direction:"desc"});
  assert.deepEqual(ids(ascending[0].roots),["day","span","missing"]);
  assert.deepEqual(ids(ascending[0].roots[1].children),["child-b","child-a"]);
  assert.deepEqual(ids(descending[0].roots),["span","day","missing"]);
  assert.deepEqual(ids(descending[0].roots[0].children),["child-a","child-b"]);
  assert.deepEqual(ascending[1],source[1]);
  assert.equal(ascending[0].roots[1].record,span.record);
  assert.deepEqual(ids(source[0].roots),["span","missing","day"]);
  assert.equal(sort.columns(source,{field:"manual"}),source);
});

test("priority keeps None last, titles use natural numbers, and equal values retain manual order",()=>{
  const source=[{key:"work",roots:[node("other",{title:"Section 10",priority:1}),node("one",{title:"Section 2",priority:5}),
    node("two",{title:"Section 2",priority:5}),node("none",{title:"Inbox",priority:0})]}];
  const by=(field,direction)=>ids(sort.columns(source,{field,direction})[0].roots);
  assert.deepEqual(by("priority"),["one","two","other","none"]);
  assert.deepEqual(by("priority","asc"),["other","one","two","none"]);
  assert.deepEqual(by("title"),["none","one","two","other"]);
  assert.deepEqual(by("title","desc"),["other","one","two","none"]);
});

test("created and modified times support older snapshots and preserve unknown timestamps at the bottom",()=>{
  const a=node("old",{ticktickSnapshot:{createdTime:"2025-01-15",modifiedTime:"2026-08-15"}});
  const b=node("new",{ticktickSnapshot:{createdTime:"2026-04-15",modifiedTime:"2026-01-01"},modifiedTime:"2026-11-15"});
  const empty=node("missing",{createdTime:"bad"}),source=[{key:"",roots:[empty,a,b]}];
  const order=(field,direction)=>ids(sort.columns(source,{field,direction})[0].roots);
  assert.deepEqual(order("created"),["new","old","missing"]);assert.deepEqual(order("modified"),["new","old","missing"]);
  assert.deepEqual(order("modified","asc"),["old","new","missing"]);
});

test("each scope restores its own sort choice and validates saved settings",()=>{
  const load=preference({listOptions:{"p/a":{boardSort:{field:"date",direction:"desc"}},"p/b":{boardSort:{field:"priority",direction:"bad"}}}});
  assert.deepEqual(viewOptions(load,"p/a",{}).boardSort,{field:"date",direction:"desc"});
  assert.deepEqual(viewOptions(load,"p/b",{}).boardSort,{field:"priority",direction:"desc"});
  assert.deepEqual(viewOptions(load,"p/c",{}).boardSort,{field:"manual"});
  assert.deepEqual(sort.preference({field:"constructor"}),{field:"manual"});
});

test("in sorted views a drop inside one column is inert and a cross-column drop only changes membership",async()=>{
  const saved={},calls=[],app={loadLocalStorage:key=>structuredClone(saved[key]),saveLocalStorage:(key,v)=>{saved[key]=structuredClone(v);},workspace:{trigger(){}}};
  const a=node("a",{columnId:"one",sortOrder:400}),b=node("b",{columnId:"one",sortOrder:100}),c=node("c",{columnId:"two",sortOrder:200});
  const cols=[{key:"one",roots:[a,b]},{key:"two",roots:[c]}];
  const ctrl=board.controller(app,"p",cols,async req=>calls.push(req),false);
  await ctrl.moveCard(a.record,"one","one","b",true);assert.deepEqual(calls,[]);assert.deepEqual(saved,{});
  await ctrl.moveCard(a.record,"one","two","c",false);
  assert.deepEqual(calls,[{action:"moveCard",projectId:"p",taskId:"a",columnId:"two",before:"one"}]);
  assert.deepEqual(board.layout(app,"p").ranks,{});assert.deepEqual(board.layout(app,"p").sorts,{});
});

const calendarDay={today:"2026-03-26",day:t=>new Date(t).toISOString().slice(0,10)};
const records=(...nodes)=>nodes.map(n=>n.record);
test("calendar dates group by project deadlines with precise boundaries, all-day zones and missing dates",()=>{
  const rows=records(node("over",{end:"2026-03-25"}),node("today",{end:"2026-03-26"}),node("tom",{end:"2026-03-27"}),
    node("next",{end:"2026-04-02"}),node("later",{end:"2026-04-03"}),node("missing",{end:null,ticktickSnapshot:{dueDate:"2020-01-01"}}),
    node("finished",{end:"2025-01-01",status:2}),node("zoned",{end:"2026-03-25T15:00:00Z",allDay:true,timeZone:"Asia/Tokyo"}));
  const result=Object.fromEntries(sort.groupedColumns(rows,"date",calendarDay).map(c=>[c.title,ids(c.roots)]));
  assert.deepEqual(result,{"Overdue":["over"],"Today":["today","zoned"],"Tomorrow":["tom"],"Next 7 Days":["next"],"Later":["later"],"Earlier":["finished"],"No Date":["missing"]});
});
test("created time and priority are independent of due date and custom section membership",()=>{
  const rows=records(node("a",{priority:5,columnId:"s",ticktickSnapshot:{createdTime:"2026-03-25"}}),node("b",{priority:0,createdTime:"2026-03-22"}),
    node("c",{priority:3,createdTime:"2024-01-01"}),node("d",{end:"2026-03-26"}));
  const mapping=field=>Object.fromEntries(sort.groupedColumns(rows,field,calendarDay).map(c=>[c.title,ids(c.roots)]));
  assert.deepEqual(mapping("created"),{"Yesterday":["a"],"Last 7 Days":["b"],"Earlier":["c"],"No creation date":["d"]});
  assert.deepEqual(mapping("priority"),{"High Priority":["a"],"Medium Priority":["c"],"No Priority":["b","d"]});
  assert.deepEqual(mapping("none"),{Tasks:["a","b","c","d"]});
  assert.deepEqual(sort.groupedColumns([],"tag",calendarDay),[{groupKey:"tag/empty",title:"No tasks",roots:[]}]);
});
test("tag groups show the same root in every distinct tag and keep its descendants attached",()=>{
  const rows=records(node("project",{tags:["study","work","study"]}),node("child",{parent:"project",tags:["elsewhere"]}),
    node("untagged"),node("literal",{tags:["missing","work/tasks"]}));
  const grouped=sort.groupedColumns(rows,"tag",calendarDay);
  const a=grouped.find(c=>c.title==="#study"),b=grouped.find(c=>c.title==="#work");
  assert.equal(a.roots[0],b.roots[0]);assert.equal(a.roots[0].record,rows[0]);assert.equal(a.roots[0].children[0].record,rows[1]);
  assert.equal(grouped.filter(c=>c.title==="#study").length,1);assert.equal(grouped.some(c=>c.title==="#elsewhere"),false);
  assert.deepEqual(ids(grouped.at(-1).roots),["untagged"]);
  assert.equal(new Set(grouped.map(c=>c.groupKey)).size,grouped.length);
  assert.ok(grouped.every(c=>!Object.hasOwn(c,"pid")&&!Object.hasOwn(c,"key")));
});
test("group and sort preferences are restored independently per project",()=>{
  const opts=preference({listOptions:{"p/a":{boardGroup:"tag",boardSort:{field:"created",direction:"asc"}},"p/b":{boardGroup:"none"}}});
  assert.deepEqual(viewOptions(opts,"p/a",{}).boardSort,{field:"created",direction:"asc"});assert.equal(viewOptions(opts,"p/a",{}).boardGroup,"tag");
  assert.deepEqual(viewOptions(opts,"p/b",{}).boardSort,{field:"manual"});assert.equal(viewOptions(opts,"p/b",{}).boardGroup,"none");
  assert.equal(sort.groupPreference("unknown"),"custom");
});
