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

function setup(recurring=true, initialMinute=1200, {duration=15, hourHeight=60, dates=["2030-05-04","2030-05-05"],visibleColumns=dates.length}={}) {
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
    lane.getBoundingClientRect=()=>({left:200*index-viewport.scrollLeft,right:200*(index+1)-viewport.scrollLeft,top,height,width:200});
    return lane;
  });
  const alls=dates.map(()=>new Element());
  const lane=lanes[0];
  viewport.ownerDocument=doc;
  viewport.scrollLeft=0;viewport.scrollWidth=200*dates.length;viewport.clientWidth=200*visibleColumns;
  viewport.scrollTop=0;viewport.scrollHeight=viewport.clientHeight=top+height;
  viewport.getBoundingClientRect=()=>({left:0,right:viewport.clientWidth,top:0,bottom:top+height});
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
  function track(grab){
    // Use unsnapped card starts for input and read each displayed frame back from
    // the DOM. A release can arrive after a pointermove but before its pending rAF.
    pointer(viewport,"pointerdown",pixel(initialMinute+grab));
    let frameTime=0;
    function frame(){
      const callback=nextFrame;nextFrame=null;
      callback?.(frameTime+=16);
    }
    function preview(){
      const column=lanes.findIndex(day=>day.children.length);
      if(column<0)return null;
      const ghost=lanes[column].children[0];
      const top=Number(/^translate3d\(0,([.\d-]+)px,0\)$/.exec(ghost.style.transform)?.[1]);
      return {column,start:Math.round(top*60/hourHeight*1000)/1000,label:ghost.children[0].textContent};
    }
    function move(rawStart,x=80,paint=true){
      pointer(doc,"pointermove",pixel(rawStart+grab),"mouse",x);
      if(paint)frame();
      return preview();
    }
    function up(rawStart,x=80){
      pointer(doc,"pointerup",pixel(rawStart+grab),"mouse",x);
      frame();
    }
    function scroll(left,paint=true){
      viewport.scrollLeft=left;
      const event=new Event("scroll");
      Object.defineProperty(event,"target",{value:viewport});
      doc.dispatchEvent(event);
      if(paint)frame();
      return preview();
    }
    return {move,up,scroll};
  }
  return {lane,lanes,viewport,writes,holds:()=>holds,drag,gesture,track,resolve,unmount:()=>controller.abort()};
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

function checkFrame(f,track,rawStart,shownStart,duration,column=0,x=80){
  const shown=track.move(rawStart,x);
  assert.ok(shown,"a drag preview should be visible");
  const midnight=wallTime(f.lanes[column].dataset.date,"00:00");
  const at=minutes=>new Date(midnight+minutes*60_000).toISOString();
  assert.deepEqual(shown,{column,start:shownStart,label:at(shownStart)+"–"+at(shownStart+duration)+" · Sample"},
    "raw start "+rawStart+", x="+x);
}

function checkWrite(f,delta,duration,column=0){
  assert.equal(f.writes.length,1,"only the release may save");
  const [target]=f.writes;
  assert.equal(target.delta,delta);
  assert.equal(target.minutes,duration);
  assert.equal(target.cell,f.lanes[column]);
}

test("a held quarter-hour resists boundary jitter in both directions but allows a deliberate crossing and return",t=>{
  for(const hourHeight of [36,56,144]){
    const f=setup(false,600,{duration:30,hourHeight});t.after(f.unmount);
    const track=f.track(12);
    checkFrame(f,track,615,615,30);
    for(const input of [622.3,622.7,622.25,622.75])checkFrame(f,track,input,615,30);
    checkFrame(f,track,630,630,30);
    for(const input of [622.7,622.3,622.8,622.25])checkFrame(f,track,input,630,30);
    checkFrame(f,track,615,615,30);
    assert.equal(f.writes.length,0);
    track.up(615);
    checkWrite(f,15,30);
  }
});

test("both the start-aligned and end-aligned placements of a 20-minute task remain reachable and stable",t=>{
  for(const grab of [1,19]){
    const f=setup(false,610,{duration:20});t.after(f.unmount);
    const track=f.track(grab);
    checkFrame(f,track,595,595,20);
    for(const input of [597.35,597.65,597.4,597.6])checkFrame(f,track,input,595,20);
    checkFrame(f,track,600,600,20);
    for(const input of [597.65,597.35,597.6,597.4])checkFrame(f,track,input,600,20);
    checkFrame(f,track,595,595,20);
    track.up(595);
    checkWrite(f,-15,20);
  }
});

