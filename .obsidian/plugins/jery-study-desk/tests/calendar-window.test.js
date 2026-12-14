const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm");
const obsidian=Object.fromEntries(["Plugin","ItemView","MarkdownRenderChild","Modal"].map(name=>[name,class {}]));
const {Calendar,Plugin}=vm.runInNewContext(fs.readFileSync(require.resolve("../main.js"),"utf8")+"\n({Calendar:WeekCalendar,Plugin:module.exports})",
  {module:{},require:name=>name==="obsidian"?obsidian:require(name)});

test("only the visible popout claims its saved date, task and scroll after window adoption",()=>{
  const main={},floating={},saved={date:"2027-01-02",selected:"2027-01-03",arrangeOpen:true,
    scroll:{x:10,y:180},task:{id:"example",date:"2027-01-03",at:"12345"}};
  const calendar=Object.create(Calendar.prototype);
  const host={},leaf={view:{containerEl:{ownerDocument:main,contains:el=>el===host}}};
  const seeds=new WeakMap([[leaf,saved]]),modes=[];
  Object.assign(calendar,{host,setExpanded:(value,focus)=>modes.push([value,focus]),
    app:{workspace:{containerEl:{ownerDocument:main},getLeavesOfType:()=>[leaf]},loadLocalStorage:()=>null},
    panel:{ownerDocument:main,clientWidth:400},plugin:{calendarWindowSeeds:seeds},desk:{selectDate(date){this.date=date;}}});
  calendar.initializeCalendarWindow();
  calendar.panel.ownerDocument=floating;leaf.view.containerEl.ownerDocument=floating;calendar.panel.clientWidth=0;
  calendar.initializeCalendarWindow();
  assert.ok(seeds.has(leaf));assert.equal(calendar.windowInitialized,undefined);
  assert.deepEqual(modes,[]);
  calendar.panel.clientWidth=400;calendar.initializeCalendarWindow();
  assert.equal(calendar.chosenStart,saved.date);assert.equal(calendar.desk.date,saved.selected);
  assert.equal(calendar.reopenTask,saved.task);assert.equal(calendar.initialViewport,saved.scroll);
  assert.equal(seeds.has(leaf),false);
  calendar.desk.date="2027-01-04";calendar.initializeCalendarWindow();
  assert.equal(calendar.desk.date,"2027-01-04");
  assert.deepEqual(modes,[[true,false]]);
});

