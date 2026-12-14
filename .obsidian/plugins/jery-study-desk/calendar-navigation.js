const {searchText}=require("./task-browser");
const {isNote}=require("./calendar-bulk-extra");
const {taskTree}=require("./calendar-arrange");
const {detailValue}=require("./calendar-details");
const board=require("./calendar-board");
const boardMenu=require("./calendar-board-menu");
const boardSort=require("./calendar-board-sort");

const STORE="jery-calendar-list-navigation";
const MIN_WIDTH=176, MAX_WIDTH=360;
function clampWidth(n){return Math.max(MIN_WIDTH,Math.min(MAX_WIDTH,Math.round(n)));}
function preference(raw={}){
  return {open:raw?.open===true,selected:typeof raw?.selected==="string"?raw.selected:"all",
    width:clampWidth(Number(raw?.width)||240),collapsed:new Set(Array.isArray(raw?.collapsed)?raw.collapsed:[]),
    folded:new Set(Array.isArray(raw?.folded)?raw.folded:[]),listOptions:{...raw?.listOptions}};
}

const listModes=["list","board","timeline"],boardWidths=["small","medium","large"];
function viewOptions(state,scope,directory){
  const saved=state.listOptions?.[scope]||{},raw=scope.startsWith("f/")?directory?.folderViews?.[scope.slice(2)]:directory?.listViews?.[scope.startsWith("p/")?scope.slice(2):scope];
  const imported=raw==="kanban"?"board":raw;
  const mode=listModes.includes(saved.mode)?saved.mode:listModes.includes(imported)?imported:"list";
  return {mode,showCompleted:saved.showCompleted===true,hideDetails:saved.hideDetails===true,
    boardWidth:boardWidths.includes(saved.boardWidth)?saved.boardWidth:"medium",showInputBox:saved.showInputBox===true,
    boardSort:boardSort.preference(saved.boardSort),boardGroup:boardSort.groupPreference(saved.boardGroup)};
}

function inboxId(projects,directory){
  return directory?.inbox || Object.keys(projects).find(key=>/^inbox\d+$/.test(key)) || null;
}

function sectionGroups(records, sections, todayEntries,firstSectionAsDefault=false){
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
    const key=names.has(id)?id:firstSectionAsDefault&&!id?(names.keys().next().value||""):"";
    if(!buckets.has(key))buckets.set(key,[]);
    buckets.get(key).push(node);
  }
  return ["",...names.keys()].filter(key=>buckets.has(key))
    .map(key=>({key,label:names.get(key)||"",roots:buckets.get(key)}));
}

function boardColumns(records,pid,sections={}){
  const groups=sectionGroups(records,sections,null,true);
  const names=new Map(Object.entries(sections));
  for(const section of groups)if(!names.has(section.key))names.set(section.key,section.label||"Unsectioned");
  if(!names.size)names.set("","Unsectioned");
  return Array.from(names,([key,title])=>({pid,key,title,roots:groups.find(s=>s.key===key)?.roots||[]}));
}

