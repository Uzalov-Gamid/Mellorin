const test = require("node:test");
const assert = require("node:assert/strict");
const {setImmediate: nextTurn, setTimeout: delay} = require("node:timers/promises");
const {bindMoves} = require("../calendar-move");
const {wallTime} = require("../calendar-projection");

class Element extends EventTarget {
  constructor() {
    super();
    const classes = new Set();
    this.classList = {add: (...names) => names.forEach(n => classes.add(n)),
      remove: (...names) => names.forEach(n => classes.delete(n)), contains: name => classes.has(name)};
    this.style = {getPropertyValue: () => "", setProperty: () => {}};
    this.children = [];
  }
  setAttribute() {}
  append(child) {
    child.remove();
    this.children.push(child);
    child.parentElement=this;
  }
  remove() {
    if(!this.parentElement)return;
    this.parentElement.children=this.parentElement.children.filter(child=>child!==this);
    this.parentElement=null;
  }
}

function setup(recurring=true, initialMinute=1200) {
  const controller = new AbortController();
  const doc = new EventTarget();
  doc.createElement = () => new Element();
  doc.defaultView = Object.assign(new EventTarget(), {AbortController, setTimeout, clearTimeout,
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    ResizeObserver: class {observe() {} disconnect() {}}});
  const viewport=new Element(), lane=new Element(), button=new Element(), all=new Element();
  lane.dataset={date:"2030-05-04"};
  lane.getBoundingClientRect=()=>({left:0,right:200,top:50,height:1440});
  viewport.ownerDocument=doc;
  viewport.scrollTop=0;viewport.scrollHeight=viewport.clientHeight=1490;
  viewport.getBoundingClientRect=()=>({left:0,right:200,top:0,bottom:1490});
  viewport.querySelectorAll=selector=>selector.startsWith(".wc-day")?[lane]:[all];
  viewport.querySelector=()=>({getBoundingClientRect:()=>({bottom:50})});
  button.closest=selector=>selector.startsWith(".wc-event")?button:selector.startsWith(".wc-all")?lane:null;
  button.hasPointerCapture=()=>false;
  button.setPointerCapture=()=>{};
  const start=wallTime(lane.dataset.date,"00:00")+initialMinute*60_000, record={title:"Sample",start:new Date(start).toISOString(),
    end:new Date(start+15*60_000).toISOString(),status:0,repeatFlag:recurring?"RRULE:FREQ=DAILY":""};
  const item={record,entry:{at:String(start/1000),start:initialMinute,end:initialMinute+15,allDay:false}};
  let resolve;
  const decision = new Promise(done=>{resolve=done;});
  let holds=0;
  const writes=[];
  bindMoves(viewport,{signal:controller.signal,items:new Map([[button,item]]),begin(){},finish(){},
    hold:()=>{holds++;}, release:()=>{holds--;}, formatTime:ms=>new Date(ms).toISOString(),
    drop:(_record,target)=>{writes.push(target);return recurring?decision:true;}});
  function pointer(target,type,y,pointerType="mouse") {
    const event=Object.assign(new Event(type),{clientX:80,clientY:y,isPrimary:true,button:0,pointerId:7,pointerType});
    if(type==="pointerdown")Object.defineProperty(event,"target",{value:button});
    target.dispatchEvent(event);
  }
  function drag(from=1256,to=1378,pointerType="mouse") {
    pointer(viewport,"pointerdown",from,pointerType);
    if(pointerType==="touch"){
      // Touch dragging begins only once the long press has activated the card.
      return delay(410).then(()=>pointer(doc,"pointerup",to,pointerType));
    }
    // Release just after the target slot. The retained preview snaps to 22:00.
    pointer(doc,"pointerup",to);
  }
  return {lane,viewport,writes,holds:()=>holds,drag,resolve,unmount:()=>controller.abort()};
}

for (const accept of [false,true]) test("repeat preview stays at the drop slot until "+(accept?"confirmed":"cancelled"),async()=>{
  const f=setup();
  f.drag();
  assert.equal(f.writes.length,1);
  assert.equal(f.writes[0].delta,120);
  assert.equal(f.lane.children.length,1);
  assert.equal(f.lane.children[0].style.transform,"translate3d(0,1320px,0)");
  assert.equal(f.holds(),1);
  f.resolve(accept);await nextTurn();
  assert.equal(f.holds(),0);
  assert.equal(f.lane.children.length,0);
  assert.equal(f.viewport.classList.contains("wc-moving"),false);
  f.unmount();
});

test("closing the calendar releases the repeat preview exactly once",async()=>{
  const f=setup();
  f.drag();f.unmount();
  assert.equal(f.lane.children.length,0);
  assert.equal(f.holds(),0);
  f.resolve(false);await nextTurn();
  assert.equal(f.holds(),0);
});

test("a single scheduled task commits as soon as the mouse is released",async()=>{
  const f=setup(false);
  f.drag();
  assert.equal(f.writes.length,1);
  assert.equal(f.writes[0].delta,120);
  assert.equal(f.writes[0].minutes,15);
  assert.equal(f.lane.children.length,0);
  await delay(5);
  assert.equal(f.holds(),0);
  f.unmount();
});

test("a long press and touch release commit exactly one off-grid task move",async t=>{
  const f=setup(false,1207);
  t.after(f.unmount);
  await f.drag(50+1207+6,50+1335+6,"touch");
  assert.equal(f.writes.length,1);
  assert.deepEqual([f.writes[0].delta,f.writes[0].minutes,f.writes[0].allDay],[128,15,false]);
  assert.equal(f.lane.children.length,0);
});

test("a scheduled task with an off-grid start lands on the target quarter-hour",async()=>{
  const f=setup(true,1207);
  // Pick up the card six minutes below its top and put that same point at 22:21.
  f.drag(50+1207+6,50+1335+6);
  assert.equal(f.writes[0].delta,128);
  assert.equal(f.writes[0].minutes,15);
  assert.equal(f.lane.children[0].style.transform,"translate3d(0,1335px,0)");
  f.resolve(true);await nextTurn();f.unmount();
});
