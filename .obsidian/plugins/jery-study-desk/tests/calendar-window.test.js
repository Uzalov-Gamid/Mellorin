const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm");
const obsidian=Object.fromEntries(["Plugin","ItemView","MarkdownRenderChild","Modal"].map(name=>[name,class {}]));
const Calendar=vm.runInNewContext(fs.readFileSync(require.resolve("../main.js"),"utf8")+"\nWeekCalendar",
  {module:{},require:name=>name==="obsidian"?obsidian:require(name)});

test("only the visible popout claims its saved date, task and scroll after window adoption",()=>{
  const main={},floating={},saved={date:"2027-01-02",selected:"2027-01-03",arrangeOpen:true,
    scroll:{x:10,y:180},task:{id:"example",date:"2027-01-03",at:"12345"}};
  const calendar=Object.create(Calendar.prototype);
  const seeds=new WeakMap([[floating,saved]]),modes=[];
  Object.assign(calendar,{setExpanded:(value,focus)=>modes.push([value,focus]),app:{workspace:{containerEl:{ownerDocument:main}},loadLocalStorage:()=>null},
    panel:{ownerDocument:main,clientWidth:400},plugin:{calendarWindowSeeds:seeds},desk:{selectDate(date){this.date=date;}}});
  calendar.initializeCalendarWindow();
  calendar.panel.ownerDocument=floating;calendar.panel.clientWidth=0;
  calendar.initializeCalendarWindow();
  assert.ok(seeds.has(floating));assert.equal(calendar.windowInitialized,undefined);
  assert.deepEqual(modes,[]);
  calendar.panel.clientWidth=400;calendar.initializeCalendarWindow();
  assert.equal(calendar.chosenStart,saved.date);assert.equal(calendar.desk.date,saved.selected);
  assert.equal(calendar.reopenTask,saved.task);assert.equal(calendar.initialViewport,saved.scroll);
  assert.equal(seeds.has(floating),false);
  calendar.desk.date="2027-01-04";calendar.initializeCalendarWindow();
  assert.equal(calendar.desk.date,"2027-01-04");
  assert.deepEqual(modes,[[true,false]]);
});

test("an explicitly saved page view survives reload in an existing calendar window",()=>{
  const calendar=Object.create(Calendar.prototype);
  const doc={},saved={date:"2027-02-01",fillWindow:false};
  Object.assign(calendar,{app:{workspace:{containerEl:{ownerDocument:{}}},loadLocalStorage:()=>saved},
    panel:{ownerDocument:doc,clientWidth:360},plugin:{},setExpanded(){throw Error("unexpected fill");},
    desk:{selectDate(date){this.date=date;}}});
  calendar.initializeCalendarWindow();
  assert.equal(calendar.desk.date,saved.date);
});

test("Fill window keeps geometry, scroll and window controls local to the originating document",()=>{
  const doc=new EventTarget();
  doc.defaultView={AbortController};
  doc.body={appendChild(panel){panel.parentElement=this;}};
  doc.documentElement={requestFullscreen(){throw Error("unexpected fullscreen request");}};
  doc.fullscreenEnabled=true;
  doc.exitFullscreen=()=>{throw Error("unexpected fullscreen exit");};
  let picker=false;
  doc.querySelector=()=>picker?{}:null;
  const host={prepend(panel){panel.parentElement=this;}},vp={scrollTop:378,scrollLeft:18};
  const classes=new Set(),panel={ownerDocument:doc,parentElement:host,querySelector:()=>vp,
    addClass:name=>classes.add(name),removeClass:name=>classes.delete(name)};
  const calendar=Object.create(Calendar.prototype),observed=[];
  Object.assign(calendar,{host,panel,desk:{},scheduleWindowSave(){},plugin:{
    refreshWindowChrome(win){assert.equal(win,doc.defaultView);observed.push(panel.parentElement===doc.body);}
  }});
  function escape(){
    const event=Object.assign(new Event("keydown",{cancelable:true}),{key:"Escape"});
    doc.dispatchEvent(event);return event.defaultPrevented;
  }
  calendar.setExpanded(true);
  assert.equal(panel.parentElement,doc.body);assert.ok(classes.has("wc-expanded"));
  assert.deepEqual(vp,{scrollTop:378,scrollLeft:18});
  vp.scrollTop=510;picker=true;
  assert.equal(escape(),false);assert.equal(calendar.expanded,true);
  picker=false;
  assert.equal(escape(),true);assert.equal(panel.parentElement,host);
  assert.equal(vp.scrollTop,510);assert.equal(classes.has("wc-expanded"),false);
  assert.deepEqual(observed,[true,false]);assert.equal(escape(),false);
});

test("a block caption gives a neighbouring lane back when zoom brings its task into the header",()=>{
  let zoom=126;
  const caption={clearMinutes:[10,0,40],style:{setProperty(key,value){this[key]=value;}}};
  const container={querySelectorAll:()=>[caption],ownerDocument:{defaultView:{getComputedStyle:()=>({
    height:"19.55px",getPropertyValue:()=>zoom+"px"
  })}}};
  const calendar=Object.create(Calendar.prototype);
  calendar.sizeBlockCaptions(container);
  assert.equal(caption.style["--wc-caption-extra"],"1");
  zoom=48;
  calendar.sizeBlockCaptions(container);
  assert.equal(caption.style["--wc-caption-extra"],"0");
});
