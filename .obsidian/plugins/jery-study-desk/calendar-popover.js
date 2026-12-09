const {randomUUID} = require("crypto");
const {completedEditHistory,initialDetails,writeDetails,renderDetails,repeatBasis}=require("./calendar-details");
const {applyTemplate,templatePanel}=require("./calendar-templates");
const {navigationKey} = require("./keyboard.js");

const PRIORITIES = [[0,"No priority"],[1,"Low"],[3,"Medium"],[5,"High"]];
const REPEATS = [["","Does not repeat"],["RRULE:FREQ=DAILY","Daily"],["RRULE:FREQ=WEEKLY","Weekly"],["RRULE:FREQ=MONTHLY","Monthly"],["RRULE:FREQ=YEARLY","Yearly"],["RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR","Every weekday"]];
const {timeZone}=require("./vault-settings");
const {isNote}=require("./calendar-bulk-extra");
const {wallStamp}=require("./calendar-projection");
const ALERTS = [["","No reminder"],["TRIGGER:PT0S","At the start"],["TRIGGER:-PT5M","5 minutes before"],["TRIGGER:-PT10M","10 minutes before"],["TRIGGER:-PT15M","15 minutes before"],["TRIGGER:-PT30M","30 minutes before"],["TRIGGER:-PT1H","1 hour before"],["TRIGGER:-P1D","1 day before"]];
const UNCHANGED = "__original__";
const CUSTOM = "__custom__";
const WEEKDAYS = ["MO","TU","WE","TH","FR","SA","SU"];
function customRule(state){
  const n=Number(state.repeatEvery??1);
  if(!Number.isSafeInteger(n)||n<1||n>999)throw Error("Choose a repeat interval from 1 to 999.");
  const unit=state.repeatUnit||"WEEKLY",days=WEEKDAYS.filter(day=>state.repeatDays?.includes(day));
  return "RRULE:FREQ="+unit+(n!==1?";INTERVAL="+n:"")+(unit==="WEEKLY"&&days.length?";BYDAY="+days.join(","):"");
}
function customReminder(state){
  const n=Number(state.reminderEvery??15);
  if(!Number.isSafeInteger(n)||n<1||n>999)throw Error("Choose a reminder offset from 1 to 999.");
  const unit=state.reminderUnit||"M";
  return "TRIGGER:-P"+(["H","M"].includes(unit)?"T":"")+n+unit;
}
function editableRecurrence(raw){
  const parsed=/^RRULE:FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(?:;INTERVAL=([1-9]\d{0,2}))?(?:;BYDAY=((?:MO|TU|WE|TH|FR|SA|SU)(?:,(?:MO|TU|WE|TH|FR|SA|SU))*))?$/.exec(raw||"");
  if(!parsed || parsed[3] && parsed[1]!=="WEEKLY")return;
  return {repeatUnit:parsed[1],repeatEvery:parsed[2]||1,repeatDays:parsed[3]?.split(",")||[]};
}
function editableReminder(list){
  if(list?.length!==1)return;
  const parsed=/^TRIGGER:-P(T?)([1-9]\d{0,2})([MHDW])$/.exec(list[0]);
  if(!parsed||Boolean(parsed[1])!==["M","H"].includes(parsed[3]))return;
  return {reminderEvery:parsed[2],reminderUnit:parsed[3]};
}
const dateFormat = new Intl.DateTimeFormat("en-GB",{weekday:"short",day:"numeric",month:"short",timeZone:"UTC"});

// Older week snapshots omit reminders. Keep missing fields out of the replay
// baseline so editing a title offline preserves the server's opaque settings.
function calendarTaskForm(record,tasks={}){
  if(!record)return null;
  const base={};
  for(const key of ["pid","title","priority","allDay","reminders"]){
    if(record[key]!==undefined)base[key]=record[key];
  }
  base.timeZone=record.timeZone||record.recurrence?.timeZone||record.ticktickSnapshot?.timeZone||timeZone;
  if(record.editBody!==undefined||record.body!==undefined)base.body=record.editBody??record.body;
  if("start" in record||"end" in record){
    base.start=record.start||record.end||null;
    base.end=record.end||record.start||null;
    base.allDay=!!record.allDay;
    base.repeatFlag=record.repeatFlag??record.recurrence?.repeatFlag??"";
  }
  const children=record.children??Object.values(tasks).filter(task=>task.parent===record.id).length;
  const history=completedEditHistory(record);
  return {...base,base,series:!!base.repeatFlag,version:record.version,children,...(history?{history}:{})};
}

// A resumed draft still belongs to the revision that was open when editing began.
function draftSource(record){
  if(!record||record.deleted)return null;
  return JSON.stringify([record.version,record.status,record.kind,!!record.seriesEditPending,
    calendarTaskForm(record).base,initialDetails(record),repeatBasis(record)]);
}

function sameEditableTask(before,current){
  if(!before || !current || before.id!==current.id || before.status!==current.status ||
     before.deleted || current.deleted || before.historyOnly || current.historyOnly ||
     before.seriesEditPending || current.seriesEditPending)return false;
  const kind=row=>row.kind||row.ticktickSnapshot?.kind||"TEXT";
  if(kind(before)!==kind(current) || before.repeatFlag || current.repeatFlag ||
     before.recurrence?.repeatFlag || current.recurrence?.repeatFlag)return false;
  if(before.status!==2)return before.status===0;
  const stamp=before.ticktickSnapshot?.completedTime;
  return stamp!=null && stamp===current.ticktickSnapshot?.completedTime;
}

