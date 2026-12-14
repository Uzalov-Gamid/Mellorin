const {Plugin, ItemView, MarkdownRenderChild, MarkdownRenderer, Modal: ObsidianModal, Notice, Platform, Scope, setIcon, getIconIds, sanitizeHTMLToDom, getFrontMatterInfo, parseYaml, requestUrl} = require("obsidian");
const {execFile} = require("child_process");
const {promisify} = require("util");
const {randomUUID} = require("crypto");
const path = require("path");
const exec = promisify(execFile);
const MODEL = "JERY/dashboard/study-data.json";
const STUDY_ICONS={"DevOps":"terminal","SQL":"database","Колледж":"graduation-cap","Английский":"languages","Арабский":"book-open"};
const LESSON_ICONS={"en-reading":"book-open","en-listening":"headphones","en-speaking":"mic","en-writing":"pen-line","en-grammar":"list-tree","en-vocabulary":"layers","en-errors":"list-checks"};
const SOURCE = "JERY/dashboard/views/projects.md";
const CALENDAR_PAGE = "JERY/dashboard/views/calendar.md";
const CALENDAR_WINDOW = "jery-calendar-window";
const CALENDAR_RELOAD = Symbol.for("jery-study-desk.calendar-reload");
let zone, calendarDate, gridTime, gridStamp, localPath;
const REFRESH_INTERVAL_MS = 60 * 1000;
const CALENDAR_SYNC_STORE = "jery-calendar-sync-mode";
const CALENDAR_SYNC_MODES = {immediate:"After each change", "half-hour":"Every 30 minutes", manual:"Manual"};
const OUTCOMES = ["Результат занятия","Самостоятельно","С подсказкой","Застрял"];
const studyLabels = {
  "Английский": "English",
  "Арабский": "Arabic",
  "Колледж": "College",
  "Дисциплины": "Subjects",
  "Пересдача": "Retake",
  "Пары": "Classes",
  "События": "Events",
  "Посещение": "Attendance",
  "Практика": "Practice",
  "Теория": "Theory",
  "Упражнение": "Exercise",
  "Задача C": "C problem",
  "Сдача": "Assessment",
  "Урок": "Lesson",
  "Командный проект": "Team project",
  "Результат занятия": "Lesson result",
  "Самостоятельно": "Independently",
  "С подсказкой": "With a hint",
  "Застрял": "Stuck",
  "Сдано": "Passed",
  "Намазы": "Prayers"
};
const studyLabel = value => studyLabels[value] ?? value;
const dateFormats=new Map();
const stamp=(d,opts)=>{
  const key=JSON.stringify(opts);
  if(!dateFormats.has(key))dateFormats.set(key,new Intl.DateTimeFormat("en-GB",{timeZone:zone,...opts}));
  return dateFormats.get(key).format(new Date(d));
};
const clock = d => stamp(d,{hour:"2-digit",minute:"2-digit"});

const day=d=>calendarDate.format(new Date(d));
const when = d => stamp(d,{day:"2-digit",month:"2-digit"})+" · "+clock(d);
async function latestCollegeCheck(){
  const file=localPath("collegeCache","JERY/dashboard/.local/college/latest.json");
  try{return JSON.parse(await require("fs").promises.readFile(file,"utf8"));}
  catch{return null;}
}
function calorieTarget(profile,date){
    if(!profile||date<profile.effective_from)return null;
    const {birth_date:birth,weight_kg:kg,height_cm:cm,activity_factor:pal,surplus_kcal:extra}=profile;
    if(typeof birth!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(birth))return null;
    if(![kg,cm,pal].every(v=>Number.isFinite(v)&&v>0)||!Number.isFinite(extra)||extra<0)return null;
    const age=Number(date.slice(0,4))-Number(birth.slice(0,4))-Number(date.slice(5)<birth.slice(5));
    if(age<19)return null;
    return Math.round(((10*kg+6.25*cm-5*age+5)*pal+extra)/50)*50;
  }

function btn(el, label, handler, cls="") {
  const b=el.createEl("button",{text:label,cls});
  b.type="button";
  b.addClass("jd-button");
  b.onclick=async()=>{if(b.disabled)return;b.disabled=true;try{await handler();}catch(e){new Notice(e.message,8000);}finally{b.disabled=false;}};
  return b;
}
function chips(el, entries) {
  const row=el.createDiv({cls:"jd-stats"});
  for(const [value,name] of entries){const box=row.createDiv();box.createEl("strong",{text:String(value)});box.createEl("small",{text:name});}
}
function addLink(el, r, desk) {
  const a=el.createEl("a",{text:r.label,cls:"jd-link"});
  if(/^(https:\/\/|file:\/\/)/.test(r.path)){a.href=r.path;a.addClass("external-link");}
  if(r.path.startsWith("file://")){a.onclick=async e=>{e.preventDefault();const message=await require("electron").shell.openPath(require("url").fileURLToPath(r.path));if(message)new Notice("Could not open the solution file.");};}
  else if(!r.path.startsWith("https://")) {a.href="#";a.onclick=e=>{e.preventDefault();desk.app.workspace.openLinkText(r.path,SOURCE,e.metaKey||e.ctrlKey);};}
}
function tickLink(o) {return {label:"Open in TickTick",path:"https://ticktick.com/webapp/#p/"+o.tick.pid+"/tasks/"+o.tick.id};}

const TASK_VIEW="jery-task-detail";
function projectName(name){
  return (name||"").replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D]/gu,"").trim();
}
function taskSchedule(task,at){
  if(at==null||at==="")return task.schedule;
  if(task.occurrences&&Object.hasOwn(task.occurrences,at))return task.occurrences[at];
  if(!(task.repeatFlag||task.recurrence?.repeatFlag))return task.schedule;
  const time=Number(at)*1000;
  if(!Number.isFinite(new Date(time).getTime())||time===Date.parse(task.start||task.end))return task.schedule;
  // A copied occurrence can outlive the snapshot range that supplied its formatted schedule.
  return stamp(time,{day:"2-digit",month:"2-digit"}).replace("/",".")+" · "+(task.allDay?"All day":clock(time));
}
function taskRow(el,task,label=task.title,at="",detail=""){
  el.empty();el.addClass("jd-task-row","pr-"+task.priority);
  el.style.setProperty("--task-border",task.listColor||"var(--background-modifier-border)");
  el.createSpan({cls:"jd-task-title",text:label});
  el.createEl("small",{cls:"jd-task-meta",text:[taskSchedule(task,at),task.priorityLabel,detail].filter(Boolean).join(" · ")});
}
function taskAnchor(el,desk,id,at="",label){
  const task=desk.data.tasks?.[id];
  if(!task)return;
  const href=desk.plugin.taskBrowser.taskLink(desk.app.vault.getName(),id,at);
  taskRow(href?el.createEl("a",{href}):el.createDiv(),task,label,at);
}

class TaskView extends ItemView {
  constructor(leaf,plugin){super(leaf);this.plugin=plugin;this.selection={};}
  getViewType(){return TASK_VIEW;}
  getIcon(){return this.note?"sticky-note":"list-checks";}
  getDisplayText(){return this.title||"Task details";}
  getState(){return this.selection;}
  async setState(state,result){
    this.selection={id:state.id,at:state.at||"",snapshot:state.snapshot,board:state.board===true};
    await super.setState(state,result);
    await this.draw();
  }
  async onOpen(){
    this.registerEvent(this.app.vault.on("modify",file=>{if(file.path===MODEL)this.draw();}));
    await this.draw();
  }
  async draw(){
    const {id,at}=this.selection;
    if(!id)return;
    const data=await this.plugin.readModel();
    if(id!==this.selection.id||at!==this.selection.at)return;
    const root=this.contentEl;root.empty();root.addClass("jd-task-page");
    const nav=root.createDiv({cls:"jd-actions"});
    for(const [label,file] of [["Overview","dashboard.md"],["All tasks","JERY/dashboard/views/tasks.md"]]){
      btn(nav,label,()=>this.app.workspace.openLinkText(file,"",false));
    }
    const task=(this.selection.board&&data.tasks?.[id])||this.selection.snapshot||data.tasks?.[id];
    if(!task){root.createEl("p",{text:"The task is missing from the latest snapshot."});return;}
    this.title=task.title;this.note=this.plugin.calendarBulkExtra.isNote(task);
    this.leaf.updateHeader?.();
    this.plugin.taskBrowser.detail(root.createDiv({cls:"tb-detail"}),task,at,this.plugin,this.leaf,data.week?.colors?.[task.pid]);
    if(this.selection.board)this.plugin.calendarBoard.renderTaskChildren(root,task,data.tasks||{},this.leaf);
  }
}

// TickTick's Mac scale at desktop size level 3, plus one extra step for Mellorin.
const HOUR_LEVELS=[36,40,44,48,52,56,64,72,84,96,112,128,144,152];
const HOUR_HEIGHT=HOUR_LEVELS[2];
function calendarHour(value){
  if(!(value>0)||!Number.isFinite(value))return HOUR_HEIGHT;
  return HOUR_LEVELS.reduce((nearest,level)=>Math.abs(level-value)<Math.abs(nearest-value)?level:nearest);
}
const DAY_MINUTES=1440;
function weekTime(minutes){
  const value=Math.floor(minutes);
  return String(Math.floor(value/60)).padStart(2,"0")+":"+String(value%60).padStart(2,"0");
}
function spanLabel(minutes){
  const hours=Math.floor(minutes/60),rest=minutes%60;
  return [hours?hours+" hr":"",rest?rest+" min":""].filter(Boolean).join(" ")||"0 min";
}
function shiftDate(date,delta){
  const value=new Date(date+"T12:00:00Z");
  value.setUTCDate(value.getUTCDate()+delta);
  return value.toISOString().slice(0,10);
}
// Group intersecting visual intervals. Unrelated events keep the full column.
function placeWeekEvents(events){
  const output=[],ends=[];
  let group=[];
  function finish(){
    const lanes=ends.length,byLane=Array.from({length:lanes},()=>[]);
    for(const slot of group)byLane[slot.lane].push(slot);
    const taskGroup=group.every(slot=>!slot.entry.children);
    for(const slot of group){
      let span=1;
      if(!slot.entry.children){
        while(slot.lane+span<lanes && !byLane[slot.lane+span].some(other=>
          other.top<slot.bottom && slot.top<other.bottom))span++;
      }
      output.push({...slot,lanes,span,taskGroup});
    }
    group=[];ends.length=0;
  }
  for(const entry of [...events].sort((a,b)=>a.start-b.start||b.end-a.end)){
    const top=entry.start;
    const bottom=Math.min(DAY_MINUTES,Math.max(entry.end,top+0.01));
    if(ends.length&&ends.every(end=>end<=top))finish();
    let lane=ends.findIndex(end=>end<=top);
    if(lane<0)lane=ends.length;
    ends[lane]=bottom;
    group.push({entry,top,bottom,lane});
  }
  finish();return output;
}
// Place a brief, fully contained task on its host's time scale. Competing long
// events and tasks that cross a boundary still use independent calendar lanes.
function withBriefTasks(entries){
  const nested=new Map(),assigned=new Set();
  for(const task of entries){
    const duration=task.end-task.start;
    if(task.children||duration<=0||duration>30)continue;
    const hosts=entries.filter(h=>!h.children&&h.start<=task.start&&h.end>=task.end&&h.end-h.start>=Math.max(60,duration*3));
    hosts.sort((a,b)=>(a.end-a.start)-(b.end-b.start)||a.start-b.start||a.id.localeCompare(b.id));
    if(!hosts.length)continue;
    const host=hosts[0];
    if(!nested.has(host))nested.set(host,[]);
    nested.get(host).push(task);assigned.add(task);
  }
  return entries.filter(t=>!assigned.has(t)).map(t=>nested.has(t)?{...t,brief:nested.get(t)}:t);
}
// Obsidian owns modal focus, dismissal and teardown, including awaiting animateClose.
class Modal extends ObsidianModal {
  constructor(app){
    super(app);
    this.containerEl.addClass("jd-modal-layer");
  }
  onEscapeKey(event){
    if(this.modalEl.querySelector(".wc-field-picker:popover-open,:is(.wc-editor,.wc-duration-form) select:open"))return;
    super.onEscapeKey(event);
  }
  open(){
    this.containerEl.removeClass("jd-modal-leaving");
    return super.open();
  }
  canAnimate(){
    return this.modalEl.ownerDocument.defaultView.matchMedia("(prefers-reduced-motion: no-preference)").matches;
  }
  animateOpen(){
    this.bgEl.style.opacity=this.dimBackground?this.bgOpacity:"0";
  }
  async animateClose(){
    this.containerEl.addClass("jd-modal-leaving");
    const transitions=[...this.modalEl.getAnimations(),...this.bgEl.getAnimations()];
    await Promise.allSettled(transitions.filter(a=>a.transitionProperty==="opacity").map(a=>a.finished));
  }
}

class CalendarSeriesScope extends Modal {
  constructor(calendar,record,entry,changes,resolve,selectionCount=1,allowSelected=false){
    super(calendar.app);Object.assign(this,{calendar,record,entry,changes,resolve,selectionCount,allowSelected});
  }
  onOpen(){
    this.modalEl.addClass("wc-series-dialog");
    this.setTitle("Edit occurrence");
    const el=this.contentEl;
    el.createEl("strong",{text:this.record.title});
    const displayed=Number(this.entry.at)*1000;
    const date=stamp(displayed,{weekday:"long",day:"numeric",month:"long",year:"numeric"});
    el.createEl("p",{cls:"wc-series-date",text:date+((this.entry.allDay??this.record.allDay)?" · all day":" · "+clock(displayed))});
    const form=el.createEl("form",{cls:"wc-series-form"});
    const options=form.createDiv({cls:"wc-series-options",attr:{role:"radiogroup","aria-label":"Apply changes to"}});
    const onlySeries=Object.hasOwn(this.changes,"repeatFlag")||Object.hasOwn(this.changes,"repeatFrom")||(this.selectionCount>1&&!this.allowSelected);
    const name="wc-series-"+randomUUID();
    let selected;
    const scopes=this.calendar.plugin.calendarBulk.seriesScopes(this.record,this.entry,this.allowSelected);
    const labels={one:"This occurrence only",selected:"Selected occurrences only",
      future:"This and future occurrences",all:"All unfinished occurrences"};
    for(const scope of scopes){
      const row=options.createEl("label",{cls:"wc-series-option"});
      const input=row.createEl("input",{attr:{type:"radio",name,value:scope}});
      input.disabled=scope==="one"&&onlySeries;
      input.checked=!selected&&!input.disabled;
      if(input.checked)selected=input;
      row.createSpan({text:labels[scope]});
    }
    if(this.selectionCount>1)form.createEl("small",{text:"Selected occurrences in this series: "+this.selectionCount+"."+
      (scopes.includes("future")?" “This and future occurrences” starts at the earliest selected date.":"")});
    else if(onlySeries)form.createEl("small",{text:"The recurrence rule applies to the series."});
    const actions=form.createDiv({cls:"wc-series-actions"});
    btn(actions,"Cancel",()=>this.close());
    actions.createEl("button",{text:"OK",cls:"jd-button mod-cta",attr:{type:"submit"}});
    form.onsubmit=e=>{
      e.preventDefault();
      const input=options.querySelector("input:checked");
      if(!input||input.disabled||this.choice)return;
      this.choice=input.value;this.close();
    };
    form.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();this.close();}
      else if(e.key==="Enter"&&options.contains(e.target)){
        e.preventDefault();e.stopPropagation();if(!e.repeat)form.requestSubmit();
      }
    };
    selected.focus({preventScroll:true});
  }
  onClose(){this.calendar.scopeDialog=null;this.resolve(this.choice||null);}
}

class CalendarEditor extends Modal {
  constructor(calendar,date,minutes,record=null,entry=null){
    super(calendar.app);Object.assign(this,{calendar,date,minutes,record,entry});this.token=randomUUID();
  }
  onOpen(){
    const el=this.contentEl;
    el.createEl("h2",{text:this.record?"Edit task":"New task"});
    const c=this.calendar,r=this.record;
    const original=c.occurrenceForm(r,this.entry);
    const form=el.createEl("form",{cls:"wc-editor"});
    function field(label,tag,attrs={}){
      const wrap=form.createEl("label");wrap.createSpan({text:label});return wrap.createEl(tag,{attr:attrs});
    }
    const title=field("Title","input",{required:"",type:"text"});title.value=original?.title||"";
    const project=field("TickTick list","select");
    const projects={...c.week.projects};
    if(r&&!projects[r.pid])projects[r.pid]=r.project||"Inbox";
    for(const [id,name] of Object.entries(projects))project.createEl("option",{text:projectName(name),attr:{value:id}});
    if(r)project.value=r.pid;
    else{const personal=Object.keys(projects).find(id=>projects[id].includes("Personal"));if(personal)project.value=personal;}
    const priority=field("Priority","select");
    for(const [n,label] of [[0,"No priority"],[1,"Low"],[3,"Medium"],[5,"High"]])priority.createEl("option",{text:label,attr:{value:String(n)}});
    priority.value=String(original?.priority||0);
    const allDay=field("All day","input",{type:"checkbox"});allDay.checked=original?.allDay??(this.minutes==null);
    const startDay=field("Start date","input",{type:"date",required:""});
    const startTime=field("Start time","input",{type:"time",required:""});
    const endDay=field("End date","input",{type:"date",required:""});
    const endTime=field("End time","input",{type:"time",required:""});
    const start=original?.start||original?.end,end=original?.end||start;
    startDay.value=start?day(start):this.date;
    endDay.value=end?day(end):(this.minutes>=1410?shiftDate(this.date,1):this.date);
    startTime.value=start?clock(start):weekTime(this.minutes??540);
    endTime.value=end?clock(end):weekTime(((this.minutes??540)+30)%1440);
    startDay.onchange=()=>{if(endDay.value<startDay.value)endDay.value=startDay.value;};
    for(const [field,label] of [[startDay,"Start date"],[startTime,"Start time"],[endDay,"End date"],[endTime,"End time"]])c.plugin.calendarField(field,label);
    const toggle=()=>{for(const f of [startTime,endTime]){f.disabled=allDay.checked;f.closest("label").hidden=allDay.checked;}};
    allDay.onchange=toggle;toggle();
    const body=field("Description","textarea",{rows:"3"});body.value=original?.body||"";
    const controls=form.createDiv({cls:"jd-actions"});
    const status=form.createDiv({cls:"jd-muted",attr:{role:"status"}});
    const write=async(op,extra={})=>{
      if(this.saving)return;
      const from=gridStamp(startDay.value,allDay.checked?"00:00":startTime.value);
      const to=gridStamp(endDay.value,allDay.checked?"00:00":endTime.value);
      if(["create","update"].includes(op)&&(!form.reportValidity()||!title.value.trim()||!from||!to||Date.parse(to)<Date.parse(from))){status.setText("Check the title and time range.");return;}
      const req={request:this.token,id:r?.id,pid:r?.pid||project.value,base:original?.base,version:original?.version,series:!!original?.series&&["delete","unschedule"].includes(op),
        title:title.value,body:body.value,allDay:allDay.checked,start:from,end:to,priority:Number(priority.value),...extra};
      if(op==="update"&&r&&project.value!==r.pid)req.targetPid=project.value;
      if(original&&original.allDay===allDay.checked){
        const unchanged=(stamp,date,time)=>stamp&&day(stamp)===date&&(allDay.checked||clock(stamp)===time);
        if(unchanged(start,startDay.value,startTime.value))req.start=start;
        if(unchanged(end,endDay.value,endTime.value))req.end=end;
      }
      if(op==="delete"&&original.children)req.base={...req.base,children:original.children};
      this.saving=true;
      try{if(!await c.saveCalendarForm(op,req,r,this.entry,original)){this.saving=false;return;}}
      catch(e){this.saving=false;status.setText(e.message||"Could not save changes on this device.");return;}
      this.close();
    };
    const save=controls.createEl("button",{text:r?"Save":"Create",cls:"jd-button mod-cta",attr:{type:"submit"}});
    form.onsubmit=e=>{e.preventDefault();if(!save.disabled)write(r?"update":"create");};
    if(r){
      const confirm=(op)=>{
        const box=form.createDiv({cls:"wc-confirm"});
        controls.hidden=true;save.disabled=true;
        const target=original.series?"the entire series":"the task";
        box.createEl("p",{text:(op==="delete"?"Delete "+target+" from TickTick":"Remove "+target+" from the calendar and keep it in the list")+" — «"+original.title+"»?"});
        let kids=null;
        if(op==="delete"&&original.children){const label=box.createEl("label");kids=label.createEl("input",{attr:{type:"checkbox"}});label.appendText(" Including subtasks ("+original.children+")");}
        const accept=btn(box,op==="delete"?"Delete from TickTick":"Clear dates",()=>write(op,{confirmedId:r.id,includeChildren:!!kids?.checked}));
        if(kids){accept.disabled=true;kids.onchange=()=>{accept.disabled=!kids.checked;};}
        btn(box,"Cancel",()=>{box.remove();controls.hidden=false;save.disabled=false;});
      };
      btn(controls,original.series?"Clear dates for the entire series…":"Remove from calendar",()=>confirm("unschedule"));
      btn(controls,original.series?"Delete entire series…":"Delete…",()=>confirm("delete"));
    }
    btn(controls,"Close",()=>this.close());
    if(!r)title.focus();
  }
}

