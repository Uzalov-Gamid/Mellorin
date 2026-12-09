const test=require("node:test");
const assert=require("node:assert/strict");
const {attach}=require("../calendar-board-gestures");

function board({rtl=false}={}){
  const feed=new EventTarget(),controller=new AbortController();
  let left=0;
  feed.mode="board";feed.scrollWidth=1000;feed.clientWidth=250;
  feed.classList={contains:name=>name==="wc-list-board"&&feed.mode==="board"};
  feed.ownerDocument={defaultView:{getComputedStyle:()=>({lineHeight:"20px",fontSize:"14px"})}};
  Object.defineProperty(feed,"scrollLeft",{get:()=>left,set(value){
    const remaining=feed.scrollWidth-feed.clientWidth;
    left=rtl?Math.max(-remaining,Math.min(0,value)):Math.min(remaining,Math.max(0,value));
  }});
  attach(feed,{signal:controller.signal});
  function wheel(options={},target={}){
    const event=Object.assign(new Event("wheel",{cancelable:true}),{shiftKey:true,deltaX:0,deltaY:30,deltaMode:0,...options});
    Object.defineProperty(event,"target",{value:target});
    feed.dispatchEvent(event);
    return event.defaultPrevented;
  }
  return {feed,wheel,controller};
}

test("Shift and a vertical mouse wheel scroll horizontally, including line and page units",()=>{
  const {feed,wheel}=board();
  assert.ok(wheel());assert.equal(feed.scrollLeft,30);
  assert.ok(wheel({deltaY:2,deltaMode:1}));assert.equal(feed.scrollLeft,70);
  assert.ok(wheel({deltaY:1,deltaMode:2}));assert.equal(feed.scrollLeft,320);
  assert.ok(wheel({deltaY:-40}));assert.equal(feed.scrollLeft,280);
});

test("trackpad axes, ordinary column scrolling, input and Cmd/Ctrl gestures retain their native defaults",()=>{
  const {feed,wheel}=board();
  for(const event of [{shiftKey:false},{ctrlKey:true},{metaKey:true},{altKey:true},
    {deltaX:20,deltaY:0},{deltaX:20,deltaY:2},{deltaX:2,deltaY:20,shiftKey:false},{deltaY:0}]){
    assert.equal(wheel(event),false);
  }
  for(const target of [{isContentEditable:true},...["input","textarea","select","[popover]",'[role="dialog"]','[role="menu"]']
    .map(name=>({closest:sel=>sel.split(",").includes(name)}))]){
    assert.equal(wheel({},target),false);
  }
  assert.equal(feed.scrollLeft,0);
});

test("edges, a board without overflow, list mode and disposal do not consume the gesture",()=>{
  const {feed,wheel,controller}=board();
  assert.equal(wheel({deltaY:-10}),false);
  feed.scrollLeft=740;
  assert.ok(wheel());assert.equal(feed.scrollLeft,750);
  assert.equal(wheel(),false);
  feed.scrollLeft=0;feed.mode="list";assert.equal(wheel(),false);
  feed.mode="board";feed.scrollWidth=250;assert.equal(wheel(),false);
  feed.scrollWidth=1000;controller.abort();assert.equal(wheel(),false);
  assert.equal(feed.scrollLeft,0);
  const rtl=board({rtl:true});
  assert.ok(rtl.wheel({deltaY:-20}));assert.equal(rtl.feed.scrollLeft,-20);
});
