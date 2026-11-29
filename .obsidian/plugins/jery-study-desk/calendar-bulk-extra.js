const {randomUUID}=require("crypto");

function taskTags(record){return record?.tags ?? record?.ticktickSnapshot?.tags ?? [];}
function changingStatus(type){return type==="abandon" || type==="reopen";}

function projectedMetadata(row,action){
  const next={...row};
  if(action.type==="tags"){
    next.tags=[...new Set([...taskTags(row).filter(t=>!action.remove.includes(t)),...action.add])];
  }else if(action.type==="parent")next.parent=action.value;
  else next.status=action.type==="reopen"?0:-1;
  if(row.ticktickSnapshot){
    const raw={...row.ticktickSnapshot};
    if(action.type==="tags")raw.tags=next.tags;
    else if(action.type==="parent")raw.parentId=next.parent;
    else raw.status=next.status;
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
module.exports={applyExtra,taskTags,metadataApplied,projectedMetadata};