class WeekCalendar extends MarkdownRenderChild {
  constructor(el,plugin){super(el);this.plugin=plugin;this.app=plugin.app;this.minGap=0;this.version=0;
    this.range=plugin.calendarRange.preference(this.app.loadLocalStorage(plugin.calendarRange.STORE));
    this.navigationState=plugin.calendarNavigation.preference(this.app.loadLocalStorage(plugin.calendarNavigation.STORE));
    this.hour=calendarHour(Number(localStorage.getItem("jery-week-hour")));
    this.cache=new Map();this.editMode=false;}
  async onload(){
    // The preview owns this child, while an expanded calendar lives directly in document.body.
    const views=this.plugin.calendarViews;
    if(!views)return;
    views.add(this);this.register(()=>views.delete(this));
    this.host=this.containerEl;
    this.route=this.plugin.routes?.bind(this,
      ()=>this.datePosition(),
      state=>{
        if(!this.week||!/^\d{4}-\d{2}-\d{2}$/.test(state.date))return;
        this.restoreDatePosition(state);
        const first=this.rangeStart();
        if(this.week.days[0].date===first)this.desk.render();
        else this.showDate(first,false,false);
      });
    this.panel=this.host.createDiv({cls:"wc-calendar"});
    this.desk=new this.plugin.CalendarDesk(this,this.host.createDiv({cls:"cw-desk"}));
    this.register(()=>{
      clearTimeout(this.windowSaveTimer);this.saveWindowPosition();
      this.plugin.calendarOutbox.forgetMoveUndo(this.moveUndoToken);
      this.disposed=true;this.renderAfterTask=false;this.scopeDialog?.close();this.bulkConfirm?.close();this.taskPopup?.close();this.selectionController?.abort();
      if(this.scrollRestoreFrame)this.panel.ownerDocument.defaultView.cancelAnimationFrame(this.scrollRestoreFrame);
      clearTimeout(this.gridClick);this.setExpanded(false,false);this.desk.root.remove();this.panel.remove();
    });
    this.countdownGrid=this.plugin.calendarPages.countdown.bindGrid(this,()=>this.refreshCountdownGrid());
    this.register(()=>this.countdownGrid.dispose());
    this.heightKey="jery-week-all-day-height/"+this.app.vault.getName();
    this.allDayHeight=Number(localStorage.getItem(this.heightKey))||null;
    let layoutFrame=0,layoutWindow;
    const layout=new ResizeObserver(()=>{
      layoutWindow?.cancelAnimationFrame(layoutFrame);
      layoutWindow=this.panel.ownerDocument.defaultView;
      layoutFrame=layoutWindow.requestAnimationFrame(()=>this.fitColumns());
    });
    layout.observe(this.panel);
    this.register(()=>{layout.disconnect();layoutWindow?.cancelAnimationFrame(layoutFrame);});
    this.registerEvent(this.app.workspace.on("active-leaf-change",leaf=>{
      const active=leaf?.view.containerEl.contains(this.host);
      if(this.expanded&&!active&&leaf?.view.containerEl.ownerDocument===this.panel.ownerDocument)this.setExpanded(false,false);
      if(active&&this.historyNeedsRefresh&&this.panel.offsetWidth)this.loadRange(this.week.days[0].date,true);
    }));
    this.register(()=>{this.version++;clearTimeout(this.swipeTimer);});
    const root=this.panel;
    this.registerDomEvent(root,"wheel",e=>this.gestureWheel(e),{passive:false,capture:true});
    this.registerDomEvent(root,"gesturestart",e=>{e.preventDefault();this.pinchBase=this.hour;},{passive:false});
    this.registerDomEvent(root,"gesturechange",e=>{e.preventDefault();if(this.pinchBase)this.zoom(this.pinchBase*e.scale,e.clientY);},{passive:false});
    this.registerDomEvent(root,"gestureend",e=>{e.preventDefault();this.pinchBase=null;},{passive:false});
    this.bindWindowKeys();
    this.register(()=>this.windowKeys?.abort());
    this.registerEvent(this.app.workspace.on("jery:calendar-local",kind=>{
      if(!this.rawWeek)return;
      this.paintSync();
      if(kind==="status")return;
      this.setWeek(this.rawWeek,this.rawTasks);this.refreshGrid();
    }));
    const changed=file=>{
      if(file.path===MODEL)this.fromSnapshot();
      if(file.path==="JERY/dashboard/calendar-journal.json")this.desk.read().then(()=>this.desk.render()).catch(e=>new Notice(e.message));
    };
    for(const event of ["create","modify"])this.registerEvent(this.app.vault.on(event,changed));
    this.registerEvent(this.app.workspace.on("jery:calendar-snapshot",()=>this.fromSnapshot()));
    this.registerEvent(this.app.metadataCache.on("changed",file=>{
      if(file.path==="Sport/nutrition.md")this.desk.render();
    }));
    this.registerInterval(window.setInterval(()=>{
      if(this.desk.root.offsetWidth)this.desk.updateClock();
    },15000));
    this.registerEvent(this.app.workspace.on(this.plugin.calendarBlocks.CHANGED,()=>{
      if(this.rawWeek){this.setWeek(this.rawWeek,this.rawTasks);this.refreshGrid(true);}
    }));
    const refreshPrayers=()=>this.refreshPrayers();
    this.registerEvent(this.app.workspace.on("jery:prayer-checked",refreshPrayers));
    this.registerInterval(window.setInterval(refreshPrayers,30000));
    await Promise.all([this.desk.read(),this.refreshPrayers()]);
    if(!this.disposed)await this.fromSnapshot();

  }
  bindWindowKeys(){
    const doc=this.panel.ownerDocument,win=doc.defaultView;
    if(this.keyWindow===win)return;
    this.windowKeys?.abort();
    this.keyWindow=win;
    this.windowKeys=new win.AbortController();
    win.addEventListener("keydown",event=>{
      if(this.workspacePage||!this.app.workspace.activeLeaf?.view.containerEl.contains(this.host)||!this.panel.offsetWidth||
          doc.querySelector(".modal-container")||!(event.metaKey||event.ctrlKey)||!["=","+","-","0"].includes(event.key))return;
      event.preventDefault();event.stopImmediatePropagation();
      if(event.key==="0")this.zoom(HOUR_HEIGHT);
      else this.stepZoom(event.key==="-"?-1:1);
    },{capture:true,signal:this.windowKeys.signal});
  }
  get isCalendarWindow(){
    return !!this.panel && this.panel.ownerDocument!==this.app.workspace.containerEl.ownerDocument;
  }
  owningCalendarLeaf(){
    return this.app?.workspace.getLeavesOfType?.("markdown").find(leaf=>leaf.view.containerEl.contains(this.host));
  }
  rememberExpandedView(){
    if(!this.expanded||!this.panel?.isConnected)return;
    const leaf=this.fillLeaf||this.owningCalendarLeaf();
    if(leaf)this.panel.ownerDocument[CALENDAR_RELOAD]={leaf:new WeakRef(leaf),state:{...this.windowPosition(),fillWindow:true,listsOpen:!!this.navigationState?.open}};
  }
  initializeCalendarWindow(){
    // Obsidian may render a hidden measuring copy before adopting the view into its popout.
    const doc=this.panel.ownerDocument;
    if(this.disposed)return;
    if(this.keyWindow && this.keyWindow!==doc.defaultView)this.bindWindowKeys();
    if(this.windowInitialized||!this.panel.clientWidth)return;
    const handoff=doc[CALENDAR_RELOAD];
    const restore=handoff?.leaf.deref()?.view.containerEl.contains(this.host)?handoff.state:null;
    if(!this.isCalendarWindow&&!restore)return;
    const leaf=this.owningCalendarLeaf();
    if(!leaf)return;
    if(restore)delete doc[CALENDAR_RELOAD];
    this.windowInitialized=this.isCalendarWindow;
    this.restoredFilledPage=!!restore&&!this.windowInitialized;
    const state=restore||this.plugin.calendarWindowSeeds?.get(leaf)||this.app.loadLocalStorage(CALENDAR_WINDOW);
    this.plugin.calendarWindowSeeds?.delete(leaf);
    if(restore&&this.navigationState&&typeof restore.listsOpen==="boolean")this.navigationState.open=restore.listsOpen;
    if(state?.page && Object.hasOwn(this.plugin.calendarPages||{},state.page))this.workspacePage=state.page;
    if(state?.fillWindow!==false)this.setExpanded(true,false);
    if(!state || !/^\d{4}-\d{2}-\d{2}$/.test(state.date))return;
    this.restoreDatePosition(state);
    this.initialViewport=state.scroll;
    this.reopenTask=state.task;
    this.arrangeOpen=!!state.arrangeOpen;
    return state;
  }
  restoreWindowScroll(){
    if(!this.initialViewport||this.scrollRestoreFrame||this.disposed)return;
    const win=this.panel.ownerDocument.defaultView;
    this.scrollRestoreFrame=win.requestAnimationFrame(()=>{
      this.scrollRestoreFrame=0;
      const scroll=this.initialViewport,vp=this.panel.querySelector(".wc-scroll");
      if(this.disposed||!scroll||!vp?.clientWidth||!vp.clientHeight||scroll.y>0&&vp.scrollHeight<=vp.clientHeight)return;
      vp.scrollLeft=scroll.x;vp.scrollTop=scroll.y;this.initialViewport=null;
      this.scheduleWindowSave();
    });
  }
  datePosition(){
    return {date:this.week?.days[0]?.date||"",anchor:this.chosenStart||null,selected:this.desk?.date||""};
  }
  restoreDatePosition(state){
    // Older windows only saved the first visible column.
    this.chosenStart=state.anchor===null?null:state.anchor||state.date;
    this.desk.selectDate(state.selected||state.date);
  }
  windowPosition(){
    const viewport=this.panel?.querySelector(".wc-scroll");
    if(!this.week||!viewport?.isConnected||!viewport.clientWidth)return this.lastWindowPosition||null;
    return {...this.datePosition(),
      scroll:this.initialViewport||{x:viewport.scrollLeft,y:viewport.scrollTop},
      ...(this.workspacePage?{page:this.workspacePage}:{}),
      ...(this.isCalendarWindow?{fillWindow:!!this.expanded}:{}),
      arrangeOpen:!!this.arrangeOpen,task:this.selectedCalendarTask||this.reopenTask||null};
  }
  saveWindowPosition(){
    if(!this.windowInitialized||this.disposed)return;
    const state=this.windowPosition();
    if(state){
      this.lastWindowPosition=state;
      this.app.saveLocalStorage(CALENDAR_WINDOW,state);
    }
  }
  scheduleWindowSave(){
    if(!this.windowInitialized||this.disposed)return;
    this.lastWindowPosition=this.windowPosition();
    clearTimeout(this.windowSaveTimer);
    this.windowSaveTimer=setTimeout(()=>this.saveWindowPosition(),200);
  }
  restoreWindowTask(){
    const saved=this.reopenTask;
    if(!saved||!this.week||this.taskPopup)return;
    const record=this.tasks[saved.id]||this.localModel?.tasks?.[saved.id];
    const column=this.week.days.find(d=>d.date===saved.date);
    if(!record || (saved.at && !column?.entries.some(e=>e.id===saved.id && String(e.at)===saved.at))){
      if(!this.loading && !this.week.days.some(d=>d.pending))this.reopenTask=null;
      return;
    }
    const entry=column?.entries.find(e=>e.id===saved.id && String(e.at)===saved.at);
    const anchor=entry && Array.from(this.panel.querySelectorAll(".wc-event")).find(el=>this.selectableEntries.get(el)===entry);
    this.reopenTask=null;
    this.openCalendarTask({record,entry,date:saved.date,anchor:anchor||this.navigationButton});
  }
  setExpanded(expanded,focus=true){
    if(!!this.expanded===expanded||expanded&&this.disposed)return;
    const panel=this.panel,doc=panel.ownerDocument,vp=panel.querySelector(".wc-scroll");
    const x=vp?.scrollLeft||0,y=vp?.scrollTop||0;
    this.expanded=expanded;
    if(expanded){
      this.fillLeaf=this.owningCalendarLeaf();
      doc.body.appendChild(panel);
      panel.addClass("wc-expanded");
      this.fillController=new doc.defaultView.AbortController();
      doc.addEventListener("keydown",event=>{
        if(event.defaultPrevented||event.isComposing||event.key!=="Escape"||this.taskPopup||
            doc.querySelector(".modal-container,.wc-range-preview,:popover-open,select:open"))return;
        event.preventDefault();event.stopPropagation();this.setExpanded(false);
      },{signal:this.fillController.signal});
    }else{
      this.fillController?.abort();this.fillLeaf=null;
      this.host.prepend(panel);
      panel.removeClass("wc-expanded");
    }
    this.plugin.refreshWindowChrome?.(doc.defaultView);
    this.updateExpandButton();
    if(!expanded&&!this.disposed&&(this.deskDeferred||this.desk.sleepDeferred&&this.desk.deskVisible)){
      this.deskDeferred=false;this.desk.render();
    }
    if(vp){vp.scrollLeft=x;vp.scrollTop=y;}
    if(focus)this.optionsButton?.focus({preventScroll:true});
    this.scheduleWindowSave();
  }
  syncToolbar(){
    this.toolbarDate.value=this.chosenStart||day(Date.now());
    this.forecastLabel.hidden=!this.week.days.some(d=>d.forecast);
  }
  updateExpandButton(){
    const label=this.expanded?"Back to page":"Fill window";
    this.expandButton?.setText(label);
    for(const button of [this.expandButton,this.fillRailButton]){
      if(!button)continue;
      button.title=label;
      button.setAttr("aria-label",label);button.setAttr("aria-pressed",String(!!this.expanded));
    }
    if(this.fillRailButton)setIcon(this.fillRailButton,this.expanded?"minimize":"maximize");
  }
  async fromSnapshot(){
    const read=Symbol();
    this.snapshotRead=read;
    try{
      const model=await this.plugin.readModel();
      if(this.disposed||this.snapshotRead!==read)return;
      const changed=this.localModel!==model;
      const outbox=this.plugin.calendarOutbox;
      const keys=this.plugin.calendarProjection.acknowledgedCalendarEntries(model.week,model.tasks,outbox.list(),{complete:true});
      if(keys.length){this.cache.clear();outbox.acknowledge(keys,model.tasks,model.updated);}
      outbox.reconcileSnapshot?.(model.tasks,model.updated,model.calendarPickers).catch(console.error);
      if(changed){this.cache.clear();this.desk.planKey=null;this.desk.sleepKey=null;}
      this.activity=model.activity;this.localModel=model;
      if(changed){this.pageView?.render();if(this.countdownGrid.enabled)this.refreshCountdownGrid();}
      if(changed&&model.week?.days?.length)this.plugin.calendarHistory.remember(model.week,model.tasks,model.calendarPickers?.inbox);
      // Resolve the anchor after the file read so a swipe during the read owns the viewport.
      const first=this.rangeStart();
      if(!model.week?.days?.length){if(!this.week)await this.loadRange(first);return;}
      if(!changed&&this.week?.days[0].date===first){if(!this.loading)this.refreshGrid();return;}
      if(first<model.week.days[0].date&&this.week&&!this.panel.offsetWidth){this.historyNeedsRefresh=true;return;}
      await this.loadRange(first,!!this.week && first<model.week.days[0].date);
    }catch{if(!this.week&&!this.disposed&&this.snapshotRead===read)this.loadRange(this.rangeStart());}
  }
  remember(){
    this.cache.set(this.week.days[0].date,{week:this.rawWeek,tasks:this.rawTasks});
    if(this.cache.size>10)this.cache.delete(this.cache.keys().next().value);
  }
  stepZoom(direction){
    const index=HOUR_LEVELS.indexOf(calendarHour(this.hour));
    this.zoom(HOUR_LEVELS[Math.max(0,Math.min(HOUR_LEVELS.length-1,index+direction))]);
  }
  zoom(value,y){
    const vp=this.panel.querySelector(".wc-scroll"),body=vp?.querySelector(".wc-body");
    if(!vp||!body)return;
    const old=this.hour,next=calendarHour(value);
    if(Math.abs(next-old)<.1)return;
    const rect=vp.getBoundingClientRect(),anchor=y??(rect.top+rect.height/2);
    const hours=Math.max(0,(anchor-body.getBoundingClientRect().top)/old);
    this.hour=next;this.scaleGrid(body);vp.scrollTop+=(next-old)*hours;
    localStorage.setItem("jery-week-hour",String(Math.round(next)));
  }
  scaleGrid(body){
    const step=this.hour>=96?15:this.hour>=56?30:60;
    body.style.setProperty("--wc-hour",this.hour+"px");
    body.style.setProperty("--wc-step",(this.hour*step/60)+"px");
    body.dataset.step=String(step);
    this.zoomLabel.setText(this.hour+" px/h");
    this.plugin.calendarBlocks.sizeCaptions(body);
  }
  gestureWheel(e){
    const viewport=e.target.closest(".wc-scroll");
    if(!this.week||!viewport||this.panel.querySelector(".wc-marquee-active,.wc-group-press"))return;
    if(e.ctrlKey||e.metaKey){
      e.preventDefault();e.stopPropagation();
      if(!this.pinchBase){
        const now=e.timeStamp;
        const base=now-this.lastZoomWheel<180?this.wheelZoomValue:this.hour;
        const pixels=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?viewport.clientHeight:1);
        this.wheelZoomValue=Math.max(HOUR_LEVELS[0],Math.min(HOUR_LEVELS.at(-1),base*Math.exp(-pixels*.014)));
        this.lastZoomWheel=now;
        this.zoom(this.wheelZoomValue,e.clientY);
      }
      return;
    }
    if(Math.abs(e.deltaX)<=Math.abs(e.deltaY)||!e.deltaX)return;
    if(this.pointerHolds||this.taskPopup)return;
    // Translated day columns increase scrollWidth during the swipe preview and animation.
    // Only the untransformed grid can tell us whether the user has a wider layout to scroll.
    const grid=viewport.querySelector(".wc-grid");
    if(!grid||grid.offsetWidth>viewport.clientWidth+1)return;
    e.preventDefault();clearTimeout(this.swipeTimer);
    this.swipeTimer=setTimeout(()=>{
      this.swipeDirection=0;this.swipeSample=null;this.dx=0;this.panel.style.removeProperty("--wc-slide");
    },170);
    const delta=e.deltaX*(e.deltaMode===1?16:e.deltaMode===2?viewport.clientWidth:1);
    const direction=Math.sign(delta),size=Math.abs(delta),previous=this.swipeSample;
    this.swipeSample={direction,size,time:e.timeStamp};
    if(this.swipeDirection===direction){
      // Momentum usually decays. A sharp new impulse after its tail starts a second swipe.
      const renewed=previous?.direction===direction&&size>=15&&size>previous.size*3&&
        (previous.size<=3||e.timeStamp-previous.time>=30);
      if(!renewed){
        if(this.dx){this.dx=0;this.panel.style.removeProperty("--wc-slide");}
        return;
      }
      this.swipeDirection=0;
    }
    this.dx=(Math.sign(this.dx)===direction?this.dx:0)+delta;
    this.panel.style.setProperty("--wc-slide",(-Math.max(-38,Math.min(38,this.dx/2)))+"px");
    if(Math.abs(this.dx)<55)return;
    this.swipeDirection=direction;this.dx=0;this.panel.style.removeProperty("--wc-slide");
    const animate=!this.panel.ownerDocument.defaultView.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const width=animate?(this.panel.querySelector(".wc-date")?.offsetWidth||100):0;
    this.pageDates(direction*(this.range.mode==="week"?7:1));
    if(animate){
      for(const el of this.panel.querySelectorAll(".wc-date:not([hidden]),.wc-day:not([hidden]),.wc-all:not([hidden])"))
        el.animate([{transform:"translateX("+direction*Math.max(0,width-30)+"px)"},{transform:"translateX(0)"}],
                   {duration:180,easing:"cubic-bezier(.2,.7,.2,1)"});
    }
  }
  rangeDayCount(){
    const count=this.plugin.calendarRange.length(this.range);
    // Expanding beyond the first week loads both weeks in one local forecast request.
    return count>7?14:count;
  }
  snapshotRange(date){
    const model=this.localModel;
    if(!model?.tasks||!model.week?.days?.length)return null;
    const index=model.week.days.findIndex(column=>column.date===date);
    if(index<0)return null;
    const days=model.week.days.slice(index,index+this.rangeDayCount());
    if(days.length<this.plugin.calendarRange.length(this.range)||days.some(d=>d.pending||d.forecast||d.historyPreview||
      !Array.isArray(d.entries)||d.entries.some(e=>!model.tasks[e.id])))return null;
    return {...model.week,days};
  }
  previewRange(date,base,records){
    const known=new Map(),tasks={};
    const sources=[...this.cache.values(),{week:base,tasks:records}];
    if(this.localModel?.week)sources.push({week:this.localModel.week,tasks:this.localModel.tasks});
    for(const item of sources){
      Object.assign(tasks,item.tasks);
      for(const d of item.week.days)if(!d.pending&&!d.historyPreview&&Array.isArray(d.entries)&&d.entries.every(e=>tasks[e.id]))known.set(d.date,d);
    }
    const days=Array.from({length:this.rangeDayCount()},(_,i)=>{
      const key=shiftDate(date,i);
      return known.get(key)||{date:key,pending:true,entries:[],gaps:[],zones:[]};
    });
    this.setWeek({...base,days},tasks);this.liveRange=true;this.refreshGrid(true);
  }
  rangeStart(date=this.chosenStart||day(Date.now())){
    return this.plugin.calendarRange.startDate(this.range,date);
  }
  pageDates(days){
    const anchor=this.chosenStart||day(Date.now());
    this.showDate(shiftDate(anchor,days));
  }
  showDate(date,record=true,explicit=true){
    if(this.bulkBusy)return;
    const target=date||day(Date.now()),first=this.rangeStart(target);
    if(explicit){
      this.chosenStart=date||null;
      this.desk.selectDate(target);
    }
    if(first!==this.week.days[0].date){
      clearTimeout(this.gridClick);
      if(first!==shiftDate(this.week.days[0].date,1)&&first!==shiftDate(this.week.days[0].date,-1))this.marquee?.clear();
      this.loadRange(first);
    }else{
      this.syncToolbar();
      this.desk.render();
      this.scheduleWindowSave();
    }
    if(record)this.route?.changed();
  }
  async refreshRange(){
    await this.plugin.syncCalendar();
  }
  async loadHistory(date,version,force,sync){
    const history=this.plugin.calendarHistory,model=this.localModel;
    const dayCount=this.rangeDayCount(),snapshot=history.snapshot(model);
    const current=()=>!this.disposed&&this.version===version&&this.localModel===model&&history.snapshot(model)===snapshot;
    const read=()=>history.range(date,model.week,Date.now(),dayCount,model);
    const display=({week,tasks})=>{
      this.setWeek(week,tasks);this.liveRange=true;this.refreshGrid(true);
    };
    const allowRemote=()=>sync || !this.plugin.calendarSyncMode || this.plugin.calendarSyncMode==="immediate";
    const cached=read();this.error="";this.loading=(!cached.fresh||force)&&allowRemote();
    display(cached);
    let confirmed=false;
    const missing=cached.week.days.filter(d=>d.pending||force&&d.historyPreview).map(d=>d.date);
    if(missing.length){
      history.loadPreview(model,missing,(start,count)=>this.plugin.command(["history-preview",start,String(count)]))
        .then(available=>{if(available&&current()&&!confirmed)display(read());});
    }
    if(!this.loading)return;
    try{
      // Rapid paging should only dispatch a network read for the final range.
      await new Promise(resolve=>setTimeout(resolve,200));
      if(!current()||!allowRemote()){if(current())this.loading=false;return;}
      const {tasks,...week}=await history.revalidate(date,()=>this.plugin.command(["week",date,String(dayCount)]),dayCount,model);
      if(!current())return;
      confirmed=true;this.loading=false;display({week,tasks});
    }catch{
      if(!current())return;
      this.loading=false;
      this.error="TickTick could not confirm this range. Showing available local history.";
      this.render();
    }
  }
  async loadRange(date,force=false,sync=false){
    this.historyNeedsRefresh=false;
    const version=++this.version;
    if(date<this.localModel?.week?.days[0]?.date)return this.loadHistory(date,version,force,sync);
    const localWeek=this.snapshotRange(date);
    if(localWeek){
      this.loading=false;this.error="";
      this.setWeek(localWeek,this.localModel.tasks);this.liveRange=false;this.refreshGrid(true);return;
    }
    const saved=this.cache.get(date),dayCount=this.rangeDayCount();
    if(saved&&saved.week.days.length>=dayCount&&!force){
      this.loading=false;this.error="";
      this.setWeek({...saved.week,days:saved.week.days.slice(0,dayCount)},saved.tasks);
      this.liveRange=true;this.refreshGrid(true);return;
    }
    const source=this.rawWeek||this.localModel?.week;
    if(source&&(!this.week||this.week.days[0].date!==date||this.week.days.length<dayCount)){
      this.previewRange(date,source,this.rawTasks||this.localModel.tasks);
    }
    this.loading=true;
    if(!this.week)this.panel.setText("Loading calendar…");
    else this.toolbar.setAttribute("aria-busy","true");
    const model=this.localModel;
    const local=!!model?.calendarSchema&&date>=model.week?.days?.[0]?.date;
    try{
      if(!local && !sync && this.plugin.calendarSyncMode && this.plugin.calendarSyncMode!=="immediate"){
        this.error="Sync the calendar to load this range.";
        if(this.week)this.render();
        else{this.panel.setText(this.error+" ");btn(this.panel,"Calendar sync",()=>this.queueDetails());}
        return;
      }
      const result=await this.plugin.command([local?"snapshot-week":"week",date,String(dayCount)]);
      const {tasks,...week}=result;
      if(version!==this.version)return;
      this.setWeek(week,tasks);this.liveRange=true;this.error="";this.remember();this.refreshGrid(true);
    }catch{
      if(version!==this.version)return;
      this.error=local?"Could not load the saved schedule.":"Could not load the schedule from TickTick.";
      if(this.week){this.render();new Notice(this.error);}
      else{this.panel.setText(this.error+" ");btn(this.panel,"Retry",()=>this.loadRange(date));}
    }finally{if(version===this.version)this.loading=false;}
  }
  fitColumns(){
    const root=this.panel,vp=root.querySelector(".wc-scroll");
    const initial=this.initializeCalendarWindow();
    this.updateSidePanels();
    this.restoreWindowScroll();
    this.plugin.calendarBlocks.sizeCaptions(root);
    if(!vp?.clientWidth||!this.week)return;
    if(initial){
      if(initial.scroll){vp.scrollLeft=initial.scroll.x;vp.scrollTop=initial.scroll.y;}
      const first=this.rangeStart();
      if(first!==this.week.days[0].date){
        queueMicrotask(()=>{if(!this.disposed)this.showDate(first,false,false);});
      }else queueMicrotask(()=>{if(!this.disposed)this.restoreWindowTask();});
    }
    this.updateVisibleDays();
  }
  updateVisibleDays(){
    const root=this.panel,count=Math.min(this.week.days.length,this.plugin.calendarRange.length(this.range));
    root.style.setProperty("--wc-visible-days",String(count));
    for(const selector of [".wc-date",".wc-all",".wc-day"]){
      root.querySelectorAll(selector).forEach((node,i)=>{if(node.hidden!==(i>=count))node.hidden=i>=count;});
    }
    if(this.visibleDays!==count)this.marquee?.refresh();
    this.visibleDays=count;
    const first=this.week.days[0].date,last=this.week.days[count-1].date;
    const fmt=(date,options)=>stamp(date+"T12:00:00Z",options);
    const end=fmt(last,{day:"numeric",month:"long",year:"numeric"});
    this.rangeHeading.setText(count===1?end:fmt(first,{day:"numeric",month:"short"})+" — "+end);
    this.sizeAllDay?.();
  }
  addAllDayResize(head,viewport){
    const handle=head.createDiv({cls:"wc-all-resize",attr:{role:"separator","aria-label":"All-day row height",
      "aria-orientation":"horizontal",tabindex:"0"}});
    const min=24,limit=()=>Math.max(min,Math.floor(viewport.clientHeight*.55));
    const clamp=h=>Math.min(limit(),Math.max(min,Math.round(h)));
    const size=()=>head.querySelector(".wc-all").offsetHeight;
    this.sizeAllDay=()=>{
      head.style.setProperty("--wc-all-limit",limit()+"px");
      if(this.allDayHeight)head.style.setProperty("--wc-all-height",clamp(this.allDayHeight)+"px");
      else head.style.removeProperty("--wc-all-height");
      handle.setAttr("aria-valuemin",String(min));handle.setAttr("aria-valuemax",String(limit()));
      handle.setAttr("aria-valuenow",String(clamp(size())));
    };
    const change=h=>{this.allDayHeight=clamp(h);this.sizeAllDay();};
    const persist=()=>localStorage.setItem(this.heightKey,String(this.allDayHeight));
    let drag=null;
    handle.onpointerdown=e=>{
      if(e.button!==0||drag)return;
      e.preventDefault();handle.focus({preventScroll:true});
      drag={id:e.pointerId,y:e.clientY,start:size(),previous:this.allDayHeight};
      handle.setPointerCapture(e.pointerId);
    };
    handle.onpointermove=e=>{if(drag?.id===e.pointerId)change(drag.start+e.clientY-drag.y);};
    handle.onpointerup=e=>{if(drag?.id!==e.pointerId)return;if(this.allDayHeight)persist();drag=null;};
    handle.onlostpointercapture=()=>{if(drag){this.allDayHeight=drag.previous;drag=null;this.sizeAllDay();}};
    handle.ondblclick=()=>{this.allDayHeight=null;localStorage.removeItem(this.heightKey);this.sizeAllDay();};
    handle.onkeydown=e=>{
      if(!["ArrowUp","ArrowDown","Home","End"].includes(e.key))return;
      e.preventDefault();e.stopPropagation();
      change(e.key==="Home"?min:e.key==="End"?limit():size()+(e.key==="ArrowDown"?20:-20));persist();
    };
    return handle;
  }
  openCalendarTask(options){
    const dependencies={setIcon,projectName,weekTime,day,clock,shiftDate,Notice,
      openEditor:(calendar,date,start,record,entry)=>new CalendarEditor(calendar,date,start,record,entry).open()};
    if(options.dock)return this.plugin.calendarTaskPopover(this,options,dependencies);
    if(!options.record && !options.pid && !this.navigationPane?.hidden && this.navigationState?.selected==="inbox" &&
        !this.listNavigation?.selectedProject()){
      new Notice("Inbox is unavailable in this snapshot. Refresh the calendar to try again.");return;
    }
    if(!options.record && options.pid==null)options={...options,pid:this.creationList()};
    this.taskPopup?.close();
    this.selectedCalendarTask=options.record?{id:options.record.id,date:options.date||this.desk.date,
      at:options.entry?.at!=null?String(options.entry.at):null}:null;
    this.saveWindowPosition();
    const popup=this.plugin.calendarTaskPopover(this,{...options,onClose:()=>{
      options.onClose?.();
      this.taskPopup=null;this.selectedCalendarTask=null;this.scheduleWindowSave();
      this.resumeGrid();
    }},dependencies);
    this.taskPopup=popup;return popup;
  }
  occurrenceForm(record,entry){
    const form=this.plugin.calendarTaskForm(record,this.tasks);
    if(!form?.series||!entry)return form;
    const start=Number(entry.at)*1000;
    if(!Number.isFinite(start))throw Error("This occurrence has no confirmed date.");
    const first=Date.parse(form.start),last=Date.parse(form.end);
    let end=start+(last-first);
    if(entry.occurrenceMinutes!=null)end=start+entry.occurrenceMinutes*60000;
    else if(form.allDay&&Number.isFinite(first)&&Number.isFinite(last))
      end=this.plugin.calendarProjection.shiftOccurrence(last,first,start,record.recurrence?.timeZone);
    if(!Number.isFinite(end))throw Error("This occurrence has no confirmed date.");
    return {...form,start:new Date(start).toISOString(),end:new Date(end).toISOString(),allDay:!!entry.allDay};
  }
  async saveCalendarForm(op,req,record,entry,original,onQueued){
    if(record?.historyOnly || entry?.historyOnly || record?.deleted)
      throw Error("Wait for TickTick to confirm this task.");
    if(original?.series && (record?.status===2 || entry?.completed))
      throw Error("View recurrence history in TickTick.");
    if(original?.history){
      if(req.repeatFlag)throw Error("A completed task cannot have a new recurrence rule.");
      req={...req,history:original.history};
    }
    if(op!=="update"||!original?.series){
      const saved=this.enqueueEdit(op,req);
      onQueued?.(saved);
      return saved;
    }
    const changes={},defaults={title:"",body:"",priority:0,repeatFlag:"",repeatFrom:"",reminders:[],tags:[],checklist:[],columnId:""};
    for(const key of Object.keys(defaults)){
      if(!Object.hasOwn(req,key))continue;
      const prior=original[key]??defaults[key];
      if(JSON.stringify(req[key])!==JSON.stringify(prior))changes[key]=req[key];
    }
    if(req.targetPid&&req.targetPid!==record.pid)changes.targetPid=req.targetPid;
    if(req.allDay!==original.allDay||Date.parse(req.start)!==Date.parse(original.start)||Date.parse(req.end)!==Date.parse(original.end)){
      Object.assign(changes,{start:req.start,end:req.end,allDay:req.allDay});
    }
    if(!Object.keys(changes).length)return true;
    return this.editSeries(record,entry,changes,original,req.request);
  }
  async editSeries(record,entry,changes,form=this.plugin.calendarTaskForm(record,this.tasks),request=randomUUID()){
    const master=this.tasks[record.id]||record;
    const awaiting=()=>this.plugin.calendarOutbox.list().some(e=>e.status!=="local"&&
      (e.req.id===record.id||e.remoteId===record.id));
    if(record.seriesEditPending||master.seriesEditPending||awaiting())
      throw Error("The series is still syncing. Wait for TickTick to confirm the change.");
    const at=entry?.sourceAt??entry?.at;
    if(!at||!Number.isFinite(Number(at))||!form?.base?.repeatFlag)
      throw Error("Select an occurrence in the calendar.");
    if(this.scopeDialog)return false;
    const scope=await this.chooseSeriesScope(record,entry,changes);
    if(!scope||this.disposed)return false;
    const req=this.plugin.calendarBulk.seriesEditRequest(this,record,entry,changes,form,scope,request);
    return this.enqueueEdit("series-edit",req);
  }
  chooseSeriesScope(record,entry,changes,selectionCount=1,allowSelected=false){
    if(this.disposed||this.scopeDialog)return Promise.resolve(null);
    return new Promise(resolve=>{
      this.scopeDialog=new CalendarSeriesScope(this,record,entry,changes,resolve,selectionCount,allowSelected);
      this.scopeDialog.open();
    });
  }
  confirmBulk(targets,action){
    if(this.disposed)return Promise.resolve(false);
    return new Promise(resolve=>{
      const modal=this.bulkConfirm=new Modal(this.app);
      let answer=false;
      modal.onOpen=()=>{
        const type=action.type, captions={
          delete:["Delete selected tasks?","Delete"],abandon:["Mark these tasks as “Won’t do”?","Won’t do"],
          reopen:["Reopen these tasks?","Reopen"],tags:["Change tags for the entire series?","Change tags"],
          parent:["Change the parent task for the entire series?","Change parent"]
        };
        const [title,verb]=captions[type];
        modal.setTitle(title);
        const list=modal.contentEl.createEl("ul",{cls:"wc-bulk-targets"});
        const hasChildren=targets.some(t=>t.children>0);
        for(const t of targets){
          const details=[t.series?"entire series":"",t.children>0?"with subtasks":""].filter(Boolean);
          list.createEl("li",{text:t.title+(details.length?" · "+details.join(", "):"")});
        }
        const actions=modal.contentEl.createDiv({cls:"wc-series-actions"});
        const cancel=btn(actions,"Cancel",()=>modal.close());
        btn(actions,type==="delete"&&hasChildren?"Delete with subtasks":verb,()=>{
          answer=type==="delete"&&hasChildren?{includeChildren:true}:true;modal.close();
        },type==="delete"||type==="abandon"?"mod-warning":"mod-cta");
        cancel.focus();
      };
      modal.onClose=()=>{this.bulkConfirm=null;resolve(answer);};
      modal.open();
    });
  }
  async applyBulk(action,entries=this.marquee.getSelection()){
    if(this.bulkBusy||this.disposed)return;
    const items=entries.map(entry=>({entry,record:this.tasks[entry.id]}));
    if(!items.length)return;
    this.bulkBusy=true;this.holdGrid();
    try{
      const handler=action.type==="duplicate"?this.plugin.calendarDuplicate.duplicateSelection:
        ["tags","parent","abandon","reopen"].includes(action.type)?this.plugin.calendarBulkExtra.applyExtra:this.plugin.calendarBulk.applyBulk;
      const result=await handler(this,items,action,{
        chooseScope:(record,entry,changes,count)=>this.chooseSeriesScope(record,entry,changes,count,action.type==="drag"&&count>1),
        confirmDelete:targets=>this.confirmBulk(targets,action),
        confirmStatus:(targets,a)=>this.confirmBulk(targets,a),
        confirmSeries:(targets,a)=>this.confirmBulk(targets,a),
        copyText:text=>this.panel.ownerDocument.defaultView.navigator.clipboard.writeText(text)
      });
      if(this.disposed||result.cancelled)return;
      if(result.errors.length)new Notice(result.errors.join("\n"),8000);
      if(action.type==="copy"){
        if(result.applied)new Notice("Tasks copied");
      }else{
        if(action.type==="duplicate"&&result.applied)new Notice("Copies in calendar: "+result.applied);
        if(action.type==="drag"&&result.dragged&&!result.errors.length){
          this.setWeek(this.rawWeek,this.rawTasks);
          const moved=new Map(result.dragged.map(entry=>[entry.id+"/"+entry.at,entry]));
          const visible=this.week.days.slice(0,this.visibleDays).flatMap(day=>day.entries).filter(entry=>{
            const target=moved.get(entry.id+"/"+entry.at);
            return target&&(target.sourceAt==null||String(target.sourceAt)===String(entry.sourceAt));
          });
          this.marquee.setSelection(visible);
          this.needsGrid=true;
        }else this.marquee.setSelection(result.remaining.map(item=>item.entry));
      }
    }catch(error){new Notice(error.message||"Could not apply this action to the selected tasks.");}
    finally{this.bulkBusy=false;this.releaseGrid();}
  }
  prepareEdit(op,req){
    const record=this.tasks?.[req.id]||this.localModel?.tasks?.[req.id];
    if(record?.seriesEditPending)throw Error("The series is still syncing. Wait for TickTick to confirm the change.");
    if(op==="update"&&(record?.repeatFlag||record?.recurrence?.repeatFlag))throw Error("Choose an occurrence and which tasks to change.");
    return {...req,baseTask:record};
  }
  enqueueEdit(op,req){
    return this.plugin.calendarOutbox.enqueue(op,this.prepareEdit(op,req));
  }
  enqueueEdits(edits, updateBlocks){
    const batch=edits.map(({op,req})=>({op,req:this.prepareEdit(op,req)}));
    const update=updateBlocks && (rows=>updateBlocks(rows ?? this.plugin.calendarBlocks.read(this.app,this.week.projects)));
    const result=this.plugin.calendarOutbox.enqueueBatch(batch,update);
    if(update)this.plugin.settleBlockFrames();
    return result;
  }
  runBoardCommands(requests){
    return this.plugin.calendarOutbox.enqueueBoard(requests.map(request=>request.taskId
      ?{...request,baseTask:this.tasks?.[request.taskId]||this.localModel?.tasks?.[request.taskId]}:request));
  }
  runBoardCommand(request){return this.runBoardCommands([request])[0];}
  creationList(){
    return (!this.navigationPane?.hidden && this.listNavigation?.selectedProject()) ||
      (!this.arrangePane?.hidden && this.arrangeState?.mode==="List" ? this.arrangeState.choice : null);
  }
  updateSidePanels(){
    if(!this.navigationPane?.isConnected||!this.arrangePane?.isConnected)return;
    const page=this.workspacePage,lists=this.navigationState.open&&!page,arrange=!!this.arrangeOpen&&!lists&&!page;
    if(this.currentPage!==page){
      this.pageView?.dispose();
      this.pageView=null;this.currentPage=page;
      this.pagePane?.remove();this.pagePane=null;
      if(page){
        const pane=this.navigationPane.parentElement.createEl("section",{attr:{"aria-label":page==="focus"?"Focus":"Countdown"}});
        this.pagePane=pane;this.pageView=this.plugin.calendarPages[page].mount(this,pane,{day,setIcon});
      }
    }
    this.panel.classList.toggle("wc-task-mode",!!(lists||page));
    this.navigationPane.hidden=!lists;this.arrangePane.hidden=!arrange;
    const viewport=this.navigationPane.parentElement.querySelector(".wc-scroll");
    if(viewport)viewport.inert=!!(page||lists);
    this.gridButton?.setAttr("aria-pressed",String(!lists&&!page));
    this.countdownButton?.setAttr("aria-pressed",String(page==="countdown"));
    this.focusButton?.setAttr("aria-pressed",String(page==="focus"));
    this.navigationButton?.setAttr("aria-pressed",String(lists));
    this.optionsButton?.toggleAttribute("data-active",!!(this.minGap||this.editMode||this.arrangeOpen));
    this.arrangeButton?.setAttr("aria-pressed",String(arrange));
    this.listNavigation?.render();this.arranger?.render();
  }
  openWorkspacePage(page){
    if(!this.plugin.calendarPages[page]||this.workspacePage===page)return;
    this.listNavigation?.closeDetail?.();this.taskPopup?.close();
    this.workspacePage=page;this.updateSidePanels();this.scheduleWindowSave();
  }
  toggleListNavigation(open=this.navigationPane?.hidden){
    if(!this.navigationPane||(!this.workspacePage&&this.navigationState.open===open))return;
    this.workspacePage=null;
    if(!open)this.listNavigation?.closeDetail?.();
    this.navigationState.open=open;
    if(!open)this.listNavigation?.clearRecent();
    const key=this.plugin.calendarNavigation.STORE;
    this.app.saveLocalStorage(key,{...this.app.loadLocalStorage(key),open:this.navigationState.open});
    this.fitColumns();
  }
  toggleArrange(open=this.arrangePane?.hidden){
    if(!this.arrangePane)return;
    this.arrangeOpen=open;
    if(open && (this.navigationState.open||this.workspacePage))this.toggleListNavigation(false);
    this.scheduleWindowSave();
    if(!this.arrangeOpen)this.arranger.clearRecent();
    this.fitColumns();
  }
  async moveBlock(zone,date,shift){
    if(this.disposed||this.bulkBusy)return;
    this.bulkBusy=true;this.holdGrid();
    try{
      const result=await this.plugin.calendarBlocks.moveBlock(this,zone,date,shift);
      if(result.errors.length)new Notice(result.errors.join("\n"),8000);
    }catch(error){new Notice(error.message||"Could not move the block.");}
    finally{this.bulkBusy=false;this.releaseGrid();}
  }
  async moveTask(record,target,entry){
    const {delta,allDay,minutes}=target;
    const rule=record.recurrence?.repeatFlag||record.repeatFlag||"";
    try{
      const req={pid:record.pid,id:record.id,at:entry.at,sourceAt:entry.sourceAt,
        request:randomUUID(),start:record.start||record.end,end:record.end||record.start,
        allDay:!!record.allDay,rule,series:false,delta};
      if(rule || record.pendingMoveKey){
        const start=Number(entry.at)*1000+delta*60000;
        const changes={start:new Date(start).toISOString(),end:new Date(start+minutes*60000).toISOString(),allDay};
        if(record.pendingMoveKey)this.plugin.calendarOutbox.moveUnsentOccurrence(record,changes);
        else await this.editSeries(record,entry,changes);
        return;
      }
      const offer=saved=>{
        if(!saved || target.edge)return;
        const token=this.plugin.calendarOutbox.offerMoveUndo(req.request,record);
        if(token)this.showMoveUndo(token);
      };
      if(record.status===2||target.edge||!Number.isInteger(delta)||Math.abs(delta)>7*DAY_MINUTES||allDay!==!!entry.allDay){
        // The relative move command accepts whole minutes within one week.
        // Longer drags in Multi-Day and sub-minute starts use the absolute form.
        const form=this.plugin.calendarTaskForm(record,this.tasks);
        const start=(target.edge?Date.parse(req.start):Number(entry.at)*1000)+delta*60000;
        await this.saveCalendarForm("update",{...req,base:form.base,version:form.version,title:form.title,
          body:form.body||"",priority:form.priority||0,allDay,start:target.edge==="end"?req.start:new Date(start).toISOString(),
          end:target.edge==="start"?req.end:new Date(start+minutes*60000).toISOString(),...(form.reminders?{reminders:form.reminders}:{})},record,entry,form,offer);
      }else offer(this.enqueueEdit("move",req));
    }catch(error){new Notice(error.message||"Could not save the move on this Mac.");}
  }
  showMoveUndo(token){
    const doc=this.panel?.ownerDocument;
    if(!doc || this.disposed)return;
    const queue=this.plugin.calendarOutbox,win=doc.defaultView;
    // Keep the action in the window where the task was dropped, even in a popout.
    const host=doc.fullscreenElement||doc.body;
    const toast=host.createDiv({cls:"wc-move-undo notice",attr:{role:"status"}});
    toast.createSpan({text:"Task moved."});
    const undo=toast.createEl("button",{text:"Undo",attr:{type:"button","aria-label":"Undo task move"}});
    this.moveUndoToken=token;
    let timer;
    token.dismiss=()=>{win.clearTimeout(timer);toast.remove();this.moveUndoToken=null;};
    const pause=()=>win.clearTimeout(timer);
    const expire=()=>{pause();timer=win.setTimeout(()=>queue.forgetMoveUndo(token),10000);};
    toast.onpointerenter=pause;toast.onpointerleave=expire;toast.onfocusin=pause;toast.onfocusout=expire;
    undo.onclick=()=>{
      // A time edit from another view can precede this window's queued repaint.
      const id=queue.state.aliases[token.id]||token.id;
      const tasks=this.rawWeek?this.plugin.calendarProjection.projectCalendar(this.rawWeek,this.rawTasks,
        queue.previewEntries(this.rawWeek.updated)).tasks:this.tasks;
      try{
        if(!queue.undoMove(token,tasks?.[id]||tasks?.[token.id]))new Notice("The task changed after the move.");
      }catch(error){new Notice(error.message||"Could not undo this move.");}
    };
    expire();
  }
  manualBlocks(week=this.week){return this.plugin.calendarOutbox.state.blocks ?? this.plugin.calendarBlocks.read(this.app,week?.projects);}
  withCalendarBlocks(week,tasks){
    const lists=this.plugin.settings.ticktick?.lists || {};
    return this.plugin.calendarBlocks.project(week,this.manualBlocks(week),tasks,lists.english,lists.sport,lists.routine);
  }
  openBlock(date,id){new this.plugin.CalendarBlockEditor(this,date,id).open();}
  setWeek(week,tasks){
    this.rawWeek=week;this.rawTasks=tasks;
    const projected=this.plugin.calendarProjection.projectCalendar(week,tasks,this.plugin.calendarOutbox.previewEntries(week.updated));
    this.week=this.withCalendarBlocks(projected.week,projected.tasks);this.tasks=projected.tasks;
    this.taskPopup?.refreshRecord?.();
  }
  holdGrid(){this.pointerHolds=(this.pointerHolds||0)+1;}
  releaseGrid(){this.pointerHolds=Math.max(0,(this.pointerHolds||0)-1);this.resumeGrid();}
  resumeGrid(){
    if(this.disposed||this.pointerHolds||this.taskPopup)return;
    if(this.renderAfterTask)this.render();
    else if(this.needsGrid)this.refreshGrid(this.needsDesk);
  }
  paintSync(){
    const button=this.syncButton;if(!button)return;
    const entries=this.plugin.calendarOutbox.list();
    const status=entries.some(e=>e.status==="conflict")?"conflict":entries.some(e=>e.error)?"offline":
      entries.some(e=>e.status==="sending")?"sending":entries.every(e=>e.status==="local")?"local":"pending";
    const count=new Set(entries.map(e=>e.remoteId||e.req.id)).size;
    if(this.syncState===status+count)return;
    this.syncState=status+count;button.hidden=count===0;
    if(!count)return;
    const [icon,title]={conflict:["git-compare-arrows","Conflicts with TickTick"],offline:["cloud-off","Saved on Mac · waiting for connection"],
      sending:["refresh-cw","Sending to TickTick"],local:["hard-drive","Local changes"],pending:["cloud-upload","TickTick queue"]}[status];
    setIcon(this.syncGlyph,icon);this.syncCount.setText(String(count));button.dataset.state=status;
    button.title=title;button.setAttr("aria-label",title+" · tasks: "+count);
  }
  shiftColumn(days,today){
    const dates=[...this.columns.keys()];
    const single=dates.length===1&&days.length===1;
    const forward=days[0].date===dates[1],backward=days[1]?.date===dates[0];
    if(!single&&((!forward&&!backward)||!days.every((d,i)=>{
      const oldIndex=i+(forward?1:-1);
      return oldIndex<0||oldIndex>=dates.length||dates[oldIndex]===d.date;
    })))return false;
    const edge=this.columns.get(forward?dates[0]:dates.at(-1));
    const neighbor=this.columns.get(forward?dates.at(-1):dates[0]);
    const date=forward?days.at(-1).date:days[0].date;
    for(const part of ["header","cell","lane"]){
      const node=edge[part];
      if(forward)neighbor[part].after(node);
      else if(backward)neighbor[part].before(node);
      node.dataset.date=date;
    }
    edge.header.classList.toggle("wc-today",date===today);
    if(date===today)edge.header.setAttribute("aria-current","date");else edge.header.removeAttribute("aria-current");
    edge.lane.classList.toggle("wc-today",date===today);
    edge.dateButton.setText(stamp(date+"T12:00:00Z",{weekday:"short",day:"2-digit",month:"2-digit"}));
    edge.allKey=edge.timedKey=null;
    this.columns=new Map(days.map(d=>[d.date,d.date===date?edge:this.columns.get(d.date)]));
    return true;
  }
  refreshGrid(refreshDesk=false){
    if(this.disposed)return;
    this.needsGrid=true;this.needsDesk=!!(refreshDesk||this.needsDesk);
    if(this.pointerHolds||this.taskPopup)return;
    const today=day(Date.now()),days=this.week.days;
    if(!this.columns||days.length!==this.columns.size||this.gridDay!==today||
       this.gridFlags!==JSON.stringify([this.editMode,this.minGap,this.error||""])){
      this.render();return;
    }
    const shifted=this.columns.keys().next().value!==days[0].date;
    if(shifted&&!this.shiftColumn(days,today)||!days.every(d=>this.columns.has(d.date))){this.render();return;}
    this.syncToolbar();
    this.needsGrid=false;this.paintSync();this.arranger?.render();this.listNavigation?.render();
    for(const column of days)this.paintColumn(this.columns.get(column.date),column,today);
    if(shifted)this.updateVisibleDays();
    this.restoreWindowTask();
    this.marquee?.refresh();
    if(this.expanded){
      this.deskDeferred=true;this.needsDesk=false;
      if(!days.some(d=>d.date===this.desk.date))this.desk.selectDate(days[0].date);
      this.desk.highlight();
    }else if(this.needsDesk){this.needsDesk=false;this.desk.render();}
    else this.desk.refreshPlanner?.();
    this.scheduleWindowSave();
  }
  async refreshPrayers(){
    const today=day(Date.now()),request=Symbol();
    this.prayerRequest=request;
    const {times}=await this.plugin.readPrayerSchedule(today);
    if(this.disposed||this.prayerRequest!==request||today!==day(Date.now()))return;
    const marks=Object.entries(this.plugin.prayerLabels).filter(([key])=>times?.[key]).map(([key,name])=>{
      const time=times[key];
      const [hour,minute]=time.split(":").map(Number);
      return {name,time,minute:hour*60+minute};
    }).sort((a,b)=>a.minute-b.minute);
    const key=JSON.stringify([today,marks]);
    if(this.prayers?.key===key)return;
    this.prayers={date:today,marks,key};
    for(const column of this.week?.days||[]){
      const parts=this.columns?.get(column.date);
      if(parts?.lane)this.paintPrayerMarks(parts,column);
    }
  }
  paintPrayerMarks(parts,column){
    this.plugin.paintCalendarPrayers(parts,column,this.prayers,weekTime,spanLabel);
  }
  refreshCountdownGrid(){
    if(!this.countdownGrid||this.disposed)return;
    this.countdownToggle?.setAttr("aria-pressed",String(this.countdownGrid.enabled));
    let repainted=false;
    for(const column of this.week?.days||[]){
      const parts=this.columns?.get(column.date);
      if(parts?.list&&this.paintCountdownColumn(parts,column))repainted=true;
    }
    if(repainted)this.sizeAllDay?.();
  }
  paintCountdownColumn(parts,column,allDay){
    return this.plugin.calendarPages.countdown.paintGridEvents(parts,column,this.countdownGrid.onDate(column.date),{
      setIcon,allDay,open:row=>{this.openWorkspacePage("countdown");this.pageView?.openEvent(row);}
    });
  }
  paintColumn(parts,column,today){
    const meta=column.pending?(this.loading||(!this.error&&this.plugin.calendarSyncMode==="immediate")?"Loading…":"No snapshot"):column.historyPreview?"Partial local history":column.forecast?"College schedule unverified":
      column.date<today?"":spanLabel(column.gaps.reduce((sum,[a,b])=>sum+b-a,0))+" available";
    if(parts.meta.textContent!==meta)parts.meta.setText(meta);
    const fields=e=>{
      const t=this.tasks[e.id];
      return [e.id,e.at,e.start,e.end,e.sourceAt,e.occurrenceMinutes,e.completed,e.historyOnly,t.historyOnly,e.localStatus,t.localStatus,!!t.seriesEditPending,t.title,t.status,t.deleted,t.kind||t.ticktickSnapshot?.kind,t.priority,t.project,t.pid,t.desktopPid,
        this.week.colors[t.pid],taskSchedule(t,e.at),!!(t.start||t.end)];
    };
    const all=column.entries.filter(e=>e.allDay);
    const allKey=JSON.stringify(all.map(fields));
    if(parts.allKey!==allKey){
      parts.allKey=allKey;parts.list.empty();for(const e of all)this.eventButton(parts.list,e);
    }
    this.paintCountdownColumn(parts,column,all);
    const timed=column.entries.filter(e=>!e.allDay);
    const key=JSON.stringify([timed.map(fields),column.zones,column.zones?.map(z=>this.week.colors[z.pid]),this.minGap?column.gaps:null]);
    if(parts.timedKey!==key){
      parts.timedKey=key;
      if(parts.prayerHost){
        // Keep an open prayer detail and its focused trigger mounted while tasks redraw.
        for(const child of [...parts.lane.children])if(child!==parts.prayerHost)child.remove();
      }else parts.lane.empty();
      this.drawTimed(parts.lane,column);
    }
    this.paintPrayerMarks(parts,column);
    if(column.date===today){
      const [h,m]=clock(Date.now()).split(":").map(Number);
      const now=parts.lane.querySelector(".wc-now")||parts.lane.createDiv({cls:"wc-now"});
      now.title="Now · "+weekTime(h*60+m);now.style.top=(h*60+m)/1440*100+"%";
    }
  }
  drawTimed(lane,column){
    if(this.minGap)for(const [start,end] of column.gaps){
      if(end-start<this.minGap)continue;
      const label=weekTime(start)+"–"+weekTime(end)+" · "+spanLabel(end-start);
      const gap=lane.createDiv({cls:"wc-gap",text:label,attr:{title:"Free "+label}});
      gap.style.top=start/1440*100+"%";gap.style.height="max(1px, calc("+(end-start)/1440*100+"% - var(--wc-event-gap)))";
    }
    const draw=(parent,entries,base,span,parentCaption=null,block=null)=>{
      const layout=placeWeekEvents(withBriefTasks(entries));
      if(parent===lane){
        const bands=this.plugin.calendarBlocks.backdropBands(layout);
        if(bands.length){
          const layer=lane.createDiv({cls:"wc-zone-backdrops",attr:{"aria-hidden":"true"}});
          for(const {block,top,bottom,index,count} of bands){
            const band=layer.createDiv({cls:"wc-zone-backdrop"});
            band.classList.toggle("wc-backdrop-start",top===block.start);
            band.classList.toggle("wc-backdrop-end",bottom===block.end);
            const color=this.week.colors[block.pid];
            if(color&&CSS.supports("color",color))band.style.setProperty("--wc-zone-color",color);
            band.style.top=top/DAY_MINUTES*100+"%";band.style.height=(bottom-top)/DAY_MINUTES*100+"%";
            band.style.left=index/count*100+"%";band.style.width=100/count+"%";
          }
        }
      }
      const blockEnds=new Map();
      for(const slot of layout){
        if(!slot.entry.children)continue;
        if(!blockEnds.has(slot.bottom))blockEnds.set(slot.bottom,[]);
        blockEnds.get(slot.bottom).push(slot);
      }
      for(const slot of layout){
        const {entry,top,bottom,lane:index,lanes,span:laneSpan}=slot;
        let el,card;
        if(entry.children){
          el=parent.createEl("section",{cls:"wc-zone"});
          this.moveItems.set(el,{block:entry});
          const color=this.week.colors[entry.pid];
          if(color&&CSS.supports("color",color))el.style.setProperty("--wc-zone-color",color);
          const hoursLabel=weekTime(top)+"–"+weekTime(bottom);
          const caption=el.createEl(entry.blockId?"button":"div",{cls:"wc-zone-name",
            attr:{id:"wc-zone-"+randomUUID(),title:entry.label+" · "+hoursLabel}});
          caption.parentCaption=parentCaption;
          caption.minutesFromParent=top-base;
          caption.firstStartMinutes=Math.min(...entry.children.map(child=>child.start-top));
          caption.blockMinutes=bottom-top;
          if(parent===lane && index+1<lanes){
            const room=this.plugin.calendarBlocks.captionClearance(layout,slot);
            if(room[0]>0){
              el.addClass("wc-zone-roomy");caption.addClass("wc-roomy-caption");caption.clearMinutes=room;
            }
          }
          el.setAttr("aria-description","Drag the header or empty space to move the block and its tasks.");
          if(entry.blockId){
            caption.type="button";
            caption.setAttr("aria-label","Edit block: "+entry.label+" · "+hoursLabel);
            caption.onclick=()=>this.openBlock(column.date,entry.blockId);
          }
          caption.createEl("strong",{text:entry.label});
          const time=caption.createEl("small");
          time.createSpan({text:weekTime(top)});
          time.createSpan({cls:"wc-time-dash",text:"–"});
          time.createSpan({text:weekTime(bottom)});
          el.setAttr("aria-labelledby",caption.id);
          const inner=el.createDiv({cls:"wc-zone-events"});
          draw(inner,entry.children,top,bottom-top,caption,entry);
        }else if(entry.brief){
          el=parent.createDiv({cls:"wc-host"});
          el.style.setProperty("--wc-slot-hours",String((bottom-top)/60));
          const host=card=this.eventButton(el,entry);
          host.addClass("wc-host-task");host.style.setProperty("--wc-slot-hours",String((bottom-top)/60));
          // A sibling layer keeps every nested button independently operable.
          const inset=el.createDiv({cls:"wc-brief-events"});
          draw(inset,entry.brief,top,bottom-top,null,block);
          if(entry.brief.some(t=>t.start-top<15)){
            el.addClass("wc-shared-start");
            // A narrow lane can show the host label in a free part of its own interval.
            let cursor=top,space=0,from=top;
            for(const task of [...entry.brief].sort((a,b)=>a.start-b.start).concat({start:bottom,end:bottom})){
              if(task.start-cursor>space){space=task.start-cursor;from=cursor;}
              cursor=Math.max(cursor,task.end);
            }
            if(space>=15){
              el.addClass("wc-host-caption-gap");
              el.style.setProperty("--wc-host-before",String((from-top)/60));
              el.style.setProperty("--wc-host-after",String((bottom-from-space)/60));
            }
          }
        }else{
          card=el=this.eventButton(parent,entry);
          el.style.setProperty("--wc-slot-hours",String((entry.end-entry.start)/60));
          if(parent.hasClass("wc-brief-events")){
            el.addClass("wc-brief-task");
            if(top-base<15)el.addClass("wc-brief-early");
          }
          if(entry.end===entry.start)el.addClass("wc-point");
        }
        if(card && bottom===block?.end)card.addClass("wc-at-block-end");
        // Adjacent time slots may use different overlap lanes. Separate only touching faces.
        if(blockEnds.get(top)?.some(slot=>slot.lane/slot.lanes<(index+laneSpan)/lanes && index/lanes<(slot.lane+slot.span)/slot.lanes)){
          (card||el).addClass("wc-after-block");
        }
        el.style.top=(top-base)/span*100+"%";
        const height=(bottom-top)/span*100+"%";
        el.style.height=entry.children?height:"max(1px, calc("+height+" - var(--wc-slot-gap)))";
        if(parent===lane && slot.taskGroup){
          el.addClass("wc-task-lane");
          el.style.setProperty("--wc-index",String(index));
          el.style.setProperty("--wc-count",String(lanes));
          el.style.setProperty("--wc-span",String(laneSpan));
        }else if(el.hasClass("wc-brief-task")){
          el.style.setProperty("--wc-lane-left",index/lanes*100+"%");
          el.style.setProperty("--wc-lane-width",laneSpan/lanes*100+"%");
        }else{
          el.style.left="calc("+index/lanes*100+"% + var(--wc-lane-gap,2px))";
          el.style.width="calc("+laneSpan/lanes*100+"% - 2 * var(--wc-lane-gap,2px))";
        }
      }
    };
    draw(lane,this.plugin.calendarBlocks.timedTree(column),0,1440);
    this.plugin.calendarBlocks.sizeCaptions(lane);
  }
  queueDetails(){
    const queue=this.plugin.calendarOutbox,modal=new Modal(this.app);
    modal.open();modal.modalEl.addClass("wc-sync-dialog");
    modal.contentEl.createEl("h3",{text:"Calendar sync"});
    const controls=modal.contentEl.createDiv({cls:"wc-sync-row"});
    const label=controls.createEl("label",{text:"Sync with TickTick "});
    const mode=label.createEl("select");
    for(const [value,text] of Object.entries(CALENDAR_SYNC_MODES))mode.createEl("option",{text,attr:{value}});
    mode.onchange=()=>this.plugin.setCalendarSyncMode(mode.value);
    btn(controls,"Sync now",async()=>{try{await this.plugin.syncCalendar();}finally{render();}});
    const rows=modal.contentEl.createDiv();
    const labels={local:"Saved on Mac",pending:"Queued",sending:"Sending",sent:"Sent",conflict:"Could not sync"};
    let confirming=null;
    const render=()=>{
      mode.value=this.plugin.calendarSyncMode;
      rows.empty();
      const entries=queue.list();
      if(!entries.length)rows.createEl("p",{text:"All changes synced."});
      for(const e of entries){
        const item=rows.createDiv({cls:"wc-queue-entry"});
        const heading=item.createDiv({cls:"wc-sync-row"});
        heading.createEl("strong",{text:e.req.title||e.req.baseTask?.title||"Task"});
        heading.createEl("small",{text:labels[e.status]||e.status});
        if(e.status==="pending" && e.error)item.createEl("p",{text:"Saved on this Mac. Delivery will retry at the next sync."});
        if(e.status==="conflict" && e.error)item.createEl("p",{text:e.error});
        if(e.status==="local")item.createEl("p",{text:"One occurrence moved locally."});
        if(!["local","conflict"].includes(e.status))continue;
        const actions=item.createDiv({cls:"wc-sync-actions"});
        if(queue.missingCreateList(e)){
          const uncertain=queue.listItemNeedsRecovery(e);
          item.createEl("p",{text:uncertain
            ?"Restore access to the original list to check whether TickTick created this task. Its saved changes are on hold."
            :"Restore the original list to retry. An open draft with no status changes can be moved to another list."});
          btn(actions,"Retry and sync now",async()=>{
            queue.retryOriginalList(e.key);
            await this.plugin.syncCalendar();
          });
          if(uncertain)continue;
        }
        if(confirming===e.key){
          actions.createEl("p",{text:"Discard local changes to this task ("+queue.discardImpact(e.key).length+")?"});
          btn(actions,"Back",()=>{confirming=null;render();});
          btn(actions,"Discard changes",()=>{queue.discard(e.key);confirming=null;render();});
        }else{
          btn(actions,e.status==="local"?"Undo move":"Discard local changes",()=>{confirming=e.key;render();});
        }
      }
    };
    const workspace=this.app.workspace;
    const changed=workspace.on("jery:calendar-local",render);
    modal.onClose=()=>workspace.offref(changed);
    render();
  }
  taskCheckbox(parent,record,entry,options={}){
    return this.plugin.calendarBulkExtra.mountCompletion(this,parent,record,entry,{
      ...options,notify:message=>new Notice(message)
    });
  }
  eventButton(parent,entry){
    const record=this.tasks[entry.id],el=parent.createEl("button",{cls:"wc-event",attr:{type:"button"}});
    el.calendarEntry=entry;
    const preview=!!(record.historyOnly||entry.historyOnly);
    if(!preview&&!record.deleted&&!record.seriesEditPending&&[-1,0,2].includes(record.status))this.selectableEntries.set(el,entry);
    const movable=record.status===0&&!entry.completed || record.status===2&&!record.repeatFlag&&!record.recurrence?.repeatFlag;
    if(!preview&&!record.deleted&&movable&&(!record.seriesEditPending||record.pendingMoveKey)&&(record.start||record.end)){
      const calendar=this;this.moveItems.set(el,{get record(){return calendar.tasks[entry.id]||record;},entry});el.addClass("wc-movable");
    }
    if(el.hasClass("wc-movable")&&!entry.allDay){
      if(entry.end-entry.start<=30)el.addClass("wc-compact-grips");
      const date=parent.closest(".wc-day")?.dataset.date,at=Number(entry.at)*1000;
      const length=entry.occurrenceMinutes!=null?entry.occurrenceMinutes*60000:
        Date.parse(record.end||record.start)-Date.parse(record.start||record.end);
      // Only the first and last segments of an overnight task have a real edge.
      for(const [edge,boundary] of [["start",at],["end",at+Math.max(0,length-1)]]){
        if(Number.isFinite(boundary)&&day(boundary)===date){
          el.createSpan({cls:"wc-task-edge",attr:{"data-edge":edge,"aria-hidden":"true",title:""}});
        }
      }
    }
    const schedule=taskSchedule(record,entry.at);
    const detail=[schedule,record.priorityLabel,projectName(record.project)].filter(Boolean).join(" · ");
    const color=this.week.colors[record.pid];
    if(color&&CSS.supports("color",color))el.style.setProperty("--wc-color",color);
    const local=entry.localStatus||(record.localStatus==="local"?null:record.localStatus);
    const title=el.createSpan({cls:"wc-title"});
    if(local==="conflict")setIcon(title.createSpan({cls:"wc-sync-warning",attr:{"aria-hidden":"true"}}),"triangle-alert");
    title.append(record.title);
    const range=entry.allDay?"All day":weekTime(entry.start)+(entry.end>entry.start?"–"+weekTime(entry.end):"");
    el.createEl("small",{text:range});
    const syncLabel={local:"Local only",conflict:"Needs review",pending:"Saved on Mac",sending:"Sync",sent:"Sent to TickTick"}[local]||local;
    if(local)el.dataset.sync=local;
    el.title=[record.title,range,syncLabel].filter(Boolean).join(" · ");
    el.setAttribute("aria-description",[detail||range,syncLabel].filter(Boolean).join(" · "));
    if(record.status===2||entry.completed)el.addClass("wc-completed");
    const previewCard=()=>this.plugin.taskBrowser.openCard(this.plugin,this.app.workspace.activeLeaf,
      record,entry.at,this.week.colors[record.pid]);
    const edit=()=>{
      if(preview){previewCard();return;}
      const current=this.tasks[entry.id]||record;
      if(current.seriesEditPending){new Notice("This series is waiting for confirmation from TickTick.");return;}
      if(this.plugin.calendarBulkExtra.isNote(current)){
        this.openCalendarTask({anchor:el,date:day(Number(entry.at)*1000),record:current,entry,editOnOpen:true});
        return;
      }
      new CalendarEditor(this,day(Number(entry.at)*1000),entry.start,current,entry).open();
    };
    el.oncontextmenu=event=>{event.preventDefault();edit();};
    el.onclick=event=>{
      const record=this.tasks[entry.id];if(!record)return;
      if(preview){previewCard();return;}
      if(this.taskPopup?.anchor===el){this.taskPopup.close();return;}
      if(this.editMode){edit();return;}
      const newTab=event.metaKey||event.ctrlKey;
      if(!newTab){
        this.openCalendarTask({anchor:el,date:day(Number(entry.at)*1000),start:entry.start,end:entry.end,entry,record});
        return;
      }
      const leaf=this.app.workspace.getLeaf("tab");
      this.plugin.openDestination(leaf,"jeryTask",record.id,entry.at,newTab,record)
        .catch(()=>new Notice("Could not open task details."));
    };
    return el;
  }
  render(){
    if(this.taskPopup||this.pointerHolds){this.renderAfterTask=true;return;}
    this.renderAfterTask=false;this.needsGrid=false;this.needsDesk=false;this.selectionController?.abort();this.selectionController=null;
    const root=this.panel,old=root.querySelector(".wc-scroll");
    this.initializeCalendarWindow();
    const scroll=this.initialViewport||(old?{x:old.scrollLeft,y:old.scrollTop}:null);
    const rangeField=root.ownerDocument.activeElement;
    const rangeLabel=root.contains(rangeField)&&rangeField.closest(".wc-range-controls")?rangeField.getAttribute("aria-label"):null;
    root.empty();
    const {days}=this.week,first=days[0].date,today=day(Date.now());
    const dateText=(date,opts)=>stamp(date+"T12:00:00Z",opts);
    const {heading,nav,mountRail}=this.plugin.calendarToolbar(this,root,{btn,setIcon,Notice,Platform});
    if(this.error){
      const error=root.createEl("small",{cls:"wc-error",text:this.error+" "});
      if(this.plugin.calendarSyncMode==="immediate")btn(error,"Retry",()=>this.loadRange(this.week.days[0].date,true));
      else btn(error,"Sync now",()=>this.plugin.syncCalendar());
    }
    const workspace=root.createDiv({cls:"wc-grid-workspace"});
    mountRail(workspace);
    this.navigationPane=workspace.createEl("aside",{cls:"wc-list-navigation",attr:{"aria-label":"Task lists"}});
    this.navigationPane.hidden=!this.navigationState.open;
    const viewport=workspace.createDiv({cls:"wc-scroll",attr:{tabindex:"0",role:"region","aria-labelledby":heading.id}});
    this.moveItems=new WeakMap();this.selectableEntries=new WeakMap();
    this.selectionController=new root.ownerDocument.defaultView.AbortController();
    viewport.addEventListener("scroll",()=>this.scheduleWindowSave(),{passive:true,signal:this.selectionController.signal});
    this.plugin.calendarMoves.bindMoves(viewport,{signal:this.selectionController.signal,items:this.moveItems,
      hold:()=>this.holdGrid(),release:()=>this.releaseGrid(),
      defaultMinutes:record=>this.localModel?.planner?.candidates?.[record.id]?.minutes,
      begin:()=>{this.taskPopup?.close();clearTimeout(this.gridClick);},finish:()=>{},
      getSelection:()=>this.marquee?.getSelection()||[],
      groupItem:button=>{
        const entry=this.selectableEntries.get(button);
        return entry&&{entry,record:this.tasks[entry.id]};
      },
      dropGroup:(entries,{days,minutes})=>this.applyBulk({type:"drag",days,minutes:days*1440+minutes},entries),
      dropBlock:(zone,date,shift)=>this.moveBlock(zone,date,shift),
      drop:(record,target,entry)=>this.moveTask(record,target,entry),formatTime:clock});
    const grid=viewport.createDiv({cls:"wc-grid"});
    const head=grid.createDiv({cls:"wc-head"});
    this.columns=new Map();this.gridDay=today;
    this.gridFlags=JSON.stringify([this.editMode,this.minGap,this.error||""]);
    const zoneLabel=zone==="Europe/Moscow"?"MSK":zone.split("/").pop().replaceAll("_"," ");
    head.createDiv({cls:"wc-axis-head",text:zoneLabel,attr:{title:zone,"aria-label":zone}});
    for(const column of days){
      const h=head.createDiv({cls:"wc-date"});
      h.dataset.date=column.date;
      if(column.date===today){h.addClass("wc-today");h.setAttr("aria-current","date");}
      const dateButton=btn(h,dateText(column.date,{weekday:"short",day:"2-digit",month:"2-digit"}),()=>{
        this.desk.go(h.dataset.date);
      },"cw-date-button");
      this.columns.set(column.date,{header:h,dateButton,meta:h.createEl("small")});
    }
    const all=head.createDiv({cls:"wc-all-label"});
    const key="jery-week-all-day-collapsed/"+this.app.vault.getName();
    const toggle=all.createEl("button",{cls:"wc-all-toggle",attr:{type:"button"}});
    const arrow=toggle.createSpan({attr:{"aria-hidden":"true"}});
    setIcon(arrow,"chevron-right");
    toggle.createSpan({text:"All day"});
    const rows=[];
    for(const column of days){
      const cell=head.createDiv({cls:"wc-all"});
      cell.dataset.date=column.date;
      cell.ondblclick=event=>{
        if(event.target.closest("button,a,input")||head.classList.contains("wc-all-collapsed"))return;
        event.preventDefault();this.openCalendarTask({anchor:cell,date:cell.dataset.date});
      };
      const list=cell.createDiv({cls:"wc-all-tasks",attr:{id:"wc-all-"+randomUUID()}});
      const count=cell.createSpan({cls:"wc-all-count"});
      Object.assign(this.columns.get(column.date),{cell,list,count});
      rows.push({list,count});
    }
    toggle.setAttr("aria-controls",rows.map(row=>row.list.id).join(" "));
    const handle=this.addAllDayResize(head,viewport);
    const showAllDay=collapsed=>{
      head.classList.toggle("wc-all-collapsed",collapsed);handle.hidden=collapsed;
      toggle.setAttr("aria-expanded",String(!collapsed));
      toggle.setAttr("aria-label",(collapsed?"Expand":"Collapse")+" all-day tasks");
      for(const {list,count} of rows){list.hidden=collapsed;count.hidden=!collapsed;}
    };
    showAllDay(localStorage.getItem(key)==="1");
    toggle.onclick=()=>{
      const collapsed=toggle.getAttribute("aria-expanded")==="true";
      localStorage.setItem(key,collapsed?"1":"0");
      showAllDay(collapsed);this.sizeAllDay();this.marquee?.refresh();
    };
    const body=grid.createDiv({cls:"wc-body"});
    this.scaleGrid(body);
    const axis=body.createDiv({cls:"wc-axis"});
    for(let minute=0;minute<1440;minute+=15){
      const tick=axis.createSpan({text:weekTime(minute),cls:minute%60===0?"wc-hour":minute%30===0?"wc-half":"wc-quarter"});
      tick.style.top=minute/1440*100+"%";
    }
    for(const column of days){
      const lane=body.createDiv({cls:"wc-day"});
      if(column.date===today)lane.addClass("wc-today");
      lane.dataset.date=column.date;
      this.plugin.calendarSelection.bindLane(lane,{date:column.date,signal:this.selectionController.signal,
        hold:()=>this.holdGrid(),release:()=>this.releaseGrid(),
        formatTime:weekTime,open:draft=>this.openCalendarTask(draft),cancelPlan:()=>clearTimeout(this.gridClick),
        plan:minute=>{
          clearTimeout(this.gridClick);
          const date=lane.dataset.date;
          this.gridClick=setTimeout(()=>this.desk.fromGrid(date,minute),330);
        }});
      const parts=this.columns.get(column.date);parts.lane=lane;
      this.paintColumn(parts,column,today);
    }
    const signal=this.selectionController.signal;
    const bulkToolbar=this.plugin.calendarBulkToolbar.createBulkToolbar(root,{
      signal,calendar:this,setIcon,projectName,projects:()=>({names:this.week.projects,colors:this.week.colors}),
      apply:action=>this.applyBulk(action)
    });
    this.marquee=this.plugin.calendarMarquee.bindMarquee(viewport,{
      signal,selected:this.bulkSelection||[],resolveItem:button=>this.selectableEntries.get(button),
      onStart:()=>{this.holdGrid();bulkToolbar.closeMenu();clearTimeout(this.gridClick);this.taskPopup?.close();},
      onEnd:()=>this.releaseGrid(),
      onChange:items=>{this.bulkSelection=items;bulkToolbar.update(items);}
    });
    this.arrangePane=workspace.createEl("aside",{cls:"wc-arrange",attr:{"aria-label":"Arrange tasks"}});
    this.arrangePane.hidden=!this.arrangeOpen;
    this.arranger=this.plugin.calendarArrange.mount(this,this.arrangePane,viewport,{setIcon,Notice,day,projectName});
    this.listNavigation=this.plugin.calendarNavigation.mount(this,this.navigationPane,{setIcon,day,projectName});
    this.currentPage=null;this.pageView=null;this.pagePane=null;
    signal.addEventListener("abort",()=>{this.pageView?.dispose();this.pageView=null;},{once:true});
    this.searchOverlay=this.plugin.calendarSearch.mount(this,{Scope,setIcon,projectName,day,
      openScope:key=>{this.toggleListNavigation(true);this.listNavigation.selectScope(key);},
      openRecord:(record,entry)=>{
        if(this.workspacePage)this.toggleListNavigation(true);
        if(this.navigationState.open)this.listNavigation.openRecord(record,entry);
        else this.arranger.open(record,this.searchButton,entry);
      }
    });
    this.arranger.render();
    this.fitColumns();this.marquee.refresh();bulkToolbar.update(this.marquee.getSelection());this.desk.render();
    const position=this.initialViewport||scroll;
    viewport.scrollTop=position?.y??8*this.hour;viewport.scrollLeft=position?.x??0;
    if(rangeLabel){
      const field=Array.from(nav.querySelectorAll(".wc-range-controls [aria-label]")).find(el=>el.getAttribute("aria-label")===rangeLabel);
      if(field && !field.disabled && !field.closest("[hidden]"))field.focus({preventScroll:true});
    }
    if(!this.routeReady){this.routeReady=true;this.route?.ready();}
    if((this.windowInitialized||this.restoredFilledPage) && !old && this.rangeStart()!==first){
      this.showDate(this.rangeStart(),false,false);
    }else{
      this.restoreWindowTask();this.scheduleWindowSave();
    }
  }
}

