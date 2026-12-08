const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm");
const browser=require("../task-browser"),boardMenu=require("../calendar-board-menu");

const obsidian=Object.fromEntries(["Plugin","ItemView","MarkdownRenderChild","Modal","Notice"].map(key=>[key,class {}]));
const src=fs.readFileSync(require.resolve("../main.js"),"utf8");
const {Plugin,taskAnchor,taskSchedule}=vm.runInNewContext(src+
  '\nzone="Europe/Moscow";({Plugin:module.exports,taskAnchor,taskSchedule})',
  {module:{},require:n=>n==="obsidian"?obsidian:require(n)});
const vaultName="Мой vault & архив";
const at=String(Date.parse("2032-01-11T22:15:00Z")/1000);
const repeat={id:"stable/id+A?x",pid:"test",title:"Read",status:0,repeatFlag:"FREQ=WEEKLY",
  project:"Study",schedule:"05.01 · 01:15",start:"2032-01-04T22:15:00Z",card:"related-study-page"};

class Element{
  constructor(options={}){this.textContent=options.text;this.attr=options.attr||{};this.href=options.href;this.children=[];this.style={setProperty(){}};}
  createEl(tag,opts){const el=new Element(opts);el.tag=tag;this.children.push(el);return el;}
  createDiv(opts){return this.createEl("div",opts);}
  createSpan(opts){return this.createEl("span",opts);}
  empty(){this.children=[];}
  addClass(){}
  focus(){}
  matches(){return !!this.opened;}
  showPopover(){this.opened=true;}
  hidePopover(){this.opened=false;}
  setAttribute(key,value){this.attr[key]=value;}
  getBoundingClientRect(){return {left:20,bottom:40,width:120,height:120};}
  get childElementCount(){return this.children.length;}
  querySelector(){return this.children[0];}
}

test("dashboard anchors and clipboard links round-trip the vault, stable identity and exact occurrence",async()=>{
  const params=new URL(browser.taskLink(vaultName,repeat.id,at));
  assert.equal(params.protocol,"obsidian:");assert.equal(params.host,"jery-dashboard");
  assert.deepEqual(Object.fromEntries(params.searchParams),{vault:vaultName,jeryTask:repeat.id,at});
  const app={vault:{getName:()=>vaultName},workspace:{activeLeaf:{}}};
  const desk={app,plugin:{taskBrowser:browser},data:{tasks:{[repeat.id]:repeat}}},host=new Element();
  taskAnchor(host,desk,repeat.id,at);
  assert.equal(host.children[0].href,params.href);
  for(const id of ["local-pending","local-series-1",""]){assert.equal(browser.taskLink(vaultName,id,at),null);}
  const opened=[],plugin=Object.assign(Object.create(Plugin.prototype),{app,
    readModel:async()=>({tasks:{[repeat.id]:repeat,note:{id:"note",kind:"NOTE",title:"A note"}}}),
    taskBrowser:{openCard:(_plugin,_leaf,task,selected)=>opened.push([task.id,task.kind,selected])}});
  await plugin.navigate(Object.fromEntries(params.searchParams));
  const note=new URL(browser.taskLink(vaultName,"note"));
  await plugin.navigate(Object.fromEntries(note.searchParams));
  await plugin.navigate({...Object.fromEntries(params.searchParams),vault:"another vault"});
  assert.deepEqual(opened,[[repeat.id,undefined,at],["note","NOTE",""]]);
  let route;
  app.workspace.getLeaf=()=>({getViewState:()=>({}),setViewState:async state=>{route=state;}});
  await plugin.navigate(Object.fromEntries(params.searchParams),true);
  assert.equal(route.type,"jery-task-detail");assert.equal(route.state.at,at);assert.equal(route.state.id,repeat.id);
});

test("reopening a recurring link outside the snapshot preserves the linked date and notes retain their own type",()=>{
  assert.equal(taskSchedule({...repeat,occurrences:{[at]:"12.01 · 01:15–01:45"}},at),"12.01 · 01:15–01:45");
  assert.equal(taskSchedule(repeat,at),"12.01 · 01:15");
  assert.equal(taskSchedule({...repeat,allDay:true},at),"12.01 · All day");
  assert.equal(taskSchedule(repeat,"invalid"),repeat.schedule);
  assert.equal(taskSchedule(repeat,String(Date.parse(repeat.start)/1000)),repeat.schedule);
  const icons=[];
  const pane=new Element(),api=browser({MarkdownRenderChild:class {},Modal:class {},btn(){},
    setIcon:(_el,name)=>icons.push(name),taskSchedule,projectName:name=>name});
  api.detail(pane,{id:"a",title:"Note",ticktickSnapshot:{kind:"NOTE"},schedule:"No date",status:0},"",
    {renderTaskDescription(){}},{});
  assert.equal(icons[0],"sticky-note");
  assert.equal(pane.children[2].textContent,"No date · Note");
});

test("opening the context menu never writes the clipboard; only choosing Copy link copies a stable target",async()=>{
  const note={id:"note",title:"Sample note",kind:"NOTE",status:0};
  const records={[repeat.id]:repeat,note,"local-a":{...note,id:"local-a"}};
  const copied=[],warnings=[];
  const pane=new Element();
  pane.ownerDocument={documentElement:{clientWidth:320,clientHeight:250},
    defaultView:{navigator:{clipboard:{writeText:async text=>copied.push(text)}}}};
  const menu=boardMenu.mount(pane,{calendar:{app:{vault:{getName:()=>vaultName}},arranger:{catalogue:()=>({tasks:records,week:{projects:{}}})}},
    signal:new AbortController().signal,notify:msg=>warnings.push(msg)});
  function show(record,entry){
    menu.show({preventDefault(){},stopPropagation(){}},record,entry,new Element());
    return pane.children[0].children.find(el=>el.textContent==="Copy link");
  }
  show(records.note);menu.hide();assert.deepEqual(copied,[]);
  assert.equal(show(records["local-a"]),undefined);
  show(repeat,{at}).onclick();await new Promise(setImmediate);
  assert.equal(copied[0],browser.taskLink(vaultName,repeat.id,at));
  show(note).onclick();await new Promise(setImmediate);
  assert.equal(copied[1],browser.taskLink(vaultName,note.id));
  const stale=show(note);delete records.note;stale.onclick();await new Promise(setImmediate);
  assert.equal(copied.length,2);assert.ok(warnings.pop().includes("no longer"));
});
