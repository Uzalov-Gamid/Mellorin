const {searchText}=require("./task-browser");
const {isNote}=require("./calendar-bulk-extra");

const STORE="jery-calendar-list-navigation";
const MIN_WIDTH=176, MAX_WIDTH=360;
function clampWidth(n){return Math.max(MIN_WIDTH,Math.min(MAX_WIDTH,Math.round(n)));}
function preference(raw={}){
  return {open:raw?.open===true,selected:typeof raw?.selected==="string"?raw.selected:"all",
    width:clampWidth(Number(raw?.width)||240),collapsed:new Set(Array.isArray(raw?.collapsed)?raw.collapsed:[]),query:""};
}

function inboxId(projects,directory){
  return directory?.inbox || Object.keys(projects).find(key=>/^inbox\d+$/.test(key)) || null;
}

function viewData(tasks,week,directory,today,selected,query,listOrder=[]){
  const projects={...week.projects}, folders=directory.folders||{}, membership=directory.projectFolders||{};
  const rows=Object.values(tasks).filter(r=>r.status===0&&!r.deleted&&!r.historyOnly);
  for(const record of rows)if(record.pid && record.project)projects[record.pid]??=record.project;
  const inbox=inboxId(projects,directory),entries=new Map(),counts=new Map();
  for(const e of week.days.find(d=>d.date===today)?.entries||[])
    if(!e.completed&&!e.historyOnly&&!entries.has(e.id))entries.set(e.id,e);
  const scope=key=>key==="all"||key==="today"||key==="undated"||key==="inbox"||
    (key.startsWith("p/")&&Object.hasOwn(projects,key.slice(2)))||(key.startsWith("f/")&&Object.hasOwn(folders,key.slice(2)));
  if(!scope(selected))selected="all";
  const results=[],q=searchText(query);
  for(const record of rows){
    const keys=["all","p/"+record.pid];
    if(record.pid===inbox)keys.push("inbox");
    if(membership[record.pid]&&Object.hasOwn(folders,membership[record.pid]))keys.push("f/"+membership[record.pid]);
    if(!record.start&&!record.end)keys.push("undated");
    if(entries.has(record.id))keys.push("today");
    for(const key of keys)counts.set(key,(counts.get(key)||0)+1);
    if(keys.includes(selected) && (!q || searchText(record.title).includes(q)))results.push(record);
  }
  const rank=new Map(listOrder.map((id,i)=>[id,i]));
  const lists=Object.keys(projects).filter(pid=>pid!==inbox).sort((a,b)=>
    (rank.get(a)??Infinity)-(rank.get(b)??Infinity)||projects[a].localeCompare(projects[b]));
  results.sort((a,b)=> (selected==="today" ? Number(entries.get(a.id)?.at)-Number(entries.get(b.id)?.at) : 0)||
    (a.start||a.end||"9999").localeCompare(b.start||b.end||"9999") || b.priority-a.priority || a.title.localeCompare(b.title));
  return {projects,folders,membership,inbox,lists,selected,entries,counts,results};
}