class Booking extends Modal {
  constructor(desk,obj,slots){super(desk.app);this.desk=desk;this.obj=obj;this.slots=slots;}
  onOpen(){
    const el=this.contentEl;
    el.createEl("h2",{text:"Time for step "+this.obj.step});
    el.createEl("p",{text:this.obj.title});
    const label=(s)=>el.createEl("label",{text:s,cls:"jd-field"});
    const intervals=label("Free time · "+zone).createEl("select");
    const start=label("Start").createEl("input",{attr:{type:"time",step:"60"}});
    const mins=label("Duration, min").createEl("input",{attr:{type:"number",min:"1",value:"45"}});
    const status=el.createDiv({cls:"jd-muted"});
    for(const [i,[a,b]] of this.slots.entries()){intervals.createEl("option",{attr:{value:String(i)},text:when(a)+" – "+clock(b)});}
    const reset=()=>{const [a,b]=this.slots[Number(intervals.value)]; let dt=new Date(a);
      if(dt.getTime()<Date.now()+60000)dt=new Date(Math.ceil((Date.now()+60000)/60000)*60000);
      start.value=clock(dt);mins.value=String(Math.max(1,Math.min(45,Math.floor((Date.parse(b)-dt)/60000))));};
    intervals.onchange=reset;reset();
    btn(el,"Schedule",()=>{
      const [left,right]=this.slots[Number(intervals.value)];
      const a=new Date(gridTime(day(left),start.value));
      const length=Number(mins.value);const b=new Date(a.getTime()+length*60000);
      if(!Number.isInteger(length)||length<1||!Number.isFinite(a.getTime())||a<Date.now()||a<Date.parse(left)||b>Date.parse(right)){
        status.setText("The start and end must fall within the selected slot.");return;}
      try{
        this.desk.saveStudyTask(this.obj,{start:a.toISOString(),end:b.toISOString()});
        this.close();
      }catch(error){status.setText(error.message);}
    },"mod-cta");
    btn(el,"Cancel",()=>this.close());
  }
}

