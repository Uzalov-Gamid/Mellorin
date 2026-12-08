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

test("calendar Find accepts one primary modifier on English and Russian keyboard layouts",()=>{
  const {findShortcut}=require("../calendar-search");
  assert.ok(findShortcut({key:"f",code:"KeyF",metaKey:true}));
  assert.ok(findShortcut({key:"F",ctrlKey:true}));
  assert.ok(findShortcut({key:"а",code:"KeyF",metaKey:true}));
  for(const extra of [{metaKey:false},{ctrlKey:true},{altKey:true},{shiftKey:true},{isComposing:true},
    {keyCode:229},{defaultPrevented:true},{key:"g"},{key:"r",code:"KeyF"}]){
    assert.equal(findShortcut({key:"f",metaKey:true,...extra}),false);
  }
});

test("Find belongs to the focused calendar and yields to text fields and visible dialogs",()=>{
  const {findOrigin}=require("../calendar-search");
  const doc={querySelectorAll:()=>[],defaultView:{getComputedStyle:()=>({visibility:"visible"})}};
  const panel={ownerDocument:doc,contains:el=>el===target};
  let nearest=panel,field=false;
  const target={closest:selector=>selector===".wc-calendar"?nearest:(field?target:null)};
  const event={target,key:"f",ctrlKey:true,composedPath:()=>[target]};
  doc.activeElement=target;assert.equal(findOrigin(event,panel),target);
  nearest={};assert.equal(findOrigin(event,panel),null);nearest=panel;
  doc.activeElement={};assert.equal(findOrigin(event,panel),null);doc.activeElement=target;
  field=true;assert.equal(findOrigin(event,panel),null);field=false;
  target.isContentEditable=true;assert.equal(findOrigin(event,panel),null);target.isContentEditable=false;
  const dialog={ownerDocument:doc,isConnected:true,getClientRects:()=>[{}],closest:()=>null};
  doc.querySelectorAll=()=>[dialog];assert.equal(findOrigin(event,panel),null);
  dialog.getClientRects=()=>[];assert.equal(findOrigin(event,panel),target);
});