function mount(calendar,pane,{setIcon,day,projectName}){
  const state=calendar.navigationState,doc=pane.ownerDocument,app=calendar.app;
  const signal=calendar.selectionController.signal;
  const persist=patch=>app.saveLocalStorage(STORE,{...app.loadLocalStorage(STORE),...patch});
  let previous,previousWeek,previousDirectory,previousDay,data;
  const head=pane.createDiv({cls:"wc-list-header"});head.createEl("strong",{text:"Task lists"});
  function iconButton(parent,label,glyph,action){
    const button=parent.createEl("button",{cls:"wc-list-icon",attr:{type:"button","aria-label":label,title:label}});
    setIcon(button,glyph);button.onclick=action;return button;
  }
  const close=()=>{calendar.toggleListNavigation();calendar.navigationButton?.focus({preventScroll:true});};
  iconButton(head,"Close task lists","x",close);
  const search=pane.createEl("input",{cls:"wc-list-search",attr:{type:"search","aria-label":"Search tasks and lists",placeholder:"Search tasks and lists"}});
  search.value=state.query;
  const tree=pane.createEl("nav",{cls:"wc-list-tree",attr:{"aria-label":"Choose a list"}});
  const resultHead=pane.createDiv({cls:"wc-list-header wc-list-result-header"});
  const label=resultHead.createEl("strong");
  const add=iconButton(resultHead,"Add task in this list","plus",()=>{
    if(!data)return;
    const today=day(Date.now()),pid=selectedProject();
    calendar.openCalendarTask({anchor:add,date:state.selected==="today"?today:(calendar.desk.date||today),
      pid,undated:state.selected!=="today"});
  });
  const feed=pane.createDiv({cls:"wc-list-results"});
  function selectedProject(){
    if(state.selected==="inbox")return data?.inbox||null;
    return state.selected.startsWith("p/")?state.selected.slice(2):null;
  }
  function select(key,event){
    state.selected=key;state.query="";search.value="";state.listScroll=0;
    persist({selected:key});render(true);
    if(event?.detail===0)Array.from(tree.querySelectorAll("[data-scope]")).find(el=>el.dataset.scope===key)?.focus({preventScroll:true});
  }
  function render(force=false){
    if(pane.hidden)return;
    const {tasks,week}=calendar.arranger.catalogue(),directory=calendar.localModel?.calendarPickers,today=day(Date.now());
    if(!force && tasks===previous && week===previousWeek && directory===previousDirectory && today===previousDay)return;
    previous=tasks;previousWeek=week;previousDirectory=directory;previousDay=today;
    data=viewData(tasks,week,directory||{},today,state.selected,state.query,calendar.plugin.settings?.plugin?.listOrder);
    state.selected=data.selected;
    const {projects,folders,membership,counts,results,inbox,lists}=data;
    const smart={all:"All tasks",today:"Today",undated:"No date",inbox:"Inbox"};
    const query=searchText(state.query),prior=feed.contains(doc.activeElement)?doc.activeElement.dataset.task:null;
    const treeScroll=state.treeScroll||0,listScroll=state.listScroll||0;
    tree.empty();feed.empty();
    function item(parent,key,text,glyph,color){
      const b=parent.createEl("button",{cls:"wc-list-choice",attr:{type:"button","aria-pressed":String(key===state.selected)}});
      b.dataset.scope=key;
      if(glyph)setIcon(b.createSpan({cls:"wc-list-glyph",attr:{"aria-hidden":"true"}}),glyph);
      else {const dot=b.createSpan({cls:"wc-list-dot",attr:{"aria-hidden":"true"}});if(color)dot.style.backgroundColor=color;}
      b.createSpan({text});b.createEl("small",{text:String(counts.get(key)||0)});
      b.onclick=e=>select(key,e);
    }
    for(const [key,glyph] of [["all","list"],["today","calendar-days"],["undated","calendar-off"],["inbox","inbox"]])
      item(tree,key,smart[key],glyph);
    const allLists=new Map();
    for(const pid of lists){
      const f=Object.hasOwn(folders,membership[pid])?membership[pid]:"";
      if(!allLists.has(f))allLists.set(f,[]);allLists.get(f).push(pid);
    }
    function listRow(parent,pid){item(parent,"p/"+pid,projectName(projects[pid])||projects[pid],null,week.colors?.[pid]);}
    for(const [id,title] of Object.entries(folders)){
      const members=allLists.get(id)||[],folderMatch=searchText(title).includes(query);
      const shown=members.filter(pid=>folderMatch||searchText(projects[pid]).includes(query));
      if(query&&!folderMatch&&!shown.length)continue;
      const group=tree.createDiv({cls:"wc-list-folder"}),header=group.createDiv({cls:"wc-list-folder-head"});
      const expanded=!!query||!state.collapsed.has(id);
      const toggle=iconButton(header,(expanded?"Collapse ":"Expand ")+title,expanded?"chevron-down":"chevron-right",e=>{
        if(state.collapsed.has(id))state.collapsed.delete(id);else state.collapsed.add(id);
        persist({collapsed:[...state.collapsed]});render(true);
        if(e.detail===0)Array.from(tree.querySelectorAll("[data-folder]")).find(el=>el.dataset.folder===id)?.focus({preventScroll:true});
      });
      toggle.dataset.folder=id;toggle.setAttribute("aria-expanded",String(expanded));toggle.disabled=!!query;
      item(header,"f/"+id,projectName(title)||title,"folder");
      if(expanded)for(const pid of shown)listRow(group,pid);
    }
    for(const pid of allLists.get("")||[])if(!query||searchText(projects[pid]).includes(query))listRow(tree,pid);
    const selectedLabel=smart[state.selected] || projectName((state.selected.startsWith("p/")?projects:folders)[state.selected.slice(2)]);
    label.setText(selectedLabel);
    add.disabled=state.selected==="inbox"&&!inbox;
    for(const record of results){
      const b=feed.createEl("button",{cls:"wc-list-task",attr:{type:"button",title:record.title}});
      b.dataset.task=record.id;b.draggable=!record.seriesEditPending;
      const entry=state.selected==="today"?data.entries.get(record.id):calendar.arranger.occurrence(record);
      b.calendarEntry=entry;
      const glyph=b.createSpan({cls:"wc-list-glyph",attr:{"aria-hidden":"true"}});
      setIcon(glyph,isNote(record)?"sticky-note":"square");
      b.createSpan({text:record.title});b.onclick=()=>calendar.arranger.open(record,b,entry);
    }
    if(state.selected==="inbox" && (add.disabled || directory?.inboxComplete===false))
      feed.createEl("p",{cls:"wc-arrange-empty",text:results.length?"The Inbox snapshot is incomplete.":"Inbox unavailable in this snapshot"});
    else if(!results.length)feed.createEl("p",{cls:"wc-arrange-empty",text:"No matching tasks"});
    tree.scrollTop=treeScroll;feed.scrollTop=listScroll;
    if(prior)Array.from(feed.children).find(el=>el.dataset.task===prior)?.focus({preventScroll:true});
  }
  search.oninput=()=>{state.query=search.value;state.listScroll=0;render(true);};
  tree.onscroll=()=>{state.treeScroll=tree.scrollTop;};feed.onscroll=()=>{state.listScroll=feed.scrollTop;};
  pane.onkeydown=event=>{if(event.key!=="Escape"||calendar.taskPopup)return;event.stopPropagation();event.preventDefault();
    if(state.query){search.value=state.query="";search.focus();render(true);}else close();};
  const grip=pane.createDiv({cls:"wc-list-grip",attr:{role:"separator",tabindex:"0","aria-label":"Task lists width","aria-orientation":"vertical","aria-valuemin":String(MIN_WIDTH),"aria-valuemax":String(MAX_WIDTH)}});
  function width(px){state.width=clampWidth(px);pane.style.setProperty("--wc-list-width",state.width+"px");grip.setAttribute("aria-valuenow",String(state.width));}
  width(state.width);
  let drag;
  grip.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();drag={id:e.pointerId,x:e.clientX,width:state.width};grip.setPointerCapture(e.pointerId);};
  grip.onpointermove=e=>{if(drag?.id===e.pointerId)width(drag.width+e.clientX-drag.x);};
  grip.onpointerup=e=>{if(drag?.id!==e.pointerId)return;drag=null;persist({width:state.width});};
  grip.onlostpointercapture=()=>{if(drag){width(drag.width);drag=null;}};
  grip.onkeydown=e=>{
    if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;e.preventDefault();e.stopPropagation();
    width(e.key==="Home"?MIN_WIDTH:e.key==="End"?MAX_WIDTH:state.width+(e.key==="ArrowLeft"?-12:12));
    persist({width:state.width});
  };
  signal.addEventListener("abort",()=>{drag=null;},{once:true});
  return {render,selectedProject};
}

module.exports={STORE,preference,mount,viewData,inboxId};
