const {randomUUID}=require("crypto");
const {timeZone}=require("./vault-settings");

function hasTaskDate(record){
  // Explicit nulls in the projected pair supersede older TickTick snapshot dates.
  const raw=record.ticktickSnapshot||{};
  return !!((Object.hasOwn(record,"start")?record.start:record.startDate||raw.startDate) ||
    (Object.hasOwn(record,"end")?record.end:record.dueDate||raw.dueDate));
}

function taskTags(record){return record?.tags ?? record?.ticktickSnapshot?.tags ?? [];}
function isNote(record){return (record?.kind||record?.ticktickSnapshot?.kind)==="NOTE";}
function changingStatus(type){return type==="abandon" || type==="reopen";}

function completionState(record,entry){
  if(isNote(record))return {reason:"Notes have no completion status."};
  const status=record?.status??record?.ticktickSnapshot?.status;
  if(!record || (record.deleted??record.ticktickSnapshot?.deleted) || record.seriesEditPending || ![0,2].includes(status))
    return {reason:"This task is unavailable or waiting to sync."};
  const done=status===2 || !!entry?.completed;
  const rule=record.repeatFlag||record.recurrence?.repeatFlag||"";
  const start=Date.parse(record.start||record.end),anchor=Number.isFinite(start)?Math.floor(start/1000):null;
  const at=rule && entry ? Number(entry.sourceAt??entry.at) : anchor;
  if(entry?.historyOnly || record.historyOnly)return {done,at,rule,reason:"Waiting for the task to be verified."};
  if(record.children>0)return {done,at,rule,reason:"Open this task with subtasks in TickTick."};
  if(rule && (at==null || at!==anchor))return {done,at,rule,reason:"Open past or future occurrences in TickTick."};
  return {done,at,rule};
}

function completionIntent(queue,id,at){
  let last;
  for(const item of queue.list()){
    if(item.req.id!==id && item.remoteId!==id || item.req.action?.at!==at ||
        !["complete","undo-complete"].includes(item.req.action?.type))continue;
    if(item.status==="conflict")return item;
    last=item;
  }
  return last;
}

function completionRequest(record,state,request=randomUUID()){
  return {id:record.id,pid:record.pid,confirmedId:record.id,request,rule:state.rule,series:!!state.rule,
    action:{type:"complete",at:state.at},before:{status:0,title:record.title}};
}

function setTaskCompleted(calendar,shown,entry,checked,completionKey,arrangeDay,currentRecord){
  const original=completionState(shown,entry);
  const current=currentRecord?currentRecord():calendar.tasks?.[shown.id]||calendar.localModel?.tasks?.[shown.id]||shown;
  if(!current)throw Error("The task is no longer available.");
  if(isNote(shown)||isNote(current))throw Error("Notes have no completion status.");
  const state=completionState(current,entry);
  const queue=calendar.plugin.calendarOutbox,previous=completionIntent(queue,shown.id,original.at);
  if(previous?.status==="conflict")throw Error(previous.error||"Review the completion in Calendar sync.");
  if(previous && (previous.req.action.type==="complete")===checked)return true;
  if(current.deleted || current.seriesEditPending || current.pid!==shown.pid || current.title!==shown.title)
    throw Error("The task changed. Open the card again.");
  if(!checked && (previous?.req.action.type==="complete" || completionKey || state.done || original.done)){
    if(original.reason && !previous && !completionKey)throw Error(original.reason);
    const before={status:2,title:shown.title};
    if(current.status===2 && current.ticktickSnapshot?.completedTime)before.completedTime=current.ticktickSnapshot.completedTime;
    return queue.undoCompletion({id:shown.id,pid:shown.pid,confirmedId:shown.id,request:randomUUID(),
      rule:original.rule,series:!!original.rule,action:{type:"undo-complete",at:original.at},
      before,baseTask:shown,...(completionKey?{completionKey}:{})});
  }
  if(!checked || state.done&&!previous)return true;
  if(state.reason || original.reason)throw Error(state.reason||original.reason);
  if(state.at!==original.at || state.rule!==original.rule)throw Error("The occurrence changed. Open the card again.");
  const req=completionRequest(current,state);
  if(arrangeDay){
    if(hasTaskDate(current)||state.rule)throw Error("The task now has a schedule. Open the current card.");
    req.action={...req.action,arrangeDay,timeZone};
  }
  calendar.enqueueEdit("metadata",req);
  return true;
}

