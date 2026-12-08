const {randomUUID} = require("node:crypto");
const {wallTime,shiftOccurrence} = require("./calendar-projection");
const {taskTags,isNote} = require("./calendar-bulk-extra");
const {searchText} = require("./task-browser");

const PRIORITIES = [[5,"High"],[3,"Medium"],[1,"Low"],[0,"No priority"]];
const DRAG_TYPE = "application/x-mellorin-arrange-task";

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

function mount(calendar, pane, viewport, {setIcon, Notice, day}) {
  const state = calendar.arrangeState ||= {mode:"List",choice:null,dates:"all",query:"",
    filterOpen:false,closed:new Set(),closedTasks:new Set(),scroll:0};
  state.recentCompletions ||= new Map();
  const signal = calendar.selectionController.signal;
  const doc = pane.ownerDocument;
  let tasks = {}, datesWeek, recordsRef, modelRef, filterBox, list, picker, modes, lastContent, moving, movingEntry, movingFromBoard=false, preview, drawnMinute;
  const icon = (host, name) => setIcon(host.createSpan({attr:{"aria-hidden":"true"}}),name);
  function button(host,label,glyph,action) {
    const node = host.createEl("button",{cls:"wc-arrange-icon",attr:{type:"button","aria-label":label,title:label}});
    icon(node,glyph); node.onclick = action; return node;
  }
  function loadRecords() {
    const model = calendar.localModel;
    if (calendar.tasks === recordsRef && model === modelRef) return;
    recordsRef = calendar.tasks; modelRef = model;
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
    calendar.openCalendarTask({record, entry, anchor, date:record.start || record.end ?
      day(record.start || record.end) : calendar.desk.date || day(Date.now())});
  }
  function draw() {
    const oldScroll = state.scroll;
    const focused=doc.activeElement?.matches(".wc-complete-task") && doc.activeElement.closest(".wc-arrange-task")?.dataset.task;
    list.empty();
    for (const tab of modes.children) tab.setAttribute("aria-pressed",String(tab.textContent === state.mode));
    const now=Date.now();
    const groups = taskGroups(tasks,state,calendar.week.projects,calendar.plugin.settings?.plugin?.listOrder,now,wallTime(day(now),"00:00"));
    const allLabel = {List:"All Lists",Tag:"All Tags",Priority:"All Priorities"}[state.mode];
    picker.replaceChildren();
    picker.createEl("option",{text:allLabel,attr:{value:"*"}});
    const choices=new Map(groups.map(g=>[g.key,g.label]));
    if(state.mode==="List"){
      for(const [pid,label] of Object.entries(calendar.week.projects))if(!choices.has(pid))choices.set(pid,label);
    }
    for (const [key,label] of choices) picker.createEl("option",{text:label,attr:{value:"g:"+key}});
    picker.value = state.choice === null ? "*" : "g:"+state.choice;
    if (!picker.selectedOptions.length) {state.choice=null;picker.value="*";}
    const visible=groups.filter(group=>state.choice===null || state.choice===group.key);
    for (const group of visible) {
      const groupKey = JSON.stringify([state.mode,group.key]);
      const close = state.closed.has(groupKey);
      const heading = list.createEl("button",{cls:"wc-arrange-group",attr:{type:"button","aria-expanded":String(!close)}});
      icon(heading,close?"chevron-right":"chevron-down");
      heading.createSpan({text:group.label});heading.createEl("small",{text:String(group.rows.length)});
      heading.onclick = ()=>{if(close)state.closed.delete(groupKey);else state.closed.add(groupKey);draw();};
      if (close) continue;
      function row(node,depth) {
        const {record,children} = node;
        const line = list.createDiv({cls:"wc-arrange-task"});
        line.dataset.task = record.id;
        line.style.setProperty("--arrange-depth",String(Math.min(depth,6)));
        const color = calendar.week.colors?.[record.pid] || record.listColor;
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
        name.draggable = !checkbox?.checked;name.onclick = ()=>open(record,name,entry);
        if (children.length) {
          const key = JSON.stringify([groupKey,record.id]), collapsed = state.closedTasks.has(key);
          const toggle = button(line,(collapsed?"Expand ":"Collapse ")+record.title,collapsed?"chevron-right":"chevron-down",()=>{
            if(collapsed)state.closedTasks.delete(key);else state.closedTasks.add(key);draw();
          });
          toggle.setAttribute("aria-expanded",String(!collapsed));
          if(!collapsed)children.forEach(child=>row(child,depth+1));
        }
      }
      taskTree(group.rows,state.hideHierarchy).forEach(node=>row(node,0));
    }
    if(!visible.length)list.createEl("p",{cls:"wc-arrange-empty",text:"No matching tasks"});
    list.scrollTop=oldScroll;
    if(focused)list.querySelector('[data-task="'+doc.defaultView.CSS.escape(focused)+'"] .wc-complete-task')?.focus({preventScroll:true});
  }
  function render() {
    if (pane.hidden) return;
    const previous = tasks;
    loadRecords();
    const minute=state.dates.includes("overdue")?Math.floor(Date.now()/60000):null;
    if (lastContent && previous === tasks && drawnMinute===minute) return;
    drawnMinute=minute;
    if (!lastContent) {
      pane.empty();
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
      for (const mode of ["List","Tag","Priority"]) {
        const tab = modes.createEl("button",{text:mode,attr:{type:"button"}});
        tab.onclick = ()=>{state.mode=mode;state.choice=null;draw();};
      }
      filterBox = pane.createDiv({cls:"wc-arrange-filters"});filterBox.hidden=!state.filterOpen;
      const query=filterBox.createEl("input",{attr:{type:"search",placeholder:"Search tasks","aria-label":"Search tasks"}});
      query.value=state.query;query.oninput=()=>{state.query=query.value;draw();};
      const dates=filterBox.createEl("select",{attr:{"aria-label":"Task schedule"}});
      for(const [value,text] of [["all","All open tasks"],["undated","No date"],["overdue","Overdue"],["undated-overdue","No date or overdue"],["scheduled","Scheduled"]])
        dates.createEl("option",{text,attr:{value}});
      dates.value=state.dates;dates.onchange=()=>{state.dates=dates.value;draw();};
      const visibility=filterBox.createEl("label",{cls:"wc-arrange-hide-notes"});
      const hide=visibility.createEl("input",{attr:{type:"checkbox"}});
      hide.checked=!!state.hideNotes;visibility.appendText("Hide notes");
      hide.onchange=()=>{state.hideNotes=hide.checked;draw();};
      const hierarchy=filterBox.createEl("label",{cls:"wc-arrange-hide-notes"});
      const flat=hierarchy.createEl("input",{attr:{type:"checkbox"}});
      flat.checked=!!state.hideHierarchy;hierarchy.appendText("Hide task hierarchy");
      flat.onchange=()=>{state.hideHierarchy=flat.checked;draw();};
      picker=pane.createEl("select",{cls:"wc-arrange-picker",attr:{"aria-label":"Filter task group"}});
      picker.onchange=()=>{state.choice=picker.value==="*"?null:picker.value.slice(2);draw();};
      list=pane.createDiv({cls:"wc-arrange-scroll"});
      list.onscroll=()=>{state.scroll=list.scrollTop;};
      lastContent=true;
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
    clearRecent(){state.recentCompletions.clear();recordsRef=undefined;modelRef=undefined;lastContent=false;}};
}

module.exports={mount,taskGroups,taskTree,scheduleTarget};
