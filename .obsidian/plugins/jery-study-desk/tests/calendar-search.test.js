const test=require("node:test");
const assert=require("node:assert/strict");
const {matches}=require("../calendar-search");
const tasks={
  reader:{id:"reader",pid:"p",status:0,title:"Ёж в саду",body:"A patient observer",ticktickSnapshot:{tags:["garden"]}},
  note:{id:"note",pid:"q",status:0,title:"A note",kind:"NOTE",body:"A patient observer"},
  legacy:{id:"legacy",pid:"archive",project:"Archive",status:0,title:"Past notes",items:[{title:"Buy tickets"}]},
  closed:{id:"closed",pid:"q",status:2,title:"A patient observer"},
  deleted:{id:"deleted",pid:"q",status:0,title:"A patient observer",deleted:true},
  history:{id:"history",pid:"q",status:0,title:"A patient observer",historyOnly:true}
};
const week={projects:{p:"Botany",q:"General",inbox123:"Inbox"}};
const pickers={inbox:"inbox123",folders:{f:"College"},tags:{empty:{}}};
const search=q=>matches(tasks,week,pickers,q).flatMap(g=>g.items.map(t=>[g.name,t.record?.id||t.scope]));

test("global search separates notes and tasks and only opens current records",()=>{
  assert.deepEqual(search(""),[]);
  const [{items}]=matches(tasks,week,pickers,"observer");
  assert.match(items[0].snippet,/patient observer/i);
  assert.deepEqual(search("patient observer"),[["Tasks","reader"],["Notes","note"]]);
  assert.deepEqual(search("еж"),[["Tasks","reader"]]);
  assert.deepEqual(search("tickets"),[["Tasks","legacy"]]);
});
test("list, folder, hashtag and smart filter matches resolve to their own navigable scopes",()=>{
  assert.deepEqual(search("archive"),[["Lists","p/archive"]]);
  assert.deepEqual(search("College"),[["Lists","f/f"]]);
  assert.deepEqual(search("inbox"),[["Lists","inbox"]]);
  assert.deepEqual(search("today"),[["Filters","today"]]);
  assert.deepEqual(search("empty"),[["Tags","t/empty"]]);
  assert.deepEqual(search("#garden"),[["Tasks","reader"],["Tags","t/garden"]]);
});