function viewData(tasks,week,directory,today,selected,query,listOrder=[],recent=new Map(),showCompleted=false){
  const projects={...week.projects}, folders=directory.folders||{}, membership=directory.projectFolders||{};
  const records=new Map(Object.entries(tasks));
  for(const [id,held] of recent)if(!tasks[id]?.deleted)records.set(id,held.record);
  const rows=[...records.values()].filter(r=>(r.status===0||showCompleted&&r.status===2)&&
    !r.deleted&&!r.historyOnly&&!Object.hasOwn(directory.archivedProjects||{},r.pid));
  const tags=new Set(Object.keys(directory.tags||{}));
  if(selected.startsWith("t/"))for(const record of rows)for(const tag of detailValue(record,"tags"))tags.add(tag);
  for(const record of rows)if(record.pid)projects[record.pid]??=record.project||"Unknown list";
  const inbox=inboxId(projects,directory),entries=new Map(),counts=new Map();
  for(const e of week.days.find(d=>d.date===today)?.entries||[]){
    if(e.historyOnly||e.completed&&!showCompleted)continue;
    if(!entries.has(e.id)||entries.get(e.id).completed&&!e.completed)entries.set(e.id,e);
  }
  for(const [id,held] of recent)if(held.today===today&&held.entry)entries.set(id,held.entry);
  const scope=key=>key==="all"||key==="today"||key==="undated"||key==="inbox"||
    (key.startsWith("t/")&&tags.has(key.slice(2)))||(key.startsWith("p/")&&Object.hasOwn(projects,key.slice(2)))||(key.startsWith("f/")&&Object.hasOwn(folders,key.slice(2)));
  if(!scope(selected))selected="all";
  const results=[],q=searchText(query);
  for(const record of rows){
    const keys=["all","p/"+record.pid];
    if(record.pid===inbox)keys.push("inbox");
    if(membership[record.pid]&&Object.hasOwn(folders,membership[record.pid]))keys.push("f/"+membership[record.pid]);
    if(!record.start&&!record.end)keys.push("undated");
    if(entries.has(record.id))keys.push("today");
    if(selected.startsWith("t/")&&detailValue(record,"tags").includes(selected.slice(2)))keys.push(selected);
    if(record.status===0&&!recent.has(record.id))for(const key of keys){
      if(key!=="today"||!entries.get(record.id)?.completed)counts.set(key,(counts.get(key)||0)+1);
    }
    if(keys.includes(selected) && (!q || searchText(record.title).includes(q)))results.push(record);
  }
  const rank=new Map((directory.projectOrder||listOrder).map((id,i)=>[id,i]));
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

function mount(calendar,pane,{setIcon,day,projectName,boardCommand}){
  const state=calendar.navigationState,doc=pane.ownerDocument,app=calendar.app;
  const signal=calendar.selectionController.signal;
  const persist=patch=>app.saveLocalStorage(STORE,{...app.loadLocalStorage(STORE),...patch});
  let previous,previousWeek,previousDirectory,previousDay,data,boardView,singleClick;
  function cancelSingle(){doc.defaultView.clearTimeout(singleClick);singleClick=null;}
  signal.addEventListener("abort",cancelSingle,{once:true});
  state.folded ||= new Set();
  state.recentCompletions ||= new Map();
  state.listOptions ||= {};
  state.viewPositions ||= new Map();state.scopeSelections ||= new Map();state.taskDrafts ||= new Map();
  let viewPosition=null,restoreViewFocus=false,lastZone;
  function rememberView(){
    if(!viewPosition||!feed.getClientRects().length)return;
    viewPosition.top=feed.scrollTop;viewPosition.left=feed.scrollLeft;
    const timeline=feed.querySelector(".wc-timeline-scroll");
    if(timeline)viewPosition.timeline.left=timeline.scrollLeft;
  }
  const browser=pane.createDiv({cls:"wc-list-browser"}),content=pane.createDiv({cls:"wc-list-feed"});
  const detail=pane.createEl("aside",{cls:"wc-list-detail",attr:{"aria-label":"Task details"}});
  const emptyDetail=detail.createDiv({cls:"wc-list-empty-detail",text:"Select a task"});
  const head=browser.createDiv({cls:"wc-list-header"});head.createEl("strong",{text:"Task lists"});
  pane.dataset.listPage=state.listPage||"feed";
  function iconButton(parent,label,glyph,action){
    const button=parent.createEl("button",{cls:"wc-list-icon",attr:{type:"button","aria-label":label,title:label}});
    setIcon(button,glyph);button.onclick=action;return button;
  }
  const close=()=>{calendar.toggleListNavigation();calendar.navigationButton?.focus({preventScroll:true});};
  iconButton(head,"Close task lists","x",close);
  const tree=browser.createEl("nav",{cls:"wc-list-tree",attr:{"aria-label":"Choose a list"}});
  const resultHead=content.createDiv({cls:"wc-list-header wc-list-result-header"});
  const back=iconButton(resultHead,"Choose a list","panel-left",()=>{setPage("tree");focusTree();});
  back.addClass("wc-list-back-tree");
  const label=resultHead.createEl("strong",{attr:{tabindex:"-1"}});
  const add=iconButton(resultHead,"Add task in this list","plus",()=>{
    if(!data)return;
    if(boardView?.addSection){boardView.addSection();return;}
    const today=day(Date.now()),pid=selectedProject();
    calendar.openCalendarTask({anchor:add,date:data.selected==="today"?today:(calendar.desk.date||today),
      pid,undated:data.selected!=="today"});
  });
  const sort=boardSort.control(resultHead,iconButton,choice=>{storeOptions({boardSort:choice});render(true);},group=>{
    cancelSingle();cardMenu.hide();restoreViewFocus=true;
    storeOptions({boardGroup:group});render(true);
  });
  const more=iconButton(resultHead,"List view options","ellipsis",null);
  const menu=resultHead.createDiv({cls:"wc-list-options",attr:{popover:"auto",role:"group","aria-label":"List view options"}});
  more.popoverTargetElement=menu;more.setAttribute("aria-haspopup","dialog");
  menu.addEventListener("toggle",e=>more.setAttribute("aria-expanded",String(e.newState==="open")));
  function storeOptions(patch){
    const stored=app.loadLocalStorage(STORE)?.listOptions||{},scope=state.selected;
    state.listOptions={...state.listOptions,...stored,[scope]:{...state.listOptions[scope],...stored[scope],...patch}};
    persist({listOptions:state.listOptions});
  }
  function updateOptions(patch){
    storeOptions(patch);menu.hidePopover();render(true);
    if(!patch.mode)more.focus({preventScroll:true});
  }
  const menuItems=new Map();
  for(const [key,title,icon] of [["list","List","list"],["board","Board","columns-3"],["timeline","Timeline","gantt-chart"],["showCompleted","Show completed","list-checks"],["hideDetails","Hide details","text"]]){
    const button=menu.createEl("button",{attr:{type:"button"}});
    setIcon(button.createSpan({attr:{"aria-hidden":"true"}}),icon);button.createSpan({text:title});
    button.onclick=()=>{
      const current=viewOptions(state,state.selected,calendar.localModel?.calendarPickers);
      if(listModes.includes(key)){cancelSingle();restoreViewFocus=true;updateOptions({mode:key});}
      else updateOptions({[key]:!current[key]});
    };
    menuItems.set(key,button);
  }
  const showInput=menu.createEl("button",{attr:{type:"button"}});
  setIcon(showInput.createSpan({attr:{"aria-hidden":"true"}}),"text-cursor-input");
  showInput.createSpan({text:"Show Input Box"});
  showInput.onclick=()=>updateOptions({showInputBox:!viewOptions(state,state.selected,calendar.localModel?.calendarPickers).showInputBox});
  const widthGroup=menu.createDiv({cls:"wc-board-width",attr:{role:"group","aria-label":"Column width"}});
  widthGroup.createSpan({text:"Column width"});
  const widths=widthGroup.createDiv({cls:"wc-board-width-choices"}),widthButtons=new Map();
  for(const size of boardWidths){
    const title=size[0].toUpperCase()+size.slice(1);
    const button=widths.createEl("button",{text:title,attr:{type:"button"}});
    button.onclick=()=>updateOptions({boardWidth:size});widthButtons.set(size,button);
  }
  const feed=content.createEl("div",{cls:"wc-list-results",attr:{role:"region","aria-label":"Tasks in selected list"}});
  require("./calendar-board-gestures").attach(feed,{signal});
  const boardStatus=content.createDiv({cls:"wc-board-status",attr:{role:"alert"}});
  const cardMenu=boardMenu.mount(pane,{calendar,projectName,signal,notify:message=>boardStatus.setText(message),
    open:openDetail,openWindow:(record,entry)=>board.openTaskWindow(calendar,record,entry),openSchedule:(record,entry,anchor)=>{
      openDetail(record,entry,anchor);popup?.openSchedule();
    }});
  const boardChanged=app.workspace.on(board.CHANGED,pid=>{
    if(pid!==selectedProject()||signal.aborted)return;
    boardStatus.empty();render(true);
  });
  signal.addEventListener("abort",()=>app.workspace.offref(boardChanged),{once:true});
  function selectedProject(){
    if(state.selected==="inbox")return data?.inbox||null;
    return state.selected.startsWith("p/")?state.selected.slice(2):null;
  }
  function setPage(page){pane.dataset.listPage=page;state.listPage=page;}
  let popup=null,mountedRecord=null,mountedAt=null;
  function draftKey(id,at){return JSON.stringify([id,at==null?null:String(at)]);}
  function unmountDetail(remember=false){
    const old=popup;
    if(remember&&old){
      const draft=old.getDraft?.();
      if(draft)state.taskDrafts.set(draftKey(mountedRecord.id,mountedAt),draft);
    }
    popup=null;mountedRecord=null;old?.close(false);
  }
  pane.addEventListener("focusin",event=>{
    if(detail.contains(event.target))lastZone="detail";
    else if(feed.contains(event.target))lastZone="feed";
    else if(tree.contains(event.target))lastZone="tree";
  },{signal});
  function taskControls(id){
    if(!id)return [];
    const task='[data-task="'+doc.defaultView.CSS.escape(String(id))+'"]';
    return [...feed.querySelectorAll(task+" .wc-list-task-name,button"+task)];
  }
  function taskAnchor(id,key){
    const matches=taskControls(id);
    return matches.find(el=>el.dataset.listFocus===key)||matches[0];
  }
  function markSelected(){
    for(const previous of feed.querySelectorAll('.wc-list-task-name[aria-pressed="true"],button[data-task][aria-pressed="true"]')){
      previous.closest(".wc-list-task")?.classList.remove("is-selected");
      previous.setAttribute("aria-pressed","false");
    }
    const matches=taskControls(state.detailId);
    for(const button of matches){
      const row=button.closest(".wc-list-task");
      if(row&&button.dataset.listFocus!==state.detailFocus)continue;
      row?.classList.add("is-selected");button.setAttribute("aria-pressed","true");
    }
  }
  function closeDetail(restore=false,remember=false){
    const id=state.detailId,key=state.detailFocus;
    delete state.detailId;delete state.detailEntry;delete state.detailFocus;
    unmountDetail(remember);emptyDetail.hidden=false;setPage("feed");markSelected();
    if(restore){
      (taskAnchor(id,key)||label).focus({preventScroll:true});
    }
  }
  function completionOptions(record,entry){
    return {completionKey:state.recentCompletions.get(record.id)?.key,onToggle:(done,key)=>{
      if(done)state.recentCompletions.set(record.id,{record,entry,key,today:data.selected==="today"?day(Date.now()):null});
      else state.recentCompletions.delete(record.id);
      render(true);
    }};
  }
  function openDetail(record,entry,anchor){
    const at=entry?.at==null?null:String(entry.at);emptyDetail.hidden=true;
    anchor ||= taskAnchor(record.id,state.detailFocus);
    state.detailId=record.id;state.detailEntry=entry;state.detailFocus=anchor?.dataset.listFocus;
    if(viewPosition&&anchor)viewPosition.anchor={id:record.id,key:state.detailFocus};
    setPage("detail");markSelected();
    if(popup&&mountedRecord.id===record.id&&mountedAt===at&&(mountedRecord===record||popup.editing)){
      popup.refreshSource?.(record);popup.refreshCompletion?.();return;
    }
    const oldFocus=detail.contains(doc.activeElement)?doc.activeElement.getAttribute("aria-label"):null;
    const oldScroll=detail.scrollTop;
    unmountDetail(true);mountedRecord=record;mountedAt=at;
    const key=draftKey(record.id,at),editDraft=state.taskDrafts.get(key);
    state.taskDrafts.delete(key);
    const date=at?day(Number(at)*1000):record.start||record.end?day(record.start||record.end):calendar.desk.date||day(Date.now());
    const opened=calendar.openCalendarTask({record,entry,date,anchor,dock:detail,editDraft,
      latestRecord:()=>calendar.arranger.catalogue().tasks[record.id],
      onCommitted:request=>{if(state.taskDrafts.get(key)?.request===request)state.taskDrafts.delete(key);},
      completionOptions:completionOptions(record,entry),onClose:saved=>{
      if(opened!==popup)return;
      popup=null;mountedRecord=null;
      if(saved){
        delete state.detailEntry;
        queueMicrotask(()=>{if(!signal.aborted)render(true);});
      }else closeDetail(true);
    }});
    popup=opened;
    if(oldFocus&&!editDraft){
      Array.from(detail.querySelectorAll("[aria-label]")).find(el=>el.getAttribute("aria-label")===oldFocus)?.focus({preventScroll:true});
      detail.scrollTop=oldScroll;
    }
  }
  function openRecord(record,entry){
    if(!record)return;
    if(pane.hidden)calendar.toggleListNavigation(true);
    if(!data?.results.some(row=>row.id===record.id)){
      const key=record.pid===data?.inbox?"inbox":"p/"+record.pid;
      if(record.status===2)state.listOptions[key]={...state.listOptions[key],showCompleted:true};
      select(key);
    }
    openDetail(record,entry||calendar.arranger.occurrence(record));
  }
  function select(key,event){
    cancelSingle();cardMenu.hide();boardStatus.empty();
    if(key===state.selected){setPage(state.detailId?"detail":"feed");return;}
    state.scopeSelections.set(state.selected,state.detailId?{id:state.detailId,entry:state.detailEntry}:null);
    closeDetail(false,true);
    state.listOptions={...state.listOptions,...app.loadLocalStorage(STORE)?.listOptions};
    state.recentCompletions.clear();state.selected=key;
    const selection=state.scopeSelections.get(key);
    if(selection){state.detailId=selection.id;state.detailEntry=selection.entry;setPage("detail");}
    persist({selected:key});render(true);
    if(event?.detail===0&&!popup?.editing)label.focus({preventScroll:true});
  }
  function render(force=false){
    if(pane.hidden)return;
    const {tasks,week}=calendar.arranger.catalogue(),raw=calendar.localModel?.calendarPickers,today=day(Date.now());
    const queue=calendar.plugin.calendarOutbox,directory=queue?.boardDirectory?queue.boardDirectory(raw):raw;
    if(!force && tasks===previous && week===previousWeek && directory===previousDirectory && today===previousDay)return;
    previous=tasks;previousWeek=week;previousDirectory=directory;previousDay=today;
    const active=pane.getRootNode().activeElement;
    const prior=feed.contains(active)?active.dataset.listFocus:null;
    const treeFocus=tree.contains(active)?active.dataset:null,treeScroll=tree.scrollTop||(!viewPosition?state.treeScroll:0)||0;
    const siblings=prior?Array.from(feed.querySelectorAll(".wc-list-task-name,button[data-task]")):[];
    const priorTask=active?.closest("[data-task]")?.dataset.task;
    const oldIndex=siblings.findIndex(el=>el===active||el.closest("[data-task]")===active?.closest("[data-task]"));
    rememberView();
    let options=viewOptions(state,state.selected,directory);
    const listData=()=>viewData(tasks,week,directory||{},today,state.selected,"",calendar.plugin.settings?.plugin?.listOrder,state.recentCompletions,options.showCompleted);
    data=listData();
    if(data.selected!==state.selected){
      state.selected=data.selected;
      options=viewOptions(state,state.selected,directory);data=listData();
    }
    pane.dataset.listView=options.mode;feed.classList.toggle("wc-list-board",options.mode==="board");
    sort.update(options.mode==="board",options.boardSort,options.boardGroup,state.selected.startsWith("p/")||state.selected==="inbox");
    widthGroup.hidden=options.mode!=="board";feed.dataset.boardWidth=options.boardWidth;
    showInput.hidden=options.mode!=="board"||options.boardGroup!=="custom"||!state.selected.startsWith("p/")&&state.selected!=="inbox";
    showInput.setAttribute("aria-pressed",String(options.showInputBox));
    for(const [size,button] of widthButtons)button.setAttribute("aria-pressed",String(size===options.boardWidth));
    for(const [key,button] of menuItems)button.setAttribute("aria-pressed",String(listModes.includes(key)?options.mode===key:!!options[key]));
    const {projects,folders,membership,counts,results,inbox,lists,selected}=data;
    const smart={all:"All tasks",today:"Today",undated:"No date",inbox:"Inbox"};
    if(selected.startsWith("t/"))smart[selected]="#"+selected.slice(2);
    const location=JSON.stringify([selected,options.mode,options.mode==="board"?options.boardGroup:""]);
    const changed=viewPosition!==state.viewPositions.get(location);
    if(viewPosition?.boardEditor&&active?.matches("[data-board-input]")){
      viewPosition.boardEditor.caret=[active.selectionStart,active.selectionEnd];
      viewPosition.boardEditor.focusedField=active.dataset.boardInput;
      viewPosition.lastBoardField={editor:viewPosition.boardEditor,field:active.dataset.boardInput,caret:viewPosition.boardEditor.caret};
    }
    if(!state.viewPositions.has(location))state.viewPositions.set(location,{timeline:{},boardScroll:{}});
    viewPosition=state.viewPositions.get(location);
    if(changed&&viewPosition.boardEditor&&viewPosition.lastBoardField?.editor===viewPosition.boardEditor){
      const {field,caret}=viewPosition.lastBoardField;
      Object.assign(viewPosition.boardEditor,{focusedField:field,caret});
    }
    const focusTargets=new Map();
    function focusKey(el,key){
      if(!el)return;
      const group=el.closest("[data-board-group]")?.dataset.boardGroup;
      const identity=group?JSON.stringify([group,key]):key;
      el.dataset.listFocus=identity;focusTargets.set(identity,el);
      if(!focusTargets.has(key))focusTargets.set(key,el);
    }
    const listScroll=viewPosition.top||0,listScrollX=viewPosition.left||0;
    tree.empty();feed.empty();
    function item(parent,key,text,glyph,color){
      const b=parent.createEl("button",{cls:"wc-list-choice",attr:{type:"button","aria-pressed":String(key===selected)}});
      b.dataset.scope=key;
      if(glyph)setIcon(b.createSpan({cls:"wc-list-glyph",attr:{"aria-hidden":"true"}}),glyph);
      else {const dot=b.createSpan({cls:"wc-list-dot",attr:{"aria-hidden":"true"}});if(color)dot.style.backgroundColor=color;}
      b.createSpan({text});b.createEl("small",{text:String(counts.get(key)||0)});
      b.onclick=e=>select(key,e);
    }
    for(const [key,glyph] of [["all","list"],["today","calendar-days"],["undated","calendar-off"],["inbox","inbox"]])
      item(tree,key,smart[key],glyph);
    if(selected.startsWith("t/"))item(tree,selected,smart[selected],"tag");
    const allLists=new Map();
    for(const pid of lists){
      const f=Object.hasOwn(folders,membership[pid])?membership[pid]:"";
      if(!allLists.has(f))allLists.set(f,[]);allLists.get(f).push(pid);
    }
    function listRow(parent,pid){item(parent,"p/"+pid,projectName(projects[pid])||projects[pid],null,week.colors?.[pid]);}
    for(const id of new Set([...(directory?.folderOrder||[]),...Object.keys(folders)])){
      const title=folders[id];if(!title)continue;
      const members=allLists.get(id)||[];
      const group=tree.createDiv({cls:"wc-list-folder"}),header=group.createDiv({cls:"wc-list-folder-head"});
      const expanded=!state.collapsed.has(id);
      const toggle=iconButton(header,(expanded?"Collapse ":"Expand ")+title,expanded?"chevron-down":"chevron-right",e=>{
        if(state.collapsed.has(id))state.collapsed.delete(id);else state.collapsed.add(id);
        persist({collapsed:[...state.collapsed]});render(true);
        if(e.detail===0)Array.from(tree.querySelectorAll("[data-folder]")).find(el=>el.dataset.folder===id)?.focus({preventScroll:true});
      });
      toggle.dataset.folder=id;toggle.setAttribute("aria-expanded",String(expanded));
      item(header,"f/"+id,projectName(title)||title,"folder");
      if(expanded)for(const pid of members)listRow(group,pid);
    }
    for(const pid of allLists.get("")||[])listRow(tree,pid);
    const selectedLabel=smart[selected] || projectName((selected.startsWith("p/")?projects:folders)[selected.slice(2)]);
    label.setText(selectedLabel);
    add.disabled=selected==="inbox"&&!inbox;
    const inProject=selected.startsWith("p/")||selected==="inbox";
    function disclosure(button,key,expanded){
      button.setAttribute("aria-expanded",String(expanded));
      focusKey(button,key);
      button.onclick=()=>{
        if(expanded)state.folded.add(key);else state.folded.delete(key);
        persist({folded:[...state.folded]});render(true);
      };
    }
    function heading(key,title,cls,color,count){
      const expanded=!state.folded.has(key);
      const h=feed.createEl("button",{cls:"wc-list-heading "+cls,attr:{type:"button"}});
      setIcon(h.createSpan({cls:"wc-list-glyph",attr:{"aria-hidden":"true"}}),expanded?"chevron-down":"chevron-right");
      if(color){const dot=h.createSpan({cls:"wc-list-dot",attr:{"aria-hidden":"true"}});dot.style.backgroundColor=color;}
      h.createSpan({cls:"wc-list-heading-name",text:title});
      if(count!=null)h.createEl("small",{text:String(count)});
      disclosure(h,key,expanded);return expanded;
    }
    const recordEntry=record=>state.recentCompletions.get(record.id)?.entry||(selected==="today"?data.entries.get(record.id):calendar.arranger.occurrence(record));
    function drawRow(node,depth,destination=feed,onRow){
      const {record,children}=node;
      const line=destination.createDiv({cls:"wc-list-task"});line.dataset.task=record.id;
      line.classList.toggle("is-completed",record.status===2||state.recentCompletions.has(record.id));
      line.style.setProperty("--list-depth",String(Math.min(depth,4)));
      const entry=recordEntry(record);
      line.calendarEntry=entry;
      let check;
      if(isNote(record))setIcon(line.createSpan({cls:"wc-list-glyph",attr:{"aria-label":"Note",role:"img"}}),"sticky-note");
      else check=calendar.taskCheckbox(line,record,entry,completionOptions(record,entry));
      focusKey(check,"complete/"+record.id);
      const name=line.createEl("button",{cls:"wc-list-task-name",text:record.title,attr:{type:"button",title:record.title,"aria-pressed":"false"}});
      name.draggable=!record.seriesEditPending&&!check?.checked;
      function selectTask(e){
        cancelSingle();
        if(options.mode!=="board"||!e.detail){openDetail(record,entry,name);return;}
        if(e.detail!==1)return;
        // Opening the inspector changes the board width. Leave the card under the pointer for a double click.
        singleClick=doc.defaultView.setTimeout(()=>{
          if(signal.aborted||pane.hidden||selected!==state.selected)return;
          const current=data.results.find(row=>row.id===record.id);
          if(current)openDetail(current,recordEntry(current),taskAnchor(current.id,name.dataset.listFocus));
        },400);
      }
      name.onclick=selectTask;
      line.oncontextmenu=e=>{
        cancelSingle();boardStatus.empty();cardMenu.show(e,record,entry,name);
      };
      if(options.mode==="board")line.ondblclick=e=>{
        if(e.target.closest("input,.wc-list-icon,.wc-complete-task"))return;
        e.preventDefault();e.stopPropagation();cancelSingle();
        if(state.detailId===record.id&&!popup?.editing)closeDetail();
        board.openTaskWindow(calendar,record,entry).catch(error=>boardStatus.setText(error.message||"Could not open the task window."));
      };
      if(!options.hideDetails){
        const schedule=(record.start||record.end)?(record.occurrences?.[entry?.at]||record.schedule):"";
        const tags=detailValue(record,"tags"),onBoard=options.mode==="board";
        const meta=line.createSpan({cls:"wc-list-task-meta"});
        if(schedule)meta.createSpan({text:schedule,attr:{title:schedule}});
        const color=week.colors?.[record.pid];
        if(color&&!(onBoard&&inProject)){
          const dot=meta.createSpan({cls:"wc-list-dot",attr:{title:projectName(projects[record.pid]),"aria-hidden":"true"}});
          dot.style.backgroundColor=color;
        }
        const excerpt=String(record.body||"").split("\n").find(t=>t.trim());
        if(onBoard){
          for(const tag of tags)meta.createSpan({cls:"wc-board-tag",text:"#"+tag,attr:{title:"#"+tag}});
          if(excerpt)line.createSpan({cls:"wc-list-task-excerpt",text:excerpt});
        }else if(excerpt||tags.length){
          line.createSpan({cls:"wc-list-task-excerpt",text:[excerpt,tags.map(tag=>"#"+tag).join(" ")].filter(Boolean).join(" · ")});
        }
      }
      line.onclick=e=>{if(!e.target.closest("button,input"))selectTask(e);};
      focusKey(name,"open/"+record.id);
      onRow?.(line,node,depth);
      if(!children.length)return;
      const group=line.closest("[data-board-group]")?.dataset.boardGroup;
      const key=group?JSON.stringify([group,"task",record.id]):"task/"+record.id,expanded=!state.folded.has(key);
      const toggle=iconButton(line,(expanded?"Collapse ":"Expand ")+record.title,expanded?"chevron-down":"chevron-right",null);
      disclosure(toggle,key,expanded);
      if(expanded)for(const child of children)drawRow(child,depth+1,destination,onRow);
    }
    boardView=null;
    if(options.mode==="timeline"){
      calendar.plugin.calendarListTimeline.render(feed,{rows:results.map(record=>({record,entry:recordEntry(record)})),open:openDetail,day,position:viewPosition.timeline,selected:()=>state.detailId,focusKey});
    }else if(options.mode==="board"){
      const pid=selectedProject(),sections=directory?.sections?.[pid]||{};
      let columns;
      const derived=options.boardGroup!=="custom";
      if(derived)columns=boardSort.groupedColumns(results,options.boardGroup,{today,day});
      else if(inProject){
        board.reconcile(app,pid,sections,results);
        columns=board.projectColumns(boardColumns(results,pid,sections),board.visibleLayout(app,pid,queue?.state?.sectionAliases,queue?.state?.aliases));
      }else{
        columns=data.groups.map(group=>({pid:group.pid,key:"",title:projectName(projects[group.pid]),roots:group.sections.flatMap(s=>s.roots)}));
      }
      columns=boardSort.columns(columns,options.boardSort);
      boardView=board.renderBoard(feed,{columns,state:viewPosition,calendar,iconButton,drawRow,projectId:pid,derived,
        manualOrder:options.boardSort.field==="manual",showInputBox:options.showInputBox,
        command:boardCommand||calendar.runBoardCommand?.bind(calendar),
        batch:boardCommand?undefined:calendar.runBoardCommands?.bind(calendar),redraw:()=>{if(!signal.aborted)render(true);},
        notify:message=>boardStatus.setText(message||"Could not save this board change.")});
    }else{
      for(const group of data.groups){
        const pid=group.pid;
        if(!inProject&&!heading("list/"+pid,projectName(projects[pid])||"Inbox","wc-list-group",week.colors?.[pid],group.count))continue;
        for(const section of group.sections){
          if(section.key&&!heading("section/"+pid+"/"+section.key,section.label,"wc-list-section",null,null))continue;
          for(const node of section.roots)drawRow(node,0);
        }
      }
    }
    const addLabel=boardView?.addSection?"Add section to this board":"Add task in this list";
    add.setAttribute("aria-label",addLabel);add.title=addLabel;
    if(selected==="inbox" && (add.disabled || directory?.inboxComplete===false))
      feed.createEl("p",{cls:"wc-arrange-empty",text:results.length?"The Inbox snapshot is incomplete.":"Inbox unavailable in this snapshot"});
    else if(!results.length&&options.mode==="list")feed.createEl("p",{cls:"wc-arrange-empty",text:"No matching tasks"});
    tree.scrollTop=treeScroll;feed.scrollTop=listScroll;feed.scrollLeft=listScrollX;
    if(state.detailId){
      const record=results.find(row=>row.id===state.detailId);
      const remembered=viewPosition.anchor;
      const anchor=taskAnchor(state.detailId,remembered?.id===state.detailId?remembered.key:state.detailFocus);
      if(!record){
        const draft=state.taskDrafts.get(draftKey(state.detailId,state.detailEntry?.at||null));
        if(!popup&&draft)openDetail(draft.snapshot,state.detailEntry,anchor);
        if(popup?.editing)popup.refreshSource?.(tasks[state.detailId]);
        else closeDetail(detail.contains(active));
      }else openDetail(record,state.detailEntry||recordEntry(record),anchor);
    }
    markSelected();
    if(treeFocus){
      const target=Array.from(tree.querySelectorAll("[data-scope],[data-folder]")).find(el=>
        treeFocus.scope?el.dataset.scope===treeFocus.scope:el.dataset.folder===treeFocus.folder);
      target?.focus({preventScroll:true});
    }
    const navigationFocus=restoreViewFocus;restoreViewFocus=false;
    const restoreInspector=navigationFocus&&lastZone==="detail"&&popup?.editing;
    if(restoreInspector)popup.restoreField?.();
    const restore=navigationFocus?viewPosition.focus:!changed&&prior;
    if(!restoreInspector&&(restore||prior||navigationFocus)&&!pane.getRootNode().activeElement?.matches("[data-board-input]")){
      const available=Array.from(feed.querySelectorAll(".wc-list-task-name,button[data-task]"));
      const target=focusTargets.get(restore)||taskAnchor(navigationFocus?state.detailId:priorTask,navigationFocus?state.detailFocus:prior)
        ||(prior&&available[Math.max(0,Math.min(oldIndex,available.length-1))]);
      if(target)target.focus({preventScroll:true});
      else if(navigationFocus||prior)label.focus({preventScroll:true});
    }
    const editorField=pane.getRootNode().activeElement;
    if(editorField?.matches("[data-board-input]")){
      const draft=editorField.closest(".wc-board-draft");
      if(draft&&draft===feed.querySelector("section"))feed.scrollLeft=0;
      else (draft||editorField).scrollIntoView({block:"nearest",inline:"nearest"});
    }
  }
  tree.onscroll=()=>{state.treeScroll=tree.scrollTop;};
  feed.addEventListener("focusin",event=>{
    if(viewPosition&&event.target.dataset.listFocus)viewPosition.focus=event.target.dataset.listFocus;
  },{signal});
  feed.addEventListener("focusout",event=>{
    if(!event.relatedTarget||!event.target.matches("[data-board-input]")||!viewPosition?.boardEditor)return;
    const field=event.target;
    viewPosition.lastBoardField={editor:viewPosition.boardEditor,field:field.dataset.boardInput,caret:[field.selectionStart,field.selectionEnd]};
  },{signal});
  pane.onkeydown=event=>{if(event.key!=="Escape"||event.isComposing||calendar.taskPopup)return;event.stopPropagation();event.preventDefault();
    const boardMenu=feed.querySelector(".wc-board-menu:popover-open");
    if(sort.hide())return;
    if(boardMenu){
      boardMenu.hidePopover();boardMenu.previousElementSibling?.focus({preventScroll:true});
    }else if(viewPosition?.boardEditor){
      if(!viewPosition.boardEditor.busy){delete viewPosition.boardEditor;render(true);}
    }else if(menu.matches(":popover-open")){menu.hidePopover();more.focus({preventScroll:true});}
    else if(state.detailId)closeDetail(true);else close();};
  const grip=browser.createDiv({cls:"wc-list-grip",attr:{role:"separator",tabindex:"0","aria-label":"Task lists width","aria-orientation":"vertical","aria-valuemin":String(MIN_WIDTH),"aria-valuemax":String(MAX_WIDTH)}});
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
  signal.addEventListener("abort",()=>{drag=null;rememberView();unmountDetail(true);},{once:true});
  function focusTree(){
    if(pane.clientWidth && pane.parentElement.clientWidth<=600)setPage("tree");
    (tree.querySelector('[aria-pressed="true"]')||tree.querySelector("[data-scope]"))?.focus({preventScroll:true});
  }
  return {render,selectedProject,openRecord,selectScope:key=>select(key,{detail:0}),focusTree,
    closeDetail(){rememberView();unmountDetail(true);previous=undefined;},
    clearRecent(){rememberView();unmountDetail(true);state.recentCompletions.clear();previous=undefined;}};
}

module.exports={STORE,preference,mount,viewData,viewOptions,boardColumns,inboxId};
