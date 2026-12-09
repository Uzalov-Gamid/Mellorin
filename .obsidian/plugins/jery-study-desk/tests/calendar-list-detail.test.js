const test=require("node:test");
const assert=require("node:assert/strict");
const {viewOptions,boardColumns,viewData,preference}=require("../calendar-navigation");

test("list views honor TickTick defaults and keep each scope's explicit display choices",()=>{
  const directory={listViews:{a:"board",b:"timeline"},folderViews:{work:"board"}};
  const old=preference({selected:"p/a"});
  assert.equal(viewOptions(old,"p/a",directory).mode,"board");
  assert.equal(viewOptions(old,"f/work",directory).mode,"board");
  assert.equal(viewOptions(old,"all",directory).mode,"list");
  const restored=preference({listOptions:{"p/a":{mode:"list",showCompleted:true,hideDetails:true},"p/b":{mode:"unknown"}}});
  assert.deepEqual(viewOptions(restored,"p/a",directory),{mode:"list",showCompleted:true,hideDetails:true,boardWidth:"medium",showInputBox:false,boardSort:{field:"manual"},boardGroup:"custom"});
  assert.deepEqual(viewOptions(restored,"p/b",directory),{mode:"timeline",showCompleted:false,hideDetails:false,boardWidth:"medium",showInputBox:false,boardSort:{field:"manual"},boardGroup:"custom"});
});

test("board preserves the ordered empty columns and combines unassigned tasks with the first column",()=>{
  const records=[{id:"a",title:"A",sortOrder:2},{id:"b",title:"B",columnId:"tasks",sortOrder:1},
    {id:"c",title:"Child",parent:"a",columnId:"goals"}];
  const columns=boardColumns(records,"p",{tasks:"Tasks",goals:"Goals",later:"Later"});
  assert.deepEqual(columns.map(c=>[c.title,c.roots.map(n=>n.record.id)]),[["Tasks",["b","a"]],["Goals",[]],["Later",[]]]);
  assert.equal(columns[0].roots[1].children[0].record.id,"c");
  assert.equal(boardColumns([],"empty")[0].key,"");
});

test("displaying completed records keeps the open sidebar counts and omits deleted tasks",()=>{
  const record={id:"open",title:"Open",pid:"p",status:0};
  const tasks={open:record,closed:{...record,id:"closed",title:"Closed",status:2},removed:{...record,id:"removed",status:2,deleted:true}};
  const week={projects:{p:"Example"},days:[]};
  const go=show=>viewData(tasks,week,{},"2026-12-10","p/p","",[],new Map(),show);
  assert.deepEqual(go(false).results.map(r=>r.id),["open"]);
  assert.deepEqual(go(true).results.map(r=>r.id),["open","closed"]);
  assert.equal(go(true).counts.get("p/p"),1);
});

test("the list inspector uses the existing editor without locking the calendar's transient popup route",()=>{
  const fs=require("node:fs"),vm=require("node:vm");
  const obsidian=Object.fromEntries(["Plugin","ItemView","MarkdownRenderChild","Modal"].map(name=>[name,class {}]));
  const Calendar=vm.runInNewContext(fs.readFileSync(require.resolve("../main.js"),"utf8")+"\nWeekCalendar",
    {module:{},require:name=>name==="obsidian"?obsidian:require(name)});
  const calendar=Object.create(Calendar.prototype);
  const dock={},record={id:"selected",pid:"p"},entry={at:"1820000000"},options={dock,record,entry};
  const popup={close(){assert.fail("Opening a list detail must not close a floating editor");}};
  const inspector={close(){}};
  calendar.taskPopup=popup;
  calendar.plugin={calendarTaskPopover(instance,received,dependencies){
    assert.equal(instance,calendar);assert.equal(received,options);
    assert.equal(typeof dependencies.openEditor,"function");
    return inspector;
  }};
  assert.equal(calendar.openCalendarTask(options),inspector);
  assert.equal(calendar.taskPopup,popup);
  assert.equal(calendar.selectedCalendarTask,undefined);
});

