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

function setup(recurring=true, initialMinute=1200, {duration=15, hourHeight=60, dates=["2030-05-04","2030-05-05"]}={}) {
  const controller = new AbortController();
  const doc = new EventTarget();
  doc.createElement = () => new Element();
  let nextFrame;
  doc.defaultView = Object.assign(new EventTarget(), {AbortController, setTimeout, clearTimeout,
    requestAnimationFrame:callback=>{nextFrame=callback;return 1;}, cancelAnimationFrame(){nextFrame=null;},
    ResizeObserver: class {observe() {} disconnect() {}}});
  const viewport=new Element(),button=new Element(),height=24*hourHeight,top=50;
  const pixel=minute=>top+minute*hourHeight/60;
  const lanes=dates.map((date,index)=>{
    const lane=new Element();
    lane.dataset={date};lane.ownerDocument=doc;
    lane.querySelectorAll=()=>[];
    lane.getBoundingClientRect=()=>({left:200*index,right:200*(index+1),top,height,width:200});
    return lane;
  });
  const alls=dates.map(()=>new Element());
  const lane=lanes[0];
  viewport.ownerDocument=doc;
  viewport.scrollTop=0;viewport.scrollHeight=viewport.clientHeight=top+height;
  viewport.getBoundingClientRect=()=>({left:0,right:200*dates.length,top:0,bottom:top+height});
  viewport.querySelectorAll=selector=>selector.startsWith(".wc-day")?lanes:alls;
  viewport.querySelector=()=>({getBoundingClientRect:()=>({bottom:top})});
  button.closest=selector=>selector.startsWith(".wc-event")?button:selector.startsWith(".wc-all")?lane:null;
  button.getBoundingClientRect=()=>({left:5,width:130,top:pixel(Math.max(initialMinute,0)),
    height:(Math.min(1440,initialMinute+duration)-Math.max(initialMinute,0))*hourHeight/60});
  button.hasPointerCapture=()=>false;
  button.setPointerCapture=()=>{};
  const start=wallTime(lane.dataset.date,"00:00")+initialMinute*60_000, record={title:"Sample",start:new Date(start).toISOString(),
    end:new Date(start+duration*60_000).toISOString(),status:0,repeatFlag:recurring?"RRULE:FREQ=DAILY":""};
  const item={record,entry:{at:String(start/1000),start:Math.max(0,initialMinute),end:Math.min(1440,initialMinute+duration),allDay:false}};
  let resolve;
  const decision = new Promise(done=>{resolve=done;});
  let holds=0;
  const writes=[];
  bindMoves(viewport,{signal:controller.signal,items:new Map([[button,item]]),begin(){},finish(){},
    hold:()=>{holds++;}, release:()=>{holds--;}, formatTime:ms=>new Date(ms).toISOString(),
    drop:(_record,target)=>{writes.push(target);return recurring?decision:true;}});
  function pointer(target,type,y,pointerType="mouse",x=80,hit=button) {
    const event=Object.assign(new Event(type),{clientX:x,clientY:y,isPrimary:true,button:0,pointerId:7,pointerType});
    if(type==="pointerdown")Object.defineProperty(event,"target",{value:hit});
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
  function gesture(from,to,{column=0,edge,allDay=false,cancel=false}={}){
    const hit=edge?{closest:selector=>selector===".wc-task-edge"?{dataset:{edge}}:button.closest(selector)}:button;
    const targetY=allDay?25:pixel(to),x=80+200*column;
    pointer(viewport,"pointerdown",pixel(from),"mouse",80,hit);
    pointer(doc,"pointermove",targetY,"mouse",x);
    const frame=nextFrame;nextFrame=null;frame?.(16);
    const preview=(allDay?alls[column]:lanes[column]).children[0];
    const label=preview?.children[0]?.textContent;
    pointer(doc,cancel?"pointercancel":"pointerup",targetY,"mouse",x);
    return label;
  }
  return {lane,lanes,viewport,writes,holds:()=>holds,drag,gesture,resolve,unmount:()=>controller.abort()};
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


// All coordinates here are minutes on the rendered grid. Pointer events travel
// through the same hit-testing, preview and release handlers as the real view.
function expectBodyDrop(t,{start,duration,grab,shift,column=0,expected,hourHeight=60}){
  const f=setup(false,start,{duration,hourHeight});
  t.after(f.unmount);
  const label=f.gesture(start+grab,start+grab+shift,{column});
  assert.equal(f.writes.length,1);
  const target=f.writes[0];
  assert.equal(target.cell,f.lanes[column]);
  assert.equal(target.delta,column*1440+expected-start);
  assert.equal(target.minutes,duration);
  assert.equal(target.allDay,false);
  const from=wallTime(f.lanes[column].dataset.date,"00:00")+expected*60_000;
  const stamp=ms=>new Date(ms).toISOString();
  assert.equal(label,stamp(from)+"–"+stamp(from+duration*60_000)+" · Sample");
}

test("a fifteen-minute lift is independent of the grip point at different hour scales",t=>{
  for(const hourHeight of [36,56,144]){
    for(const grab of [1,15,29]){
      expectBodyDrop(t,{start:600,duration:30,grab,shift:-15,expected:585,hourHeight});
    }
  }
});

test("lifting 10:10–10:30 by a quarter hour keeps its end on the grid from any grip",t=>{
  for(const grab of [1,10,19])expectBodyDrop(t,{start:610,duration:20,grab,shift:-15,expected:595});
});

test("whichever projected edge is closer to a quarter-hour wins, even from the opposite grip",t=>{
  // 10:12–10:32: end is two minutes from :30, start is three from :15.
  expectBodyDrop(t,{start:600,duration:20,grab:1,shift:12,expected:610});
  // 10:13–10:33: start is two minutes from :15, end is three from :30.
  expectBodyDrop(t,{start:600,duration:20,grab:19,shift:13,expected:615});
});

test("equal snap distances use the selected side of the card without changing its duration",t=>{
  // At 10:18–10:42 either edge can move three minutes to the grid.
  expectBodyDrop(t,{start:600,duration:24,grab:1,shift:18,expected:615});
  expectBodyDrop(t,{start:600,duration:24,grab:23,shift:18,expected:621});
});

test("a horizontal move retains off-grid times and a diagonal move snaps in its destination day",t=>{
  expectBodyDrop(t,{start:607,duration:20,grab:10,shift:0,column:1,expected:607});
  expectBodyDrop(t,{start:610,duration:20,grab:10,shift:-15,column:1,expected:595});
});

test("the end can snap to midnight and a later start can still carry the card into tomorrow",t=>{
  expectBodyDrop(t,{start:1380,duration:35,grab:1,shift:25,expected:1405}); // 23:25–00:00
  expectBodyDrop(t,{start:1380,duration:30,grab:1,shift:45,expected:1425}); // 23:45–00:15
  expectBodyDrop(t,{start:40,duration:35,grab:34,shift:-73,expected:0});
});

test("dragging an overnight continuation keeps its original start on the previous day and its full duration",t=>{
  // The actual card is 23:50–00:25. The user picks up the visible second segment at 00:15.
  expectBodyDrop(t,{start:-10,duration:35,grab:25,shift:0,column:1,expected:-10});
});

test("the resize grip snaps only the edited endpoint, including off-grid seconds",t=>{
  const f=setup(false,610.5,{duration:19.5});
  t.after(f.unmount);
  f.gesture(611,597,{edge:"start"});
  assert.equal(f.writes.length,1);
  const target=f.writes[0];
  assert.equal(target.edge,"start");
  assert.equal(610.5+target.delta,600);
  assert.equal(610.5+target.delta+target.minutes,630);
});


test("the bottom resize grip snaps its absolute time and leaves an off-grid start intact",t=>{
  const f=setup(false,607,{duration:19.5});
  t.after(f.unmount);
  f.gesture(625.5,646,{edge:"end"});
  assert.equal(f.writes.length,1);
  const target=f.writes[0];
  assert.equal(target.edge,"end");
  assert.equal(target.delta,0);
  assert.equal(607+target.minutes,645);
});

test("cancelled moves leave the model untouched and a drop into All day keeps its existing conversion",t=>{
  const f=setup(false,610,{duration:20});
  t.after(f.unmount);
  f.gesture(620,605,{cancel:true});
  assert.equal(f.writes.length,0);
  assert.equal(f.lane.children.length,0);
  f.gesture(620,605,{allDay:true});
  assert.equal(f.writes.length,1);
  assert.equal(f.writes[0].allDay,true);
  assert.equal(f.writes[0].delta,-610);
  assert.equal(f.writes[0].minutes,0);
});
