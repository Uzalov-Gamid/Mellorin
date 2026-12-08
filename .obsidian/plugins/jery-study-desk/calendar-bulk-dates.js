const {civil,instant}=require("./calendar-projection");

const MINUTE=60000,DAY=1440*MINUTE;
const {timeZone}=require("./vault-settings");
const dateLabel=new Intl.DateTimeFormat("en-GB",{year:"numeric",month:"long",timeZone:"UTC"});
const reminders=[["","No reminder"],["TRIGGER:PT0S","At the start"],["TRIGGER:-PT5M","5 minutes before"],["TRIGGER:-PT15M","15 minutes before"],["TRIGGER:-PT30M","30 minutes before"],["TRIGGER:-PT1H","1 hour before"],["TRIGGER:-P1D","1 day before"]];
const repeats=[["","Does not repeat"],["RRULE:FREQ=DAILY","Daily"],["RRULE:FREQ=WEEKLY","Weekly"],["RRULE:FREQ=MONTHLY","Monthly"],["RRULE:FREQ=YEARLY","Yearly"]];
const iso=t=>new Date(t).toISOString();
const dayOf=t=>iso(t).slice(0,10);
const atDay=date=>Date.parse(date+"T00:00:00Z");
const plus=(date,days)=>dayOf(atDay(date)+days*DAY);
function localParts(time,zone){
  const wall=iso(civil(time,zone));return {day:wall.slice(0,10),time:wall.slice(11,16)};
}
function fromParts(date,time,zone){
  const value=date+"T"+time,wall=Date.parse(value+":00Z");
  if(!Number.isFinite(wall)||iso(wall).slice(0,16)!==value)throw Error("Check the date and time.");
  const actual=instant(wall,zone);
  if(civil(actual,zone)!==wall)throw Error("This local time does not exist because of a clock change. Choose another time.");
  return actual;
}

function scheduleChanges(patch,form,sourceZone=timeZone){
  const result={},zone=patch.timeZone||sourceZone;
  if(patch.timeZone&&zone!==sourceZone){new Intl.DateTimeFormat("en-GB",{timeZone:zone});result.timeZone=zone;}
  if("reminder" in patch){
    const values=patch.reminder?[patch.reminder]:[];
    if(JSON.stringify(values)!==JSON.stringify(form.reminders||[]))result.reminders=values;
  }
  if("repeatFlag" in patch && patch.repeatFlag!==(form.repeatFlag||""))result.repeatFlag=patch.repeatFlag;
  if(!Object.keys(patch).some(k=>["fromDay","fromTime","toDay","toTime","allDay","timeZone"].includes(k)))return result;
  const originalStart=Date.parse(form.start),originalEnd=Date.parse(form.end);
  const from=localParts(originalStart,sourceZone),to=localParts(originalEnd,sourceZone);
  const allDay=patch.allDay??!!form.allDay;
  const start=fromParts(patch.fromDay||from.day,allDay?"00:00":patch.fromTime||from.time,zone);
  let end;
  if(patch.toDay||patch.toTime||"allDay" in patch||result.timeZone){
    const date=patch.toDay||(patch.fromDay?plus(to.day,(atDay(patch.fromDay)-atDay(from.day))/DAY):to.day);
    end=fromParts(date,allDay?"00:00":patch.toTime||to.time,zone);
  }else if(allDay){
    end=instant(civil(start,zone)+civil(originalEnd,sourceZone)-civil(originalStart,sourceZone),zone);
  }else end=start+originalEnd-originalStart;
  if(end<start)throw Error("The end must be at or after the start.");
  if(result.timeZone||originalStart!==start||originalEnd!==end||allDay!==!!form.allDay)
    Object.assign(result,{start:iso(start),end:iso(end),allDay});
  return result;
}
function button(parent,label,handler,icon,setIcon){
  const b=parent.createEl("button",{cls:"wc-bd-button",attr:{type:"button","aria-label":label}});
  if(icon){setIcon(b,icon);b.title=label;}else b.textContent=label;
  b.onclick=handler;return b;
}

