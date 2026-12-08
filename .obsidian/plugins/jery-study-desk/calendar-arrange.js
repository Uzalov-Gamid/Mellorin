const {randomUUID} = require("node:crypto");
const {wallTime,shiftOccurrence} = require("./calendar-projection");
const {taskTags,isNote} = require("./calendar-bulk-extra");
const {searchText} = require("./task-browser");
const cardActions = require("./calendar-board-menu");

const PRIORITIES = [[5,"High"],[3,"Medium"],[1,"Low"],[0,"No priority"]];
const DRAG_TYPE = "application/x-mellorin-arrange-task";

const STORE = "jery-calendar-arrange";
const MODES = ["List","Tag","Priority"];
const SCHEDULES = [["all","All open tasks"],["undated","No date"],["overdue","Overdue"],
  ["undated-overdue","No date or overdue"],["scheduled","Scheduled"]];

function preferences(raw) {
  const mode=MODES.includes(raw?.mode)?raw.mode:"List", choices={};
  for(const name of MODES){
    const value=raw?.choices?.[name];
    choices[name]=typeof value==="string"&&(name!=="Priority"||PRIORITIES.some(([priority])=>String(priority)===value))?value:null;
  }
  return {mode,choices,dates:SCHEDULES.some(([value])=>value===raw?.dates)?raw.dates:"all",
    hideNotes:raw?.hideNotes===true,hideHierarchy:raw?.hideHierarchy===true};
}

function groupChoices(tasks,mode,projects,directory={},listOrder=[],selected=null,recent){
  if(mode==="Priority")return PRIORITIES.map(([key,label])=>[String(key),label]);
  const tag=mode==="Tag", choices=new Map(tag?Object.keys(directory.tags||{}).map(key=>[key,key]):Object.entries(projects));
  const records=Object.values(tasks);
  for(const [id,held] of recent||[])if(!tasks[id]?.deleted)records.push(held.record);
  for(const record of records){
    if(record.deleted||record.historyOnly)continue;
    if(tag){for(const key of taskTags(record))choices.set(key,key);}
    else if(record.pid&&!choices.has(record.pid))choices.set(record.pid,record.project||"Unknown list");
  }
  if(tag)choices.set("","No tag");
  // A partial snapshot can omit a previously chosen list or tag.
  if(selected!==null&&!choices.has(selected))choices.set(selected,tag?selected:"Unavailable list");
  if(tag)return [...choices].sort(([a],[b])=>(a==="")-(b==="")||a.localeCompare(b));
  const order=[...new Set([...listOrder,...(directory.projectOrder||[]),...Object.keys(projects)])];
  const rank=new Map(order.map((key,index)=>[key,index]));
  return [...choices].sort(([a,an],[b,bn])=>(rank.get(a)??rank.size)-(rank.get(b)??rank.size)||an.localeCompare(bn));
}

function taskGroups(tasks, state, projects, listOrder = [], now = Date.now(), midnight) {
  const groups = new Map(), query = searchText(state.query);
  const add = (key, label, record) => {
    if (!groups.has(key)) groups.set(key, {key,label,rows:[]});
    groups.get(key).rows.push(record);
  };
  // Hold a checked row in place until the pane closes so it can be unchecked.
  const rows=new Map(Object.entries(tasks));
  for (const [id,recent] of state.recentCompletions||[]) {
    if(!tasks[id]?.deleted)rows.set(id,recent.record);
  }
  for (const record of rows.values()) {
    if (!record.id || record.deleted || record.status!==0 && !state.recentCompletions?.has(record.id)) continue;
    if (state.hideNotes && isNote(record)) continue;
    const due = record.end || record.start, dated = !!due;
    if (state.dates === "undated" && dated || state.dates === "scheduled" && !dated) continue;
    if (state.dates === "overdue" || state.dates === "undated-overdue") {
      const overdue = dated && Date.parse(due) < (record.allDay ? midnight : now);
      if (!overdue && (state.dates === "overdue" || dated)) continue;
    }
    if (query && !searchText(record.title).includes(query)) continue;
    if (state.mode === "Tag") {
      const tags = new Set(taskTags(record));
      if (!tags.size) add("", "No tag", record);
      for (const tag of tags) add(tag, tag, record);
    } else if (state.mode === "Priority") {
      const [key,label] = PRIORITIES.find(([value]) => value === record.priority) || PRIORITIES[3];
      add(String(key), label, record);
    } else add(record.pid, projects[record.pid] || record.project || "Inbox", record);
  }
  const order = [...new Set([...listOrder,...Object.keys(projects)])];
  const items = [...groups.values()];
  if (state.mode === "Priority") return items.sort((a,b) => Number(b.key) - Number(a.key));
  if (state.mode === "List") return items.sort((a,b) => {
    const rank = key => order.includes(key) ? order.indexOf(key) : order.length;
    return rank(a.key) - rank(b.key) || a.label.localeCompare(b.label);
  });
  return items.sort((a,b) => (a.key === "") - (b.key === "") || a.label.localeCompare(b.label));
}