function openCalendarTask(calendar, {anchor,date,start,end,entry,record,kind,pid,columnId,undated=false,resumeDraft=false,editOnOpen=false,dock,editDraft,latestRecord,onCommitted,completionOptions,returnFocus,onClose}, deps) {
  const {setIcon,projectName,weekTime,day,clock,shiftDate,Notice,openEditor} = deps;
  const doc=calendar.panel.ownerDocument,win=doc.defaultView,events=new win.AbortController();
  const prior=doc.activeElement;
  // Menus are positioned in the owning window, including those opened by the docked card.
  const host=doc.fullscreenElement&&doc.fullscreenElement!==doc.documentElement?doc.fullscreenElement:doc.body;
  const card=(dock||host).createEl("section",{cls:dock?"wc-task-popover wcp-docked":"wc-task-popover",
    attr:{role:dock?"region":"dialog","aria-label":record?"Calendar task":"New task",tabindex:"-1"}});
  const options={signal:events.signal};
  const request=editDraft?.request||randomUUID();
  const initialRect=anchor?.getBoundingClientRect?.()||anchor;
  const lists={...calendar.week.projects,...calendar.localModel?.week?.projects};
  let snapshot=editDraft?.snapshot|| (record?structuredClone(record):null);
  let source=draftSource(snapshot);
  let pending=!!snapshot?.seriesEditPending;
  if(snapshot&&!lists[snapshot.pid])lists[snapshot.pid]=snapshot.project||"Inbox";
  let note=snapshot?isNote(snapshot):kind==="NOTE";
  date ||= calendar.desk?.date || day(Date.now());
  const selectedPid=snapshot?.pid||(Object.hasOwn(lists,pid)?pid:null)||Object.keys(lists).find(pid=>projectName(lists[pid])==="Personal")||Object.keys(lists)[0]||"";
  const begin=start??entry?.start??540,finish=end??entry?.end??(begin+30);
  let state=initialState(), original=null, closed=false, saving=false, editor=!record, scheduleOpen=false, frame=0;
  Object.assign(state,initialDetails(snapshot));
  if(!snapshot&&columnId)state.columnId=columnId;
  let templatesOpen=false,holdingGrid=false;
  state.undated=snapshot?!snapshot.start&&!snapshot.end:undated;
  const draft=!record && resumeDraft && calendar.creationDraft;
  if(draft){state={...state,...draft.state};note=draft.note;calendar.creationDraft=null;}
  let sourceWarning="",submitButton,lastField,submission;
  function updateSubmit(){
    if(submitButton)submitButton.disabled=!!sourceWarning||!state.pid||!state.title.trim()||saving||
      !note&&state.checklist.some(item=>!item.title.trim());
  }
  card.addEventListener("focusin",event=>{
    if(event.target.matches("input,textarea"))lastField=event.target;
  },options);
  function fieldPosition(){
    if(!lastField||!card.contains(lastField))return null;
    return {label:lastField.getAttribute("aria-label"),start:lastField.selectionStart,end:lastField.selectionEnd,
      query:lastField.type==="search"?lastField.value:undefined};
  }
  function focusField(position){
    const field=Array.from(card.querySelectorAll("input,textarea")).find(el=>el.getAttribute("aria-label")===position?.label)||title;
    if(!field)return;
    if(position?.query!==undefined&&field.type==="search"){
      field.value=position.query;field.dispatchEvent(new win.Event("input"));
    }
    field.focus({preventScroll:true});
    if(position?.start!=null&&field.selectionStart!=null)field.setSelectionRange(position.start,position.end);
  }
  function refreshSource(current){
    if(!editor||!source)return;
    const message=!current||current.deleted?"This task is no longer available. You can still copy your draft.":
      draftSource(current)!==source && !sameEditableTask(snapshot,current)?"The task status, type or recurrence changed. Reopen it to edit the current task.":"";
    if(message!==sourceWarning){
      sourceWarning=message;
      if(rowStatus)rowStatus.setText(message);
      updateSubmit();
    }
  }
  let rowStatus, headingDate, datePanel, title, month, picker, completion;
  function initialState() {
    const baseline=Date.parse(snapshot?.start||snapshot?.end),ending=Date.parse(snapshot?.end||snapshot?.start);
    const at=entry?.at?Number(entry.at)*1000:baseline;
    if(snapshot&&Number.isFinite(at)&&Number.isFinite(baseline)&&Number.isFinite(ending)&&ending>=baseline){
      const until=at+(entry?.occurrenceMinutes!=null?entry.occurrenceMinutes*60000:ending-baseline);
      return {pid:selectedPid,title:snapshot.title,body:snapshot.editBody??snapshot.body??"",priority:snapshot.priority||0,
        from:day(at),to:day(until),fromTime:clock(at),toTime:clock(until),allDay:entry?.allDay??!!snapshot.allDay,
        interval:until>at,repeat:"",alert:""};
    }
    return {pid:selectedPid,title:snapshot?.title||"",body:snapshot?.editBody??snapshot?.body??"",priority:snapshot?.priority||0,
      from:date,to:shiftDate(date,Math.floor(finish/1440)),fromTime:weekTime(begin%1440),toTime:weekTime(finish%1440),
      allDay:entry?.allDay??(start==null&&!undated),interval:finish>begin,repeat:"",alert:""};
  }
  function button(parent,label,icon,handler,cls="",iconOnly=false) {
    const b=parent.createEl("button",{cls:"wcp-button "+cls,attr:{type:"button","aria-label":label}});
    if(icon){const glyph=b.createSpan({cls:"wcp-glyph",attr:{"aria-hidden":"true"}});setIcon(glyph,icon);}
    if(!iconOnly)b.createSpan({text:label});
    else b.title=label;
    b.onclick=handler;
    return b;
  }
  function position() {
    if(closed)return;
    if(dock){picker?.position();return;}
    const {width,height}=card.getBoundingClientRect(),vw=doc.documentElement.clientWidth,vh=win.innerHeight;
    const rect=anchor?.isConnected?anchor.getBoundingClientRect():initialRect;
    let left=(vw-width)/2,top=(vh-height)/2;
    if(rect){
      const right=(rect.right??rect.left)+8,before=rect.left-width-8;
      left=right+width<=vw-8?right:before>=8?before:rect.left;
      top=rect.top;
      if(record&&right+width>vw-8&&before<8){
        const below=(rect.bottom??rect.top)+6,above=rect.top-height-6;
        top=below+height<=vh-8||above<8&&vh-below>=rect.top?below:above;
      }
    }
    card.style.left=Math.max(8,Math.min(left,vw-width-8))+"px";
    card.style.top=Math.max(8,Math.min(top,vh-height-8))+"px";
    picker?.position();
  }
  function reposition(){
    if(!frame)frame=win.requestAnimationFrame(()=>{frame=0;position();});
  }
  const observer=new win.ResizeObserver(reposition);observer.observe(card);
  function close(restore=true,saved=false){
    if(closed)return;
    closed=true;closePicker(false);events.abort();observer.disconnect();win.cancelAnimationFrame(frame);card.remove();
    if(restore&&(!doc.activeElement||doc.activeElement===doc.body)){
      const target=returnFocus?.()||prior;
      if(target?.isConnected)target.focus?.({preventScroll:true});
    }
    onClose?.(saved);
    if(holdingGrid)queueMicrotask(()=>calendar.releaseGrid());
  }
  doc.addEventListener("pointerdown",e=>{
    if(picker?.menu.contains(e.target)||picker?.trigger.contains(e.target))return;
    closePicker(false);
    if(!dock&&!saving&&!card.contains(e.target)&&!(record&&anchor?.contains?.(e.target))){
      if(!snapshot && (state.title.trim()||state.body.trim()||state.tags.length||state.checklist.length||state.columnId))calendar.creationDraft={note,state:{...state}};
      close(false);
    }
  },{...options,capture:true});
  win.addEventListener("keydown",e=>{
    if(dock&&!card.contains(e.target)||e.target?.closest?.(".wc-board-card-menu"))return;
    if(e.key==="Enter" && (e.metaKey||e.ctrlKey) && !e.shiftKey && !e.altKey &&
        !e.isComposing && e.keyCode!==229 && e.target?.matches?.(".wcp-body-input") && card.contains(e.target)){
      e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)save();return;
    }
    if(e.key!=="Escape"||e.isComposing||calendar.scopeDialog||card.querySelector(".wc-field-picker:popover-open"))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(saving)return;
    if(picker){closePicker();return;}
    if(templatesOpen){templatesOpen=false;render();card.querySelector('[aria-label="Templates"]')?.focus();return;}
    if(state.detailPanel && card.querySelector(".wcp-details")){state.detailPanel="";render();title?.focus();return;}
    if(scheduleOpen){scheduleOpen=false;renderSchedule();headingDate.focus();}else close();
  },{...options,capture:true});
  win.addEventListener("resize",reposition,options);
  doc.addEventListener("scroll",e=>{if(picker?.menu.contains(e.target))return;if(picker||!card.contains(e.target))reposition();},{...options,capture:true,passive:true});
  win.visualViewport?.addEventListener("resize",reposition,options);
  win.visualViewport?.addEventListener("scroll",reposition,options);
  function stampDate(d){return dateFormat.format(new Date(d+"T12:00:00Z"));}
  function intervalLabel(){
    if(state.undated)return "No date";
    const from=stampDate(state.from),to=state.interval&&state.to!==state.from?" — "+stampDate(state.to):"";
    if(state.allDay)return from+to+" · All day";
    return from+" · "+state.fromTime+(state.interval?(to||"")+" – "+state.toTime:"");
  }
  function refreshDateLabel(){
    if(note&&snapshot)return;
    const label=intervalLabel();headingDate.lastElementChild.setText(label);
    headingDate.setAttr("aria-label",label);headingDate.setAttr("aria-expanded",String(scheduleOpen));
  }
  function projectColor(){
    const color=calendar.week.colors?.[state.pid];
    card.style.setProperty("--wcp-project",color&&win.CSS.supports("color",color)?color:"var(--text-muted)");
  }
  function closePicker(restore=true){
    if(!picker)return;
    const {menu,trigger}=picker;picker=null;menu.remove();
    trigger.setAttr("aria-expanded","false");trigger.removeAttribute("aria-controls");trigger.removeAttribute("aria-activedescendant");
    if(restore&&trigger.isConnected)trigger.focus({preventScroll:true});
  }
  function selectOptions(parent,label,choices,value,change,kind){
    const trigger=parent.createEl("button",{cls:"wcp-button wcp-picker-trigger",attr:{type:"button",role:"combobox",
      "aria-label":label,"aria-haspopup":"listbox","aria-expanded":"false","data-picker":kind}});
    const values=choices.map(([id,text])=>({id:String(id),text}));
    let selected=String(value);
    const currentLabel=trigger.createSpan({cls:"wcp-picker-value"});
    setIcon(trigger.createSpan({cls:"wcp-glyph",attr:{"aria-hidden":"true"}}),kind==="priority"?"flag":"chevron-down");
    function reflect(){
      const current=values.find(o=>o.id===selected)?.text||"";
      currentLabel.setText(current);trigger.title=label+" · "+current;
      trigger.setAttr("aria-label",label+" · "+current);trigger.dataset.value=selected;
    }
    function open(){
      closePicker(false);
      const uid="wcp-list-"+randomUUID();
      const menu=host.createDiv({cls:"wcp-picker-menu",attr:{role:"listbox","aria-label":label,id:uid,"data-picker":kind}});
      trigger.setAttr("aria-expanded","true");trigger.setAttr("aria-controls",uid);
      trigger.focus({preventScroll:true});
      let active=Math.max(0,values.findIndex(o=>o.id===selected)),prefix="",typedAt=0;
      const nodes=values.map((o,i)=>{
        const row=menu.createDiv({cls:"wcp-picker-option",attr:{role:"option",id:uid+"-"+i,"data-value":o.id,"aria-selected":String(o.id===selected)}});
        if(kind==="project"||kind==="priority"){
          const dot=row.createSpan({cls:"wcp-option-dot",attr:{"aria-hidden":"true"}});
          if(kind==="priority")dot.dataset.priority=o.id;
          else if(win.CSS.supports("color",calendar.week.colors?.[o.id]||""))dot.style.backgroundColor=calendar.week.colors[o.id];
        }
        row.createSpan({cls:"wcp-option-label",text:o.text});
        if(o.id===selected)setIcon(row.createSpan({cls:"wcp-option-check",attr:{"aria-hidden":"true"}}),"check");
        row.onpointermove=e=>{if(e.pointerType==="mouse"&&i!==active)activate(i,false);};
        row.onmousedown=e=>e.preventDefault();
        row.onclick=()=>choose(i);
        return row;
      });
      function activate(index,scroll=true){
        if(!nodes.length)return;
        nodes[active]?.classList.remove("is-active");active=(index+nodes.length)%nodes.length;
        const row=nodes[active];row.classList.add("is-active");trigger.setAttr("aria-activedescendant",row.id);
        if(scroll){
          const y=row.offsetTop,h=row.offsetHeight;
          if(y<menu.scrollTop)menu.scrollTop=y;
          if(y+h>menu.scrollTop+menu.clientHeight)menu.scrollTop=y+h-menu.clientHeight;
        }
      }
      function choose(index){
        if(!values[index])return;
        selected=values[index].id;change(selected);reflect();closePicker();
      }
      function positionList(){
        if(!trigger.isConnected){closePicker(false);return;}
        const view=win.visualViewport,left=view?.offsetLeft||0,top=view?.offsetTop||0,
          width=view?.width||doc.documentElement.clientWidth,height=view?.height||win.innerHeight;
        const bounds=trigger.getBoundingClientRect(),margin=8,gap=4;
        const below=Math.max(0,top+height-bounds.bottom-margin-gap),above=Math.max(0,bounds.top-top-margin-gap);
        const up=menu.scrollHeight>below&&above>below;
        menu.style.maxHeight=Math.min(320,Math.max(0,up?above:below))+"px";
        menu.style.minWidth=Math.min(Math.max(bounds.width,155),width-2*margin)+"px";
        menu.style.maxWidth=Math.max(0,width-2*margin)+"px";
        const size=menu.getBoundingClientRect();
        menu.style.left=Math.max(left+margin,Math.min(bounds.left,left+width-margin-size.width))+"px";
        menu.style.top=(up?bounds.top-gap-size.height:bounds.bottom+gap)+"px";
      }
      function key(e){
        if(e.key==="Tab"){closePicker(false);return;}
        const navKey=navigationKey(e);
        if(["ArrowDown","ArrowUp","j","k"].includes(navKey))activate(active+((navKey==="ArrowDown"||navKey==="j")?1:-1));
        else if(e.key==="Home"||e.key==="End")activate(e.key==="Home"?0:values.length-1);
        else if(e.key==="Enter"||e.key===" "){choose(active);}
        else if(e.key.length===1){
          const normalize=s=>s.toLocaleLowerCase("ru-RU").replaceAll("ё","е");
          const now=Date.now(),letter=normalize(e.key);
          prefix=now-typedAt>750||prefix===letter?letter:prefix+letter;typedAt=now;
          const offset=prefix.length===1?1:0;
          for(let k=0;k<values.length;k++){
            const i=(active+offset+k)%values.length;
            if(normalize(values[i].text).startsWith(prefix)){activate(i);break;}
          }
        }else return;
        e.preventDefault();e.stopPropagation();
      }
      picker={menu,trigger,position:positionList,key};positionList();activate(active);
    }
    trigger.onclick=()=>{if(picker?.trigger===trigger)closePicker();else open();};
    trigger.onkeydown=e=>{
      if(e.isComposing||e.altKey||e.ctrlKey||e.metaKey)return;
      if(picker?.trigger===trigger){picker.key(e);return;}
      if(["h","j","k","l","g","G","i","/","?"].includes(navigationKey(e)))return;
      if(e.key==="ArrowUp"||e.key==="ArrowDown"){e.preventDefault();open();return;}
      if(e.key.length===1&&e.key!==" "){open();picker.key(e);}
    };
    trigger.onblur=()=>{if(picker?.trigger===trigger)closePicker(false);};
    trigger.disabled=!values.length;reflect();return trigger;
  }
  function edit(withDates=false){
    if(saving)return;
    // The checkbox can complete a task while its read-only card stays open.
    const current=latestRecord?latestRecord():calendar.tasks?.[snapshot?.id];
    if(!editor && current?.id===snapshot.id && !current.deleted){
      snapshot=structuredClone(current);
      source=draftSource(snapshot);
      Object.assign(state,initialDetails(snapshot),{pid:snapshot.pid,title:snapshot.title,priority:snapshot.priority||0,
        undated:!snapshot.start&&!snapshot.end});
    }
    original=calendar.occurrenceForm(snapshot,entry);
    const details={...initialDetails(snapshot),repeatFrom:repeatBasis(snapshot)};
    original={...original,...details,base:{...original.base,...details}};
    const from=original.start||original.end,to=original.end||from;
    Object.assign(state,{repeatFrom:details.repeatFrom,body:original.body||"",from:from?day(from):date,to:to?day(to):date,
      fromTime:from?clock(from):"09:00",toTime:to?clock(to):"09:30",allDay:!!original.allDay,
      interval:!!(from&&to&&Date.parse(to)>Date.parse(from)),repeat:repeatChoice(original.repeatFlag),
      alert:alertChoice(original.reminders),...editableRecurrence(original.repeatFlag),...editableReminder(original.reminders)});
    if(dock&&!holdingGrid){calendar.holdGrid();holdingGrid=true;}
    calendarMode=state.interval?"interval":"date";editor=true;scheduleOpen=withDates;
    if(withDates)state.undated=false;
    render();
    if(!withDates)title.focus({preventScroll:true});
  }
  function repeatChoice(raw){
    if(!raw)return "";
    const simple=REPEATS.find(([flag])=>flag&&flag===raw.toUpperCase());
    return simple?simple[0]:editableRecurrence(raw)?CUSTOM:UNCHANGED;
  }
  function alertChoice(raw){
    if(!Array.isArray(raw))return UNCHANGED;
    if(!raw.length)return "";
    return raw.length===1&&ALERTS.some(([v])=>v===raw[0])?raw[0]:editableReminder(raw)?CUSTOM:UNCHANGED;
  }
  function input(parent,caption,type,key,callback){
    const l=parent.createEl("label",{cls:"wcp-field"});
    l.createSpan({text:caption});
    const f=l.createEl("input",{attr:{type,required:"","aria-label":caption}});
    calendar.plugin.calendarField(f,caption);
    f.value=state[key];f.onchange=()=>{if(!f.value){f.value=state[key];return;}if(callback)callback(f.value);else state[key]=f.value;refreshDateLabel();};
    return f;
  }
  function moveDate(next){
    const diff=Math.round((Date.parse(next+"T12:00Z")-Date.parse(state.from+"T12:00Z"))/86400000);
    state.to=shiftDate(state.to,diff);state.from=next;month=next.slice(0,7);
    renderSchedule();
  }
  function monthPicker(parent){
    month ||= state.from.slice(0,7);
    const first=month+"-01",current=new Date(first+"T12:00:00Z");
    const strip=parent.createDiv({cls:"wcp-month-strip"});
    strip.createEl("strong",{text:new Intl.DateTimeFormat("en-GB",{month:"long",year:"numeric",timeZone:"UTC"}).format(current)});
    for(const [delta,text,icon] of [[-1,"Previous month","chevron-left"],[1,"Next month","chevron-right"]]){
      button(strip,text,icon,()=>{
        const next=new Date(current);next.setUTCMonth(next.getUTCMonth()+delta);
        month=next.toISOString().slice(0,7);renderSchedule();
        datePanel.querySelector('[aria-label="'+text+'"]')?.focus({preventScroll:true});
      },"wcp-icon",true);
    }
    const grid=parent.createDiv({cls:"wcp-month-grid",attr:{role:"group","aria-label":"Select date"}});
    for(const weekday of ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"])grid.createEl("small",{text:weekday,attr:{"aria-hidden":"true"}});
    const offset=(current.getUTCDay()+6)%7;
    for(let i=0;i<offset;i++)grid.createSpan({attr:{"aria-hidden":"true"}});
    const last=new Date(current);last.setUTCMonth(last.getUTCMonth()+1,0);
    for(let n=1;n<=last.getUTCDate();n++){
      const iso=month+"-"+String(n).padStart(2,"0");
      const b=button(grid,String(n),null,()=>{moveDate(iso);datePanel.querySelector('[aria-pressed=true].wcp-day')?.focus({preventScroll:true});},"wcp-day");
      b.setAttr("aria-label",stampDate(iso));b.setAttr("aria-pressed",String(state.from===iso));
    }
  }
  let calendarMode=state.interval&&!state.allDay?"interval":"date";
  function renderSchedule(){
    if(picker&&datePanel.contains(picker.trigger))closePicker(false);
    datePanel.empty();datePanel.hidden=!scheduleOpen;refreshDateLabel();
    if(!scheduleOpen)return;
    const tabs=datePanel.createDiv({cls:"wcp-modes",attr:{role:"group","aria-label":"Time format"}});
    const choices=[["date","Date"],["interval","Time range"]];
    if(!snapshot || !snapshot.start && !snapshot.end)choices.unshift(["none","No date"]);
    for(const [key,label] of choices){
      const b=button(tabs,label,null,()=>{
        state.undated=key==="none";calendarMode=key;state.interval=key==="interval";
        renderSchedule();datePanel.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
      });
      b.setAttr("aria-pressed",String(key===(state.undated?"none":calendarMode)));
    }
    if(state.undated)return;
    if(calendarMode==="date")monthPicker(datePanel);
    const grid=datePanel.createDiv({cls:"wcp-times"});
    input(grid,calendarMode==="interval"?"Start date":"Date","date","from",moveDate);
    if(!state.allDay)input(grid,"Start time","time","fromTime");
    if(calendarMode==="interval"){
      input(grid,"End date","date","to");
      if(!state.allDay)input(grid,"End time","time","toTime");
    }
    const full=datePanel.createEl("label",{cls:"wcp-allday"});
    const toggle=full.createEl("input",{attr:{type:"checkbox"}});toggle.checked=state.allDay;
    full.appendText("All day");toggle.onchange=()=>{state.allDay=toggle.checked;renderSchedule();};
    if(note){reposition();return;}
    const extras=datePanel.createDiv({cls:"wcp-settings"});
    const selectSetting=(name,icon,choices,current,changed)=>{
      const row=extras.createDiv({cls:"wcp-setting-row"});setIcon(row.createSpan({cls:"wcp-glyph",attr:{"aria-hidden":"true"}}),icon);
      row.createSpan({text:name});
      selectOptions(row,name,choices,current,changed,icon==="bell"?"reminder":"repeat");
    };
    selectSetting("Reminder","bell",[...(original&&alertChoice(original.reminders)===UNCHANGED?[[UNCHANGED,"TickTick settings"]]:[]),...ALERTS,[CUSTOM,"Custom…"]],state.alert,v=>{state.alert=v;state.alertEdited=true;renderSchedule();});
    selectSetting("Repeat","repeat-2",[...(repeatChoice(original?.repeatFlag)===UNCHANGED?[[UNCHANGED,"TickTick settings"]]:[]),...REPEATS,[CUSTOM,"Custom…"]],state.repeat,v=>{state.repeat=v;state.repeatEdited=true;renderSchedule();});
    if(state.repeat){
      const basisOptions=[["2","Calendar default"],["0","Due date"],["1","Completion date"]];
      const basis=state.repeatFrom||"2";
      if(!basisOptions.some(([key])=>key===basis))basisOptions.unshift([basis,"TickTick setting"]);
      const row=extras.createDiv({cls:"wcp-setting-row"});
      setIcon(row.createSpan({cls:"wcp-glyph",attr:{"aria-hidden":"true"}}),"calendar-clock");
      row.createSpan({text:"Repeat from"});
      selectOptions(row,"Repeat from",basisOptions,basis,v=>{state.repeatFrom=v;state.basisEdited=true;},"repeat-from");
    }
    function amountRow(caption,numberKey,unitKey,defaultNum,units,mark){
      const row=extras.createDiv({cls:"wcp-custom-row"});
      const label=row.createEl("label",{cls:"wcp-field"});
      label.createSpan({text:caption});
      const amount=label.createEl("input",{attr:{type:"number",min:"1",max:"999",step:"1","aria-label":caption}});
      amount.value=state[numberKey]??defaultNum;amount.oninput=()=>{state[numberKey]=amount.value;state[mark]=true;};
      selectOptions(row,caption+" unit",units,state[unitKey]||units[0][0],v=>{state[unitKey]=v;state[mark]=true;renderSchedule();},"unit");
    }
    if(state.alert===CUSTOM)amountRow("Remind me before","reminderEvery","reminderUnit",15,[["M","Minutes"],["H","Hours"],["D","Days"],["W","Weeks"]],"alertEdited");
    if(state.repeat===CUSTOM){
      amountRow("Repeat every","repeatEvery","repeatUnit",1,[["WEEKLY","Weeks"],["DAILY","Days"],["MONTHLY","Months"],["YEARLY","Years"]],"repeatEdited");
      if(!state.repeatUnit || state.repeatUnit==="WEEKLY"){
        const days=extras.createDiv({cls:"wcp-repeat-days",attr:{role:"group","aria-label":"Repeat on weekdays"}});
        for(const day of WEEKDAYS){
          const toggle=button(days,day.slice(0,1)+day.slice(1).toLowerCase(),null,()=>{
            const current=state.repeatDays||[];
            state.repeatDays=current.includes(day)?current.filter(v=>v!==day):[...current,day];
            toggle.setAttr("aria-pressed",String(state.repeatDays.includes(day)));state.repeatEdited=true;
          });
          toggle.setAttr("aria-pressed",String((state.repeatDays||[]).includes(day)));
        }
      }
    }
    reposition();
  }
  function render(){
    closePicker(false);
    card.empty();projectColor();
    const label=note?"Note":"Task";
    card.setAttr("aria-label",snapshot?"Calendar "+label.toLowerCase():"New "+label.toLowerCase());
    card.classList.toggle("wcp-create",!snapshot);
    function templateButton(parent){
      if(!calendar.plugin.calendarTemplates)return;
      const toggle=button(parent,"Templates","layout-template",()=>{
        templatesOpen=!templatesOpen;state.detailPanel="";scheduleOpen=false;render();
        card.querySelector(templatesOpen?".wcp-template-panel button,.wcp-template-panel summary":'[aria-label="Templates"]')?.focus();
      },"wcp-icon",true);
      toggle.setAttr("aria-expanded",String(templatesOpen));
    }
    if(!snapshot){
      const header=card.createDiv({cls:"wcp-create-header"});
      const kinds=header.createDiv({cls:"wcp-kinds",attr:{role:"group","aria-label":"Create"}});
      for(const [caption,glyph,isNoteDraft] of [["Task","circle-check",false],["Note","sticky-note",true]]){
        const tab=button(kinds,caption,glyph,()=>{
          if(note===isNoteDraft)return;
          note=isNoteDraft;scheduleOpen=false;render();title.focus({preventScroll:true});
        });
        tab.setAttr("aria-pressed",String(note===isNoteDraft));
      }
      templateButton(header);
      button(header,"Close","x",()=>close(),"wcp-icon",true);
    }
    const top=card.createDiv({cls:"wcp-top"});
    if(note&&snapshot){
      const marker=top.createSpan({cls:"wcp-note-label"});
      setIcon(marker.createSpan({cls:"wcp-glyph",attr:{"aria-hidden":"true"}}),"sticky-note");
      marker.createSpan({text:intervalLabel()});
    }else{
      headingDate=button(top,intervalLabel(),"calendar-days",()=>{
        if(editor){scheduleOpen=!scheduleOpen;renderSchedule();}
        else edit(true);
      },"wcp-date");
      headingDate.setAttr("aria-expanded",String(scheduleOpen));headingDate.disabled=pending;
    }
    if(editor&&!note){
      const flag=top.createDiv({cls:"wcp-flag"});
      selectOptions(flag,"Priority",PRIORITIES,state.priority,v=>{state.priority=Number(v);flag.dataset.priority=v;},"priority");
      flag.dataset.priority=String(state.priority);
    }else if(state.priority&&snapshot){
      const priorityName=PRIORITIES.find(([v])=>v===state.priority)?.[1]||"Priority";
      const flag=top.createSpan({cls:"wcp-static-flag",attr:{title:priorityName,"aria-label":priorityName}});
      flag.dataset.priority=String(state.priority);setIcon(flag,"flag");
    }
    if(snapshot)button(top,"Close","x",()=>close(),"wcp-icon",true);
    datePanel=card.createDiv({cls:"wcp-date-panel"});
    const main=card.createDiv({cls:"wcp-main"});
    submitButton=null;
    if(editor){
      title=main.createEl("input",{cls:"wcp-title",attr:{"aria-label":label+" title",placeholder:label+" title",type:"text"}});
      title.value=state.title;title.oninput=()=>{state.title=title.value;updateSubmit();};
      title.onkeydown=e=>{
        if(e.key!=="Enter" || e.isComposing || e.keyCode===229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)return;
        e.preventDefault();e.stopPropagation();if(!e.repeat)save();
      };
      const body=main.createEl("textarea",{cls:"wcp-body-input",attr:{"aria-label":note?"Note text":"Task description",placeholder:note?"Note text":"Description",rows:"3"}});
      body.value=state.body;body.oninput=()=>{state.body=body.value;};

    }else{
      const heading=main.createDiv({cls:"wcp-task-heading"});
      if(!note)completion=calendar.taskCheckbox(heading,snapshot,entry,completionOptions);
      const name=heading.createEl("h3",{cls:"wcp-title"});
      if(dock&&!pending){
        const trigger=name.createEl("button",{cls:"wcp-title-edit",text:state.title,attr:{type:"button","aria-label":"Edit "+label.toLowerCase()+" title"}});
        trigger.onclick=()=>edit();
      }else name.setText(state.title);
      if(dock&&!pending){
        const description=main.createDiv({cls:"wcp-dock-description"});
        const editBody=()=>{edit();card.querySelector(".wcp-body-input").focus({preventScroll:true});};
        if(state.body){
          calendar.plugin.renderTaskDescription(description,state.body,"wcp-description");
          description.onclick=e=>{if(!e.target.closest("a,button,input")&&!doc.getSelection()?.toString())editBody();};
        }else button(description,"Description",null,editBody,"wcp-body-prompt");
      }else calendar.plugin.renderTaskDescription(main,state.body,"wcp-description");
      if(snapshot.items?.length){
        const list=main.createEl("ul",{cls:"wcp-items"});
        for(const item of snapshot.items){
          if(item.title)list.createEl("li",{text:item.title,cls:item.done?"is-done":""});
        }
      }
    }
    if(templatesOpen)templatePanel(main,{
      store:calendar.plugin.calendarTemplates,state,note,canApply:!snapshot,button,
      apply:sample=>{note=applyTemplate(state,sample);templatesOpen=false;state.detailPanel="";render();title.focus();}
    });
    renderDetails(main,{state,note,snapshot,editor,calendar,button,selectOptions,reposition,updateSubmit});
    if(!snapshot)card.append(top,datePanel);
    rowStatus=card.createDiv({cls:"wcp-status",attr:{role:"status","aria-live":"polite"}});
    if(sourceWarning)rowStatus.setText(sourceWarning);
    else if(pending)rowStatus.setText("This series is waiting for confirmation from TickTick.");
    else if(snapshot?.desktopPid && snapshot.desktopPid!==snapshot.pid && !snapshot.localStatus){
      rowStatus.setText("TickTick on Mac · "+projectName(lists[snapshot.desktopPid])+
        ". Last server response · "+projectName(lists[snapshot.pid])+".");
    }
    const footer=card.createDiv({cls:"wcp-footer"});
    const project=footer.createDiv({cls:"wcp-project"});project.createSpan({cls:"wcp-dot",attr:{"aria-hidden":"true"}});
    if(!editor || note&&snapshot)project.createSpan({text:projectName(lists[state.pid])});
    else selectOptions(project,"TickTick list",Object.entries(lists).map(([k,n])=>[k,projectName(n)]),state.pid,v=>{state.pid=v;state.columnId=snapshot?.pid===v?initialDetails(snapshot).columnId:"";render();},"project");
    if(record&&!editor&&!String(snapshot.id).startsWith("local-")){
      const route="/webapp/#p/"+encodeURIComponent(snapshot.pid)+"/tasks/"+encodeURIComponent(snapshot.id);
      const link=footer.createEl("a",{cls:"wcp-button wcp-icon external-link",attr:{
        href:"ticktick://"+route,
        target:"_blank",rel:"noopener noreferrer",title:"Open in TickTick","aria-label":"Open in TickTick"}});
      setIcon(link.createSpan({cls:"wcp-glyph",attr:{"aria-hidden":"true"}}),"external-link");
      link.onclick=e=>{
        e.preventDefault();
        const shell=require("electron").shell;
        shell.openExternal(link.href).catch(()=>shell.openExternal("https://ticktick.com"+route))
          .catch(()=>new Notice("Could not open the task in TickTick."));
      };
    }
    if(record)templateButton(footer);
    if(record&&!note&&!editor&&!pending){
      button(footer,"All actions","ellipsis",()=>{const current=latestRecord?latestRecord():calendar.tasks?.[record.id];close(false);openEditor(calendar,date,start,current||record,entry);},"wcp-icon",true);
    }
    if(editor){
      submitButton=button(footer,record?"Save":"Create",null,save,"wcp-commit");
      updateSubmit();
    }else if(!pending){
      const unscheduled=!note&&!snapshot.start&&!snapshot.end;
      button(footer,unscheduled?"Schedule":"Edit",unscheduled?"calendar-days":"pencil",()=>edit(unscheduled),"wcp-edit");
    }
    refreshDateLabel();renderSchedule();reposition();
  }
  function save(){
    if(saving||closed)return;
    if(latestRecord)refreshSource(latestRecord());
    if(sourceWarning)return;
    if(!state.title.trim()){rowStatus.setText(note?"Enter a note title.":"Enter a task title.");title.focus();return;}
    if(!note && state.checklist.some(item=>!item.title.trim())){rowStatus.setText("Enter a title for every checklist item.");return;}
    if(!state.pid){rowStatus.setText("Choose a list.");return;}
    const op=snapshot?"update":"create";
    const fixed=note&&snapshot;
    let a=null,b=null;
    if(fixed){
      a=snapshot.start||null;b=snapshot.end||null;
    }else if(!state.undated){
      a=wallStamp(state.from,state.allDay?"00:00":state.fromTime);
      b=state.interval?wallStamp(state.to,state.allDay?"00:00":state.toTime):a;
      if(!Number.isFinite(Date.parse(a))||!Number.isFinite(Date.parse(b))||Date.parse(b)<Date.parse(a)){
        rowStatus.setText("Check the date and end time.");scheduleOpen=true;renderSchedule();return;
      }
    }
    let req;
    if(note){
      req={kind:"NOTE",request,pid:state.pid,title:state.title.trim(),body:state.body,priority:snapshot?.priority||0,
        allDay:fixed?!!snapshot.allDay:!state.undated&&state.allDay,start:a,end:b};
      if(snapshot)Object.assign(req,{id:snapshot.id,base:original.base,version:original.version});
    }else{
      req={request,pid:snapshot?.pid||state.pid,id:snapshot?.id,base:original?.base,version:original?.version,series:false,
        title:state.title.trim(),body:state.body,priority:state.priority,allDay:!state.undated&&state.allDay,start:a,end:b};
      if(snapshot&&state.pid!==snapshot.pid)req.targetPid=state.pid;
      if(!state.undated&&original&&original.allDay===state.allDay){
        const unchanged=(stamp,date,time)=>stamp&&day(stamp)===date&&(state.allDay||clock(stamp)===time);
        if(unchanged(original.start,state.from,state.fromTime))req.start=original.start;
        if(unchanged(original.end,state.interval?state.to:state.from,state.interval?state.toTime:state.fromTime))req.end=original.end;
      }
      try{
        if(!state.undated && state.repeat!==UNCHANGED && (state.repeatEdited||state.repeat!==repeatChoice(original?.repeatFlag)))
          req.repeatFlag=state.repeat===CUSTOM?customRule(state):state.repeat;
        if(!state.undated && state.repeat && state.basisEdited && state.repeatFrom!==original?.repeatFrom)req.repeatFrom=state.repeatFrom;
        if(!state.undated && state.alert!==UNCHANGED && (!original||state.alertEdited||state.alert!==alertChoice(original.reminders)))
          req.reminders=state.alert?[state.alert===CUSTOM?customReminder(state):state.alert]:[];
      }catch(error){rowStatus.setText(error.message);return;}
    }
    writeDetails(req,state,snapshot,note);
    followSubmission(Promise.resolve().then(()=>note?calendar.enqueueEdit(op,req):calendar.saveCalendarForm(op,req,snapshot,entry,original)));
  }
  async function followSubmission(promise){
    submission=promise;saving=true;card.inert=true;updateSubmit();
    try{
      if(await promise){onCommitted?.(request);close(true,true);}
    }catch(error){
      if(!closed)rowStatus.setText(error.message||"Could not save on this device.");
    }finally{
      submission=null;saving=false;
      if(!closed){card.inert=false;updateSubmit();}
    }
  }
  if(!original&&!snapshot&&!draft)state.alert=state.allDay?"":"TRIGGER:PT0S";
  if(editDraft&&dock){
    state=structuredClone(editDraft.state);original=editDraft.original;calendarMode=editDraft.calendarMode;
    scheduleOpen=editDraft.scheduleOpen;month=editDraft.month;editor=true;holdingGrid=true;calendar.holdGrid();
    render();refreshSource(record);
  }else if(snapshot&&editOnOpen&&!pending)edit();else render();
  position();if(editor||!dock)(editor?title:card).focus({preventScroll:true});
  if(editDraft&&dock){
    focusField(editDraft.field);
    if(editDraft.submission)followSubmission(editDraft.submission);
  }
  function refreshRecord(){
    if(!snapshot||closed||saving)return;
    const current=calendar.tasks?.[snapshot.id]||calendar.arranger?.catalogue().tasks[snapshot.id];
    if(editor){refreshSource(current);return;}
    if(!current||current.deleted){close(false);return;}
    const revision=draftSource(current);
    if(revision===source){completion?.refreshCompletion();return;}
    snapshot=structuredClone(current);source=revision;
    pending=!!snapshot.seriesEditPending;note=isNote(snapshot);
    if(!snapshot.repeatFlag&&!snapshot.recurrence?.repeatFlag)entry=undefined;
    Object.assign(lists,calendar.week.projects,calendar.localModel?.week?.projects);
    state={...initialState(),...initialDetails(snapshot),pid:snapshot.pid,undated:!snapshot.start&&!snapshot.end};
    render();
  }
  function getDraft(){
    if(!dock||!editor||!original||closed)return null;
    return {snapshot,request,original,submission,state:structuredClone(state),calendarMode,scheduleOpen,month,field:fieldPosition()};
  }
  function openSchedule(){
    if(closed||saving||pending||note)return;
    if(!editor){edit(true);return;}
    scheduleOpen=true;renderSchedule();reposition();
  }
  return {close,anchor,openSchedule,getDraft,refreshSource,refreshRecord,restoreField:()=>focusField(fieldPosition()),get editing(){return editor;},refreshCompletion:()=>completion?.refreshCompletion()};
}

module.exports={draftSource,sameEditableTask,openCalendarTask,calendarTaskForm,customReminder,customRule,editableReminder,editableRecurrence};
