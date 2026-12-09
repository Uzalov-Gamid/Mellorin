// Board sections have their own ID namespace. Only TickTick assigns the final ID.
const {randomUUID}=require("node:crypto");
const sectionPrefix="local-section-";
const isSection=e=>e.op==="board" && e.req.action!=="moveCard";
const sectionId=(id,aliases)=>aliases?.[id]||id;

function boardEdit(input){
  const {action,projectId:pid,name,columnId,taskId,sortOrder,before}=input;
  const request=input.request||randomUUID();
  if(!pid || !["createSection","renameSection","moveCard"].includes(action))throw Error("Invalid board action.");
  const section=action==="createSection"?sectionPrefix+request:columnId;
  if(typeof section!=="string" || (action==="moveCard" ? !taskId : !name?.trim() || !section))
    throw Error("Invalid board selection.");
  const id=action==="moveCard"?taskId:"section:"+section;
  const req={action,request,pid,id,columnId:section};
  if(action!=="moveCard"){req.name=name.trim();req.title=req.name;}
  else if(input.baseTask)req.baseTask=input.baseTask;
  if(before!==undefined)req.before=before;
  if(sortOrder!==undefined)req.sortOrder=sortOrder;
  return {op:"board",req};
}
function blocked(entry,aliases){
  if(isSection(entry)&&entry.req.action==="createSection")return false;
  const id=entry.req.columnId||entry.req.changes?.columnId;
  return !!id?.startsWith(sectionPrefix) && !aliases?.[id];
}
function resource(entry,sections,tasks){
  return isSection(entry)
    ?"section:"+sectionId(entry.req.columnId,sections)
    :entry.remoteId||tasks[entry.req.id]||entry.req.id;
}
function wire(entry,tasks,sections){
  const r=entry.req,req={action:r.action,projectId:r.pid,request:r.request};
  if(r.action!=="createSection")req.columnId=sectionId(r.columnId,sections);
  if(r.action==="moveCard"){
    req.taskId=entry.remoteId||tasks[r.id]||r.id;
    if(req.taskId.startsWith("local-"))throw Error("Waiting for TickTick to confirm the card.");
    if(r.sortOrder!==undefined)req.sortOrder=r.sortOrder;
  }else req.name=r.name;
  return req;
}
function result(entry,wire,reply){
  if(!reply?.id || (wire.action==="moveCard"?
      reply.id!==wire.taskId || reply.columnId!==wire.columnId || (wire.sortOrder!==undefined && reply.sortOrder!==wire.sortOrder):
      reply.name!==wire.name || (wire.action==="renameSection"&&reply.id!==wire.columnId)))
    throw Error("TickTick has not confirmed the board change yet.");
  return {...reply,operation:"board",id:isSection(entry)?entry.req.id:reply.id,pid:wire.projectId,
    ...(isSection(entry)?{sectionId:reply.id}:{})};
}
function canonicalRequest(req,aliases){
  if(!aliases)return req;
  const column=aliases[req.columnId],nested=aliases[req.changes?.columnId],original=aliases[req.base?.columnId];
  if(!column&&!nested&&!original)return req;
  return {...req,...(column?{columnId:column}:{}),...(original?{base:{...req.base,columnId:original}}:{}),
    ...(nested?{changes:{...req.changes,columnId:nested}}:{})};
}
function directory(raw,entries,aliases){
  const changes=entries.filter(isSection);
  if(!changes.length)return raw;
  const sections={...raw?.sections};
  for(const {req} of changes){
    const id=sectionId(req.columnId,aliases);
    sections[req.pid]={...sections[req.pid],[id]:req.name};
  }
  return {...raw,sections};
}
function acknowledgedSections(entries,sections,updated,aliases){
  const snapshot=Date.parse(updated);
  return entries.filter(e=>{
    if(!isSection(e)||e.status!=="sent"||!sections?.[e.req.pid])return false;
    const remote=sections[e.req.pid][sectionId(e.req.columnId,aliases)];
    return remote===e.req.name || snapshot>e.sentAt;
  }).map(e=>e.key);
}
module.exports={boardEdit,isSection,blocked,resource,wire,result,canonicalRequest,directory,acknowledgedSections};
