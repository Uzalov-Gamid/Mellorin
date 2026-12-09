const {randomUUID}=require("node:crypto");
const {wallTime}=require("./calendar-projection");
const {timeZone}=require("./vault-settings");

const STORE="jery-calendar-focus-v1",CHANGED="jery:calendar-focus";
const MINUTE=60000,MODES={pomo:"Pomodoro",stopwatch:"Stopwatch"};
const timeFormat=new Intl.DateTimeFormat("en-GB",{timeZone,hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const dateFormat=new Intl.DateTimeFormat("en-GB",{timeZone,day:"numeric",month:"short",year:"numeric"});
function validMinutes(n){return Number.isSafeInteger(n)&&n>0&&Number.isSafeInteger(n*MINUTE);}
function read(app){
  const value=app.loadLocalStorage(STORE)||{};
  return {mode:value.mode==="stopwatch"?"stopwatch":"pomo",minutes:validMinutes(value.minutes)?value.minutes:60,
    task:value.task||null,active:value.active||null,history:Array.isArray(value.history)?value.history:[]};
}
function elapsed(session,now){
  const current=session.since===null?0:Math.max(0,now-session.since);
  return session.segments.reduce((sum,[start,end])=>sum+end-start,current);
}
function endSegment(session,at){
  if(session.since===null)return session;
  const segments=at>session.since?[...session.segments,[session.since,at]]:session.segments;
  return {...session,since:null,segments};
}
function finish(state,at){
  const active=endSegment(state.active,at),durationMs=elapsed(active,at);
  if(!durationMs)return {...state,active:null};
  const record={id:active.id,mode:active.mode,task:active.task,startedAt:active.startedAt,endedAt:at,
    durationMs,targetMs:active.targetMs,segments:active.segments};
  return {...state,active:null,history:[record,...state.history]};
}
function settled(state,now){
  const active=state.active;
  if(active?.mode!=="pomo"||active.since===null)return state;
  const deadline=active.since+active.targetMs-elapsed(active,active.since);
  return now>=deadline?finish(state,deadline):state;
}
function transition(original,command,now,makeId=randomUUID){
  const state=settled(original,now),session=state.active;
  switch(command.type){
    case "mode": return Object.hasOwn(MODES,command.mode)&&command.mode!==state.mode?{...state,mode:command.mode}:state;
    case "duration": return !session&&validMinutes(command.minutes)&&command.minutes!==state.minutes?{...state,minutes:command.minutes}:state;
    case "task": return !session?{...state,task:command.task}:state;
    case "start":{
      if(session||command.mode!==state.mode)return state;
      return {...state,active:{id:makeId(),mode:state.mode,targetMs:state.mode==="pomo"?state.minutes*MINUTE:null,
        task:state.task,startedAt:now,since:now,segments:[]}};
    }
    case "pause":return session&&session.id===command.id&&session.since!==null?{...state,active:endSegment(session,now)}:state;
    case "resume":return session&&session.id===command.id&&session.since===null?{...state,active:{...session,since:now}}:state;
    case "finish":return session&&session.id===command.id?finish(state,now):state;
    default:return state;
  }
}
function update(app,command,now=Date.now()){
  // Both Obsidian windows use the same app; the read, transition and write happen in one turn.
  const before=read(app),next=transition(before,command,now);
  if(next!==before){
    const revision=randomUUID();
    app.saveLocalStorage(STORE,{...next,revision});
    if(app.loadLocalStorage(STORE)?.revision!==revision)throw Error("Focus could not save this session on this device.");
    app.workspace.trigger(CHANGED);
  }
  return next;
}
function overlapMs(start,end,from,to){return Math.max(0,Math.min(end,to)-Math.max(start,from));}
function combinedHistory(local,imported=[]){
  const rows=new Map();
  for(const record of [...(Array.isArray(imported)?imported:[]),...local]){
    if(record?.id&&Number.isFinite(record.durationMs)&&record.durationMs>0)rows.set(record.id,record);
  }
  return [...rows.values()].sort((a,b)=>b.startedAt-a.startedAt||b.endedAt-a.endedAt||a.id.localeCompare(b.id));
}
function overview(history,todayStart,tomorrowStart){
  let todayMs=0,totalMs=0,todayPomos=0,totalPomos=0;
  for(const record of history){
    const displayedMs=record.overviewDurationMs??record.durationMs;
    totalMs+=displayedMs;
    // TickTick’s recorded duration can differ slightly from its rounded slice endpoints.
    const segments=record.segments?.length?record.segments:[[record.startedAt,record.endedAt]];
    let worked=0,inDay=0;
    for(const [a,b] of segments){worked+=Math.max(0,b-a);inDay+=overlapMs(a,b,todayStart,tomorrowStart);}
    if(worked)todayMs+=Math.round(displayedMs*(inDay/worked));
    const count=record.pomoCount??Number(record.mode==="pomo"&&record.targetMs>0&&record.durationMs>=record.targetMs);
    totalPomos+=count;
    if(record.endedAt>=todayStart&&record.endedAt<tomorrowStart)todayPomos+=count;
  }
  return {todayMs,totalMs,todayPomos,totalPomos};
}
function clock(ms,roundUp=false){
  const seconds=Math.max(0,(roundUp?Math.ceil:Math.floor)(ms/1000)),minutes=Math.floor(seconds/60);
  const display=!roundUp&&minutes>=60?Math.floor(minutes/60)+":"+String(minutes%60).padStart(2,"0"):String(minutes).padStart(2,"0");
  return display+":"+String(seconds%60).padStart(2,"0");
}
function duration(ms){
  const minutes=Math.floor(ms/MINUTE);
  if(!minutes&&ms>0)return "< 1 min";
  return minutes>=60?Math.floor(minutes/60)+" h "+(minutes%60)+" min":minutes+" min";
}

function mount(calendar,pane,{day,setIcon}){
  pane.addClass("wc-focus");
  const app=calendar.app,doc=pane.ownerDocument,win=doc.defaultView;
  const controller=new win.AbortController(),signal=controller.signal;
  let state,pulse=null,dayKey="",todayStart,tomorrowStart,stats,items=[],signature="",problem="";
  const visible=()=>pane.isConnected&&!pane.hidden&&!doc.hidden&&pane.getClientRects().length>0;
  function button(parent,title,cls="",glyph=""){
    const node=parent.createEl("button",{cls,attr:{type:"button","aria-label":title}});
    if(glyph){node.title=title;setIcon(node,glyph);}else node.setText(title);
    return node;
  }
  function apply(command){
    try{problem="";state=update(app,command);render();}
    catch(error){problem=error.message;message.setText(problem);}
  }
  const clockPane=pane.createDiv({cls:"wcf-clock-pane"}),head=clockPane.createDiv({cls:"wcf-head"});
  const heading=head.createEl("h2",{text:"Pomodoro"});
  const tabs=head.createDiv({cls:"wcf-tabs",attr:{role:"group","aria-label":"Focus mode"}});
  const tabButtons={};
  for(const [key,title] of [["pomo","Pomo"],["stopwatch","Stopwatch"]]){
    tabButtons[key]=button(tabs,title);
    tabButtons[key].onclick=()=>apply({type:"mode",mode:key});
  }
  const settings=button(head,"Pomodoro duration","wcf-icon","sliders-horizontal");
  const durationMenu=head.createEl("form",{cls:"wcf-menu wcf-duration",attr:{popover:"auto","aria-label":"Pomodoro duration"}});
  settings.popoverTargetElement=durationMenu;
  const label=durationMenu.createEl("label",{text:"Duration in minutes"});
  const minutes=label.createEl("input",{attr:{type:"number",min:"1",step:"1",required:"",inputmode:"numeric"}});
  const save=durationMenu.createEl("button",{cls:"wcf-primary",text:"Save",attr:{type:"submit"}});
  durationMenu.addEventListener("toggle",e=>{
    if(e.newState==="open"){minutes.value=String(read(app).minutes);minutes.focus();minutes.select();}
  });
  durationMenu.onsubmit=e=>{
    e.preventDefault();const n=minutes.valueAsNumber;
    minutes.setCustomValidity(validMinutes(n)?"":"Enter a whole number of minutes greater than zero.");
    if(!durationMenu.reportValidity())return;
    apply({type:"duration",minutes:n});durationMenu.hidePopover();settings.focus();
  };
  minutes.oninput=()=>minutes.setCustomValidity("");
  const face=clockPane.createDiv({cls:"wcf-face"});
  const taskTrigger=face.createEl("button",{cls:"wcf-task-trigger",attr:{type:"button","aria-label":"Choose a task"}});
  const taskText=taskTrigger.createSpan();setIcon(taskTrigger.createSpan({attr:{"aria-hidden":"true"}}),"chevron-down");
  const taskMenu=face.createDiv({cls:"wcf-menu wcf-tasks",attr:{popover:"auto","aria-label":"Focus task"}});
  taskTrigger.popoverTargetElement=taskMenu;
  const search=taskMenu.createEl("input",{attr:{type:"search","aria-label":"Find a task",placeholder:"Find a task"}});
  const choices=taskMenu.createDiv({cls:"wcf-task-options"});
  function showTasks(){
    const catalogue=calendar.arranger?.catalogue?.()?.tasks||calendar.localModel?.tasks||calendar.tasks||{};
    const query=search.value.trim().toLocaleLowerCase();
    choices.empty();
    const choose=(title,task)=>{
      const row=button(choices,title,"wcf-choice");row.onclick=()=>{apply({type:"task",task});taskMenu.hidePopover();taskTrigger.focus();};
    };
    choose("Focus without a task",null);
    const records=Object.values(catalogue).filter(r=>r.status===0&&!r.deleted&&!r.historyOnly&&
      (r.kind||r.ticktickSnapshot?.kind)!=="NOTE"&&r.title?.toLocaleLowerCase().includes(query));
    records.sort((a,b)=>a.title.localeCompare(b.title));
    for(const r of records)choose(r.title,{id:r.id,pid:r.pid,title:r.title});
  }
  taskMenu.addEventListener("toggle",e=>{if(e.newState==="open"){search.value="";showTasks();search.focus();}});
  search.oninput=showTasks;
  const ring=face.createDiv({cls:"wcf-ring"}),timer=ring.createEl("time",{cls:"wcf-time",attr:{role:"timer","aria-label":"Focus timer","aria-live":"off"}});
  const actions=face.createDiv({cls:"wcf-actions"});
  const primary=button(actions,"Start","wcf-primary"),finishButton=button(actions,"Finish","wcf-finish");
  primary.onclick=()=>{
    if(!state)return;
    const active=state.active;
    if(active&&active.mode!==state.mode)apply({type:"mode",mode:active.mode});
    else apply(active?{type:active.since===null?"resume":"pause",id:active.id}:{type:"start",mode:state.mode});
  };
  finishButton.onclick=()=>{if(state?.active)apply({type:"finish",id:state.active.id});};
  const message=clockPane.createDiv({cls:"wcf-message",attr:{role:"status"}});
  const right=pane.createDiv({cls:"wcf-history-pane"});right.createEl("h2",{text:"Overview"});
  const statsBox=right.createEl("dl",{cls:"wcf-stats"}),values={};
  for(const [key,text] of [["todayPomos","Today’s Pomos"],["todayMs","Today’s Focus"],["totalPomos","Total Pomos"],["totalMs","Total Focus Duration"]]){
    const cell=statsBox.createDiv();cell.createEl("dt",{text});values[key]=cell.createEl("dd");
  }
  right.createEl("h3",{text:"Focus Record"});const log=right.createDiv({cls:"wcf-records"});
  function drawLog(){
    log.empty();let lastDay;
    for(const record of items){
      const date=day(record.startedAt);
      if(date!==lastDay){log.createEl("h4",{text:dateFormat.format(record.startedAt)});lastDay=date;}
      const row=log.createDiv({cls:"wcf-record"});
      const type=MODES[record.mode]||"Focus";
      const glyph=row.createSpan({cls:"wcf-record-glyph",attr:{title:type,"aria-label":type}});
      setIcon(glyph,record.mode==="pomo"?"timer":"timer-reset");
      const text=row.createDiv();text.createEl("small",{text:timeFormat.format(record.startedAt)+" – "+timeFormat.format(record.endedAt)});
      if(record.task?.title)text.createEl("strong",{text:record.task.title});
      row.createEl("span",{cls:"wcf-record-duration",text:duration(record.durationMs)});
    }
    if(!items.length)log.createEl("p",{cls:"wcf-empty",text:"No focus sessions yet"});
  }
  function stopPulse(){if(pulse!==null)win.clearTimeout(pulse);pulse=null;}
  function tick(){
    stopPulse();if(signal.aborted||!visible())return;
    const now=Date.now(),active=state.active;
    if(settled(state,now)!==state){
      try{state=update(app,{type:"settle"},now);render();}catch(error){message.setText(error.message);}
      return;
    }
    if(dayKey!==day(now)){
      dayKey=day(now);
      const next=new Date(Date.parse(dayKey+"T12:00:00Z")+86400000).toISOString().slice(0,10);
      todayStart=wallTime(dayKey,"00:00");tomorrowStart=wallTime(next,"00:00");
      stats=overview(items,todayStart,tomorrowStart);
    }
    const match=active?.mode===state.mode,worked=match?elapsed(active,now):0;
    const left=state.mode==="pomo"?(match?active.targetMs:state.minutes*MINUTE)-worked:worked;
    timer.setText(clock(left,state.mode==="pomo"));
    ring.style.setProperty("--wcf-progress",match&&active.mode==="pomo"?Math.min(1,worked/active.targetMs)*100+"%":"0%");
    const runningToday=active?active.segments.reduce((sum,[a,b])=>sum+overlapMs(a,b,todayStart,tomorrowStart),
      active.since===null?0:overlapMs(active.since,now,todayStart,tomorrowStart)):0;
    values.todayMs.setText(duration(stats.todayMs+runningToday));
    values.totalMs.setText(duration(stats.totalMs+(active?elapsed(active,now):0)));
    values.todayPomos.setText(String(stats.todayPomos));values.totalPomos.setText(String(stats.totalPomos));
    if(active&&active.since!==null)pulse=win.setTimeout(tick,1000-now%1000);
  }
  function render(){
    stopPulse();if(signal.aborted||!visible())return;
    state=read(app);
    const active=state.active,mode=state.mode,match=active?.mode===mode;
    heading.setText(MODES[mode]);
    for(const key of Object.keys(tabButtons))tabButtons[key].setAttribute("aria-pressed",String(key===mode));
    settings.hidden=mode!=="pomo";settings.disabled=!!active;save.disabled=!!active;
    taskTrigger.disabled=!!active;
    taskText.setText((active?.task||state.task)?.title||"Focus");
    taskTrigger.setAttribute("aria-label","Choose a task · "+taskText.textContent);
    const label=!active?"Start":!match?"Return to "+MODES[active.mode]:active.since===null?"Resume":"Pause";
    primary.setText(label);primary.setAttribute("aria-label",label);finishButton.hidden=!match;
    message.setText(problem||(match&&active.since===null?"Paused":""));
    items=combinedHistory(state.history,calendar.localModel?.focusHistory);
    const key=JSON.stringify(items);
    if(key!==signature||!log.hasChildNodes()){signature=key;dayKey="";drawLog();}
    tick();
  }
  const ref=app.workspace.on(CHANGED,render);
  doc.addEventListener("visibilitychange",render,{signal});
  function dispose(){
    if(signal.aborted)return;
    controller.abort();stopPulse();app.workspace.offref(ref);
  }
  calendar.selectionController?.signal.addEventListener("abort",dispose,{once:true});
  render();return {render,dispose};
}
module.exports={mount,read,update,transition,settled,elapsed,combinedHistory,overview,clock};