const board=require("../calendar-board");
function fixture(records=[],sections={a:"Today",b:"Next",c:"Later"}){
  let storage={};
  const calls=[],events=[];
  const app={loadLocalStorage:key=>structuredClone(storage[key]),saveLocalStorage:(key,value)=>{storage[key]=structuredClone(value);},
    workspace:{trigger(event,pid){events.push([event,pid]);}}};
  const columns=()=>board.projectColumns(boardColumns(records,"p",sections),board.visibleLayout(app,"p"));
  const invoke=async request=>{calls.push(request);return request.action==="createSection"?{id:"server-id"}:{};};
  return {app,calls,events,columns,view:fn=>board.controller(app,"p",columns(),fn||invoke),sections,records};
}
const task=(id,extra={})=>({id,title:id,pid:"p",status:0,...extra});
const ids=columns=>columns.map(c=>[c.key,c.roots.map(n=>n.record.id)]);

test("sections use the returned TickTick ID, retain local positions on reload and accept remote renames",async()=>{
  const f=fixture();
  const request="2d2ec9c5-fa48-4bb3-89d7-821d00ed8aab";
  await f.view().create("  Study  ","b",false,request);
  assert.deepEqual(f.calls,[{action:"createSection",projectId:"p",name:"Study",request}]);
  assert.deepEqual(f.columns().map(c=>c.key),["a","server-id","b","c"]);
  await f.view().rename("server-id","Projects");
  assert.deepEqual(f.calls[1],{action:"renameSection",projectId:"p",columnId:"server-id",name:"Projects",before:"Study"});
  assert.equal(f.columns()[1].title,"Projects");
  f.sections["server-id"]="Study";
  board.reconcile(f.app,"p",f.sections,[]);
  assert.equal(f.columns()[1].title,"Projects");
  f.sections["server-id"]="Projects";
  board.reconcile(f.app,"p",f.sections,[]);
  f.sections["server-id"]="From phone";
  assert.equal(f.columns()[1].title,"From phone");
  f.view().moveSection("a","c",true);
  assert.deepEqual(f.columns().map(c=>c.key),["server-id","b","c","a"]);
  assert.equal(f.calls.length,2);
});

test("inserting to the right of a section leaves unassigned tasks in their original section",async()=>{
  const f=fixture([task("unassigned")]);
  await f.view().create("Research","b",true);
  f.view().moveSection("a","c",true);
  assert.deepEqual(ids(f.columns()),[["b",[]],["server-id",[]],["c",[]],["a",["unassigned"]]]);
  const empty=fixture([task("before-board")],{});
  await empty.view().create("Tasks","",true);
  assert.deepEqual(ids(empty.columns()),[["server-id",["before-board"]]]);
});

test("moving a scheduled recurring card is immediate, preserves its schedule and reconciles the server echo",async()=>{
  const record=task("dinner",{start:"2026-12-10T20:00:00+03:00",end:"2026-12-10T20:15:00+03:00",columnId:"a",repeat:"RRULE:FREQ=DAILY"});
  const f=fixture([Object.freeze(record),task("before",{columnId:"b"}),task("after",{columnId:"b"})]),requests=[];
  let accept;
  const moving=f.view(req=>{requests.push(req);return new Promise(resolve=>{accept=resolve;});}).moveCard(record,"a","b","before",false);
  assert.deepEqual(ids(f.columns()),[["a",[]],["b",["after","dinner","before"]],["c",[]]]);
  assert.deepEqual(requests,[{action:"moveCard",projectId:"p",columnId:"b",taskId:"dinner",before:"a"}]);
  assert.equal(board.layout(f.app,"p").cards.dinner,undefined);
  accept();await moving;
  assert.equal(board.layout(f.app,"p").cards.dinner.value,"b");
  assert.equal(f.columns()[1].roots[1].record,record);
  f.records[0]={...record,columnId:"b"};board.reconcile(f.app,"p",f.sections,f.records);
  assert.equal(board.layout(f.app,"p").cards.dinner,undefined);
  f.records[0]={...record,columnId:"c"};assert.deepEqual(ids(f.columns())[2],["c",["dinner"]]);
});

test("failed moves restore the original card while other cards remain placed; repeated gestures send once",async()=>{
  const one=task("one",{columnId:"a"}),two=task("two",{columnId:"a"});
  const f=fixture([one,two]);let reject;
  const slow=f.view(()=>new Promise((resolve,fail)=>{reject=fail;})).moveCard(one,"a","b");
  await assert.rejects(f.view().moveCard(one,"b","c"),/still saving/);
  await f.view().moveCard(two,"a","c");
  reject(Error("Network unavailable"));
  await assert.rejects(slow,/Network unavailable/);
  assert.deepEqual(ids(f.columns()),[["a",["one"]],["b",[]],["c",["two"]]]);
});

