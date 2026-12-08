const {searchText}=require("./task-browser");
const {isNote}=require("./calendar-bulk-extra");
const {taskTree}=require("./calendar-arrange");
const {detailValue}=require("./calendar-details");

const STORE="jery-calendar-list-navigation";
const MIN_WIDTH=176, MAX_WIDTH=360;
function clampWidth(n){return Math.max(MIN_WIDTH,Math.min(MAX_WIDTH,Math.round(n)));}
function preference(raw={}){
  return {open:raw?.open===true,selected:typeof raw?.selected==="string"?raw.selected:"all",
    width:clampWidth(Number(raw?.width)||240),collapsed:new Set(Array.isArray(raw?.collapsed)?raw.collapsed:[]),
    folded:new Set(Array.isArray(raw?.folded)?raw.folded:[]),query:""};
}

function inboxId(projects,directory){
  return directory?.inbox || Object.keys(projects).find(key=>/^inbox\d+$/.test(key)) || null;
}

function sectionGroups(records, sections, todayEntries){
  const roots=taskTree(records);
  if(todayEntries){
    const sortByTime=nodes=>{
      nodes.sort((a,b)=>Number(todayEntries.get(a.record.id)?.at)-Number(todayEntries.get(b.record.id)?.at));
      for(const node of nodes)if(node.children.length)sortByTime(node.children);
    };
    sortByTime(roots);
  }
  const names=new Map(Object.entries(sections||{})), buckets=new Map();
  for(const node of roots){
    const record=node.record,id=detailValue(record,"columnId");
    if(id&&!names.has(id)&&record.ticktickSnapshot?.columnName)names.set(id,record.ticktickSnapshot.columnName);
    // Keep a visible child with its parent, even when the child has no section of its own.
    const key=names.has(id)?id:"";
    if(!buckets.has(key))buckets.set(key,[]);
    buckets.get(key).push(node);
  }
  return ["",...names.keys()].filter(key=>buckets.has(key))
    .map(key=>({key,label:names.get(key)||"",roots:buckets.get(key)}));
}

function viewData(tasks,week,directory,today,selected,query,listOrder=[],recent=new Map()){
  const projects={...week.projects}, folders=directory.folders||{}, membership=directory.projectFolders||{};
  const records=new Map(Object.entries(tasks));
  for(const [id,held] of recent)if(!tasks[id]?.deleted)records.set(id,held.record);
  const rows=[...records.values()].filter(r=>r.status===0&&!r.deleted&&!r.historyOnly);
  for(const record of rows)if(record.pid)projects[record.pid]??=record.project||"Unknown list";
  const inbox=inboxId(projects,directory),entries=new Map(),counts=new Map();
  for(const e of week.days.find(d=>d.date===today)?.entries||[])
    if(!e.completed&&!e.historyOnly&&!entries.has(e.id))entries.set(e.id,e);
  for(const [id,held] of recent)if(held.today===today&&held.entry)entries.set(id,held.entry);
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
    if(!recent.has(record.id))for(const key of keys)counts.set(key,(counts.get(key)||0)+1);
    if(keys.includes(selected) && (!q || searchText(record.title).includes(q)))results.push(record);
  }
  const rank=new Map(listOrder.map((id,i)=>[id,i]));
  const lists=Object.keys(projects).filter(pid=>pid!==inbox).sort((a,b)=>
    (rank.get(a)??Infinity)-(rank.get(b)??Infinity)||projects[a].localeCompare(projects[b]));
  const byProject=new Map();
  for(const record of results){
    if(!byProject.has(record.pid))byProject.set(record.pid,[]);
    byProject.get(record.pid).push(record);
  }
  const groups=[];
  for(const pid of [inbox,...lists]){
    const records=byProject.get(pid);
    if(records)groups.push({pid,count:records.length,
      sections:sectionGroups(records,directory.sections?.[pid],selected==="today"?entries:null)});
  }
  return {projects,folders,membership,inbox,lists,selected,entries,counts,results,groups};
}