function completeTask(calendar,shown,entry){
  return setTaskCompleted(calendar,shown,entry,true);
}

function mountCompletion(calendar,parent,record,entry,{onToggle,completionKey,arrangeDay,currentRecord,notify}={}){
  const queue=calendar.plugin.calendarOutbox,original=completionState(record,entry);
  const input=parent.createEl("input",{cls:"wc-complete-task",attr:{type:"checkbox"}});
  let lastChoice=completionKey?true:undefined;
  function refresh(){
    const current=currentRecord?currentRecord():calendar.tasks?.[record.id]||calendar.localModel?.tasks?.[record.id];
    const state=completionState(current||record,entry);
    const intent=completionIntent(queue,record.id,original.at);
    const advanced=original.rule && current && Math.floor(Date.parse(current.start||current.end)/1000)!==original.at;
    let reason=original.reason || state.reason;
    let done=state.done;
    if(intent?.status==="conflict"){
      reason=intent.error||"Review this change in Calendar sync.";
      done=intent.req.action.type==="undo-complete";
    }else if(intent){
      done=intent.req.action.type==="complete";
      if(done)completionKey=intent.key;
    }else if(advanced && completionKey){
      done=true;
    }else if(!current && lastChoice!==undefined){
      done=lastChoice;
    }else if(!advanced && lastChoice!==undefined && original.rule && !state.reason){
      // A repeating master stays open when this occurrence is completed.
      done=lastChoice;
    }
    input.checked=!!done;
    input.disabled=!!reason;
    input.title=reason||(done?"Reopen task":"Complete task");
    input.setAttribute("aria-label",input.title+" · "+record.title);
  }
  input.onclick=event=>event.stopPropagation();
  input.onchange=()=>{
    if(input.disabled)return;
    const checked=input.checked;
    try{
      setTaskCompleted(calendar,record,entry,checked,completionKey,checked&&arrangeDay?.(),currentRecord);
      const intent=completionIntent(queue,record.id,original.at);
      completionKey=checked && intent?.req.action.type==="complete"?intent.key:undefined;
      lastChoice=checked;
      if(calendar.rawWeek && calendar.rawTasks)calendar.setWeek(calendar.rawWeek,calendar.rawTasks);
      onToggle?.(checked,completionKey);
    }catch(error){notify?.(error.message||"Could not save this change on this Mac.");}
    refresh();
  };
  input.refreshCompletion=refresh;
  refresh();
  return input;
}

function projectedMetadata(row,action){
  const next={...row};
  if(action.type==="tags"){
    next.tags=[...new Set([...taskTags(row).filter(t=>!action.remove.includes(t)),...action.add])];
  }else if(action.type==="parent")next.parent=action.value;
  else if(action.type==="complete"){
    // A repeat keeps future entries available. Its selected date is marked on
    // the projected entry while the durable completion awaits confirmation.
    if(!(row.repeatFlag||row.recurrence?.repeatFlag))next.status=2;
  }else next.status=["reopen","undo-complete"].includes(action.type)?0:-1;
  if(row.ticktickSnapshot){
    const raw={...row.ticktickSnapshot};
    if(action.type==="tags")raw.tags=next.tags;
    else if(action.type==="parent")raw.parentId=next.parent;
    else{
      if(action.type==="complete" && row.status===0)delete raw.completedTime;
      raw.status=next.status;
    }
    next.ticktickSnapshot=raw;
  }
  return next;
}
function normalizeAction(action){
  if(action.type==="tags"){
    const normalized=values=>{
      if(!Array.isArray(values)||values.some(t=>typeof t!=="string"||!t.trim()||t.includes(",")))
        throw Error("Invalid tag name.");
      return [...new Set(values.map(t=>t.trim()))];
    };
    const add=normalized(action.add||[]),remove=normalized(action.remove||[]);
    if(add.some(t=>remove.includes(t)))throw Error("Check the selected tags.");
    return {type:"tags",add,remove};
  }
  if(action.type==="parent" && (action.value===null || typeof action.value==="string"&&action.value.trim()))
    return {type:"parent",value:action.value};
  if(changingStatus(action.type))return {type:action.type};
  throw Error("Invalid task action.");
}
function metadataApplied(row,action){
  if(!row)return false;
  if(action.type==="tags"){
    const actual=new Set(taskTags(row));
    return action.add.every(t=>actual.has(t))&&action.remove.every(t=>!actual.has(t));
  }
  if(action.type==="parent")return (row.parent||null)===action.value;
  return row.status===(action.type==="abandon"?-1:0);
}