class ResultForm extends Modal {
  constructor(desk,obj){super(desk.app);this.desk=desk;this.obj=obj;this.token=randomUUID();}
  onOpen(){
    const el=this.contentEl;el.createEl("h2",{text:"Lesson result"});
    el.createEl("p",{text:this.obj.title});
    const type=el.createEl("label",{text:"Summary",cls:"jd-field"}).createEl("select");
    for(const name of OUTCOMES)type.createEl("option",{text:studyLabel(name),attr:{value:name}});
    let checked;
    if(this.obj.key.startsWith("sqlb1-ex")){
      const line=el.createEl("label",{cls:"jd-confirm"});
      checked=line.createEl("input",{attr:{type:"checkbox"}});
      line.createSpan({text:"I verified the query in the database"});
    }
    const result=el.createEl("label",{text:"What did you accomplish?",cls:"jd-field"}).createEl("textarea",
      {attr:{rows:"3",placeholder:"For example, I wrote the query and verified it in the database"}});
    const resume=el.createEl("label",{text:"Where to resume",cls:"jd-field"}).createEl("textarea",
      {attr:{rows:"2",placeholder:"Next action"}});
    const msg=el.createDiv({cls:"jd-muted"});
    const candidates=this.desk.lessonTasks(this.obj,day(Date.now()));
    let picker;
    if(candidates.length>1){
      picker=el.createEl("label",{text:"Lesson task",cls:"jd-field"}).createEl("select");
      for(const t of candidates)picker.createEl("option",{text:t.title+" · "+t.schedule,attr:{value:t.id}});
    }
    const store=async closeTask=>{
      if(!result.value.trim()&&!resume.value.trim()&&type.value===OUTCOMES[0]&&!checked?.checked){
        msg.setText("Add a result or next step.");result.focus();return;}
      await this.desk.saveResult(this.obj,type.value,result.value.trim(),resume.value.trim(),this.token,Boolean(checked?.checked));
      if(this.obj.key.startsWith("en-")&&!["en-vocabulary","en-listening","en-reading"].includes(this.obj.key)){
        const tutor=this.desk.plugin.listening.otherLesson(this.app,this.obj);
        void tutor.result(type.value,result.value.trim(),resume.value.trim(),this.token,el.ownerDocument.defaultView)
          .catch(()=>new Notice("Result saved. Ask JERY for feedback in the lesson chat."));
      }
      const task=picker?candidates.find(t=>t.id===picker.value):candidates[0];
      const note=closeTask&&task?await this.desk.plugin.finishLessonTask(task,this.token):"Result saved in this vault.";
      this.close();await this.desk.loadModel();if(this.desk.group==="Английский")this.desk.render();new Notice(note);
    };
    if(candidates.length){
      if(candidates.length===1)el.createEl("p",{cls:"jd-muted",text:"TickTick · "+candidates[0].title});
      btn(el,"Finish session and task",()=>store(true),"mod-cta");
    }
    btn(el,"Save to session",()=>store(false),candidates.length?"":"mod-cta");
    btn(el,"Cancel",()=>this.close());
  }
}