// A child remains visible as a root if its parent is outside this filtered group.
function taskTree(records, hideHierarchy = false) {
  const nodes = new Map(), roots = [];
  const order = r => r.ticktickSnapshot?.sortOrder ?? r.sortOrder ?? 0;
  for (const r of [...records].sort((a,b) => order(a)-order(b) || a.title.localeCompare(b.title))) {
    nodes.set(r.id,{record:r,children:[]});
  }
  if(hideHierarchy) return [...nodes.values()];
  for (const node of nodes.values()) {
    const seen = new Set([node.record.id]);
    let owner = nodes.get(node.record.parent), ancestor = owner;
    while (ancestor) {
      if (seen.has(ancestor.record.id)) { owner = null; break; }
      seen.add(ancestor.record.id);
      ancestor = nodes.get(ancestor.record.parent);
    }
    (owner ? owner.children : roots).push(node);
  }
  return roots;
}

function scheduleTarget(record, entry, date, minute, estimate) {
  const allDay = minute === null;
  const time = allDay ? "00:00" :
    String(Math.floor(minute/60)).padStart(2,"0") + ":" + String(minute%60).padStart(2,"0");
  const start = wallTime(date,time);
  if (!Number.isFinite(start)) throw Error("Choose an existing time on that day.");
  const length = Date.parse(record.end||record.start) - Date.parse(record.start||record.end);
  const timed = !record.allDay && Number.isFinite(length);
  const duration = entry?.occurrenceMinutes ?? (timed ? Math.max(0,length)/60000 : estimate || 30);
  const end = allDay && record.allDay && Number.isFinite(length) ?
    shiftOccurrence(Date.parse(record.end||record.start),Date.parse(record.start||record.end),start) :
    allDay ? start : start + duration * 60000;
  return {start:new Date(start).toISOString(),end:new Date(end).toISOString(),allDay};
}