function postponeMenu(menu,{run}){
  menu.classList.add("wc-postpone");
  for(const [minutes,label] of [[15,"15 minutes"],[30,"30 minutes"],[60,"1 hour"],[120,"2 hours"],[1440,"1 day"],[10080,"1 week"]])
    button(menu,"Postpone by "+label,()=>run({type:"shift",minutes})).classList.add("wc-bulk-option");
  const custom=button(menu,"Custom",()=>{
    custom.remove();
    const form=menu.createEl("form",{cls:"wc-bd-custom"});
    const n=form.createEl("input",{attr:{type:"number",min:"1",max:"36500",step:"1",required:"","aria-label":"Amount"}});
    n.value="1";
    const unit=form.createEl("select",{attr:{"aria-label":"Time unit"}});
    for(const [value,text] of [[1,"minutes"],[60,"hours"],[1440,"days"],[10080,"weeks"]])unit.createEl("option",{text,attr:{value}});
    form.createEl("button",{cls:"wc-bd-apply",text:"Postpone",attr:{type:"submit"}});
    form.onsubmit=e=>{e.preventDefault();if(form.reportValidity())run({type:"shift",minutes:Number(n.value)*Number(unit.value)});};n.focus();
  });custom.classList.add("wc-bulk-option");
}

function dateMenu(menu,{run,setIcon,items,calendar}){
  const forms=items.map(({record,entry})=>calendar.occurrenceForm(record,entry));
  if(!forms.length)return;
  menu.classList.add("wc-bulk-dates","wc-bulk-date-picker");
  const first=forms[0],sourceZone=first.timeZone||items[0].record.recurrence?.timeZone||items[0].record.ticktickSnapshot?.timeZone||timeZone;
  const activeDay=localParts(Date.parse(first.start),first.allDay?sourceZone:timeZone).day;
  const today=localParts(Date.now(),timeZone).day;
  let tab="date",selected=activeDay,month=activeDay.slice(0,7)+"-01",groupShift=false,evening=false;
  const patch={};
  const series=new Map(items.filter(({record})=>record.repeatFlag||record.recurrence?.repeatFlag).map(({record})=>[record.id,record.title]));
  let detail=null;
  function focus(selector){
    menu.querySelector(selector)?.focus({preventScroll:true});
  }
  function back(){
    if(!detail)return false;
    const key=detail.key;
    detail=null;render();
    focus(key==="clear"?".wc-bd-clear":`[data-setting="${key}"]`);
    return true;
  }
  menu.onBulkBack=back;
  function localEscape(event){
    if(event.key==="Escape"&&!menu.querySelector(".wc-field-picker:popover-open,select:open")&&back()){event.preventDefault();event.stopPropagation();}
  }
  function clear(){
    if(!series.size){run({type:"unschedule"});return;}
    menu.replaceChildren();
    detail={key:"clear"};
    menu.createEl("p",{text:"Clear the date, recurrence and reminders for the entire series?"});
    const list=menu.createEl("ul",{cls:"wc-bd-series"});
    for(const name of series.values())list.createEl("li",{text:name});
    const actions=menu.createDiv({cls:"wc-bd-footer"});
    button(actions,"Back",back).focus({preventScroll:true});
    actions.onkeydown=localEscape;
    button(actions,"Clear date",()=>run({type:"unschedule",confirmedSeriesIds:[...series.keys()]})).classList.add("wc-bd-apply");
  }
  function apply(){
    if(tab==="duration"){run({type:"schedule",patch:{...patch}});return;}
    if(evening){run({type:"evening",value:selected});return;}
    if(groupShift){
      const earliest=Math.min(...forms.map(f=>atDay(localParts(Date.parse(f.start),f.allDay?f.timeZone||timeZone:timeZone).day)));
      run({type:"shift",minutes:(atDay(selected)-earliest)/MINUTE});return;
    }
    run({type:"date",value:selected});
  }
  function shiftMonth(n){
    const date=new Date(atDay(month));date.setUTCMonth(date.getUTCMonth()+n);
    month=dayOf(date);render();focus(n<0?"[aria-label='Previous month']":"[aria-label='Next month']");
  }
  function pick(date,isEvening=false){
    selected=date;month=date.slice(0,7)+"-01";evening=isEvening;render();
    menu.querySelector(".wc-bd-grid [aria-pressed=true]")?.focus({preventScroll:true});
  }
  function dateTab(){
    const shortcuts=menu.createDiv({cls:"wc-bd-shortcuts"});
    for(const [name,icon,offset] of [["Today","sun",0],["Tomorrow","sunrise",1],["In one week","calendar-plus",7],["Tonight at 20:00","moon",0]])
      button(shortcuts,name,()=>pick(plus(today,offset),icon==="moon"),icon,setIcon);
    const header=menu.createDiv({cls:"wc-bd-month"});
    header.createEl("strong",{text:dateLabel.format(atDay(month)).replace(/\s*г\.$/,"")});
    button(header,"Previous month",()=>shiftMonth(-1),"chevron-left",setIcon);
    button(header,"Go to today",()=>pick(today),"circle",setIcon);
    button(header,"Next month",()=>shiftMonth(1),"chevron-right",setIcon);
    const grid=menu.createDiv({cls:"wc-bd-grid",attr:{role:"group","aria-label":"Calendar dates"}});
    for(const text of ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"])grid.createSpan({text});
    const head=plus(month,-((new Date(atDay(month)).getUTCDay()+6)%7));
    for(let i=0;i<42;i++){
      const date=plus(head,i),cell=button(grid,String(Number(date.slice(8))),()=>pick(date));
      cell.setAttribute("aria-label",date);
      cell.tabIndex=date===selected||date===month&&selected.slice(0,7)!==month.slice(0,7)?0:-1;
      cell.onkeydown=event=>{
        const offset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key];
        if(!offset)return;
        event.preventDefault();event.stopPropagation();pick(plus(date,offset));
      };
      cell.setAttribute("aria-pressed",String(date===selected));
      if(date===today)cell.setAttribute("aria-current","date");
      if(date.slice(0,7)!==month.slice(0,7))cell.classList.add("is-other");
    }
    if(evening)menu.createDiv({cls:"wc-bd-note",text:"20:00"});
    if(items.length>1){
      const mode=button(menu,"Bulk edit",()=>{groupShift=!groupShift;evening=false;render();focus(".wc-bd-mode");});
      mode.classList.add("wc-bd-mode");mode.setAttribute("aria-pressed",String(groupShift));
      if(groupShift)menu.createDiv({cls:"wc-bd-note",text:"The first task will move to the selected date. The intervals between tasks will stay the same."});
    }
  }
  function durationTab(){
    const origFrom=localParts(Date.parse(first.start),sourceZone),origTo=localParts(Date.parse(first.end),sourceZone);
    const zone=patch.timeZone||sourceZone,all=patch.allDay??!!first.allDay;
    const fields=menu.createDiv({cls:"wc-bd-fields"});
    const uniqueValue=key=>forms.every(f=>JSON.stringify(f[key])===JSON.stringify(first[key]));
    if(forms.length>1)menu.createDiv({cls:"wc-bd-note",text:"Changes apply to all selected tasks."});
    function row(label,dayKey,timeKey,orig){
      const line=fields.createDiv({cls:"wc-bd-row"});
      line.createSpan({text:label});
      const date=line.createEl("input",{attr:{type:"date","aria-label":label+" · date",required:""}});
      const field=dayKey==="fromDay"?"start":"end";
      const same=part=>forms.every(f=>localParts(Date.parse(f[field]),f.timeZone||sourceZone)[part]===orig[part]);
      date.value=patch[dayKey]??(same("day")?orig.day:"");
      date.required=Object.hasOwn(patch,dayKey);
      date.oninput=()=>{patch[dayKey]=date.value;date.required=true;};
      const time=line.createEl("input",{attr:{type:"time","aria-label":label+" · time",required:""}});
      time.value=patch[timeKey]??(same("time")?orig.time:"");time.disabled=all;
      time.required=Object.hasOwn(patch,timeKey);
      time.oninput=()=>{patch[timeKey]=time.value;time.required=true;};
      calendar.plugin.calendarField(date,label+" date");
      calendar.plugin.calendarField(time,label+" time");
    }
    row("Start","fromDay","fromTime",origFrom);row("End","toDay","toTime",origTo);
    const line=fields.createEl("label",{cls:"wc-bd-label",text:"All day"});
    const toggle=line.createEl("input",{attr:{type:"checkbox",role:"switch"}});
    toggle.checked=all;toggle.indeterminate=!Object.hasOwn(patch,"allDay")&&!uniqueValue("allDay");
    toggle.onchange=()=>{patch.allDay=toggle.checked;render();focus("[role=switch]");};
    function setting(key,label,icon,choices,value){
      const b=button(fields,label,()=>openDetail(key,label,choices,value));
      b.textContent="";b.classList.add("wc-bd-setting");b.dataset.setting=key;
      const current=choices.find(([v])=>v===value)?.[1]||"Keep current settings";
      setIcon(b.createSpan(),icon);
      b.createSpan({text:label});b.createSpan({cls:"wc-bd-value",text:current});
      setIcon(b.createSpan(),"chevron-right");
      b.setAttribute("aria-description",current);
      if(key==="repeatFlag"&&items.some(({record})=>record.status===2)){
        b.disabled=true;b.title="A completed task cannot have a new recurrence rule.";
      }
    }
    const zones=[...new Set([timeZone,zone,"UTC",...Intl.supportedValuesOf("timeZone")])];
    setting("timeZone","Time zone","globe",zones.map(v=>[v,v.replaceAll("_"," ")]),patch.timeZone??(uniqueValue("timeZone")?zone:undefined));
    const reminder=(first.reminders||[]).join(","),rule=first.repeatFlag||"";
    setting("reminder","Reminder","bell",reminders,patch.reminder??(uniqueValue("reminders")&&reminders.some(([v])=>v===reminder)?reminder:undefined));
    setting("repeatFlag","Repeat","repeat",repeats,patch.repeatFlag??(uniqueValue("repeatFlag")&&repeats.some(([v])=>v===rule)?rule:undefined));
  }
  function openDetail(key,label,choices,value){
    detail={key};menu.replaceChildren();
    const panel=menu.createDiv({cls:"wc-bd-detail"});
    panel.onkeydown=localEscape;
    const head=panel.createDiv({cls:"wc-bd-detail-head"});
    button(head,"Back",back,"chevron-left",setIcon);
    head.createEl("strong",{text:label});
    const search=key==="timeZone"?panel.createEl("input",{cls:"wc-bd-search",attr:{type:"search",placeholder:"Find a time zone","aria-label":"Find a time zone"}}):null;
    const list=panel.createDiv({cls:"wc-bd-choices",attr:{role:"radiogroup","aria-label":label}});
    const options=value===undefined?[[undefined,"Keep current settings"],...choices]:choices;
    function draw(query=""){
      list.replaceChildren();const needle=query.trim().toLocaleLowerCase("ru");
      for(const [id,name] of options){
        if(needle&&!(name+" "+(id??"")).toLocaleLowerCase("ru").includes(needle))continue;
        const b=button(list,name,()=>{if(id===undefined)delete patch[key];else patch[key]=id;back();});
        b.textContent="";b.classList.add("wc-bd-choice");
        b.setAttribute("role","radio");b.setAttribute("aria-checked",String(id===value));
        b.createSpan({text:name});const mark=b.createSpan();
        if(id===value)setIcon(mark,"check");
        b.tabIndex=id===value?0:-1;
      }
      if(!list.children.length)list.createDiv({cls:"wc-bd-note",text:"No matching time zone"});
      else if(!list.querySelector("[tabindex='0']"))list.querySelector("button").tabIndex=0;
    }
    draw();
    list.onkeydown=e=>{
      if(!["ArrowDown","ArrowUp","Home","End"].includes(e.key))return;
      const rows=[...list.querySelectorAll("button")],i=rows.indexOf(e.target);
      if(i<0)return;
      e.preventDefault();e.stopPropagation();
      const n=e.key==="Home"?0:e.key==="End"?rows.length-1:(i+(e.key==="ArrowDown"?1:-1)+rows.length)%rows.length;
      rows[i].tabIndex=-1;rows[n].tabIndex=0;rows[n].focus();
    };
    if(search){
      search.oninput=()=>draw(search.value);
      search.onkeydown=e=>{if(e.key==="ArrowDown"){e.preventDefault();list.querySelector("button")?.focus();}};
      search.focus({preventScroll:true});
    }else list.querySelector("[tabindex='0']")?.focus({preventScroll:true});
  }
  function render(){
    menu.replaceChildren();
    const tabs=menu.createDiv({cls:"wc-bd-tabs",attr:{role:"group","aria-label":"Date mode"}});
    for(const [key,title] of [["date","Date"],["duration","Duration"]]){
      const b=button(tabs,title,()=>{tab=key;render();menu.querySelector(".wc-bd-tabs [aria-pressed=true]").focus();});
      b.setAttribute("aria-pressed",String(key===tab));
    }
    if(tab==="date")dateTab();else durationTab();
    const footer=menu.createDiv({cls:"wc-bd-footer"});
    button(footer,"Clear",clear).classList.add("wc-bd-clear");
    button(footer,"OK",()=>{
      const invalid=[...menu.querySelectorAll("input:not(:disabled)")].find(input=>!input.reportValidity());
      if(!invalid)apply();
    }).classList.add("wc-bd-apply");
  }
  render();
}
module.exports={dateMenu,postponeMenu,scheduleChanges};