test("an explicitly saved page view survives reload in an existing calendar window",()=>{
  const calendar=Object.create(Calendar.prototype);
  const doc={},saved={date:"2027-02-01",fillWindow:false},leaf={view:{containerEl:{contains:()=>true}}};
  Object.assign(calendar,{app:{workspace:{containerEl:{ownerDocument:{}},getLeavesOfType:()=>[leaf]},loadLocalStorage:()=>saved},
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

test("fitting the calendar columns resizes block captions and updates the visible days",()=>{
  let zoom=126;
  const caption={firstStartMinutes:60,clearMinutes:[10,0,40],parentElement:{classList:{toggle(){}}},
    style:{setProperty(key,value){this[key]=value;}}};
  const container={querySelector:()=>({clientWidth:840}),querySelectorAll:()=>[caption],ownerDocument:{defaultView:{getComputedStyle:()=>({
    lineHeight:"19.55px",getPropertyValue:()=>zoom+"px"
  })}}};
  let layouts=0;
  const calendar=Object.assign(Object.create(Calendar.prototype),{
    panel:container,week:{},plugin:{calendarBlocks:require("../calendar-blocks")},
    initializeCalendarWindow(){},updateSidePanels(){},restoreWindowScroll(){},updateVisibleDays(){layouts++;}
  });
  calendar.fitColumns();
  assert.equal(caption.style["--wc-caption-extra"],"1");
  zoom=48;
  calendar.fitColumns();
  assert.equal(caption.style["--wc-caption-extra"],"0");
  assert.equal(layouts,2);
});

test("plugin unload owns cached Markdown calendars and releases their body-level panels",()=>{
  const plugin=Object.create(Plugin.prototype),cleanup=[],disposed=[];
  plugin.registerMarkdownCodeBlockProcessor=()=>{};
  plugin.register=fn=>cleanup.push(fn);
  plugin.registerCalendarViews();
  const owned=plugin.calendarViews;
  for(const name of ["main","popout"]){
    const body=new Set([name]);
    const calendar={
      rememberExpandedView(){assert.ok(body.has(name));},
      unload(){body.delete(name);owned.delete(this);disposed.push(name);}
    };
    owned.add(calendar);
  }
  cleanup.pop()();
  assert.deepEqual(disposed,["main","popout"]);
  assert.equal(owned.size,0);
  assert.equal(plugin.calendarViews,null);
});

test("reloading a filled main-window leaf transfers its route once without replacing the popout preference",()=>{
  const main={},host={},other={},leaf={view:{containerEl:{contains:el=>el===host}}};
  const prefs=()=>{throw Error("the main window must not claim or change the popout preference");};
  const app={workspace:{containerEl:{ownerDocument:main},getLeavesOfType:()=>[leaf]},loadLocalStorage:prefs,saveLocalStorage:prefs};
  const state={date:"2026-12-01",selected:"2026-12-03",scroll:{x:24,y:438},arrangeOpen:true};
  const prior=Object.assign(Object.create(Calendar.prototype),{expanded:true,host,app,panel:{ownerDocument:main,isConnected:true},windowPosition:()=>state});
  prior.rememberExpandedView();
  const modes=[];
  function render(host,width){
    return Object.assign(Object.create(Calendar.prototype),{host,app,panel:{ownerDocument:main,clientWidth:width},plugin:{},
      setExpanded:value=>modes.push(value),desk:{selectDate(date){this.date=date;}}});
  }
  render(other,300).initializeCalendarWindow();
  render(host,0).initializeCalendarWindow();
  assert.deepEqual(modes,[]);
  const next=render(host,300);
  next.initializeCalendarWindow();next.initializeCalendarWindow();next.saveWindowPosition();
  assert.deepEqual(modes,[true]);
  assert.equal(next.chosenStart,state.date);assert.equal(next.desk.date,state.selected);
  assert.equal(next.initialViewport,state.scroll);assert.equal(next.arrangeOpen,true);
  render(host,300).initializeCalendarWindow();
  assert.deepEqual(modes,[true]);
});

test("the saved scroll waits for a measurable grid and wins over the first layout pass",()=>{
  let frame,saveCount=0;
  const vp={scrollTop:0,scrollLeft:0,clientWidth:840,clientHeight:960,scrollHeight:960};
  const calendar=Object.assign(Object.create(Calendar.prototype),{initialViewport:{x:12,y:385},
    panel:{ownerDocument:{defaultView:{requestAnimationFrame:cb=>{frame=cb;return 1;}}},querySelector:()=>vp},
    scheduleWindowSave:()=>saveCount++});
  calendar.restoreWindowScroll();frame();
  assert.equal(calendar.initialViewport.y,385);
  vp.scrollHeight=2400;
  calendar.restoreWindowScroll();calendar.restoreWindowScroll();frame();
  assert.deepEqual([vp.scrollLeft,vp.scrollTop,saveCount],[12,385,1]);assert.equal(calendar.initialViewport,null);
});

test("returning to Obsidian delivers the latest atomic snapshot without a file-watcher event",async()=>{
  const plugin=Object.create(Plugin.prototype),renders=[];
  let snapshot={tasks:{a:{title:"Previous title"}}},mtime=1,release,commands=0,reads=0;
  plugin.autoRefreshEnabled=true;
  plugin.app={vault:{adapter:{
    async stat(){return {mtime,size:400};},
    async read(){reads++;return JSON.stringify(snapshot);}
  }},workspace:{trigger(name){
    assert.equal(name,"jery:calendar-snapshot");
    renders.push(plugin.readModel().then(model=>Object.keys(model.tasks).map(id=>model.tasks[id].title)));
  }}};
  plugin.command=()=>{commands++;return new Promise(resolve=>{release=resolve;});};
  assert.equal((await plugin.readModel()).tasks.a.title,"Previous title");
  const pending=plugin.refreshAutomatically();
  plugin.refreshAutomatically();
  snapshot={tasks:{b:{title:"New phone task"}}};mtime++;
  release();await pending;
  plugin.lastRefreshStarted=Date.now()-10000;
  plugin.refreshAutomatically();
  assert.equal(commands,1);
  assert.deepEqual(await Promise.all(renders),[["New phone task"]]);
  assert.equal(reads,2);
});