class Desk extends MarkdownRenderChild {
  constructor(el,plugin){super(el);this.plugin=plugin;this.app=plugin.app;this.group="DevOps";this.key=null;this.collegeTab="Пересдача";this.generation=0;}
  async onload(){
    this.containerEl.addClass("jd-desk");
    this.nav=this.plugin.routes?.bind(this,()=>this.route(),route=>this.restoreRoute(route));
    const saved=await this.plugin.loadData();
    if(saved){this.group=saved.group||this.group;this.key=this.group==="Английский"?null:saved.key;this.collegeTab=saved.collegeTab||this.collegeTab;}
    await this.loadModel();
    if(this.data)this.nav?.ready();
    const changed=(f)=>{if(f.path===MODEL||/\/\d{4}-\d{2}-\d{2}-study-.*\.md$/.test(f.path)){
      window.clearTimeout(this.timer);this.timer=window.setTimeout(()=>this.loadModel(),200);}};
    this.registerEvent(this.app.workspace.on("jery:calendar-local",kind=>{
      if(kind!=="data"||!this.data)return;
      if(["DevOps","Колледж"].includes(this.group))this.render();
      else if(this.group==="Английский")this.englishPage?.refreshHome();
    }));
    for(const evt of ["modify","create","delete","rename"])this.registerEvent(this.app.vault.on(evt,changed));
    this.register(()=>{window.clearTimeout(this.timer);this.generation++;this.englishPage?.dispose();});
  }
  async refresh(){
    await this.plugin.syncCalendar();
    await this.loadModel();
  }
  async loadModel(){
    const generation=++this.generation;
    try{
      const [raw,latest]=await Promise.all([this.app.vault.adapter.read(MODEL),latestCollegeCheck()]);
      const data=JSON.parse(raw);
      if(latest)data.collegeSchedule=latest;
      const files=this.app.vault.getMarkdownFiles().filter(f=>/\/\d{4}-\d{2}-\d{2}-study-.*\.md$/.test(f.path));
      const logs=await Promise.all(files.map(async f=>{
        const raw=await this.app.vault.cachedRead(f);const info=getFrontMatterInfo(raw);
        if(!info.exists)return null;
        const meta=parseYaml(info.frontmatter);if(!meta?.study_key||!meta?.recorded)return null;
        const section=name=>(raw.split("\n## "+name+"\n")[1]||"").split("\n## ")[0].trim();
        return {...meta,path:f.path,result:section("Результат"),resume:section("Где остановились")};
      }));
      if(generation!==this.generation)return;
      this.data=data;this.logs=logs.filter(Boolean).sort((a,b)=>String(b.recorded).localeCompare(String(a.recorded)));
      if(!data.sections[this.group])this.group="DevOps";
      if(this.group==="Английский"&&this.englishPage){
        await this.englishPage.refreshHome();return;
      }
      this.render();
    }catch(err){if(generation!==this.generation)return;this.containerEl.empty();this.containerEl.createEl("p",{text:"Study data is unavailable. Refresh the dashboard and try again."});}
  }
  lessonTasks(obj,date){
    if(obj.unverified)return [];
    const appointments=(obj.appointments||[]).filter(e=>day(e.start)===date)
      .map(e=>e.path.split("/").pop());
    const ids=obj.lessonTasks??(obj.tick?[obj.tick.id]:appointments);
    const queue=this.plugin.calendarOutbox,{tasks}=this.studyCalendar();
    return [...new Set(ids)].map(id=>tasks[queue.state.aliases[id]||id])
      .filter(t=>t&&t.status===0&&t.start&&day(t.start)===date &&
        this.plugin.calendarBulkExtra.completionIntent(queue,t.id,Math.floor(Date.parse(t.start)/1000))?.req.action.type!=="complete")
      .map(t=>({id:t.id,pid:t.pid,start:t.start,title:t.title,schedule:t.schedule,
        repeatFlag:t.repeatFlag||t.recurrence?.repeatFlag||""}));
  }
  async saveResult(obj,outcome,result,resume,token,verified=false){
    if(!obj.folder||!Object.values(this.data.sections).flat().some(o=>o.key===obj.key&&o.folder===obj.folder))throw Error("Choose a study item to save a result.");
    const now=new Date();const folder=obj.folder;
    if(!this.app.vault.getAbstractFileByPath(folder))await this.app.vault.createFolder(folder);
    const file=folder+"/"+day(now)+"-study-"+obj.key+"-"+token+".md";
    if(this.app.vault.getAbstractFileByPath(file))return;
    const safe=s=>s.replace(/^#/gm,"\\#");
    const body="---\nstudy_key: "+JSON.stringify(obj.key)+"\nrecorded: "+JSON.stringify(now.toISOString())+
      "\ntopic: "+JSON.stringify(obj.title)+"\noutcome: "+JSON.stringify(outcome)+(verified?"\nsql_verified: true":"")+"\n---\n\n# "+obj.title+
      "\n\n## Результат\n\n"+safe(result||(verified?"Запрос проверен в базе.":outcome))+"\n"+(resume?"\n## Где остановились\n\n"+safe(resume)+"\n":"");
    await this.app.vault.create(file,body);
  }
  route(){
    if(!this.data)return null;
    return {group:this.group,key:this.key,tab:this.collegeTab,retake:this.retakePath||null,
      english:this.group==="Английский"&&this.key?this.englishLocation:null};
  }
  restoreRoute(route){
    if(!this.data.sections[route.group])return;
    this.group=route.group;this.key=route.key;this.collegeTab=route.tab;this.retakePath=route.retake;
    this.englishLocation=route.english||null;
    if(this.group==="Английский"&&this.englishPage)this.englishPage.go(this.key,this.englishLocation);
    else this.render();
  }
  choose(group,key=null,tab=this.collegeTab){
    if(group==="Английский"&&this.englishPage){
      this.englishPage.go(key,null,Boolean(key));
      this.nav?.changed();
      return this.plugin.saveData({group,key,collegeTab:tab});
    }
    const oldList=this.containerEl.querySelector(".jd-route");
    const scroll=group===this.group&&oldList?oldList.scrollTop:0;
    this.choosing=true;
    this.englishLocation=null;
    this.group=group;this.key=key;this.collegeTab=tab;
    try{this.render();}finally{this.choosing=false;}
    this.nav?.changed();
    const selectedPanel=this.containerEl.querySelector(".jd-lesson-content,.jd-layout>.jd-card")||this.containerEl.querySelector(".jd-card");
    selectedPanel?.classList.add("jd-panel-enter");
    const newList=this.containerEl.querySelector(".jd-route");if(scroll&&newList)newList.scrollTop=scroll;
    return this.plugin.saveData({group:this.group,key:this.key,collegeTab:this.collegeTab});
  }
  sqlVerified(o){return Boolean(o.initial||this.logs.some(l=>l.study_key===o.key&&l.sql_verified===true));}
  render(){
    const root=this.containerEl;
    this.englishPage?.dispose();this.englishPage=null;
    if(root.querySelector(".jv-trainer"))this.plugin.vocabulary.stopSpeech();
    root.empty();
    const tabs=root.createDiv({cls:"jd-tabs"});tabs.setAttr("aria-label","Study areas");
    const groups=this.data.sections,arabic=groups["Арабский"][0],exam=groups["Колледж"].find(o=>o.key==="college-c");
    const metrics={
      "DevOps":"DO6 · "+groups.DevOps.length+" steps",
      "SQL":"SQLB1 · "+groups.SQL.filter(o=>this.sqlVerified(o)).length+" / "+groups.SQL.length,
      "Колледж":exam?"C · "+exam.score+" / "+exam.target+" points":groups["Колледж"].length+" items",
      "Английский":groups["Английский"].length+" lesson types",
      "Арабский":arabic?"Remaining · "+(arabic.paid-arabic.used)+" lessons":"",
      [this.plugin.projectName]:"GitHub Issues"
    };
    const accents=this.data.colors||{};
    root.style.setProperty("--jd-accent",accents[this.group]||"var(--text-muted)");
    for(const name of Object.keys(groups)){
      const b=btn(tabs,"",()=>this.choose(name),name===this.group?"is-active":"");b.dataset.group=name;b.style.setProperty("--jd-accent",accents[name]||"var(--text-muted)");const title=b.createSpan({cls:"jd-tab-title"});setIcon(title.createSpan(),STUDY_ICONS[name]);title.createEl("strong",{text:studyLabel(name)});b.createEl("small",{text:metrics[name]});b.setAttr("aria-pressed",String(name===this.group));}
    let all=this.data.sections[this.group],objects=all;
    if(this.group==="Колледж"){
      const sub=root.createDiv({cls:"jd-subtabs"});
      for(const tab of ["Дисциплины","Пересдача","Пары","События","Посещение"])btn(sub,tab==="Пересдача"?"Retakes":studyLabel(tab),()=>this.choose(this.group,null,tab),this.collegeTab===tab?"is-active":"").dataset.collegeTab=tab;
      if(this.collegeTab==="Дисциплины"){this.disciplines(root);return;}
      if(this.collegeTab==="Пары"){this.classes(root);return;}
      if(this.collegeTab==="Посещение"){this.attendance(root);this.retryList(root);return;}
      if(this.collegeTab==="События")objects=all.filter(o=>o.kind==="Сдача");
      else{
        const retakes=this.data.retakes??(all.some(item=>item.key==="college-c")?[{path:"Learning/C/retake.md",label:"C retake"}]:[]);
        const panel=root.createDiv({cls:"jd-card"});
        if(!retakes.length){panel.createEl("h3",{text:"No retakes scheduled"});return;}
        const selectedExam=retakes.find(r=>r.path===this.retakePath)||retakes[0];
        const selector=panel.createDiv({cls:"jd-subtabs"});
        for(const r of retakes)btn(selector,r.label,()=>{this.retakePath=r.path;this.render();this.nav?.changed();},selectedExam===r?"is-active":"").dataset.retakePath=r.path;
        if(selectedExam.path!=="Learning/C/retake.md"){addLink(panel,{path:selectedExam.path,label:"Open retake details"},this);return;}
        const exam=all.find(o=>o.score!==undefined);
        if(!exam){addLink(panel,{path:selectedExam.path,label:"Open retake details"},this);return;}
        const problems=all.filter(o=>o.kind==="Задача C");
        const independent=problems.filter(o=>this.logs.find(l=>l.study_key===o.key)?.outcome==="Самостоятельно").length;
        chips(root,[[exam.score+" / "+exam.target,"course points"],[exam.examTasks,"assessment problems"],[independent+" / "+problems.length,"solved independently"]]);
        this.plugin.renderTaskDescription(root,exam.body,"jd-muted");objects=problems.length?problems:[exam];
      }
    }
    if(this.group==="SQL")chips(root,[[all.filter(o=>this.sqlVerified(o)).length+" / "+all.length,"exercises verified in the database"]]);
    if(this.group===this.plugin.projectName){const panel=root.createDiv({cls:"jd-card"});panel.createEl("h3",{text:this.plugin.projectName});for(const r of all[0].links)addLink(panel,r,this);this.retryList(root);return;}
    if(this.group==="Английский"){this.english(root,objects);return;}
    const tasks=objects.some(o=>o.tick?.id)?this.studyCalendar().tasks:{};
    const selected=objects.find(o=>o.key===this.key)||objects.find(o=>!this.sqlVerified(o)&&(tasks[o.tick?.id]?.status??o.tick?.status)!==2)||objects[0];
    if(!selected){if(this.group==="DevOps")this.projectReviews(root);root.createEl("p",{text:"No entries in this group yet."});this.retryList(root);return;}
    this.key=selected.key;
    const layout=root.createDiv({cls:"jd-layout"});
    const list=layout.createDiv({cls:this.group==="DevOps"?"jd-list jd-route":"jd-list"});
    list.createEl("h3",{text:({"DevOps":"DO6 Roadmap","SQL":"SQLB1 Exercises","Колледж":this.collegeTab==="События"?"Upcoming Assessments":"C Practice Problems","Арабский":"Lessons"})[this.group]});
    for(const o of objects){
      const b=btn(list,"",()=>this.choose(this.group,o.key),o.key===this.key?"is-active":"");
      b.dataset.studyKey=o.key;
      const task=tasks[o.tick?.id];
      if(task)taskRow(b,task,o.step?"Step "+o.step+" · "+task.title:task.title);
      else b.createSpan({text:o.title});
      if((task?.status??o.tick?.status)===2||this.sqlVerified(o))b.createSpan({cls:"jd-check",text:"✓"});
      b.setAttr("aria-pressed",String(o.key===this.key));
    }
    const detail=layout.createDiv({cls:"jd-card"});
    detail.dataset.studyKey=selected.key;
    this.detail(detail,selected,objects,tasks[selected.tick?.id]);
    if(this.group==="DevOps")this.projectReviews(root);
    this.retryList(root);
  }
  englishStudyDates(objects){
    const dates=new Set();
    const folders=new Map(objects.filter(o=>o.folder).map(o=>[o.folder,o.key]));
    for(const file of this.app.vault.getMarkdownFiles()){
      const key=folders.get(file.parent?.path);
      if(!key)continue;
      const meta=this.app.metadataCache.getFileCache(file)?.frontmatter||{};
      // The vocabulary folder also contains dated word banks. Its review dates come from the dictionary.
      if(meta.study_key!==key&&!(meta.block==="grammar"&&meta.topic)
        &&(key==="en-vocabulary"||!/^\d{4}-\d{2}-\d{2}-/.test(file.basename)))continue;
      if(meta.recorded&&Number.isFinite(Date.parse(meta.recorded)))dates.add(day(meta.recorded));
      else{
        const date=String(meta.created||file.basename).match(/^\d{4}-\d{2}-\d{2}/)?.[0];
        if(date)dates.add(date);
      }
    }
    return dates;
  }
  async englishProgress(section,objects,today,now){
    const dates=this.englishStudyDates(objects);
    const history=(this.data.goalHistory?.englishLessons||[]).filter(item=>item.status==null||item.status===2);
    for(const item of history)if(item.date&&item.date<=today)dates.add(item.date);
    const dictionary=this.app.vault.getAbstractFileByPath("Learning/English/vocabulary/mywords-list.md");
    const raw=dictionary?await this.app.vault.cachedRead(dictionary).catch(()=>null):null;
    const counts=raw===null?null:this.plugin.vocabulary.wordCounts(raw);
    if(counts)for(const date of this.plugin.vocabulary.studyDates(raw))dates.add(date);
    const goals=this.app.vault.getAbstractFileByPath("Me/goals-and-wishes.md");
    const goal=Number(goals&&this.app.metadataCache.getFileCache(goals)?.frontmatter?.english_word_target);
    const rows=section.createDiv({cls:"jd-progress-rows"});
    function metric(title,icon){
      const row=rows.createDiv({cls:"jd-progress-row"});
      const label=row.createDiv({cls:"jd-progress-label"});
      setIcon(label.createSpan({attr:{"aria-hidden":"true"}}),icon);
      label.createSpan({text:title});
      return row;
    }
    function value(row,number,unit){
      const line=row.createDiv({cls:"jd-progress-value"});
      line.createEl("strong",{text:String(number)});
      if(unit)line.createSpan({text:unit});
    }
    const days=n=>n===1?"day":"days";
    const words=metric("Words learned","layers");
    if(counts){
      value(words,counts.known,goal>0?"of "+goal:"");
      if(goal>0)words.createEl("progress",{attr:{value:String(counts.known),max:String(goal),"aria-label":"Vocabulary goal progress","aria-valuetext":counts.known+" of "+goal}});
      const statuses=words.createDiv({cls:"jd-progress-detail jd-word-status"});
      statuses.createSpan({text:"Learning: "+counts.learning});
      statuses.createSpan({text:"In review: "+counts.focus});
    }else{
      value(words,"—");
      words.createEl("small",{cls:"jd-progress-detail",text:"Vocabulary data unavailable"});
    }
    const weekday=new Date(today+"T12:00:00Z").getUTCDay();
    const monday=shiftDate(today,-((weekday+6)%7));
    const week=Array.from({length:7},(_,i)=>shiftDate(monday,i));
    const activity=metric("This week","calendar-days");
    const active=week.filter(date=>date<=today&&dates.has(date)).length;
    value(activity,active,active===1?"study day":"study days");
    const strip=activity.createDiv({cls:"jd-progress-week"});
    const weekdays=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
    for(const [index,date] of week.entries()){
      const status=date>today?"upcoming":dates.has(date)?"lesson completed":"no lesson recorded";
      const description=stamp(date+"T12:00:00Z",{day:"numeric",month:"long"})+" · "+status;
      const mark=strip.createEl("time",{text:weekdays[index],attr:{datetime:date,title:description,"aria-label":description}});
      if(date<=today&&dates.has(date))mark.addClass("is-active");
      if(date===today)mark.setAttr("aria-current","date");
      if(date>today)mark.addClass("is-future");
    }
    const weekStart=gridTime(monday,"00:00");
    let cursor=weekStart,duration=0;
    for(const item of history.filter(r=>r.start<now&&r.end>weekStart&&r.end>r.start).sort((a,b)=>a.start-b.start)){
      const from=Math.max(cursor,item.start),to=Math.min(item.end,now);
      if(to>from){duration+=to-from;cursor=to;}
    }
    if(duration)activity.createEl("small",{cls:"jd-progress-detail",text:spanLabel(Math.round(duration/60000))+" in TickTick"});
    const streak=metric("Study streak","flame");
    const past=[...dates].filter(date=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&date<=today).sort();
    let best=0,length=0,previous="";
    for(const date of past){
      length=previous&&date===shiftDate(previous,1)?length+1:1;
      best=Math.max(best,length);previous=date;
    }
    const current=previous>=shiftDate(today,-1)?length:0;
    value(streak,current,days(current)+" in a row");
    if(best){
      const record=streak.createDiv({cls:"jd-progress-detail jd-progress-record"});
      setIcon(record.createSpan({attr:{"aria-hidden":"true"}}),"trophy");
      record.createSpan({text:"Best · "+best+" "+days(best)});
      const last=streak.createEl("small",{cls:"jd-progress-detail",text:"Last lesson · "});
      last.createEl("time",{text:stamp(previous+"T12:00:00Z",{day:"numeric",month:"short"}),attr:{datetime:previous}});
    }else streak.createEl("small",{cls:"jd-progress-detail",text:"Your streak starts with your first lesson"});
  }
  async englishHome(parent,objects){
    const home=parent.createDiv({cls:"jd-english-home"});
    const card=(title,cls)=>{
      const section=home.createEl("section",{cls:"jd-card "+cls});
      section.createEl("h3",{text:title});
      return section;
    };
    const now=Date.now(),today=day(now);
    const progress=card("Progress","jd-english-progress");
    const scheduled=[],{week,tasks}=this.studyCalendar();
    for(const lesson of objects){
      const ids=new Set([...(lesson.lessonTasks||[]),...(lesson.appointments||[]).map(a=>a.path?.split("/").at(-1))]);
      let next;
      for(const column of week.days){
        for(const entry of column.entries){
          const task=tasks[entry.id],time=Number(entry.at)*1000;
          if(!ids.has(entry.id)||!task||task.status!==0||entry.completed||!Number.isFinite(time))continue;
          const date=day(time),allDay=entry.allDay;
          const duration=entry.occurrenceMinutes!=null?entry.occurrenceMinutes*60000:Date.parse(task.end)-Date.parse(task.start);
          const ongoing=!allDay&&time<=now&&time+duration>now;
          if(date<today||!allDay&&time<now&&!ongoing||next&&next.time<=time)continue;
          next={start:new Date(time).toISOString(),allDay,label:task.title,lesson,date,time,ongoing};
        }
      }
      if(next)scheduled.push(next);
    }
    scheduled.sort((a,b)=>a.date.localeCompare(b.date)||Number(b.ongoing)-Number(a.ongoing)||Number(a.allDay)-Number(b.allDay)||a.time-b.time);
    const dateLabel=a=>{
      const date=a.date===today?"Today":a.date===shiftDate(today,1)?"Tomorrow":a.date.slice(5).split("-").reverse().join(".");
      return [date,a.allDay?"All day":clock(a.start)].join(" · ");
    };
    const lessonLink=(section,a,featured=false)=>{
      const button=btn(section,"",()=>this.choose("Английский",a.lesson.key),"jd-upcoming-lesson");
      button.dataset.studyKey=a.lesson.key;
      const format=button.createSpan({cls:"jd-appointment-format"});
      setIcon(format.createSpan({attr:{"aria-hidden":"true"}}),LESSON_ICONS[a.lesson.key]);
      format.createSpan({text:a.lesson.title});
      if(a.start)button.createEl("time",{text:dateLabel(a),attr:{datetime:a.start}});
      button.createEl("strong",{text:a.label||a.lesson.title});
      if(featured){
        const action=button.createSpan({cls:"jd-appointment-action",text:"Back to materials"});
        setIcon(action.createSpan({attr:{"aria-hidden":"true"}}),"arrow-right");
      }
    };
    const next=scheduled.shift();
    const featured=card(next?"Up Next":"Practice","jd-english-featured");
    if(next)lessonLink(featured,next,true);
    else{
      const fallback=objects.find(o=>o.key==="en-vocabulary")||objects[0];
      featured.createEl("small",{cls:"jd-muted",text:"No upcoming lessons scheduled."});
      if(fallback)lessonLink(featured,{lesson:fallback,label:fallback.key==="en-vocabulary"?"Review vocabulary":fallback.title},true);
    }
    if(scheduled.length){
      const agenda=card("Schedule","jd-english-schedule");
      for(const a of scheduled.slice(0,5))lessonLink(agenda,a);
    }
    await this.englishProgress(progress,objects,today,now);
  }
  english(root,objects){
    this.englishId??=randomUUID();
    const layout=root.createDiv({cls:"jd-english-layout"});
    const content=layout.createDiv({cls:"jd-lesson-content"});
    const sections=new Map(),win=layout.ownerDocument.defaultView;
    const controller=new win.AbortController();
    const {signal}=controller;
    let scrollFrame=0,manualScroll=false,overviewVersion=0,entryVersion=0;
    const initialKey=this.key,initialLocation=this.englishLocation;
    this.englishHome(content,objects);
    const order=["en-listening","en-speaking","en-reading","en-writing","en-vocabulary","en-grammar","en-errors"];
    const rank=obj=>order.includes(obj.key)?order.indexOf(obj.key):order.length;
    for(const obj of [...objects].sort((a,b)=>rank(a)-rank(b))){
      const detail=content.createEl("section",{cls:"jd-card jd-english-section",attr:{"aria-label":obj.title,tabindex:"-1"}});
      detail.dataset.studyKey=obj.key;
      detail.id="jd-"+obj.key+"-"+this.englishId;
      sections.set(obj.key,{detail,location:{lesson:false,topic:null}});
    }
    layout.jdOpenEnglishMaterial=key=>{
      if(!sections.has(key))return false;
      this.choose("Английский",key);
      return true;
    };
    let arrival;
    const scrollTo=(key,active=false,reveal=false)=>{
      manualScroll=false;
      arrival?.cancel();
      win.cancelAnimationFrame(scrollFrame);
      const target=sections.get(key)?.detail;
      if(!target||active){
        root.closest(".markdown-preview-view")?.scrollTo({top:0,behavior:"instant"});
        return;
      }
      scrollFrame=win.requestAnimationFrame(()=>{
        if(signal.aborted||manualScroll)return;
        if(reveal)arrival=this.plugin.revealCard(target,{block:"start",smooth:true});
        else{
          target.scrollIntoView({block:"start",behavior:"instant"});
          target.focus({preventScroll:true});
        }
      });
    };
    function displaySession(key,entered){
      if(entered)layout.dataset.activeLesson=key;
      else delete layout.dataset.activeLesson;
    }
    const go=(key,target,reveal=false)=>{
      entryVersion++;
      const previous=sections.get(layout.dataset.activeLesson);
      const selected=sections.get(key);
      if(previous&&previous!==selected){
        const materials={...previous.location,lesson:false};
        if(previous.detail.jdRestoreEnglishLocation)previous.detail.jdRestoreEnglishLocation(materials);
        else previous.detail.jdPendingEnglishLocation=materials;
        previous.location=materials;
      }
      if(!target&&previous===selected&&selected)target={...selected.location,lesson:false};
      this.key=selected?key:null;
      if(selected&&target){
        if(selected.detail.jdRestoreEnglishLocation)selected.location=selected.detail.jdRestoreEnglishLocation(target);
        else{selected.detail.jdPendingEnglishLocation=target;selected.location=target;}
      }
      this.englishLocation=selected?.location||null;
      displaySession(this.key,!!this.englishLocation?.lesson);
      scrollTo(this.key,!!this.englishLocation?.lesson,reveal);
    };
    layout.addEventListener("jery-english-location",event=>{
      const key=event.target.dataset.studyKey,entry=sections.get(key);
      if(!entry||event.target!==entry.detail)return;
      const previous=entry.location,next={lesson:event.detail.lesson,topic:event.detail.topic};
      entry.location=next;
      if(event.detail.replace&&this.key!==key)return;
      if(!event.detail.replace)entryVersion++;
      if(this.key!==key){
        this.key=key;this.englishLocation=previous;this.nav?.replace();
      }
      this.englishLocation=next;
      displaySession(key,next.lesson);
      if(previous.lesson!==next.lesson)scrollTo(key,next.lesson);
      if(!this.choosing)this.nav?.[event.detail.replace?"replace":"changed"]();
    },{signal});
    const doc=layout.ownerDocument;
    const allowScroll=event=>{
      const pane=root.closest(".markdown-preview-view");
      if(!pane||event.target?.closest?.(".markdown-preview-view")!==pane)return;
      // A native drag can end outside the window, leaving Obsidian's edge-scroll
      // animation running. The next manual interaction takes control of this pane.
      const drag=this.app.dragManager;
      const edgeTarget=drag?.edgeScroll?.targetEl;
      if(edgeTarget&&(edgeTarget===pane||!edgeTarget.isConnected)&&!drag.dragStart&&!drag.draggable){
        drag.onDragEnd?.();
      }
      manualScroll=true;
    };
    for(const name of ["wheel","touchstart","pointerdown","keydown"])doc.addEventListener(name,allowScroll,{signal,capture:true,passive:true});
    this.englishPage={go,dispose:()=>{controller.abort();win.cancelAnimationFrame(scrollFrame);arrival?.cancel();},refreshHome:async()=>{
      const current=content.querySelector(".jd-english-home");
      if(!current||current.contains(doc.activeElement))return;
      const version=++overviewVersion,fragment=doc.createElement("div");
      await this.englishHome(fragment,this.data.sections["Английский"]);
      if(!signal.aborted&&version===overviewVersion)current.replaceWith(fragment.firstElementChild);
    }};
    const loads=objects.map(obj=>{
      const {detail}=sections.get(obj.key);
      if(obj.key===initialKey&&initialLocation)detail.jdPendingEnglishLocation=initialLocation;
      const beginEntry=()=>{
        const version=++entryVersion;
        return ()=>!signal.aborted&&version===entryVersion;
      };
      return this.mountEnglishSection(detail,obj,objects,beginEntry).catch(()=>{
        detail.createEl("p",{text:"Could not open lesson materials."});
      });
    });
    if(initialKey)go(initialKey,initialLocation);
    const initialVersion=entryVersion;
    Promise.all(loads).then(()=>{
      if(initialKey&&!this.englishLocation?.lesson&&!signal.aborted&&!manualScroll&&entryVersion===initialVersion&&this.key===initialKey)scrollTo(initialKey);
    });
  }
  async mountEnglishSection(detail,obj,objects,beginEntry){
    const trainer=this.plugin[obj.key.slice(3)];
    await trainer.mount(detail,this.app,{
      beginEntry,
      tasks:date=>this.lessonTasks(this.data.sections["Английский"].find(o=>o.key===obj.key)||obj,date),
      finish:(task,token)=>this.plugin.finishLessonTask(task,token)
    });
  }
  projectReviews(root){
    const panel=root.createDiv({cls:"jd-feed jd-reviews"});
    panel.createEl("h3",{text:"Project Reviews"});
    const projects=new Map();
    for(const review of this.data.reviews||[]){
      if(!review.project)continue;
      if(!projects.has(review.project))projects.set(review.project,[]);
      projects.get(review.project).push(review);
    }
    if(!projects.size)panel.createDiv({cls:"jd-muted",text:"No pending reviews in TickTick."});
    for(const [project,reviews] of projects){
      const group=panel.createDiv({cls:"jd-review-group"});
      group.createEl("h4",{text:project});
      const grid=group.createDiv({cls:"jd-review-grid",attr:{"aria-label":"Reviews "+project}});
      for(const review of reviews){
        const label="Review "+review.number+" of "+review.total;
        taskAnchor(grid,this,review.tick.id,"",project+" · "+label);
      }
    }
  }
  studyCalendar(){
    const {week={days:[],projects:{}},tasks={}}=this.data;
    const queue=this.plugin.calendarOutbox;
    return this.plugin.calendarProjection.projectCalendar(week,tasks,queue.previewEntries(week.updated));
  }
  stepSlots(object,calendar=this.studyCalendar(),now=Date.now()){
    const selected=object.tick?.id,task=calendar.tasks[selected];
    if(!object.step || object.unverified || !task || task.status!==0 || task.deleted || task.historyOnly ||
        task.seriesEditPending || task.repeatFlag || task.recurrence?.repeatFlag)return [];
    const today=day(now),last=shiftDate(today,6),projection=this.plugin.calendarProjection;
    const slots=[];
    for(const column of calendar.week.days){
      if(column.date<today || column.date>last || column.forecast || column.pending || column.historyPreview)continue;
      const from=column.date===today?Math.max(480,(projection.civil(now,zone)-Date.parse(today+"T00:00:00Z"))/60000):480;
      const entries=column.entries.filter(entry=>entry.id!==selected);
      for(const [left,right] of projection.freeIntervals({...column,entries},from)){
        const start=gridTime(column.date,weekTime(left)),end=gridTime(column.date,weekTime(right));
        if(Number.isFinite(start)&&Number.isFinite(end)&&start<end)slots.push([new Date(start).toISOString(),new Date(end).toISOString()]);
      }
    }
    return slots;
  }
  saveStudyTask(object,interval){
    const calendar=this.studyCalendar(),task=calendar.tasks[object.tick?.id];
    if(!task || task.status!==0 || task.deleted || task.historyOnly || task.seriesEditPending ||
        task.repeatFlag || task.recurrence?.repeatFlag || object.unverified)
      throw Error("The selected task is no longer available for this action.");
    const form=this.plugin.calendarTaskForm(task,calendar.tasks);
    const reminders=[...new Set([...(form.reminders||[]),"TRIGGER:PT0S"])];
    if(interval){
      const start=Date.parse(interval.start),end=Date.parse(interval.end);
      if(!(start<end) || !this.stepSlots(object,calendar).some(([a,b])=>Date.parse(a)<=start&&end<=Date.parse(b)))
        throw Error("This slot changed. Choose another time.");
    }else{
      if(object.kind!=="Сдача" || task.allDay || !(Date.parse(task.start)>Date.now()))
        throw Error("Choose an upcoming timed assessment.");
      if(form.reminders?.includes("TRIGGER:PT0S"))return;
    }
    this.plugin.calendarOutbox.enqueue("update",{request:randomUUID(),id:task.id,pid:task.pid,baseTask:task,
      version:form.version,base:form.base,title:form.title,body:form.body||"",priority:form.priority||0,
      allDay:!!form.allDay,start:form.start||null,end:form.end||null,reminders,
      ...(interval?{...interval,allDay:false,timeZone:zone}:{})});
  }
  detail(el,o,objects,task){
    if(!o.key?.startsWith("en-")){
      el.createDiv({cls:"jd-kicker",text:(o.step?"DO6 · step "+o.step+" · ":"")+studyLabel(o.kind)});
      el.createEl("h3",{text:task?.title||o.title});
    }
    if(this.sqlVerified(o))el.createDiv({cls:"jd-muted",text:"Verified in the database"});
    if(o.used!==undefined)chips(el,[[o.paid-o.used,"lessons remaining"],[o.nextPayment+" ₽","next payment before lesson "+(o.paid+1)]]);
    if(o.nextLesson&&!o.appointments?.length)el.createEl("p",{text:"Next lesson · "+when(o.nextLesson)});
    if(task)el.createDiv({cls:"jd-task-meta",text:[task.schedule,task.priorityLabel].filter(Boolean).join(" · ")});
    if(o.appointments?.length){
      el.createEl("h4",{text:"Schedule"});
      for(const event of o.appointments){
        taskAnchor(el,this,event.path.split("/").pop(),String(Math.floor(Date.parse(event.start)/1000)));
      }
    }
    this.plugin.renderTaskDescription(el,o.body,"jd-body");
    if(o.related?.length){
      const related=el.createDiv({cls:"jd-links"});
      for(const key of o.related){
        const target=objects.find(x=>x.key===key);
        if(target)taskAnchor(related,this,target.tick.id,"",studyLabel(target.kind)+" · step "+target.step+" · "+target.title);
      }
    }
    const last=this.logs.find(l=>l.study_key===o.key);
    const resume=last?.resume||(!last&&o.resume);
    if(resume){el.createEl("h4",{text:"Where You Left Off"});el.createEl("p",{text:resume});}
    if(!last&&o.previous){el.createEl("h4",{text:"Last Review"});el.createEl("p",{text:o.previous});}
    if(last){el.createEl("h4",{text:"Latest Result"});el.createEl("p",{text:last.result});addLink(el,{path:last.path,label:"Entry · "+when(last.recorded)},this);}
    const links=el.createDiv({cls:"jd-links"});for(const r of o.links)addLink(links,r,this);if(o.tick)addLink(links,tickLink(o),this);
    const actions=el.createDiv({cls:"jd-actions"});
    const editable=task?.status===0&&!task.deleted&&!task.historyOnly&&!task.seriesEditPending&&!task.repeatFlag&&!task.recurrence?.repeatFlag&&!o.unverified;
    if(o.step&&editable){
      btn(actions,"Choose time",()=>{const slots=this.stepSlots(o);if(!slots.length){new Notice("No free time in the available calendar days.");return;}new Booking(this,o,slots).open();});
    }
    if(o.kind==="Сдача"&&editable&&!task.allDay&&Date.parse(task.start)>Date.now()){
      const set=task.reminders?.includes("TRIGGER:PT0S");
      btn(actions,set?"Start reminder set":"Remind at the start",()=>this.saveStudyTask(o)).disabled=!!set;
    }
    if(this.group!=="Английский")btn(actions,"For JERY",async()=>{await navigator.clipboard.writeText("Study and projects → "+studyLabel(this.group)+" → "+o.title+" ["+o.key+"]");new Notice("Card title and code copied.");});
    if(o.folder)btn(actions,"Record result",()=>new ResultForm(this,o).open(),"mod-cta");
  }
  disciplines(root){
    const journal=this.data.journal, panel=root.createDiv({cls:"jd-card"});
    if(!journal?.subjects.length){panel.createEl("p",{text:"No attendance report yet."});return;}
    panel.createEl("h3",{text:"Subjects This Semester"});
    const grid=panel.createDiv({cls:"jd-subjects"});
    for(const s of journal.subjects){
      const box=grid.createDiv({cls:"jd-subject"});
      box.createEl("strong",{text:s.title});
      if(s.lessons!=null)box.createEl("small",{text:s.lessons===0?"Report contains no classes":"Attended: "+s.attended+" of "+s.lessons+" · absences: "+s.missed});
      if(s.lessons>0){box.createEl("progress",{attr:{max:String(s.lessons),value:String(s.attended),"aria-label":"Attended: "+s.attended+" of "+s.lessons}});}
      box.createSpan({text:studyLabel(s.outcome)||(s.score==null?"No score recorded":s.score+(s.score===1?" point":" points"))});
      if(s.title==="Системное программирование"&&this.data.retakes?.some(r=>r.path==="Learning/C/retake.md"))btn(box,"Retake details",()=>{this.retakePath="Learning/C/retake.md";return this.choose("Колледж",null,"Пересдача");});
    }
    addLink(panel,{path:journal.path,label:"Gradebook · "+day(journal.date)},this);
  }
  classes(root){
    const check=this.data.collegeSchedule;
    if(check){
      const card=root.createDiv({cls:"jd-card"});card.createEl("h3",{text:"College Schedule Check"});
      if(!check.available)card.createEl("p",{text:check.message||"Could not check the group schedule."});
      else{
        card.createDiv({cls:"jd-muted",text:[check.group,check.subgroup,"Published "+when(check.published)].filter(Boolean).join(" · ")+" · verified "+when(check.checked)});
        if(!check.differences.length)card.createEl("p",{text:"Upcoming classes match the timetable."});
        for(const d of check.differences){
          const row=card.createEl("p");
          row.createEl("strong",{text:stamp(gridTime(d.date,"12:00"),{day:"2-digit",month:"2-digit"})+" · "+d.start+"–"+d.end});
          row.createEl("br");row.createSpan({text:(this.plugin.settings.college?.name || "College")+" · "+(d.official||"No class in the timetable")});
          row.createEl("br");row.createSpan({text:"TickTick · "+(d.tick||"No class at this time")});
        }
      }
      const timetable=this.plugin.settings.college?.timetableUrl;
      if (timetable && /^https?:\/\//i.test(timetable)) addLink(card,{label:"Group timetable",path:timetable},this);
    }
    const panel=root.createDiv({cls:"jd-card"});panel.createEl("h3",{text:"Classes · Next 7 Days"});
    const upcoming=this.data.attendance.filter(r=>!r.present&&r.path&&Date.parse(r.end||r.start)>Date.now());
    if(!upcoming.length)panel.createEl("p",{text:"No upcoming classes in this snapshot."});
    for(const row of upcoming)taskAnchor(panel,this,row.path.split("/").pop(),String(Math.floor(Date.parse(row.start)/1000)));
  }
  attendance(root){
    const journal=this.data.journal;
    if(journal?.subjects.length){
      const total=field=>journal.subjects.reduce((n,r)=>n+(r[field]||0),0);
      const panel=root.createDiv({cls:"jd-card"});panel.createEl("h3",{text:"Semester Attendance"});
      chips(panel,[[total("lessons"),"classes"],[total("attended"),"attended"],[total("missed"),"absences"]]);
      addLink(panel,{path:journal.path,label:"Gradebook · "+day(journal.date)},this);
    }
    root.createEl("h4",{text:"TickTick Attendance"});
    const rows=this.data.attendance;
    const confirmed=rows.filter(r=>r.present);const active=rows.filter(r=>!r.present&&Date.parse(r.start)<Date.parse(this.data.updated));
    chips(root,[[confirmed.length,"confirmed in the past 30 days"],[active.length,"past classes without attendance records"]]);
    root.createDiv({cls:"jd-muted",text:"A completed class in TickTick counts as attended. Deleted classes have no attendance record."});
    const dates=[...new Set([day(Date.now()),...rows.map(r=>day(r.start))])].sort().reverse();
    const selector=root.createEl("select",{attr:{"aria-label":"Attendance date"}});
    dates.forEach(d=>selector.createEl("option",{attr:{value:d},text:d}));selector.value=day(Date.now());
    const body=root.createDiv({cls:"jd-card"});
    const paint=()=>{body.empty();const lessons=rows.filter(r=>day(r.start)===selector.value);
      if(!lessons.length)body.createEl("p",{text:"No classes on this date in the snapshot."});
      for(const a of lessons)body.createEl("p",{text:clock(a.start)+" · "+a.name+" · "+(a.present?"Attended":Date.parse(a.start)>Date.parse(this.data.updated)?"Upcoming":"No record")});};
    selector.onchange=paint;paint();
    const subjects=new Map();confirmed.forEach(a=>subjects.set(a.name,(subjects.get(a.name)||0)+1));
    if(subjects.size){root.createEl("h4",{text:"Attendance by Subject"});root.createDiv({cls:"jd-muted",text:[...subjects].map(([name,n])=>name+" · "+n).join("　")});}
  }
  retryList(root){
    const objMap=new Map(Object.values(this.data.sections).flat().map(o=>[o.key,o]));
    const latest=new Map();for(const l of this.logs)if(!latest.has(l.study_key))latest.set(l.study_key,l);
    const retry=[...latest.values()].filter(l=>["С подсказкой","Застрял"].includes(l.outcome)&&objMap.has(l.study_key));
    if(retry.length){const block=root.createDiv({cls:"jd-card"});block.createEl("h4",{text:"Try Again"});for(const l of retry){const group=Object.keys(this.data.sections).find(g=>this.data.sections[g].some(o=>o.key===l.study_key));btn(block,objMap.get(l.study_key).title,()=>this.choose(group,l.study_key,"Пересдача"));}}
  }
}

module.exports=class StudyPlugin extends Plugin {
  async command(args,origin="action"){
    const script=path.join(this.app.vault.adapter.getBasePath(),"JERY","refresh-dashboard.command");
    const env={...process.env,JERY_SYNC_ORIGIN:origin};
    if(process.platform==="darwin")env.PATH=["/opt/homebrew/bin","/usr/local/bin",env.PATH].filter(Boolean).join(path.delimiter);
    try{const {stdout}=await exec(script,args,{timeout:180000,maxBuffer:16*1024*1024,env});
      return args.length?JSON.parse(stdout):stdout;
    }catch(err){const msg=(err.stderr||"").trim();throw Error(msg&&!msg.includes("Traceback")?msg.slice(-360):"Could not refresh data. Check your TickTick connection.");}finally{
      if(!["sync-history","snapshot-week","snapshot-sleep","history-preview"].includes(args[0]))
        this.app.workspace.trigger("jery:sync-history");
    }
  }
  notifyCalendarChange(kind){
    // Fullscreen popouts can remain visible while the main window stops producing animation frames.
    if(this.pendingCalendarChange){
      if(kind!=="status")this.pendingCalendarChange="data";
      return;
    }
    this.pendingCalendarChange=kind==="status"?"status":"data";
    queueMicrotask(()=>{
      const change=this.pendingCalendarChange;
      this.pendingCalendarChange=null;
      if(change)this.app.workspace.trigger("jery:calendar-local",change);
    });
  }
  calendarSyncInterval(){
    return this.calendarSyncMode==="half-hour" ? 30*REFRESH_INTERVAL_MS : REFRESH_INTERVAL_MS;
  }
  setCalendarSyncMode(mode){
    if(!Object.hasOwn(CALENDAR_SYNC_MODES,mode))throw Error("Choose a calendar sync mode.");
    if(this.calendarSyncMode===mode)return;
    this.app.saveLocalStorage(CALENDAR_SYNC_STORE,mode);
    this.calendarSyncMode=mode;
    this.calendarModeChangedAt=Date.now();
    this.calendarOutbox.schedule(0);
    this.scheduleAutoRefresh();
    this.notifyCalendarChange("status");
  }
  scheduleAutoRefresh(delay=this.calendarSyncInterval()){
    if(!this.autoRefreshEnabled)return;
    window.clearTimeout(this.refreshTimer);
    if(this.calendarSyncMode==="manual")return;
    this.refreshTimer=window.setTimeout(()=>{
      const remaining=this.nextCalendarSync()-Date.now();
      if(remaining>0){this.scheduleAutoRefresh(remaining);return;}
      Promise.resolve(this.refreshAutomatically()).finally(()=>this.scheduleAutoRefresh());
    },delay);
  }
  nextCalendarSync(){
    return Math.max(this.lastRefreshStarted||0,this.calendarModeChangedAt||0)+this.calendarSyncInterval();
  }
  refreshAutomatically(){
    if(!this.autoRefreshEnabled||this.calendarSyncMode==="manual"||this.syncingCalendar||this.refreshing||
        Date.now()<this.nextCalendarSync())return;
    const sync=this.calendarSyncMode==="half-hour"?this.syncCalendar("auto"):this.refreshDashboard("auto");
    return sync.catch(()=>console.warn("JERY could not confirm the automatic refresh."));
  }
  syncCalendar(origin="manual"){
    if(this.syncingCalendar)return this.syncingCalendar;
    const mode=this.calendarSyncMode;
    const allowed=()=>this.autoRefreshEnabled && (origin==="manual"||mode===this.calendarSyncMode);
    const run=async()=>{
      // An older read or send may still be in flight. Fetch the shared snapshot after this batch.
      if(this.refreshing)await this.refreshing.catch(()=>{});
      let deliveryError;
      try{
        if(this.calendarOutbox.worker)await this.calendarOutbox.worker;
        if(!allowed())return;
        await this.calendarOutbox.retry(undefined,false,allowed);
      }catch(error){
        // A failed journal write must not prevent incoming phone edits.
        deliveryError=error;
      }
      if(!allowed())return;
      await this.refreshDashboard(origin);
      if(allowed() && this.calendarSyncMode!=="immediate"){
        const model=await this.readModel();
        try{
          await this.calendarOutbox.reconcileSnapshot(model.tasks,model.updated,model.calendarPickers,true);
        }catch(error){deliveryError??=error;}
        await Promise.all([...this.calendarViews||[]].map(async view=>{
          if(!view.panel.offsetWidth||view.disposed)return;
          await view.fromSnapshot();
          const date=view.week?.days[0]?.date;
          if(allowed() && !view.disposed && date<model.week?.days[0]?.date)await view.loadRange(date,true,true);
        }));
      }
      if(deliveryError)throw deliveryError;
    };
    this.syncingCalendar=run().finally(()=>{this.syncingCalendar=null;});
    return this.syncingCalendar;
  }
  refreshDashboard(origin="manual"){
    if(origin==="manual")this.sleepCache?.clear();
    if(this.refreshing){
      if(origin!=="manual")return this.refreshing;
      const ongoing=this.refreshing;
      const entry=this.command(["sync-join"]);
      return ongoing.then(async result=>{
        await this.command(["sync-finish",String(await entry),"ok"]);return result;
      },async err=>{
        await this.command(["sync-finish",String(await entry),"error"]);throw err;
      });
    }
    this.lastRefreshStarted=Date.now();
    this.refreshing=this.command([],origin).then(result=>{
      // The helper publishes with an atomic rename. Notify every window even if
      // the vault's file watcher is suspended or has not delivered that rename yet.
      if(this.autoRefreshEnabled)this.app.workspace.trigger("jery:calendar-snapshot");
      return result;
    }).finally(()=>{this.refreshing=null;});
    return this.refreshing;
  }
  async lessonCompletionReceipt(request,id){
    if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(request))throw Error("Invalid lesson ID.");
    for(const prefix of ["metadata","lesson"]){
      const file=path.join(this.calendarReceipts,prefix+"-"+request+".json");
      try{
        const saved=JSON.parse(await require("node:fs/promises").readFile(file,"utf8"));
        if(prefix==="lesson")return saved.message;
        if(saved.result?.id===id && Object.hasOwn(saved,"completedOccurrence"))
          return "This lesson completion was already synced.";
      }catch(error){if(error.code!=="ENOENT")throw error;}
    }
  }
  async finishLessonTask(task,request){
    const queue=this.calendarOutbox,extra=this.calendarBulkExtra;
    const id=queue.state.aliases[task.id]||task.id;
    const previous=await this.lessonCompletionReceipt(request,id);
    if(previous)return previous;
    const queued="Task completed in the calendar and queued for sync.";
    const model=await this.readModel();
    const {tasks}=this.calendarProjection.projectCalendar(model.week,model.tasks,queue.previewEntries(model.week.updated));
    const at=Math.floor(Date.parse(task.start)/1000);
    if(!Number.isFinite(at))throw Error("The lesson has no linked occurrence.");
    const intent=extra.completionIntent(queue,id,at);
    if(intent?.req.action.type==="complete")
      return intent.status==="conflict"?"Lesson saved. The calendar is waiting to verify the linked occurrence.":queued;
    const record=tasks[id];
    if(!record || record.deleted)return "Lesson saved. The linked task is no longer in the calendar.";
    const state=extra.completionState(record);
    // A resumed lesson always addresses the occurrence chosen at its start.
    // Older drafts only carried the ID, list, title and date.
    if(record.pid!==task.pid || state.at!==at ||
        (task.repeatFlag!==undefined && task.repeatFlag!==state.rule))
      return "Lesson saved. The linked occurrence changed in the calendar.";
    if(state.done)return "The linked task is already complete in the calendar.";
    if(state.reason)throw Error(state.reason);
    const req=extra.completionRequest(record,state,request);
    queue.enqueue("metadata",{...req,baseTask:record});
    return queued;
  }
  refreshPrayer(){
    if(!this.prayerRefresh){
      const script=localPath("prayerCheck","JERY/macos/mihrab/check.py");
      this.prayerRefresh=exec("/opt/homebrew/bin/python3",["-B",script,"--manual"],{timeout:90000})
        .then(({stdout})=>JSON.parse(stdout).confirmed)
        .catch(()=>{throw Error("Could not check prayer times.");})
        .finally(()=>{
          this.prayerRefresh=null;
          this.app.workspace.trigger("jery:prayer-checked");
          this.app.workspace.trigger("jery:sync-history");
        });
    }
    return this.prayerRefresh;
  }
  addBrandActions(brand){
    if(brand.querySelector(".dash-brand-actions"))return;
    const actions=brand.createDiv({cls:"dash-brand-actions"});
    const refresh=btn(actions,"",async()=>{
      refresh.setAttr("aria-busy","true");
      try{
        const [dashboard,prayer]=await Promise.allSettled([this.syncCalendar(),this.refreshPrayer()]);
        const status=dashboard.status==="fulfilled"?"Dashboard updated.":dashboard.reason.message;
        const note=prayer.status==="rejected"?prayer.reason.message:
          prayer.value?"":"Prayer times have not been confirmed yet.";
        new Notice([status,note].filter(Boolean).join(" "),note?5000:2500);
      }finally{refresh.removeAttribute("aria-busy");}
    },"dash-brand-action");
    refresh.removeClass("jd-button");
    setIcon(refresh,"refresh-cw");
    refresh.createSpan({cls:"dash-action-name",text:"Refresh dashboard"});

    const tick=actions.createEl("a",{cls:"dash-brand-action",href:"ticktick://"});
    setIcon(tick,"circle-check-big");
    tick.createSpan({cls:"dash-action-name",text:"Open TickTick"});
    tick.onclick=event=>{
      event.preventDefault();
      require("electron").shell.openExternal(tick.href).catch(()=>new Notice("Could not open TickTick."));
    };
  }
  selectDestination(root,model,key,value){
    const click=(selector,match)=>{
      const button=Array.from(root.querySelectorAll(selector)).find(match);
      if(!button)return false;
      button.click();
      return true;
    };
    const entry=Object.entries(model.sections).find(([,objects])=>objects.some(o=>o.key===value));
    const retakePath=key==="jeryRetake"?value:value==="college-c"?"Learning/C/retake.md":null;
    const retake=retakePath&&model.retakes?.find(r=>r.path===retakePath);
    if(!entry&&!retake)return false;
    const group=retake?"Колледж":entry[0];
    if(!click(".jd-tabs button",b=>b.dataset.group===group))return false;
    if(retake){
      if(!click(".jd-subtabs button",b=>b.dataset.collegeTab==="Пересдача"))return false;
      if(!click(".jd-subtabs button",b=>b.dataset.retakePath===retake.path))return false;
    }else if(group==="Английский"){
      return root.querySelector(".jd-english-layout")?.jdOpenEnglishMaterial?.(value)===true;
    }else if(group!==this.projectName){
      const obj=entry[1].find(o=>o.key===value);
      if(group==="Колледж"){
        const tab=obj.kind==="Сдача"?"События":"Пересдача";
        if(!click(".jd-subtabs button",b=>b.dataset.collegeTab===tab))return false;
        if(tab==="Пересдача")click(".jd-subtabs button",b=>b.dataset.retakePath==="Learning/C/retake.md");
      }
      const label=obj.step?"Step "+obj.step+" · "+obj.title:obj.title;
      // Older cached previews have the same controls but no data-study-key.
      if(!click(".jd-list button",b=>b.dataset.studyKey===value||
        (b.querySelector(".jd-task-title")?.textContent||b.firstElementChild?.textContent)===label))return false;
      const card=root.querySelector(".jd-layout>.jd-card");
      if(card?.dataset.studyKey!==value&&card?.querySelector("h3")?.textContent!==obj.title)return false;
    }
    const detail=root.querySelector(".jd-layout>.jd-card")||root.querySelector(".jd-card");
    if(detail)requestAnimationFrame(()=>this.revealCard(detail));
    return !!detail;
  }
  revealCard(el,{block="nearest",smooth=false}={}){
    if(!el.isConnected)return;
    const reduced=el.ownerDocument.defaultView.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({block,behavior:smooth&&!reduced?"smooth":"instant"});
    el.setAttribute("tabindex","-1");
    el.focus({preventScroll:true});
    const outline="2px solid var(--interactive-accent)";
    const frames=[{outline,outlineOffset:"-2px"},{outline,outlineOffset:"-2px",offset:0.72},
      {outline:reduced?outline:"2px solid transparent",outlineOffset:"-2px"}];
    return el.animate(frames,{duration:smooth?2600:1100});
  }
  renderTaskDescription(parent,source,cls){
    if(!source)return;
    const el=parent.createDiv({cls:"jd-markdown "+cls});
    el.appendChild(sanitizeHTMLToDom(this.descriptionMarkdown.render(source)));
    el.addEventListener("click",event=>{
      const link=event.target.closest("a[href]");
      if(link&&/^(https?:|mailto:)/i.test(link.getAttribute("href"))){
        event.preventDefault();
        event.stopPropagation();
        require("electron").shell.openExternal(link.href).catch(()=>new Notice("Could not open link."));
      }
    });
  }
  async readModel(){
    const adapter=this.app.vault.adapter,stat=await adapter.stat(MODEL);
    if(!stat)throw Error("No task snapshot.");
    const key=stat.mtime+"/"+stat.size;
    if(this.modelCache?.key!==key){
      const promise=adapter.read(MODEL).then(JSON.parse);
      this.modelCache={key,promise};promise.catch(()=>{if(this.modelCache?.promise===promise)this.modelCache=null;});
    }
    return this.modelCache.promise;
  }
  async openDestination(leaf,key,value,at="",newTab=false,rangeTask=null){
    if(key==="jeryTask"||key==="jeryClass"){
      const model=await this.readModel();
      const base=model.tasks?.[value];
      const task=rangeTask?{...rangeTask,card:base?.card||rangeTask.card,related:base?.related||rangeTask.related}:base;
      if(!task){new Notice("The task is missing from the latest snapshot.");return;}
      if(!newTab&&key==="jeryTask"){this.taskBrowser.openCard(this,leaf,task,at,model.week?.colors?.[task.pid]);return;}
      const specificOccurrence=at&&(key==="jeryTask"||task.occurrences?.[at]&&task.occurrences[at]!==task.schedule);
      if(!task.card||specificOccurrence){
        if(leaf.getViewState().pinned)leaf=this.app.workspace.getLeaf("tab");
        await leaf.setViewState({type:TASK_VIEW,active:true,state:{id:value,at,snapshot:rangeTask?task:undefined}});
        return;
      }
      key="jeryCard";value=task.card;
    }
    const file=this.app.vault.getAbstractFileByPath(SOURCE);
    if(!file){new Notice("Page missing from the vault.");return;}
    const model=await this.readModel();
    const workspace=this.app.workspace;
    if(!newTab){
      if(leaf.getViewState().pinned&&leaf.view.file?.path!==SOURCE)leaf=workspace.getLeaf("tab");
    }
    const request={};
    this.destinations.set(leaf,request);
    const withinPage=leaf.view.file?.path===SOURCE&&leaf.view.getMode?.()==="preview";
    if(!withinPage){
      await leaf.openFile(file,{state:{mode:"preview"}});
    }
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf,{focus:true});
    // A cached preview and the visible preview may coexist in the same leaf.
    // Give the visible render child time to mount before selecting its object.
    for(let attempt=0;attempt<80;attempt++){
      if(this.destinations.get(leaf)!==request)return;
      const root=Array.from(leaf.view.containerEl.querySelectorAll(".jd-desk")).find(el=>el.offsetWidth&&el.querySelector(".jd-tabs"));
      if(root&&this.routes.group(leaf,()=>this.selectDestination(root,model,key,value),withinPage))return;
      if(attempt===6)leaf.view.previewMode?.rerender(true);
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    new Notice("The study dashboard did not open in time. Try opening the card again.");
  }
  navigate(params,newTab=false){
    if(params.vault!==this.app.vault.getName())return;
    const key=["jeryCard","jeryClass","jeryRetake","jeryTask"].find(k=>params[k]);
    if(!key)return;
    const ws=this.app.workspace;
    let leaf=newTab?ws.getLeaf("tab"):ws.activeLeaf||ws.getLeaf(false);
    return this.openDestination(leaf,key,params[key],params.at||"",newTab)
      .catch(()=>new Notice("Could not open the card."));
  }
  async openCalendarWindow(source){
    if(this.openingCalendarWindow)return this.openingCalendarWindow;
    const workspace=this.app.workspace;
    const open=async()=>{
      const mainDoc=workspace.containerEl.ownerDocument;
      const existing=workspace.getLeavesOfType("markdown").find(leaf=>
        leaf.view.file?.path===CALENDAR_PAGE&&leaf.view.containerEl.ownerDocument!==mainDoc);
      if(existing){
        await workspace.revealLeaf(existing);
        existing.view.containerEl.ownerDocument.defaultView.focus();
        return;
      }
      const file=this.app.vault.getFileByPath(CALENDAR_PAGE);
      if(!file)throw Error("The calendar page is missing from this vault.");
      const leaf=workspace.getLeaf("window");
      try{
        const route=this.app.loadLocalStorage(CALENDAR_WINDOW)||source?.windowPosition();
        if(route){
          this.calendarWindowSeeds??=new WeakMap();
          this.calendarWindowSeeds.set(leaf,route);
        }
        await leaf.setViewState({type:"markdown",active:true,state:{file:file.path,mode:"preview",
          ...(route?{jeryDashboardRoute:route}:{})}});
        await workspace.revealLeaf(leaf);
      }catch(error){leaf.detach();throw error;}
    };
    this.openingCalendarWindow=open();
    try{await this.openingCalendarWindow;}finally{this.openingCalendarWindow=null;}
  }
  registerCalendarViews(){
    const views=this.calendarViews=new Set();
    this.registerMarkdownCodeBlockProcessor("jery-week",(_,el,ctx)=>{
      if(ctx.sourcePath===CALENDAR_PAGE)ctx.addChild(new WeekCalendar(el.createDiv(),this));
    });
    this.register(()=>{
      this.calendarViews=null;
      for(const calendar of views){
        try{calendar.rememberExpandedView();}finally{calendar.unload();}
      }
      views.clear();
    });
  }
  setupWindowChrome(){
    const workspace=this.app.workspace;
    const windows=new Map();
    let compact=true;
    function apply(win,nativeWindow){
      win.document.body.classList.toggle("jery-compact-window",compact);
      if(nativeWindow&&!nativeWindow.isDestroyed()){
        nativeWindow.setWindowButtonVisibility(!compact||!!win.document.body.querySelector(":scope > .wc-expanded"));
      }
    }
    this.refreshWindowChrome=win=>{
      if(!win.closed&&windows.has(win))apply(win,windows.get(win));
    };
    const attach=win=>{
      if(windows.has(win))return;
      const nativeWindow=process.platform==="darwin"?win.require?.("@electron/remote").getCurrentWindow():null;
      windows.set(win,nativeWindow);
      this.registerDomEvent(win,"focus",()=>this.refreshAutomatically());
      this.registerDomEvent(win,"online",()=>this.refreshAutomatically());
      this.registerDomEvent(win.document,"visibilitychange",()=>{
        if(!win.document.hidden)this.refreshAutomatically();
      });
      // Let the topmost field consume Escape before Obsidian's modal or calendar hotkeys.
      this.registerDomEvent(win,"keydown",event=>{
        if(event.key!=="Escape"||event.isComposing)return;
        const doc=win.document;
        if(doc.querySelector(":is(.wc-calendar,.cw-desk,.wc-editor,.wc-duration-form,.wc-bulk-menu,.wc-field-picker) select:open")){
          event.stopImmediatePropagation();
          return;
        }
        const field=doc.querySelector(".wc-field-picker:popover-open");
        if(field){
          event.preventDefault();event.stopImmediatePropagation();
          field.hidePopover();
          field.previousElementSibling?.focus({preventScroll:true});
        }
      },true);
      apply(win,nativeWindow);
    };
    attach(window);
    workspace.iterateAllLeaves(leaf=>attach(leaf.view.containerEl.ownerDocument.defaultView));
    this.registerEvent(workspace.on("window-open",(workspaceWindow,win)=>attach(win)));
    this.registerEvent(workspace.on("window-close",(workspaceWindow,win)=>windows.delete(win)));
    this.addCommand({
      id:"toggle-window-chrome",name:"Toggle top panels",
      hotkeys:[{modifiers:["Mod","Alt"],key:"U"}],
      callback:()=>{
        compact=!compact;
        for(const [win,nativeWindow] of windows)apply(win,nativeWindow);
      }
    });
    this.register(()=>{
      compact=false;
      for(const [win,nativeWindow] of windows)if(!win.closed)apply(win,nativeWindow);
      windows.clear();
    });
  }
  settleBlockFrames(){
    try{this.calendarBlocks.settleFrames(this.app,this.calendarOutbox);}
    catch{new Notice("Block saved in the calendar journal. Its local copy will be retried on restart.");}
  }
  onload(){
    this.setupWindowChrome();
    this.addCommand({id:"open-calendar-window",name:"Open calendar in new window",
      callback:()=>this.openCalendarWindow().catch(error=>new Notice(error.message))});
    const deskPath=path.join(this.app.vault.adapter.getBasePath(),this.manifest.dir,"calendar-desk.js");
    const loadModule=window.require||require;
    const calendarModule=name=>{
      const modulePath=path.join(path.dirname(deskPath),name);
      delete loadModule.cache[loadModule.resolve(modulePath)];
      return loadModule(modulePath);
    };
    const {attach}=calendarModule("calendar-field.js");
    this.calendarField=(input,label)=>attach(input,label,setIcon);
    const runtime=calendarModule("vault-settings.js");
    this.settings=runtime.settings;
    zone=runtime.timeZone;localPath=runtime.localPath;
    this.calendarReceipts=localPath("calendarReceipts","JERY/dashboard/.local/calendar");
    dateFormats.clear();
    calendarDate=new Intl.DateTimeFormat("sv-SE",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"});
    calendarModule("calendar-board-sync.js");
    calendarModule("calendar-details.js");
    const {CalendarTemplates}=calendarModule("calendar-templates.js");
    this.calendarTemplates=new CalendarTemplates(this.app.vault.adapter.getBasePath());
    const projection=calendarModule("calendar-projection.js");
    gridTime=projection.wallTime;gridStamp=projection.wallStamp;
    this.projectName=this.settings.projects?.name || "Project";
    STUDY_ICONS[this.projectName]="github";
    this.calendarBlocks=calendarModule("calendar-blocks.js");
    this.CalendarBlockEditor=this.calendarBlocks.editor({Modal,btn,Notice,projectName,weekTime,randomUUID,setIcon});
    const keyboard=calendarModule("keyboard.js").dashboardKeyboard(this,Modal);
    const taskBrowserModule=calendarModule("task-browser.js");
    this.calendarBulkExtra=calendarModule("calendar-bulk-extra.js");
    this.calendarDuplicate=calendarModule("calendar-duplicate.js");
    calendarModule("calendar-board-gestures.js");
    calendarModule("calendar-board-menu.js");
    calendarModule("calendar-board-sort.js");
    this.calendarArrange=calendarModule("calendar-arrange.js");
    this.calendarListTimeline=calendarModule("calendar-list-timeline.js");
    this.calendarPages={
      countdown:calendarModule("calendar-countdown.js"),
      focus:calendarModule("calendar-focus.js")
    };
    this.calendarBoard=calendarModule("calendar-board.js");
    this.calendarNavigation=calendarModule("calendar-navigation.js");
    this.calendarSearch=calendarModule("calendar-search.js");
    const {CalendarHistory}=calendarModule("calendar-history.js");
    this.calendarHistory=new CalendarHistory(this.app.vault.adapter.getBasePath());
    calendarModule("calendar-resize-overlap.js");
    this.calendarMoves=calendarModule("calendar-move.js");
    this.calendarRange=calendarModule("calendar-range.js");
    this.calendarLessonMenu=calendarModule("calendar-lesson-resume.js").addMenu;
    this.calendarToolbar=calendarModule("calendar-toolbar.js").render;
    this.calendarMarquee=calendarModule("calendar-marquee.js");
    this.calendarProjection=calendarModule("calendar-projection.js");
    this.calendarBulkDates=calendarModule("calendar-bulk-dates.js");
    this.calendarBulk=calendarModule("calendar-bulk.js");
    this.calendarBulkToolbar=calendarModule("calendar-bulk-toolbar.js");
    this.calendarSelection=calendarModule("calendar-selection.js");
    const popover=calendarModule("calendar-popover.js");
    this.calendarTaskPopover=popover.openCalendarTask;this.calendarTaskForm=popover.calendarTaskForm;
    calendarModule("calendar-recovery.js");
    const {CalendarOutbox}=calendarModule("calendar-outbox.js");
    const savedMode=this.app.loadLocalStorage(CALENDAR_SYNC_STORE);
    this.calendarSyncMode=Object.hasOwn(CALENDAR_SYNC_MODES,savedMode)?savedMode:"immediate";
    this.calendarOutbox=new CalendarOutbox(this,{
      sendImmediately:()=>this.calendarSyncMode==="immediate",
      onChange:kind=>this.notifyCalendarChange(kind),
      onSynced:()=>{
        if(this.calendarSyncMode!=="immediate" || this.syncingCalendar)return;
        // A single snapshot confirms all writes, including those from other windows.
        const next=(this.lastRefreshStarted||0)+REFRESH_INTERVAL_MS;
        this.scheduleAutoRefresh(Math.max(0,next-Date.now()));
      }
    });
    this.settleBlockFrames();
    this.calendarOutbox.start();
    const settleCalendar=async file=>{
      if(file&&file.path!==MODEL||!this.calendarOutbox.list().some(e=>e.status==="sent"))return;
      try{
        const model=await this.readModel();
        if(!this.calendarOutbox.enabled)return;
        const keys=this.calendarProjection.acknowledgedCalendarEntries(model.week,model.tasks,this.calendarOutbox.list(),{complete:true});
        if(keys.length)this.calendarOutbox.acknowledge(keys,model.tasks,model.updated);
        await this.calendarOutbox.reconcileSnapshot(model.tasks,model.updated,model.calendarPickers);
      }catch(error){console.warn("JERY postponed the calendar queue check.",error.message);}
    };
    for(const event of ["create","modify"])this.registerEvent(this.app.vault.on(event,settleCalendar));
    this.registerEvent(this.app.workspace.on("jery:calendar-snapshot",()=>settleCalendar()));
    settleCalendar();
    this.register(()=>{this.calendarOutbox.stop();this.pendingCalendarChange=null;});
    const routesPath=path.join(path.dirname(deskPath),"routes.js");
    delete loadModule.cache[loadModule.resolve(routesPath)];
    this.routes=loadModule(routesPath)(this,keyboard);
    const MarkdownIt=loadModule(path.join(path.dirname(deskPath),"vendor","markdown-it-15.0.3.cjs"));
    this.descriptionMarkdown=new MarkdownIt({html:false,breaks:true,linkify:true});
    // TickTick serializes a heading's collapsed state as an inline comment.
    this.descriptionMarkdown.inline.ruler.before("html_inline","ticktick_fold",state=>{
      if(!state.src.startsWith("<!--",state.pos))return false;
      const marker=/^<!--\s*\{\s*"folded"\s*:\s*(?:true|false)\s*\}\s*-->/.exec(state.src.slice(state.pos));
      if(!marker)return false;
      state.pos+=marker[0].length;
      return true;
    });
    delete loadModule.cache[loadModule.resolve(deskPath)];
    this.CalendarDesk=loadModule(deskPath)({btn,day,clock,stamp,weekTime,shiftDate,Notice,Modal,setIcon,taskRow,calorieTarget});
    const prayerPath=path.join(path.dirname(deskPath),"prayer-line.js");
    delete loadModule.cache[loadModule.resolve(prayerPath)];
    const prayerModule=loadModule(prayerPath);
    this.readPrayerSchedule=prayerModule.readSchedule;
    this.prayerLabels=prayerModule.labels;
    this.paintCalendarPrayers=prayerModule.paintCalendarPrayers;
    const PrayerLine=prayerModule({MarkdownRenderChild,day,workspace:this.app.workspace});
    class OverviewTaskList extends MarkdownRenderChild {
      onload(){
        const list=this.containerEl;
        const limit=Number(list.dataset.visibleRows)||3;
        const rows=Array.from(list.children).slice(0,limit);
        if(!rows.length)return;
        const sizeToRows=()=>{
          const height=rows[rows.length-1].getBoundingClientRect().bottom-rows[0].getBoundingClientRect().top;
          if(height>0)list.style.setProperty("--overview-visible-height",Math.ceil(height)+"px");
        };
        const observer=new ResizeObserver(sizeToRows);
        rows.forEach(row=>observer.observe(row));
        this.register(()=>observer.disconnect());
        sizeToRows();
      }
    }
    const plugin=this;
    class NotificationCenter extends MarkdownRenderChild {
      onload(){
        const root=this.containerEl;
        const bell=root.createEl("button",{cls:"dash-brand-action",attr:{type:"button"}});
        setIcon(bell,"bell");bell.createSpan({cls:"dash-action-name",text:"Notifications"});
        const panel=root.createEl("section",{cls:"dash-notifications",attr:{popover:"auto","aria-label":"Notifications"}});
        bell.popoverTargetElement=panel;
        panel.createEl("h3",{text:"Notifications"});
        const feed=panel.createDiv();
        let version=0,timer,limit=20;
        const draw=async()=>{
          const request=++version;
          const today=day(Date.now());
          const [college,prayer,events]=await Promise.all([latestCollegeCheck(),
            prayerModule.readSchedule(today),plugin.command(["sync-history","50"]).catch(()=>null)]);
          if(request!==version||!panel.matches(":popover-open"))return;
          feed.empty();
          const row=(icon,title,status,date,ok)=>{
            const item=feed.createDiv({cls:"dash-notice-row"});
            const mark=item.createSpan({cls:"dash-notice-symbol"});setIcon(mark,icon);
            const text=item.createDiv();text.createEl("strong",{text:title});
            text.createEl("small",{text:status,cls:ok?"":"dash-notice-warning"});
            if(Number.isFinite(new Date(date??NaN).getTime()))
              item.createEl("time",{text:when(date),attr:{datetime:new Date(date).toISOString()}});
          };
          const differences=college?.differences?.length||0;
          const status=college?.available?(differences?"TickTick conflicts · "+differences:"Matches TickTick"):
            college?.checked?"Could not verify":"No verification data yet";
          row("graduation-cap","College schedule",status,college?.checked,college?.available);
          const checked=Number.isFinite(prayer.attempt)?prayer.attempt*1000:null;
          const prayerStatus=prayer.times?"All five prayer times confirmed for today":
            prayer.date===today?"Could not confirm the schedule":"Today’s schedule is awaiting confirmation";
          row("moon","Prayers",prayerStatus,checked,!!prayer.times);
          feed.createEl("h4",{text:"Sync History"});
          if(!events){feed.createEl("p",{text:"Sync history unavailable."});return;}
          const origins={manual:"Manual",auto:"Automatic",action:"From app",calendar:"Calendar",external:"External run"};
          const icons={TickTick:"refresh-cw",College:"graduation-cap","Колледж":"graduation-cap",GitHub:"github","Намазы":"moon",Prayers:"moon"};
          const cutoff=Date.now()/1000-7*86400;
          const prayers=prayer.history.filter(e=>e.at>=cutoff).map(e=>({at:e.at,source:"Prayers",origin:e.origin||"auto",
            operation:"Schedule check",state:e.ok?"ok":"error",detail:e.ok?"Time confirmed":"Unconfirmed"}));
          const history=[...events,...prayers].sort((a,b)=>b.at-a.at).slice(0,50);
          for(const e of history.slice(0,limit)){
            const status=e.state==="running"?(Date.now()/1000-e.at>185?"Completion unconfirmed":"In progress"):e.detail;
            row(icons[e.source]||"refresh-cw",studyLabel(e.source)+" · "+e.operation,
              [origins[e.origin]||e.origin,status].join(" · "),e.at*1000,e.state==="ok");
          }
          if(!history.length)feed.createEl("small",{text:"No syncs yet."});
          if(history.length>limit)btn(feed,"Show more",()=>{limit=50;return draw();});

        };
        this.registerDomEvent(panel,"toggle",()=>{
          clearInterval(timer);
          if(panel.matches(":popover-open")){draw();timer=setInterval(draw,30000);}
          else version++;
        });
        this.registerEvent(plugin.app.workspace.on("jery:sync-history",()=>{
          if(panel.matches(":popover-open"))draw();
        }));
        const changed=f=>{if(f.path===MODEL&&panel.matches(":popover-open"))draw();};
        for(const event of ["create","modify"])this.registerEvent(plugin.app.vault.on(event,changed));
        this.register(()=>{clearInterval(timer);version++;});
      }
    }
    class SnapshotTime extends MarkdownRenderChild {
      onload(){
        const time=this.containerEl;
        let version=0;
        const update=async()=>{
          const request=++version;
          try{
            const {updated}=await plugin.readModel();
            if(request!==version||!Number.isFinite(Date.parse(updated)))return;
            time.dateTime=updated;
            time.textContent=when(updated);
          }catch{/* Keep the last confirmed timestamp if the snapshot cannot be read. */}
        };
        const changed=file=>{if(file.path===MODEL)update();};
        for(const event of ["create","modify"])this.registerEvent(plugin.app.vault.on(event,changed));
        this.register(()=>{version++;});
        update();
      }
    }
    this.registerMarkdownPostProcessor((el,ctx)=>{
      for(const brand of el.querySelectorAll(".dash-brand")){
        this.addBrandActions(brand);
        if(!brand.querySelector(".dash-notification-center"))
          ctx.addChild(new NotificationCenter(brand.createDiv({cls:"dash-notification-center"})));
        const ending=brand.querySelector(".dash-brand-ending");
        if(ending&&!ending.querySelector("time")){
          const time=ending.createEl("time",{cls:"dash-brand-time"});
          ctx.addChild(new SnapshotTime(time));
        }
      }
      for(const list of el.querySelectorAll(".ov-task-list"))ctx.addChild(new OverviewTaskList(list));
      for(const slot of el.querySelectorAll(".ov-area [data-study-icon]")){
        const icon=STUDY_ICONS[slot.dataset.studyIcon];
        if(icon)setIcon(slot,icon);
      }
      for(const bar of el.querySelectorAll(".ov-timeline[data-day]")){
        const card=bar.closest(".dash-card");
        if(card?.querySelector(".ov-prayers")&&!bar.hasAttribute("data-prayers-mounted")){
          bar.setAttribute("data-prayers-mounted","");ctx.addChild(new PrayerLine(card));
        }
      }
    });
    const englishPath=name=>path.join(path.dirname(deskPath),name+".js");
    const englishModule=name=>loadModule(englishPath(name));
    const modules=["lesson-layout","vocabulary","listening","listening-chat","reading-materials","reading-result","reading",
      "reading-desk","english-practice","english-result","other-english","grammar-homework","grammar-errors","speaking-writing"];
    for(const name of modules)delete loadModule.cache[loadModule.resolve(englishPath(name))];
    this.vocabulary=englishModule("vocabulary")({btn,day,Notice,setIcon});
    this.listening=englishModule("listening")({btn,day,Notice,requestUrl,setIcon});
    this.reading=englishModule("reading-desk")({btn,day,Notice,setIcon});
    const activities={...englishModule("speaking-writing"),...englishModule("grammar-errors")};
    for(const [kind,config] of Object.entries(activities)){
      this[kind]=englishModule("other-english")({kind,config,btn,day,Notice,setIcon,displayName:this.settings.profile?.displayName});
    }
    this.register(()=>this.vocabulary.stopSpeech());
    const archivePath=path.join(path.dirname(deskPath),"reference.js");
    delete loadModule.cache[loadModule.resolve(archivePath)];
    const Archive=loadModule(archivePath)({MarkdownRenderChild,Modal,setIcon,getIconIds,Notice});
    this.registerMarkdownCodeBlockProcessor("jery-reference",(_,el,ctx)=>{
      if(ctx.sourcePath==="JERY/dashboard/views/reference.md")ctx.addChild(new Archive(el.createDiv(),this.app,this.routes));
    });
    const goalsPath=path.join(path.dirname(deskPath),"goals.js");
    delete loadModule.cache[loadModule.resolve(goalsPath)];
    const Goals=loadModule(goalsPath)({MarkdownRenderChild,MarkdownRenderer,Modal,btn,day,setIcon,calorieTarget});
    this.registerMarkdownCodeBlockProcessor("jery-goals",(_,el,ctx)=>{
      if(ctx.sourcePath==="JERY/dashboard/views/goals.md")ctx.addChild(new Goals(el,this));
    });
    this.taskBrowser=taskBrowserModule({MarkdownRenderChild,Modal,btn,day,setIcon,taskSchedule,projectName,projectOrder:this.settings.plugin?.listOrder,routineId:this.settings.ticktick?.lists?.routine});
    this.registerMarkdownCodeBlockProcessor("jery-tasks",(_,el,ctx)=>{
      if(ctx.sourcePath==="JERY/dashboard/views/tasks.md")ctx.addChild(new this.taskBrowser.Browser(el,this));
    });
    this.registerView(TASK_VIEW,leaf=>new TaskView(leaf,this));
    this.destinations=new WeakMap();
    this.registerObsidianProtocolHandler("jery-dashboard",params=>this.navigate(params));
    this.registerDomEvent(window,"click",event=>{
      const anchor=event.target.closest?.("a[href]");
      if(!anchor)return;
      const url=new URL(anchor.href);
      if(url.protocol!=="obsidian:"||!["jery-dashboard","open"].includes(url.hostname))return;
      const params=Object.fromEntries(url.searchParams);
      if(params.vault!==this.app.vault.getName()||!(params.jeryTask||params.jeryCard||params.jeryClass||params.jeryRetake))return;
      event.preventDefault();event.stopImmediatePropagation();
      this.navigate(params,event.metaKey||event.ctrlKey);
    },true);
    const pages=[
      ["Dashboard","dashboard.md","layout-dashboard"],
      ["Study & Projects",SOURCE,"book-open"],
      ["Calendar",CALENDAR_PAGE,"calendar-days"],
      ["Tasks","JERY/dashboard/views/tasks.md","list-checks"],
      ["Goals","JERY/dashboard/views/goals.md","target"],
      ["References","JERY/dashboard/views/reference.md","library"]
    ];
    this.registerMarkdownCodeBlockProcessor("jery-navigation",(_,el,ctx)=>{
      const nav=el.createEl("nav",{cls:"dash-page-nav",attr:{"aria-label":"Vault sections",lang:"en"}});
      for(const [label,file,icon] of pages){
        const dest=file.slice(0,-3);
        const tab=file===ctx.sourcePath?nav.createSpan({attr:{"aria-current":"page"}}):
          nav.createEl("a",{cls:"internal-link",href:dest,attr:{"data-href":dest}});
        if(file!==ctx.sourcePath)tab.addEventListener("click",event=>{
          const source=this.app.workspace.activeLeaf;
          if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||!source?.getViewState().pinned)return;
          const target=this.app.vault.getAbstractFileByPath(file);
          if(!target)return;
          event.preventDefault();event.stopPropagation();
          const origin=source.getHistoryState(),next=this.app.workspace.getLeaf("tab");
          next.openFile(target,{active:true,state:{mode:"preview"}}).then(()=>{
            if(next.view.file===target&&!next.history.backHistory.length)next.history.pushState(origin);
          }).catch(()=>new Notice("Could not open the page."));
        });
        setIcon(tab.createSpan({attr:{"aria-hidden":"true"}}),icon);
        tab.createSpan({text:label});
      }
    });
    this.registerCalendarViews();
    this.registerMarkdownCodeBlockProcessor("jery-study",(_,el,ctx)=>{
      if(ctx.sourcePath===SOURCE)ctx.addChild(new Desk(el.createDiv({cls:"jd-desk"}),this));
    });
    this.autoRefreshEnabled=true;
    this.register(()=>{this.autoRefreshEnabled=false;window.clearTimeout(this.refreshTimer);});
    this.app.workspace.onLayoutReady(()=>{
      const saved=this.app.vault.getAbstractFileByPath(MODEL)?.stat.mtime||0;
      this.lastRefreshStarted=Math.max(this.lastRefreshStarted||0,Math.min(saved,Date.now()));
      const interval=this.calendarSyncInterval();
      this.scheduleAutoRefresh(Math.min(interval,Math.max(0,this.lastRefreshStarted+interval-Date.now())));
    });
  }
};