test("reordering a card within a section persists locally, without a remote edit or project transfer",async()=>{
  const first=task("first"),second=task("second"),f=fixture([first,second]);
  await f.view().moveCard(second,"a","a","first");
  await f.view().moveCard({...first,pid:"other"},"a","b");
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(ids(f.columns())[0],["a",["second","first"]]);
});

test("a subtask can move independently between sections without changing its parent or hiding its own children",async()=>{
  const parent=task("project"),child=task("step",{parent:"project"}),leaf=task("exercise",{parent:"step"});
  const f=fixture([parent,child,leaf]);
  await f.view().moveCard(child,"a","b");
  assert.deepEqual(ids(f.columns()),[["a",["project"]],["b",["step"]],["c",[]]]);
  assert.equal(f.columns()[1].roots[0].children[0].record,leaf);
  f.records[1]={...child,columnId:"b"};board.reconcile(f.app,"p",f.sections,f.records);
  assert.deepEqual(ids(f.columns()),[["a",["project"]],["b",["step"]],["c",[]]]);
  assert.equal(f.columns()[1].roots[0].record.parent,"project");
});

test("a section cannot be created under an invented remote ID",async()=>{
  const f=fixture();
  await assert.rejects(f.view(async()=>({})).create("Study","a"),/section ID/);
  assert.deepEqual(f.columns().map(c=>c.key),["a","b","c"]);
});

test("rapidly moving a task back does not acknowledge the second move against a stale snapshot",async()=>{
  const record=task("card",{columnId:"a",version:"first"}),f=fixture([record]);
  await f.view().moveCard(record,"a","b");
  await f.view().moveCard(record,"b","a");
  board.reconcile(f.app,"p",f.sections,f.records);
  assert.equal(board.layout(f.app,"p").cards.card.value,"a");
  f.records[0]={...record,columnId:"b",version:"second"};
  board.reconcile(f.app,"p",f.sections,f.records);
  assert.equal(ids(f.columns())[0][1][0],"card");
  f.records[0]={...record,version:"third"};board.reconcile(f.app,"p",f.sections,f.records);
  assert.equal(board.layout(f.app,"p").cards.card,undefined);
});

test("moving between known server sort orders sends the signed integer including zero, without scheduling fields",async()=>{
  const moving=task("move",{columnId:"a",sortOrder:90}),before=task("before",{columnId:"b",sortOrder:-100}),after=task("after",{columnId:"b",sortOrder:100});
  const f=fixture([moving,before,after]);
  await f.view().moveCard(moving,"a","b","before",true);
  assert.deepEqual(f.calls,[{action:"moveCard",projectId:"p",columnId:"b",taskId:"move",sortOrder:0,before:"a"}]);
  assert.deepEqual(ids(f.columns())[1],["b",["before","move","after"]]);
  await f.view().moveCard(after,"b","b","before",true);
  assert.equal(f.calls[1].sortOrder,-50);
  assert.deepEqual(ids(f.columns())[1],["b",["before","after","move"]]);
  f.records[0]={...moving,columnId:"b",sortOrder:0};f.records[2]={...after,sortOrder:-50};
  board.reconcile(f.app,"p",f.sections,f.records);
  assert.deepEqual(board.layout(f.app,"p").sorts,{});
  f.records[0]={...moving,columnId:"b",sortOrder:-200};
  assert.deepEqual(ids(f.columns())[1],["b",["move","before","after"]]);
});

test("inserting between consecutive server orders never rewrites neighbouring tasks",async()=>{
  const moving=task("move",{columnId:"a",sortOrder:0});
  const f=fixture([moving,task("before",{columnId:"b",sortOrder:19}),task("after",{columnId:"b",sortOrder:20})]);
  await f.view().moveCard(moving,"a","b","before",true);
  assert.deepEqual(f.calls,[{action:"moveCard",projectId:"p",columnId:"b",taskId:"move",before:"a"}]);
  assert.deepEqual(ids(f.columns())[1],["b",["before","move","after"]]);
});


test("boards never submit a journal's provisional task ID to TickTick",async()=>{
  const record=task("local-123",{columnId:"a"}),f=fixture([record]);
  await f.view().moveCard(record,"a","b");
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(ids(f.columns())[0],["a",["local-123"]]);
});

