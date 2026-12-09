const {randomUUID}=require("node:crypto");
const {isNote}=require("./calendar-bulk-extra");
const {taskLink}=require("./task-browser");
const {canDuplicateTask,duplicateSelection}=require("./calendar-duplicate");

function editable(record){
  return record&&record.status===0&&!record.deleted&&!record.historyOnly&&!isNote(record)&&
    !record.seriesEditPending&&!String(record.id).startsWith("local-");
}

async function changeCard(calendar,id,entry,patch){
  const {tasks,week}=calendar.arranger.catalogue(),record=tasks[id];
  if(!editable(record))throw Error("This task is no longer available for editing.");
  if(Object.hasOwn(patch,"targetPid")&&!Object.hasOwn(week.projects,patch.targetPid))throw Error("Choose an existing list.");
  if(patch.targetPid===record.pid||Object.hasOwn(patch,"priority")&&patch.priority===(record.priority||0))return true;
  const form=calendar.occurrenceForm(record,entry),req={request:randomUUID(),id,pid:record.pid,version:form.version,base:form.base,
    title:form.title,body:form.body||"",priority:form.priority||0,allDay:!!form.allDay,start:form.start||null,end:form.end||null,...patch};
  return calendar.saveCalendarForm("update",req,record,entry,form);
}

function mount(pane,{calendar,projectName,signal,notify,open,openWindow,openSchedule,resolveAnchor=anchor=>anchor}){
  const doc=pane.ownerDocument,win=doc.defaultView;
  const menu=pane.createDiv({cls:"wc-list-options wc-board-card-menu",attr:{popover:"auto",role:"menu","aria-label":"Task actions"}});
  let previous=null,point=null,back=null;
  function hide(){if(menu.matches(":popover-open"))menu.hidePopover();}
  const origin=()=>resolveAnchor(previous);
  const focusOrigin=()=>origin()?.focus({preventScroll:true});
  function place(){
    const rect=menu.getBoundingClientRect(),width=doc.documentElement.clientWidth,height=doc.documentElement.clientHeight;
    menu.style.left=Math.max(4,Math.min(point.x,width-rect.width-4))+"px";
    menu.style.top=Math.max(4,Math.min(point.y,height-rect.height-4))+"px";
  }
  function focus(){menu.querySelector("button")?.focus({preventScroll:true});}
  function option(label,action,{checked,branch=false}={}){
    const attrs={type:"button",role:checked==null?"menuitem":"menuitemradio"};
    if(checked!=null)attrs["aria-checked"]=String(checked);
    if(branch)attrs["aria-haspopup"]="menu";
    const b=menu.createEl("button",{text:label,attr:attrs});
    b.onclick=()=>{
      if(branch){
        try{action();place();focus();}catch(error){hide();notify(error.message);}
        return;
      }
      hide();focusOrigin();Promise.resolve().then(action).catch(error=>notify(error.message));
    };
  }
  function show(event,record,entry,anchor){
    event.preventDefault();event.stopPropagation();hide();
    previous=anchor;
    const rect=anchor.getBoundingClientRect();
    point=event.clientX||event.clientY?{x:event.clientX,y:event.clientY}:{x:rect.left,y:rect.bottom};
    const latest=()=>{
      const current=calendar.arranger.catalogue().tasks[record.id];
      if(!current||current.deleted)throw Error("This task is no longer in the list.");
      return current;
    };
    function sub(title,items){
      menu.empty();menu.setAttribute("aria-label",title);back=main;
      option("Back",main,{branch:true});items();
    }
    function main(){
      menu.empty();back=null;
      const {tasks,week}=calendar.arranger.catalogue(),current=tasks[record.id];
      if(!current||current.deleted){hide();return;}
      menu.setAttribute("aria-label",isNote(current)?"Note actions":"Task actions");
      option("Open",()=>open(latest(),entry,origin()));
      option("Open in new window",()=>openWindow(latest(),entry,origin()));
      if(editable(current)){
        option("Date and time",()=>openSchedule(latest(),entry,origin()));
        option("Priority",()=>sub("Priority",()=>{
          for(const [value,title] of [[5,"High"],[3,"Medium"],[1,"Low"],[0,"None"]]){
            option(title,()=>changeCard(calendar,record.id,entry,{priority:value}),{checked:(latest().priority||0)===value});
          }
        }),{branch:true});
        if(Object.keys(week.projects).some(pid=>pid!==current.pid)){
          option("Move to list",()=>sub("Move to list",()=>{
            for(const [pid,name] of Object.entries(calendar.arranger.catalogue().week.projects)){
              if(pid!==latest().pid)option(projectName(name)||name,()=>changeCard(calendar,record.id,entry,{targetPid:pid}));
            }
          }),{branch:true});
        }
      }
      if(!String(current.id).startsWith("local-")&&canDuplicateTask(tasks,current.id))option("Duplicate",()=>{
        const tasks=calendar.arranger.catalogue().tasks;
        const result=duplicateSelection({tasks,plugin:calendar.plugin,disposed:calendar.disposed},[{record:latest(),entry}]);
        if(result.errors.length)throw Error(result.errors.join("\n"));
      });
      option("Copy title",()=>win.navigator.clipboard.writeText(latest().title));
      const href=taskLink(calendar.app.vault.getName(),current.id,entry?.at);
      if(href)option("Copy link",()=>{
        latest();
        return win.navigator.clipboard.writeText(href);
      });
    }
    main();
    if(!menu.childElementCount)return;
    menu.showPopover();place();focus();
  }
  menu.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==="Escape"||e.key==="ArrowLeft"){
      e.preventDefault();e.stopPropagation();
      if(back){back();place();focus();}
      else{hide();focusOrigin();}
      return;
    }
    if(e.key==="ArrowRight"&&e.target.getAttribute("aria-haspopup")==="menu"){
      e.preventDefault();e.stopPropagation();e.target.click();return;
    }
    const items=[...menu.querySelectorAll("button")],at=items.indexOf(doc.activeElement);
    const i=e.key==="Home"?0:e.key==="End"?items.length-1:e.key==="ArrowDown"?at+1:e.key==="ArrowUp"?at-1:null;
    if(i!=null&&items.length){e.preventDefault();e.stopPropagation();items[(i+items.length)%items.length].focus();}
  };
  signal.addEventListener("abort",()=>{hide();menu.remove();},{once:true});
  return {show,hide};
}
module.exports={mount,changeCard};