test("a subpixel release just across the actual switching point saves the last visible slot",t=>{
  const probe=setup(false,600,{duration:30});t.after(probe.unmount);
  const sampling=probe.track(10);
  checkFrame(probe,sampling,615,615,30);
  const path=[];
  let switchAt;
  for(let raw=615.5;raw<=630;raw+=0.5){
    const preview=sampling.move(raw);
    if(preview.start===630){switchAt=raw;break;}
    assert.equal(preview.start,615);
    path.push(raw);
  }
  assert.ok(switchAt,"a deliberate approach must eventually enter the next slot");
  const f=setup(false,600,{duration:30});t.after(f.unmount);
  const track=f.track(10);
  checkFrame(f,track,615,615,30);
  for(const raw of path)checkFrame(f,track,raw,615,30);
  track.up(switchAt+0.125);
  checkWrite(f,15,30);
});

test("a fast, long final gesture commits the release coordinates even if the last pointermove has not painted",t=>{
  const f=setup(false,600,{duration:30});t.after(f.unmount);
  const track=f.track(10);
  checkFrame(f,track,615,615,30);
  checkFrame(f,track,630,630,30);
  assert.equal(track.move(690,280,false).start,630);
  assert.equal(f.writes.length,0);
  track.up(705,280);
  checkWrite(f,1440+105,30,1);
});

test("lateral drift near the column boundary keeps the day until the user crosses deliberately",t=>{
  const f=setup(false,600,{duration:30});t.after(f.unmount);
  const track=f.track(12);
  checkFrame(f,track,615,615,30,0,180);
  for(const x of [198.5,200.8,199.3,200.7])checkFrame(f,track,615,615,30,0,x);
  checkFrame(f,track,615,615,30,1,218);
  for(const x of [201.4,199.3,200.8,199.4])checkFrame(f,track,615,615,30,1,x);
  checkFrame(f,track,615,615,30,0,180);
  checkFrame(f,track,615,615,30,1,218);
  checkFrame(f,track,615,615,30,1,200.3);
  track.up(615,199.5);
  checkWrite(f,1455,30,1);
});

test("horizontal motion with small vertical noise preserves the original minutes and seconds across days",t=>{
  for(const crossDay of [false,true]){
    const f=setup(false,607.25,{duration:20});t.after(f.unmount);
    const track=f.track(10);
    for(const [x,raw] of [[88,607.6],[91,606.85],[95,608.05]])checkFrame(f,track,raw,607.25,20,0,x);
    if(crossDay)checkFrame(f,track,607.8,607.25,20,1,240);
    track.up(607.9,crossDay?241:95);
    if(crossDay)checkWrite(f,1440,20,1);
    else assert.equal(f.writes.length,0);
  }
});

test("scrolling sideways under a stationary mouse locates the new day in the frame and on immediate release",t=>{
  for(const paint of [true,false]){
    const f=setup(false,600,{duration:30,visibleColumns:1});t.after(f.unmount);
    const track=f.track(10);
    checkFrame(f,track,615,615,30,0,130);
    const shown=track.scroll(150,paint);
    assert.equal(shown.column,paint?1:0);
    assert.equal(shown.start,615);
    track.up(615,130);
    checkWrite(f,1455,30,1);
  }
});

test("the 20-minute card resists ±0.8 px of jitter between 10:10 and 10:15 at 36 px per hour",t=>{
  const hourHeight=36, noise=0.8*60/hourHeight;
  const f=setup(false,595,{duration:20,hourHeight});t.after(f.unmount);
  const track=f.track(10),midpoint=612.5;
  checkFrame(f,track,610,610,20);
  for(const sign of [-1,1,-1,1])checkFrame(f,track,midpoint+sign*noise,610,20);
  checkFrame(f,track,615,615,20);
  for(const sign of [1,-1,1,-1])checkFrame(f,track,midpoint+sign*noise,615,20);
  checkFrame(f,track,610,610,20);
  track.up(610);
  checkWrite(f,15,20);
});

test("inexact return to within 0.9 px of a 10:07 pickup displays the original time and saves no move",t=>{
  for(const hourHeight of [36,60]){
    for(const direction of [-1,1]){
      const f=setup(false,607,{duration:15,hourHeight});t.after(f.unmount);
      const track=f.track(8);
      const away=direction>0?630:585;
      checkFrame(f,track,away,away,15);
      // The pointer approaches its original location, but no event lands on it.
      checkFrame(f,track,607+direction*0.9*60/hourHeight,607,15);
      checkFrame(f,track,607+direction*0.8*60/hourHeight,607,15);
      track.up(607+direction*0.85*60/hourHeight);
      assert.equal(f.writes.length,0);
    }
  }
});