test("returning a child to its parent lets it follow the parent's next move",async()=>{
  const parent=task("parent"),child=task("child",{parent:"parent"}),f=fixture([parent,child]);
  await f.view().moveCard(child,"a","b");f.records[1]={...child,columnId:"b"};
  board.reconcile(f.app,"p",f.sections,f.records);
  await f.view().moveCard(f.records[1],"b","a");f.records[1]={...child,columnId:"a"};
  board.reconcile(f.app,"p",f.sections,f.records);
  await f.view().moveCard(parent,"a","c");
  assert.deepEqual(ids(f.columns()),[["a",[]],["b",[]],["c",["parent"]]]);
  assert.equal(f.columns()[2].roots[0].children[0].record.id,"child");
});

test("the Board opens one independent task window per occurrence and keeps the originating calendar leaf",async()=>{
  const primary={},windows=[],revealed=[],record=task("parent"),app={workspace:{
    containerEl:{ownerDocument:primary},getLeavesOfType:type=>windows.filter(leaf=>leaf.type===type),
    getLeaf(location){
      assert.equal(location,"window");
      const leaf={view:{containerEl:{ownerDocument:{}},getState(){return leaf.state;}},
        async setViewState(spec){leaf.type=spec.type;leaf.state=spec.state;},
        detach(){assert.fail("The task window should remain open");}};
      windows.push(leaf);return leaf;
    },async revealLeaf(leaf){revealed.push(leaf);}
  }};
  const calendar={app,localModel:{tasks:{parent:record}}};
  const [a,b]=await Promise.all([board.openTaskWindow(calendar,record,{at:123}),board.openTaskWindow(calendar,record,{at:"123"})]);
  assert.equal(a,b);assert.equal(windows.length,1);assert.deepEqual(a.state,{id:"parent",at:"123",board:true});
  assert.equal(await board.openTaskWindow(calendar,record,{at:"123"}),a);
  const c=await board.openTaskWindow(calendar,task("unsynced"));assert.equal(windows.length,2);
  assert.equal(c.state.snapshot.id,"unsynced");assert.deepEqual(revealed,[a,a,c]);
});

test("task windows show active and completed children and navigate within the same window",async()=>{
  const created=[],states=[],record=task("parent",{parent:"grandparent"}),leaf={setViewState:spec=>states.push(spec)};
  function host(){return {createEl(tag,opts){const el={...host(),tag,...opts,classList:{add(){}}};created.push(el);return el;}};}
  const rows=[record,task("grandparent"),task("step2",{parent:"parent",sortOrder:20,status:2}),task("step1",{parent:"parent",sortOrder:10}),
    task("hidden",{parent:"parent",deleted:true}),task("other",{pid:"other",parent:"parent"})];
  board.renderTaskChildren(host(),record,Object.fromEntries(rows.map(r=>[r.id,r])),leaf);
  assert.deepEqual(created.filter(n=>n.tag==="button").map(n=>n.text),["grandparent","step1","step2"]);
  created.find(n=>n.text==="step1").onclick();
  assert.deepEqual(states,[{type:"jery-task-detail",active:true,state:{id:"step1",at:"",board:true}}]);
});


test("board column width belongs to the selected list and earlier preferences keep the medium layout",()=>{
  const choices={"p/a":{mode:"board",boardWidth:"small"},"p/b":{mode:"board",boardWidth:"large"},
    "p/bad":{mode:"board",boardWidth:400}};
  const restored=preference(JSON.parse(JSON.stringify({listOptions:choices})));
  assert.equal(viewOptions(restored,"p/a",{}).boardWidth,"small");
  assert.equal(viewOptions(restored,"p/b",{}).boardWidth,"large");
  assert.equal(viewOptions(restored,"p/new",{}).boardWidth,"medium");
  assert.equal(viewOptions(restored,"p/bad",{}).boardWidth,"medium");
});

test("the top Board plus inserts before the first column and the trailing Add Section appends after the last",()=>{
  const f=fixture(),state={},nodes=[];
  const doc={defaultView:{}};
  function el(tag,opts={}){
    const node={tag,...opts,ownerDocument:doc,dataset:{},createEl:el,createDiv:opts=>el("div",opts),
      setAttribute(){},addEventListener(){}};
    nodes.push(node);return node;
  }
  const view=board.renderBoard(el("main"),{columns:f.columns(),projectId:"p",state,calendar:{app:f.app},
    iconButton:(parent,label,glyph,action)=>Object.assign(el("button",{text:label}),{onclick:action}),
    drawRow(){},redraw(){},command:async()=>{}});
  view.addSection();assert.equal(state.boardEditor.anchor,"a");assert.equal(state.boardEditor.side,false);
  nodes.find(n=>n.cls==="wc-board-add").onclick();
  assert.equal(state.boardEditor.anchor,"c");assert.equal(state.boardEditor.side,true);
  nodes.find(n=>n.text==="Add section before Next").onclick();
  assert.equal(state.boardEditor.anchor,"b");assert.equal(state.boardEditor.side,false);
});