function mount(calendar, pane, viewport, {setIcon, Notice, day, projectName}) {
  const state = calendar.arrangeState ||= {query:"",
    filterOpen:false,closed:new Set(),closedTasks:new Set(),scroll:0};
  function restorePreferences(){
    Object.assign(state,preferences(calendar.app?.loadLocalStorage(STORE)||state));
    state.choice=state.choices[state.mode];
  }
  restorePreferences();
  state.recentCompletions ||= new Map();
  function change(patch){
    const saved=preferences(calendar.app?.loadLocalStorage(STORE)||state);
    if(patch.mode)state.choices={...saved.choices};
    if(patch.choices){
      saved.choices={...saved.choices,...patch.choices};
      state.choices={...state.choices,...patch.choices};
    }
    const {choices,...values}=patch;
    Object.assign(saved,values);Object.assign(state,values);
    state.choice=state.choices[state.mode];calendar.app?.saveLocalStorage(STORE,saved);
    draw();
  }
  const signal = calendar.selectionController.signal;
  const doc = pane.ownerDocument;
  let tasks = {}, datesWeek, recordsRef, modelRef, weekRef, filterBox, list, picker, modes, lastContent, moving, movingEntry, movingFromBoard=false, preview;
  let drawn,choiceSources,optionsSignature,rowSources,cardMenu,foldRevision=0;
  const icon = (host, name) => setIcon(host.createSpan({attr:{"aria-hidden":"true"}}),name);
  function button(host,label,glyph,action) {
    const node = host.createEl("button",{cls:"wc-arrange-icon",attr:{type:"button","aria-label":label,title:label}});
    icon(node,glyph); node.onclick = action; return node;
  }
  function loadRecords() {
    const model = calendar.localModel;
    if (calendar.tasks === recordsRef && model === modelRef && calendar.week === weekRef) return;
    recordsRef = calendar.tasks; modelRef = model;weekRef=calendar.week;
    if(!model || calendar.rawWeek===model.week && calendar.rawTasks===model.tasks){
      tasks=calendar.tasks;datesWeek=calendar.week;
    }else{
      const projected=calendar.plugin.calendarProjection.projectCalendar(model.week,model.tasks,calendar.plugin.calendarOutbox.previewEntries(model.week.updated));
      tasks=projected.tasks;datesWeek=projected.week;
    }
  }
  function occurrence(record) {
    if (!record.repeatFlag && !record.recurrence?.repeatFlag) return;
    const at = Date.parse(record.start || record.end);
    return Number.isFinite(at) ? {id:record.id,at:String(at/1000),allDay:!!record.allDay} : undefined;
  }
  function open(record, anchor, entry) {
    return calendar.openCalendarTask({record, entry, anchor, returnFocus:()=>resolveAnchor(anchor), date:record.start || record.end ?
      day(record.start || record.end) : calendar.desk.date || day(Date.now())});
  }
  function resolveAnchor(anchor) {
    if(anchor?.isConnected)return anchor;
    const key=anchor?.dataset.arrangeFocus;
    return Array.from(list.querySelectorAll(".wc-arrange-name")).find(button=>button.dataset.arrangeFocus===key)||picker;
  }
  function showActions(event,record,entry,name) {
    cardMenu ||= cardActions.mount(pane.parentElement,{calendar,projectName,signal,resolveAnchor,
      notify:message=>new Notice(message),
      open:(record,entry,anchor)=>open(record,anchor,entry),
      openSchedule:(record,entry,anchor)=>open(record,anchor,entry)?.openSchedule(),
      openWindow:(record,entry,anchor)=>calendar.plugin.calendarBoard.openTaskWindow(calendar,record,entry,anchor)
    });
    cardMenu.show(event,record,entry,name);
  }
  function sources(){
    return [tasks,datesWeek?.projects,datesWeek?.colors,calendar.localModel?.calendarPickers,calendar.plugin.settings?.plugin?.listOrder];
  }
  const same=(left,right)=>left&&left.length===right.length&&left.every((value,index)=>value===right[index]);
  function moment(now){return state.dates.includes("overdue")?Math.floor(now/60000):null;}
  function draw() {
    const now=Date.now(),inputs=sources(),[,projects={},colors={},directory,order]=inputs;
    drawn=[...inputs,moment(now)];
    const active=doc.activeElement,focusKey=list.contains(active)?active.dataset.arrangeFocus:null;
    const oldScroll=list.childElementCount?list.scrollTop:state.scroll;
    for (const tab of modes.children) tab.setAttribute("aria-pressed",String(tab.textContent === state.mode));
    const groups=taskGroups(tasks,state,projects,order,now,wallTime(day(now),"00:00"));
    const next=[tasks,projects,directory,order,state.mode,state.choice,state.recentCompletions.size];
    if(!same(choiceSources,next)){
      choiceSources=next;
      const choices=groupChoices(tasks,state.mode,projects,directory,order,state.choice,state.recentCompletions);
      const signature=JSON.stringify([state.mode,choices]);
      if(signature!==optionsSignature){
        picker.replaceChildren();
        const allLabel={List:"All Lists",Tag:"All Tags",Priority:"All Priorities"}[state.mode];
        picker.createEl("option",{text:allLabel,attr:{value:"*"}});
        for(const [key,label] of choices)picker.createEl("option",{text:label,attr:{value:"g:"+key}});
        optionsSignature=signature;
      }
    }
    picker.value=state.choice===null?"*":"g:"+state.choice;
    const visible=groups.filter(group=>state.choice===null||state.choice===group.key);
    const rows=[state.mode,state.hideHierarchy,foldRevision,colors,state.recentCompletions.size];
    for(const group of visible){
      rows.push(group.key,group.label,group.rows.length);
      for(const row of group.rows)rows.push(row);
    }
    if(same(rowSources,rows))return;
    rowSources=rows;list.empty();
    const focusTargets=new Map();
    function target(element,groupKey,action,id){
      if(!element)return;
      const key=JSON.stringify([groupKey,action,id]);
      element.dataset.arrangeFocus=key;focusTargets.set(key,element);
    }
    for (const group of visible) {
      const groupKey = JSON.stringify([state.mode,group.key]);
      const close = state.closed.has(groupKey);
      const heading = list.createEl("button",{cls:"wc-arrange-group",attr:{type:"button","aria-expanded":String(!close)}});
      icon(heading,close?"chevron-right":"chevron-down");
      heading.createSpan({text:group.label});heading.createEl("small",{text:String(group.rows.length)});
      target(heading,groupKey,"group");
      heading.onclick = ()=>{if(close)state.closed.delete(groupKey);else state.closed.add(groupKey);foldRevision++;draw();};
      if (close) continue;
      function row(node,depth) {
        const {record,children} = node;
        const line = list.createDiv({cls:"wc-arrange-task"});
        line.dataset.task = record.id;
        line.style.setProperty("--arrange-depth",String(Math.min(depth,6)));
        const color = colors[record.pid] || record.listColor;
        if(color && doc.defaultView.CSS.supports("color",color))line.style.setProperty("--wc-color",color);
        const held=state.recentCompletions.get(record.id);
        const entry=held?.entry||occurrence(record);
        let checkbox;
        if(isNote(record)) icon(line,"sticky-note");
        else checkbox=calendar.taskCheckbox(line,record,entry,{
          completionKey:held?.key,
          onToggle:(checked,key)=>{
            if(checked)state.recentCompletions.set(record.id,{record,entry,key});
            else state.recentCompletions.delete(record.id);
            name.draggable=!checked;
          }
        });
        const name = line.createEl("button",{cls:"wc-arrange-name",text:record.title,attr:{type:"button",title:record.title}});
        target(checkbox,groupKey,"check",record.id);target(name,groupKey,"open",record.id);
        name.draggable = !checkbox?.checked;name.onclick = ()=>open(record,name,entry);
        line.oncontextmenu = event=>showActions(event,record,entry,name);
        name.onkeydown = event=>{
          if(event.key==="ContextMenu"||event.shiftKey&&event.key==="F10")showActions(event,record,entry,name);
        };
        if (children.length) {
          const key = JSON.stringify([groupKey,record.id]), collapsed = state.closedTasks.has(key);
          const toggle = button(line,(collapsed?"Expand ":"Collapse ")+record.title,collapsed?"chevron-right":"chevron-down",()=>{
            if(collapsed)state.closedTasks.delete(key);else state.closedTasks.add(key);foldRevision++;draw();
          });
          target(toggle,groupKey,"children",record.id);toggle.setAttribute("aria-expanded",String(!collapsed));
          if(!collapsed)children.forEach(child=>row(child,depth+1));
        }
      }
      taskTree(group.rows,state.hideHierarchy).forEach(node=>row(node,0));
    }
    if(!visible.length)list.createEl("p",{cls:"wc-arrange-empty",text:"No matching tasks"});
    list.scrollTop=oldScroll;
    if(focusKey){
      const [group,action,id]=JSON.parse(focusKey);
      const fallback=focusTargets.get(JSON.stringify([group,"open",id]))||focusTargets.get(JSON.stringify([group,"group",null]));
      (focusTargets.get(focusKey)||fallback||picker).focus({preventScroll:true});
    }
  }
  function render() {
    if (pane.hidden) {cardMenu?.hide();return;}
    loadRecords();
    if(lastContent&&same(drawn,[...sources(),moment(Date.now())]))return;
    if (!lastContent) {
      restorePreferences();pane.empty();
      const header = pane.createDiv({cls:"wc-arrange-header"});
      header.createEl("strong",{text:"Arrange tasks"});
      const addNote = button(header,"New note","file-plus",()=>calendar.openCalendarTask({
        anchor:addNote,date:calendar.desk.date||day(Date.now()),kind:"NOTE",undated:true,
        pid:state.mode==="List"?state.choice:null
      }));
      const filter = button(header,"Filter tasks","list-filter",()=>{
        state.filterOpen=!state.filterOpen;filterBox.hidden=!state.filterOpen;
        filter.setAttribute("aria-expanded",String(state.filterOpen));
        if(state.filterOpen)filterBox.querySelector("input").focus();
      });
      filter.setAttribute("aria-expanded",String(state.filterOpen));
      button(header,"Close Arrange tasks","x",()=>{calendar.toggleArrange();calendar.arrangeButton?.focus();});
      modes = pane.createDiv({cls:"wc-arrange-modes",attr:{role:"group","aria-label":"Group tasks by"}});
      for (const mode of MODES) {
        const tab = modes.createEl("button",{text:mode,attr:{type:"button"}});
        tab.onclick=()=>{if(mode!==state.mode)change({mode});};
      }
      filterBox = pane.createDiv({cls:"wc-arrange-filters"});filterBox.hidden=!state.filterOpen;
      const query=filterBox.createEl("input",{attr:{type:"search",placeholder:"Search tasks","aria-label":"Search tasks"}});
      query.value=state.query;query.oninput=()=>{state.query=query.value;draw();};
      const dates=filterBox.createEl("select",{attr:{"aria-label":"Task schedule"}});
      for(const [value,text] of SCHEDULES)
        dates.createEl("option",{text,attr:{value}});
      dates.value=state.dates;dates.onchange=()=>change({dates:dates.value});
      const visibility=filterBox.createEl("label",{cls:"wc-arrange-hide-notes"});
      const hide=visibility.createEl("input",{attr:{type:"checkbox"}});
      hide.checked=!!state.hideNotes;visibility.appendText("Hide notes");
      hide.onchange=()=>change({hideNotes:hide.checked});
      const hierarchy=filterBox.createEl("label",{cls:"wc-arrange-hide-notes"});
      const flat=hierarchy.createEl("input",{attr:{type:"checkbox"}});
      flat.checked=!!state.hideHierarchy;hierarchy.appendText("Hide task hierarchy");
      flat.onchange=()=>change({hideHierarchy:flat.checked});
      picker=pane.createEl("select",{cls:"wc-arrange-picker",attr:{"aria-label":"Filter task group"}});
      picker.onchange=()=>change({choices:{[state.mode]:picker.value==="*"?null:picker.value.slice(2)}});
      list=pane.createDiv({cls:"wc-arrange-scroll"});
      list.onscroll=()=>{state.scroll=list.scrollTop;};
      choiceSources=null;optionsSignature=null;rowSources=null;lastContent=true;
    }
    draw();
  }
  function endDrag() {
    if(!moving)return;
    pane.parentElement?.classList.remove("wc-sidebar-dragging");
    preview?.remove();preview=null;moving=null;movingEntry=null;movingFromBoard=false;
    calendar.releaseGrid();
  }
  function dropAt(event) {
    const cell=event.target.closest(".wc-day[data-date],.wc-all[data-date]");
    if(!cell || !viewport.contains(cell) || cell.hidden) return;
    const rect=cell.getBoundingClientRect();
    const minute=cell.classList.contains("wc-all")?null:
      Math.max(0,Math.min(1425,Math.floor((event.clientY-rect.top)/rect.height*1440/15)*15));
    return {cell,minute};
  }
  const sidebars=pane.parentElement;
  sidebars.addEventListener("dragstart",event=>{
    const row=event.target.closest(".wc-arrange-task,.wc-list-task");
    if(!row)return;
    loadRecords();
    const record=row && tasks[row.dataset.task];
    if(!record || row.querySelector(".wc-complete-task")?.checked || !event.target.closest(".wc-arrange-name,.wc-list-task"))return;
    if(event.defaultPrevented)return;
    movingFromBoard=!!row.closest(".wc-list-board");
    if(movingFromBoard&&event.altKey){event.preventDefault();movingFromBoard=false;return;}
    movingEntry=row.calendarEntry||occurrence(record);
    moving=record;calendar.holdGrid();
    sidebars.classList.add("wc-sidebar-dragging");
    event.dataTransfer.setData(DRAG_TYPE,record.id);event.dataTransfer.effectAllowed="move";
    calendar.taskPopup?.close();
  },{signal});
  sidebars.addEventListener("dragend",endDrag,{signal});
  viewport.addEventListener("dragover",event=>{
    if(!moving)return;
    if(movingFromBoard&&event.altKey){preview?.remove();event.dataTransfer.dropEffect="none";return;}
    const target=dropAt(event);
    if(!target){preview?.remove();return;}
    event.preventDefault();event.dataTransfer.dropEffect="move";
    preview ||= doc.createElement("div");preview.className="wc-arrange-drop";
    preview.setAttribute("aria-hidden","true");preview.textContent=moving.title;
    preview.style.top=target.minute===null?"0":target.minute/1440*100+"%";
    if(preview.parentElement!==target.cell)target.cell.append(preview);
  },{signal});
  viewport.addEventListener("dragleave",event=>{
    if(!viewport.contains(event.relatedTarget))preview?.remove();
  },{signal});
  viewport.addEventListener("drop",async event=>{
    if(!moving)return;
    if(movingFromBoard&&event.altKey){event.preventDefault();event.stopPropagation();endDrag();return;}
    const target=dropAt(event), source=moving, entry=movingEntry;
    if(!target || event.dataTransfer.getData(DRAG_TYPE)!==source.id)return;
    event.preventDefault();event.stopPropagation();endDrag();
    try{
      loadRecords();
      const record=tasks[source.id];
      if(record?.status!==0 || record.deleted || record.version!==source.version ||
         record.start!==source.start || record.end!==source.end || record.pid!==source.pid)
        throw Error("The task changed. Pick it up again.");
      const form=calendar.occurrenceForm(record,entry);
      const estimate=calendar.localModel?.planner?.candidates?.[record.id]?.minutes;
      const schedule=scheduleTarget(record,entry,target.cell.dataset.date,target.minute,estimate);
      if(Date.parse(schedule.start)===Date.parse(form.start) && Date.parse(schedule.end)===Date.parse(form.end) && schedule.allDay===!!form.allDay)return;
      await calendar.saveCalendarForm("update",{id:record.id,pid:record.pid,request:randomUUID(),
        version:form.version,base:form.base,title:form.title,body:form.body||"",priority:form.priority||0,...schedule},record,entry,form);
    }catch(error){new Notice(error.message||"Could not schedule the task.");}
  },{signal});
  signal.addEventListener("abort",endDrag,{once:true});
  return {render,open,occurrence,catalogue(){loadRecords();return {tasks,week:datesWeek};},
    clearRecent(){cardMenu?.hide();state.recentCompletions.clear();state.query="";state.filterOpen=false;recordsRef=undefined;modelRef=undefined;lastContent=false;}};
}

module.exports={STORE,mount,preferences,groupChoices,taskGroups,taskTree,scheduleTarget};