async function applyExtra(calendar,items,input,hooks={}){
  const result={applied:0,unchanged:0,cancelled:false,errors:[],remaining:items};
  const group=new Map(),plans=[];
  try{
    const action=normalizeAction(input);
    for(const item of items){
      const id=item.entry?.id || item.record?.id;
      if(!group.has(id))group.set(id,[]);
      group.get(id).push(item);
    }
    for(const [id,rows] of group){
      const record=calendar.tasks[id];
      if(!record||record.deleted||record.seriesEditPending||![-1,0,2].includes(record.status))
        throw Error("This task is unavailable or waiting to sync.");
      if(isNote(record) && changingStatus(action.type))throw Error("Notes have no completion status.");
      if(metadataApplied(record,action)){result.unchanged+=rows.length;continue;}
      const rule=record.repeatFlag||record.recurrence?.repeatFlag||"",series=!!rule;
      if(action.type==="abandon" && record.status!==0){result.unchanged+=rows.length;continue;}
      if(changingStatus(action.type) && (action.type==="reopen"&&series||record.children>0))
        throw Error("Open this task in TickTick. “"+record.title+"” has repetitions or subtasks.");
      if(action.type==="parent"&&action.value){
        const seen=new Set([id]);
        let ancestor=action.value;
        while(ancestor){
          if(seen.has(ancestor))throw Error("A task cannot be its own ancestor.");
          seen.add(ancestor);
          const parent=calendar.tasks[ancestor]||calendar.localModel?.tasks?.[ancestor];
          if(!parent || parent.pid!==record.pid || parent.status!==0 || parent.deleted || parent.seriesEditPending || ancestor.startsWith("local-"))
            throw Error("Choose a parent task from the same list.");
          ancestor=parent.parent;
        }
      }
      const before={parent:record.parent||null,status:record.status,title:record.title};
      if(record.status===2 && Object.hasOwn(record.ticktickSnapshot||{},"completedTime"))before.completedTime=record.ticktickSnapshot.completedTime;
      const req={id,pid:record.pid,rule,series,action,before,request:randomUUID()};
      plans.push({req,rows,target:{id,title:record.title,children:record.children||0,series}});
    }
    if(plans.length){
      const series=plans.filter(p=>p.target.series).map(p=>p.target);
      if(series.length && !changingStatus(action.type) && await hooks.confirmSeries?.(series,action)!==true)return {...result,cancelled:true};
      if(changingStatus(action.type)){
        if(await hooks.confirmStatus?.(plans.map(p=>p.target),action)!==true)return {...result,cancelled:true};
        for(const {req} of plans)req.confirmedId=req.id;
      }
    }
    if(calendar.disposed)return {...result,cancelled:true};
    result.remaining=[];
    for(const {req,rows,target} of plans){
      try{calendar.enqueueEdit("metadata",req);result.applied+=rows.length;}
      catch(error){result.remaining.push(...rows);result.errors.push(target.title+" — "+error.message);}
    }
  }catch(error){result.errors.push(error.message);}
  return result;
}
module.exports={hasTaskDate,isNote,applyExtra,taskTags,metadataApplied,projectedMetadata,completionState,completionIntent,completionRequest,setTaskCompleted,completeTask,mountCompletion};
