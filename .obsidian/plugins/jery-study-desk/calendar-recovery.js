// A verified remote deletion has no editable TickTick ID. Preserve an outstanding
// edit to a standalone task by creating its locally edited contents under a new ID.
const {randomUUID}=require("crypto");
const {initialDetails}=require("./calendar-details");

function replacementForDeleted(entry){
  const {op,req}=entry, record=req.baseTask;
  if(entry.wire || req.history || !["update","move","unschedule"].includes(op) || !record ||
      record.status!==0 || record.deleted || record.historyOnly || record.seriesEditPending ||
      record.children || record.parent || record.repeatFlag || record.recurrence?.repeatFlag)return null;
  const raw=record.ticktickSnapshot||{};
  if(raw.childIds?.length || raw.parentId || raw.repeatFlag || raw.attachments?.length ||
      raw.commentCount || /ticktick:\/\/attachment|\/attachment\/|attachment:/i.test((raw.content||"")+" "+(raw.desc||"")))return null;
  const kind=req.kind||record.kind||raw.kind||"TEXT";
  if(!["TEXT","NOTE","CHECKLIST"].includes(kind))return null;
  const details=initialDetails(record);
  const target={id:req.id, restoredFrom:entry.remoteId||req.id, request:randomUUID(),
    pid:req.targetPid||record.pid, kind, title:record.title, body:record.editBody??record.body??"",
    priority:record.priority||0, start:record.start||record.end||null, end:record.end||record.start||null,
    allDay:!!record.allDay, reminders:record.reminders??raw.reminders??[], tags:details.tags,
    columnId:details.columnId};
  if(kind==="CHECKLIST")target.checklist=details.checklist;
  if(record.timeZone||raw.timeZone)target.timeZone=record.timeZone||raw.timeZone;
  for(const key of ["estimatedDuration","estimatedPomo","sortOrder"])
    if(raw[key]!=null)target[key]=raw[key];
  if(op==="update"){
    for(const key of ["title","body","priority","start","end","allDay","reminders","tags","columnId",
      "checklist","timeZone","repeatFlag","repeatFrom"]){
      if(Object.hasOwn(req,key))target[key]=req[key];
    }
  }else if(op==="move"){
    const shift=value=>new Date(Date.parse(value)+req.delta*60000).toISOString();
    target.start=shift(req.start||req.end);target.end=shift(req.end||req.start);
  }else Object.assign(target,{start:null,end:null,allDay:false,reminders:[]});
  if(target.pid!==record.pid)delete target.columnId;
  return target;
}
module.exports={replacementForDeleted};