test("persistent quick input is opt-in and scoped to each list",()=>{
  const state=preference({listOptions:{"p/a":{showInputBox:true},"p/b":{showInputBox:false}}});
  assert.equal(viewOptions(state,"p/a",{}).showInputBox,true);
  assert.equal(viewOptions(state,"p/b",{}).showInputBox,false);
  assert.equal(viewOptions(state,"p/other",{}).showInputBox,false);
});

test("card context edits preserve undated tasks, check the destination, and pass recurrence to the normal scope picker",async()=>{
  const {changeCard}=require("../calendar-board-menu"),calls=[];
  const todo=task("undated",{start:null,end:null,priority:0,version:"v1",body:"My text"});
  const repeat=task("dinner",{start:"2026-12-10T20:00:00+03:00",end:"2026-12-10T20:15:00+03:00",repeatFlag:"RRULE:FREQ=DAILY"});
  const calendar={arranger:{catalogue:()=>({tasks:{undated:todo,dinner:repeat},week:{projects:{p:"Work",next:"Study"}}})},
    occurrenceForm:(r,e)=>({...r,series:!!r.repeatFlag,base:{pid:r.pid,start:r.start,end:r.end}}),
    async saveCalendarForm(...args){calls.push(args);return true;}};
  await changeCard(calendar,"undated",null,{priority:5});
  const [op,req]=calls[0];assert.equal(op,"update");assert.equal(req.priority,5);
  assert.equal(req.start,null);assert.equal(req.end,null);assert.equal(req.body,"My text");
  await assert.rejects(changeCard(calendar,"undated",null,{targetPid:"missing"}),/existing list/);
  const entry={id:"dinner",at:"1796922000"};
  await changeCard(calendar,"dinner",entry,{targetPid:"next"});
  assert.equal(calls[1][1].targetPid,"next");assert.equal(calls[1][1].start,repeat.start);
  assert.equal(calls[1][3],entry);assert.equal(calls[1][4].series,true);
  await changeCard(calendar,"undated",null,{priority:0});assert.equal(calls.length,2);
});

test("closing the active Board task returns to its source leaf without taking focus from another task or application",async()=>{
  for(const [active,foreground] of [[true,true],[true,false],[false,true]]){
    const events=new Map(),restored=[],focused=[],targetWindow=new EventTarget();
    const card={isConnected:true,focus:()=>focused.push("card"),closest:()=>({dataset:{task:"sample"}})};
    const sourceDoc={activeElement:card,hasFocus:()=>false,defaultView:{focus:()=>focused.push("window")}};
    const source={view:{containerEl:{ownerDocument:sourceDoc,isConnected:true}}};
    const panel={ownerDocument:sourceDoc,isConnected:true},other={};
    const targetDoc={defaultView:targetWindow,hasFocus:()=>foreground};
    const leaf={view:{getState:()=>({}),getViewType:()=>"jery-task-detail",containerEl:{ownerDocument:targetDoc}},
      setViewState:async()=>{}};
    const workspace={activeLeaf:source,containerEl:{ownerDocument:{hasFocus:()=>false}},getLeavesOfType:()=>[],
      getLeaf:()=>leaf,revealLeaf:async selected=>{workspace.activeLeaf=selected;},
      setActiveLeaf:(selected,options)=>restored.push([selected,options]),
      on:(event,fn)=>{events.set(event,fn);return event;},offref:event=>events.delete(event)};
    await board.openTaskWindow({app:{workspace},panel},task("sample"));
    if(!active)workspace.activeLeaf=other;
    events.get("window-close")(null,targetWindow);await Promise.resolve();
    assert.deepEqual(restored,active?[[source,{focus:false}]]:[]);
    assert.deepEqual(focused,active&&foreground?["window","card"]:[]);
    assert.equal(events.size,0);
  }
});