function mount(calendar,pane,{setIcon,day,projectName}){
  const state=calendar.navigationState,doc=pane.ownerDocument,app=calendar.app;
  const signal=calendar.selectionController.signal;
  const persist=patch=>app.saveLocalStorage(STORE,{...app.loadLocalStorage(STORE),...patch});
  let previous,previousWeek,previousDirectory,previousDay,data;
  state.folded ||= new Set();
  state.recentCompletions ||= new Map();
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
  const feed=pane.createEl("div",{cls:"wc-list-results",attr:{role:"region","aria-label":"Tasks in selected list"}});
  function selectedProject(){
    if(state.selected==="inbox")return data?.inbox||null;
    return state.selected.startsWith("p/")?state.selected.slice(2):null;
  }
  function select(key,event){
    state.recentCompletions.clear();state.selected=key;state.query="";search.value="";state.listScroll=0;
    persist({selected:key});render(true);
    if(event?.detail===0)Array.from(tree.querySelectorAll("[data-scope]")).find(el=>el.dataset.scope===key)?.focus({preventScroll:true});
  }
  function render(force=false){
    if(pane.hidden)return;
    const {tasks,week}=calendar.arranger.catalogue(),directory=calendar.localModel?.calendarPickers,today=day(Date.now());
    if(!force && tasks===previous && week===previousWeek && directory===previousDirectory && today===previousDay)return;
    previous=tasks;previousWeek=week;previousDirectory=directory;previousDay=today;
    data=viewData(tasks,week,directory||{},today,state.selected,state.query,calendar.plugin.settings?.plugin?.listOrder,state.recentCompletions);
    state.selected=data.selected;
    const {projects,folders,membership,counts,results,inbox,lists}=data;
    const smart={all:"All tasks",today:"Today",undated:"No date",inbox:"Inbox"};
    const query=searchText(state.query),active=pane.getRootNode().activeElement;
    const prior=feed.contains(active)?active.dataset.listFocus:null;
    const focusTargets=new Map();
    function focusKey(el,key){
      if(el){el.dataset.listFocus=key;focusTargets.set(key,el);}
    }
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
    const inProject=state.selected.startsWith("p/")||state.selected==="inbox";
    function disclosure(button,key,expanded){
      button.setAttribute("aria-expanded",String(expanded));
      focusKey(button,key);
      button.onclick=()=>{
        if(query)return;
        if(expanded)state.folded.add(key);else state.folded.delete(key);
        persist({folded:[...state.folded]});render(true);
      };
      if(query)button.disabled=true;
    }
    function heading(key,title,cls,color,count){
      const expanded=!!query||!state.folded.has(key);
      const h=feed.createEl("button",{cls:"wc-list-heading "+cls,attr:{type:"button"}});
      setIcon(h.createSpan({cls:"wc-list-glyph",attr:{"aria-hidden":"true"}}),expanded?"chevron-down":"chevron-right");
      if(color){const dot=h.createSpan({cls:"wc-list-dot",attr:{"aria-hidden":"true"}});dot.style.backgroundColor=color;}
      h.createSpan({cls:"wc-list-heading-name",text:title});
      if(count!=null)h.createEl("small",{text:String(count)});
      disclosure(h,key,expanded);return expanded;
    }
    function drawRow(node,depth){
      const {record,children}=node;
      const line=feed.createDiv({cls:"wc-list-task"});line.dataset.task=record.id;
      line.style.setProperty("--list-depth",String(Math.min(depth,4)));
      const held=state.recentCompletions.get(record.id);
      const entry=held?.entry||(state.selected==="today"?data.entries.get(record.id):calendar.arranger.occurrence(record));
      line.calendarEntry=entry;
      let check;
      if(isNote(record))setIcon(line.createSpan({cls:"wc-list-glyph",attr:{"aria-label":"Note",role:"img"}}),"sticky-note");
      else check=calendar.taskCheckbox(line,record,entry,{completionKey:held?.key,onToggle:(done,key)=>{
        if(done)state.recentCompletions.set(record.id,{record,entry,key,today:state.selected==="today"?today:null});
        else state.recentCompletions.delete(record.id);
        render(true);
      }});
      focusKey(check,"complete/"+record.id);
      const name=line.createEl("button",{cls:"wc-list-task-name",text:record.title,attr:{type:"button",title:record.title}});
      name.draggable=!record.seriesEditPending&&!check?.checked;
      name.onclick=()=>calendar.arranger.open(record,name,entry);
      line.onclick=e=>{if(e.target===line)name.click();};
      focusKey(name,"open/"+record.id);
      if(!children.length)return;
      const key="task/"+record.id,expanded=!!query||!state.folded.has(key);
      const toggle=iconButton(line,(expanded?"Collapse ":"Expand ")+record.title,expanded?"chevron-down":"chevron-right",null);
      disclosure(toggle,key,expanded);
      if(expanded)for(const child of children)drawRow(child,depth+1);
    }
    for(const group of data.groups){
      const pid=group.pid;
      if(!inProject&&!heading("list/"+pid,projectName(projects[pid])||"Inbox","wc-list-group",week.colors?.[pid],group.count))continue;
      for(const section of group.sections){
        if(section.key&&!heading("section/"+pid+"/"+section.key,section.label,"wc-list-section",null,null))continue;
        for(const node of section.roots)drawRow(node,0);
      }
    }
    if(state.selected==="inbox" && (add.disabled || directory?.inboxComplete===false))
      feed.createEl("p",{cls:"wc-arrange-empty",text:results.length?"The Inbox snapshot is incomplete.":"Inbox unavailable in this snapshot"});
    else if(!results.length)feed.createEl("p",{cls:"wc-arrange-empty",text:"No matching tasks"});
    tree.scrollTop=treeScroll;feed.scrollTop=listScroll;
    if(prior)focusTargets.get(prior)?.focus({preventScroll:true});
  }
  search.oninput=()=>{state.recentCompletions.clear();state.query=search.value;state.listScroll=0;render(true);};
  tree.onscroll=()=>{state.treeScroll=tree.scrollTop;};feed.onscroll=()=>{state.listScroll=feed.scrollTop;};
  pane.onkeydown=event=>{if(event.key!=="Escape"||calendar.taskPopup)return;event.stopPropagation();event.preventDefault();
    if(state.query){search.value=state.query="";state.recentCompletions.clear();search.focus();render(true);}else close();};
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
  function focusSearch(global=false){
    if(global && state.selected!=="all")select("all");
    search.focus({preventScroll:true});
  }
  return {render,selectedProject,focusSearch,
    focusTree:()=>(tree.querySelector('[aria-pressed="true"]')||tree.querySelector("[data-scope]"))?.focus({preventScroll:true}),
    clearRecent(){state.recentCompletions.clear();previous=undefined;}};
}

module.exports={STORE,preference,mount,viewData,inboxId};
