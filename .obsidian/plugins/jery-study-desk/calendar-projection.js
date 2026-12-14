const {detailKeys,detailValue,detailEqual,mergeChecklist,applyDetails,repeatBasis}=require("./calendar-details");
// The snapshot remains the server's baseline. Replaying absolute targets also works
// when a snapshot arrives halfway through a chain of edits to the same task.
const {metadataApplied,projectedMetadata,hasTaskDate}=require("./calendar-bulk-extra");
const {timeZone} = require("./vault-settings");
const MINUTE=60000, DAY=1440*MINUTE;
const weekdays=["SU","MO","TU","WE","TH","FR","SA"];
const priorities={1:"Low priority",3:"Medium priority",5:"High priority"};
const mid=date=>wallTime(date,"00:00");
const nextMid=date=>instant(Date.parse(date+"T00:00:00Z")+DAY,timeZone);
const iso=time=>new Date(time).toISOString();
const local=time=>iso(civil(time,timeZone));
const first=t=>Date.parse(t?.start||t?.end);
const last=t=>Date.parse(t?.end||t?.start);
const rule=t=>t?.recurrence?.repeatFlag||t?.repeatFlag||"";
const own=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);

// Use a civil-time axis for recurrence arithmetic. Moving a New York task by
// one day can be a 23-hour UTC displacement on one date and 24 on another.
const zoneFormats=new Map();
function civil(time,zone=timeZone){
  if(!Number.isFinite(time))return NaN;
  if(!zone)zone=timeZone;
  if(zone==="UTC")return time;
  try{
    if(!zoneFormats.has(zone))zoneFormats.set(zone,new Intl.DateTimeFormat("en-GB",{
      timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",
      second:"2-digit",hourCycle:"h23"}));
  }catch{return zone===timeZone?time:civil(time,timeZone);}
  const parts={};
  for(const {type,value} of zoneFormats.get(zone).formatToParts(time))if(type!=="literal")parts[type]=Number(value);
  return Date.UTC(parts.year,parts.month-1,parts.day,parts.hour,parts.minute,parts.second)+time%1000;
}
function instant(wall,zone=timeZone){
  if(!zone)zone=timeZone;
  if(zone==="UTC")return wall;
  const before=civil(wall-DAY,zone)-(wall-DAY), after=civil(wall+DAY,zone)-(wall+DAY);
  const early=wall-before, late=wall-after;
  if(civil(early,zone)===wall)return early;
  if(civil(late,zone)===wall)return late;
  return early;
}
function wallTime(date,clock){
  const wall=Date.parse(date+"T"+clock+":00Z");
  if(!Number.isFinite(wall))return NaN;
  const actual=instant(wall,timeZone);
  return civil(actual,timeZone)===wall ? actual : NaN;
}
function wallStamp(date,clock){
  const actual=wallTime(date,clock);
  return Number.isFinite(actual)?iso(actual):"";
}
function arrangeStamp(action){
  return iso(instant(Date.parse(action.arrangeDay+"T00:00:00Z"),action.timeZone));
}
function shiftCalendarDays(time,days,zone){
  return instant(civil(time,zone)+days*DAY,zone);
}
function shiftOccurrence(time,from,to,zone,targetZone=zone) {
  if(from===to && zone===targetZone || !Number.isFinite(from) || !Number.isFinite(to))return time;
  return instant(civil(time,zone)+civil(to,targetZone)-civil(from,zone),targetZone);
}
function ruleUntil(stamp){
  const m=/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(stamp||"");
  return m ? Date.UTC(+m[1],m[2]-1,+m[3],+m[4],+m[5],+m[6]) : NaN;
}

function label(time,end,allDay){
  const a=local(time),b=local(end);
  const date=s=>s.slice(8,10)+"."+s.slice(5,7);
  if(allDay)return date(a)+" · All day";
  return date(a)+" · "+a.slice(11,16)+(end<=time?"":a.slice(0,10)===b.slice(0,10)?
    "–"+b.slice(11,16):" — "+date(b)+" · "+b.slice(11,16));
}

function groups(entries){
  const aliases=new Map(),result=new Map();
  for(const {req,remoteId} of entries)if(req.id&&remoteId)aliases.set(req.id,remoteId);
  for(const entry of entries){
    if(entry.detached || entry.op==="board" && entry.req.action!=="moveCard")continue;
    const id=entry.remoteId||aliases.get(entry.req.id)||entry.req.id;
    if(!id)continue;
    if(!result.has(id))result.set(id,[]);
    result.get(id).push(entry);
  }
  return result;
}

// The editor submits a full form. Only changed fields belong to this device.
// Keep a newer phone edit visible even while the local change is queued.
function updatePatch(entry,record){
  const {req,wire}=entry,base=req.base;
  const desired=entry.confirmedChecklist?{...(wire||req),checklist:entry.confirmedChecklist}:wire||req;
  if(entry.op!=="update")return desired;
  if(!base)return {...desired,pid:desired.targetPid||desired.pid};
  const patch={};
  const basePid=base.pid||req.pid;
  if(req.targetPid && req.targetPid!==basePid)patch.pid=req.targetPid;
  else if(wire && record && record.pid===basePid)patch.pid=wire.pid;
  function equal(row,reference,key,isRecord=false){
    if(key==="repeatFrom")return repeatBasis(row)===repeatBasis(reference);
    if(detailKeys.includes(key))return detailEqual(row,reference,key);
    if(key==="body")return ((isRecord ? row.editBody : undefined)??row.body??"")===(reference.body??"");
    if(key==="repeatFlag")return (isRecord ? rule(row) : row.repeatFlag||"")===(reference.repeatFlag||"");
    if(key==="reminders")return JSON.stringify([...(row.reminders||[])].sort())===JSON.stringify([...(reference.reminders||[])].sort());
    return row[key]===reference[key];
  }
  for(const key of ["title","body","priority","repeatFlag","reminders","timeZone","repeatFrom",...detailKeys]){
    if(!own(desired,key))continue;
    if(!own(base,key)||!equal(req,base,key)||wire&&record&&equal(record,base,key,true))patch[key]=desired[key];
  }
  if(record && !wire && patch.checklist && Array.isArray(base.checklist)){
    patch.checklist=mergeChecklist(detailValue(base,"checklist"),detailValue(req,"checklist"),detailValue(record,"checklist"));
  }
  const scheduleEqual=(left,right)=>left.allDay===right.allDay&&
    Object.is(first(left),first(right))&&Object.is(last(left),last(right));
  if(!scheduleEqual(req,base)||wire&&record&&scheduleEqual(record,base))
    for(const key of ["start","end","allDay"])if(own(desired,key))patch[key]=desired[key];
  return patch;
}

function apply(record,op,r,id){
  if(op==="delete")return null;
  if(op==="board"){
    const placement={columnId:r.columnId};
    if(r.sortOrder!==undefined)placement.sortOrder=r.sortOrder;
    return {...record,...placement,ticktickSnapshot:{...record.ticktickSnapshot,...placement}};
  }
  if(op==="metadata"){
    const next=projectedMetadata(record,r.action);
    if(r.action.arrangeDay){
      const start=arrangeStamp(r.action);
      Object.assign(next,{start,end:start,allDay:true,timeZone:r.action.timeZone});
      if(next.ticktickSnapshot)Object.assign(next.ticktickSnapshot,
        {startDate:start,dueDate:start,isAllDay:true,timeZone:r.action.timeZone});
    }
    return next;
  }
  if(op==="occurrence-move")return record;
  if(op==="unschedule")return {...record,start:null,end:null,recurrence:undefined,repeatFlag:"",allDay:false,reminders:[]};
  if(op==="move"){
    const offset=r.delta*MINUTE;
    return {...record,start:iso(first(r)+offset),end:iso(last(r)+offset),allDay:r.allDay};
  }
  if(op!=="create"&&op!=="update")return record;
  const next={...record,id};
  for(const key of ["pid","title","priority","body","kind","allDay","start","end","reminders","timeZone"])
    if(own(r,key))next[key]=r[key];
  applyDetails(next,r);
  if(own(r,"body"))next.editBody=r.body;
  if(own(r,"repeatFlag")){
    next.repeatFlag=r.repeatFlag;
    next.recurrence=r.repeatFlag?{...record?.recurrence,repeatFlag:r.repeatFlag}:undefined;
  }
  if(own(r,"repeatFrom")){
    next.repeatFrom=r.repeatFrom;
    if(rule(next))next.recurrence={...next.recurrence,repeatFlag:rule(next),repeatFrom:r.repeatFrom};
  }else if(own(r,"repeatFlag")&&!r.repeatFlag){next.repeatFrom="";}
  if(next.recurrence && (r.timeZone || !next.recurrence.timeZone)){
    next.recurrence={...next.recurrence,timeZone:r.timeZone||record?.timeZone||record?.ticktickSnapshot?.timeZone||timeZone};
  }
  return next;
}

function source(tasks,id,chain){
  for(const {req} of chain){
    if(tasks[id]||tasks[req.id])return tasks[id]||tasks[req.id];
    if(req.baseTask)return req.baseTask;
  }
  return null;
}

// The desktop editor offers daily, weekly, monthly and yearly rules. The vault
// also uses weekly BYDAY and INTERVAL. Preserve snapshot dates for richer rules.
function recurringTest(record){
  const fields=Object.fromEntries(rule(record).replace(/^RRULE:/i,"").toUpperCase().split(";").map(s=>s.split("=")));
  const frequency=fields.FREQ,step=Number(fields.INTERVAL||1),by=fields.BYDAY?.split(",");
  const months=fields.BYMONTH?.split(",").map(Number), dates=fields.BYMONTHDAY?.split(",").map(Number);
  if(!["DAILY","WEEKLY","MONTHLY","YEARLY"].includes(frequency)||!Number.isInteger(step)||step<1||
    Object.keys(fields).some(k=>!["FREQ","INTERVAL","BYDAY","COUNT","UNTIL","WKST","BYMONTH","BYMONTHDAY"].includes(k))||
    fields.COUNT && !/^[1-9]\d*$/.test(fields.COUNT) || fields.UNTIL && !Number.isFinite(ruleUntil(fields.UNTIL)) ||
    fields.WKST && !weekdays.includes(fields.WKST) ||
    by?.some(d=>!weekdays.includes(d)) || months?.some(n=>!Number.isInteger(n)||n<1||n>12) ||
    dates?.some(n=>!Number.isInteger(n)||n===0||Math.abs(n)>31))return null;
  const start=civil(first(record),record.recurrence?.timeZone),base=new Date(start);
  const weekStart=weekdays.indexOf(fields.WKST||"MO");
  const matches=time=>{
    if(time<start)return false;
    const current=new Date(time),days=Math.round((time-start)/DAY);
    if(by && !by.includes(weekdays[current.getUTCDay()]))return false;
    if(months && !months.includes(current.getUTCMonth()+1))return false;
    if(dates){
      const lastDay=new Date(Date.UTC(current.getUTCFullYear(),current.getUTCMonth()+1,0)).getUTCDate();
      if(!dates.includes(current.getUTCDate()) && !dates.includes(current.getUTCDate()-lastDay-1))return false;
    }
    if(frequency==="DAILY")return days%step===0;
    if(frequency==="WEEKLY"){
      const weeks=Math.floor((days+(base.getUTCDay()-weekStart+7)%7)/7);
      return weeks%step===0 && (!!by || days%7===0);
    }
    const years=current.getUTCFullYear()-base.getUTCFullYear(),monthDistance=12*years+current.getUTCMonth()-base.getUTCMonth();
    if(!by && !dates && current.getUTCDate()!==base.getUTCDate())return false;
    return frequency==="MONTHLY" ? monthDistance%step===0 :
      years%step===0 && (!!by || !!dates || !!months || current.getUTCMonth()===base.getUTCMonth());
  };
  return {matches,count:Number(fields.COUNT)||Infinity,until:fields.UNTIL?ruleUntil(fields.UNTIL):Infinity};
}

function startsFor(record,base,existing,days,college){
  const begins=first(record),duration=Math.max(0,last(record)-begins),result=new Set([begins]);
  if(!rule(record)||record.status===2)return result;
  const zone=record.recurrence?.timeZone;
  const completionBased=String(record.recurrence?.repeatFrom)==="1";
  const test=completionBased ? null : recurringTest(record);
  const original=first(base);
  if(!completionBased&&!test&&rule(base)===rule(record)&&Number.isFinite(original))
    for(const at of existing)result.add(Number(at)*1000+(begins-original));
  if(test&&days.length){
    const forecastLimited=record.pid===college;
    const firstDay=civil(begins,zone);
    const lower=mid(days[0].date)-duration, upper=Math.min(nextMid(days.at(-1).date)-1,test.until);
    const lowerDay=Math.floor(civil(lower,zone)/DAY)*DAY+firstDay%DAY;
    const initial=Number.isFinite(test.count)?firstDay:Math.max(firstDay,lowerDay);
    let count=0;
    for(let wall=initial;wall<=civil(upper,zone);wall+=DAY){
      if(!test.matches(wall))continue;
      if(++count>test.count)break;
      const time=instant(wall,zone);
      if(time<lower || time>upper)continue;
      if(forecastLimited&&!days.some(d=>!d.forecast&&time<nextMid(d.date)&&time+duration>=mid(d.date)))continue;
      result.add(time);
    }
  }
  const exceptions=new Set();
  for(const value of [record.recurrence?.exDate,record.recurrence?.exDates].flat()){
    if(typeof value!=="string")continue;
    if(/^\d{4}-\d{2}-\d{2}$/.test(value))exceptions.add(value);
    else if(Number.isFinite(Date.parse(value)))exceptions.add(iso(civil(Date.parse(value),zone)).slice(0,10));
  }
  for(const time of result)if(exceptions.has(iso(civil(time,zone)).slice(0,10)))result.delete(time);
  return result;
}

function collegeZones(entries,tasks,college){
  if(!college)return [];
  const timed=entries.filter(e=>!e.allDay&&e.end>e.start);
  const trips=timed.filter(e=>/routine/i.test(tasks[e.id]?.project||"")&&
    ["дорога","driveway","commute"].includes((tasks[e.id]?.title||"").trim().toLowerCase()));
  const groups=[];
  for(const e of timed.filter(e=>tasks[e.id]?.pid===college)){
    let group=groups.at(-1);
    if(!group||trips.some(t=>group.end<=t.start&&t.end<=e.start)){
      group={label:"College",pid:college,start:e.start,end:e.end,members:[]};groups.push(group);
    }
    group.end=Math.max(group.end,e.end);group.members.push([e.id,e.at]);
  }
  return groups;
}

// Calendar occupancy includes entire blocks as well as their timed tasks and parallel work.
function freeIntervals(day,from){
  const gaps=[];
  let cursor=Math.max(0,Math.ceil(from));
  const busy=[...day.entries.filter(e=>!e.allDay),...day.zones]
    .filter(e=>e.end>e.start).sort((a,b)=>a.start-b.start);
  for(const {start,end} of busy){
    if(cursor>=1440)break;
    if(end<=cursor)continue;
    const until=Math.min(1440,Math.floor(start));
    if(cursor<until)gaps.push([cursor,until]);
    cursor=Math.max(cursor,Math.ceil(end));
  }
  if(cursor<1440)gaps.push([cursor,1440]);
  return gaps;
}

function dayGaps(day,updated){
  const from=Math.max(480,Math.floor((civil(updated,timeZone)-Date.parse(day.date+"T00:00:00Z"))/MINUTE)||0);
  return day.forecast||day.pending||day.historyPreview?[]:freeIntervals(day,from);
}

const automaticCollege=zone=>!zone.blockId && zone.label==="College";

// Offline ranges saved by earlier versions can include idle time before or
// after a visit. Repair only complete membership, leaving the snapshot intact.
function fitSavedCollegeZones(week){
  let changed=false;
  const days=week.days.map(day=>{
    if(!day.zones?.some(automaticCollege))return day;
    const byOccurrence=new Map(day.entries.filter(e=>!e.allDay && e.end>e.start).map(e=>[e.id+"/"+e.at,e]));
    const repaired=[];
    const zones=day.zones.map(zone=>{
      if(!automaticCollege(zone) || !zone.members?.length)return zone;
      const lessons=zone.members.map(([id,at])=>byOccurrence.get(id+"/"+at));
      if(lessons.some(lesson=>!lesson))return zone;
      const start=Math.min(...lessons.map(lesson=>lesson.start)),end=Math.max(...lessons.map(lesson=>lesson.end));
      if(start===zone.start && end===zone.end)return zone;
      repaired.push([zone.start,zone.end]);
      return {...zone,start,end};
    });
    if(!repaired.length)return day;
    changed=true;
    const corrected={...day,zones};
    // Mixed-age ranges can carry a different search horizon for each day.
    // Only restore free time within a previously occupied College interval.
    const windows=[...(day.gaps||[]),...repaired].sort((a,b)=>a[0]-b[0]);
    corrected.gaps=dayGaps(corrected,Date.parse(week.updated)).flatMap(([from,to])=>{
      const spans=[];
      for(const [left,right] of windows){
        const start=Math.max(from,left),end=Math.min(to,right);
        if(start>=end)continue;
        const previous=spans.at(-1);
        if(previous && previous[1]>=start)previous[1]=Math.max(previous[1],end);
        else spans.push([start,end]);
      }
      return spans;
    });
    return corrected;
  });
  return changed?{...week,days}:week;
}

function refreshDay(day,tasks,college,updated){
  day.entries.sort((a,b)=>a.start-b.start||a.end-b.end||String(a.id).localeCompare(String(b.id)));
  day.zones=[...collegeZones(day.entries,tasks,college),...(day.zones||[]).filter(zone=>!automaticCollege(zone))];
  day.gaps=dayGaps(day,updated);
}

function shiftedWeekdays(flag,days) {
  if(!days || !/(?:^|:)FREQ=WEEKLY(?:;|$)/i.test(flag) || !/;BYDAY=/i.test(flag))return flag;
  const shift=day=>weekdays[(weekdays.indexOf(day)+days%7+7)%7];
  let result=flag.replace(/(;BYDAY=)([A-Z,]+)/i,(all,prefix,values)=>
    prefix+values.split(",").map(day=>weekdays.includes(day)?shift(day):day).join(","));
  if(/;INTERVAL=(?:[2-9]|[1-9]\d+)/i.test(flag)&&/;BYDAY=[A-Z]{2},/i.test(flag)){
    if(/;WKST=/i.test(flag))result=result.replace(/(;WKST=)([A-Z]{2})/i,(_,prefix,day)=>prefix+shift(day));
    else result+=";WKST="+shift("MO");
  }
  return result;
}

function scopedRule(original,explicit,anchor,wallStart,zone,skipEarlier,targetZone=zone){
  const old=rule(original), wallAnchor=civil(anchor,zone), delta=wallStart-wallAnchor;
  let flag=explicit??shiftedWeekdays(old,Math.floor(wallStart/DAY)-Math.floor(wallAnchor/DAY));
  if(!flag)return "";
  if(explicit!=null && !/;(COUNT|UNTIL)=/i.test(flag))flag+=(old.match(/;(COUNT|UNTIL)=[^;]+/gi)||[]).join("");
  if(skipEarlier && !/;COUNT=/i.test(explicit||"") && /;COUNT=/i.test(flag)){
    const test=recurringTest(original);
    if(test){
      let skip=0;
      for(let date=civil(first(original),zone);date<wallAnchor && skip<test.count;date+=DAY)
        if(test.matches(date))skip++;
      flag=flag.replace(/;COUNT=(\d+)/i,(_,n)=>";COUNT="+Math.max(1,Number(n)-skip));
    }
  }
  if((delta||zone!==targetZone) && !/;UNTIL=/i.test(explicit||""))flag=flag.replace(/;UNTIL=([^;]+)/i,(match,stamp)=>{
    const stop=ruleUntil(stamp);
    if(!Number.isFinite(stop))return match;
    return ";UNTIL="+iso(instant(civil(stop,zone)+delta,targetZone)).replace(/[-:]/g,"").replace(/\.\d+Z$/,"Z");
  });
  return flag;
}

function confirmedSplit(entry,tasks) {
  return entry.status==="sent" && !!entry.expected?.length && entry.expected.every(receipt=>{
    const row=tasks[receipt.id];
    return row && (row.version===receipt.remoteVersion ||
      Date.parse(row.modifiedTime)>Date.parse(receipt.remoteModified));
  });
}

// Render a pending branch with its own task identity, so opening a different
// occurrence still shows its own title, list and priority. The original and
// any real split rows are replaced together, including partially fresh ranges.
function expandSplits(tasks,entries) {
  const model={...tasks}, ops=[];
  for(const e of entries){
    if(e.op!=="series-edit"){ops.push(e);continue;}
    const {req}=e,id=e.remoteId||req.id,base=req.baseTask||req.base;
    if(!base || model[id]?.status===2)continue;
    if(req.scope!=="selected" && confirmedSplit(e,tasks)){
      for(const row of e.expected)model[row.id]={...model[row.id],seriesEditPending:true};
      continue;
    }
    const anchor=Number(req.at)*1000, changes=req.changes;
    const original=e.branchId===id ? {...model[id],...base,id} : {...base,...model[id],id};
    // A snapshot can already contain the server's truncated original while its
    // new tail is still absent. Keep the pre-split rule for this projection.
    if(e.expected || req.scope==="selected" || !model[id]){
      Object.assign(original,{start:base.start,end:base.end,allDay:base.allDay,
        recurrence:base.recurrence,repeatFlag:rule(base),occurrences:base.occurrences});
    }
    model[id]=original;
    if(req.scope==="selected"){
      const staged=new Set([...(e.stagedIds||[]),...(e.expected||[]).map(row=>row.id)]);
      for(const partId of staged) if(partId!==id)
        ops.push({op:"delete",status:e.status,req:{id:partId}});
      ops.push({op:"series-source",status:e.status,error:e.error,req:{id},scope:"selected",
        selectedTimes:new Set(req.ats.map(at=>Number(at)*1000))});
      for(const {at,changes} of req.occurrences){
        const branchId="local-series-"+e.key+"-"+at;
        model[branchId]={...apply(original,"update",{...changes,repeatFlag:""},branchId),occurrences:{}};
        ops.push({op:"series-branch",status:e.status,error:e.error,req:{id:branchId}});
      }
      continue;
    }
    if(req.scope==="all"){
      // Dates in the form belong to the occurrence the user clicked. Offset the
      // open master's anchor, keeping completed task IDs and other series intact.
      const master=first(req.base), patch={...changes,id,pid:changes.targetPid||original.pid};
      const zone=req.base.recurrence?.timeZone||original.recurrence?.timeZone;
      const targetZone=changes.timeZone||zone;
      const wallMaster=civil(master,zone);
      const delta=changes.start ? civil(Date.parse(changes.start),targetZone)-civil(anchor,zone) : 0;
      const wallStart=wallMaster+delta;
      if(changes.start){
        patch.start=iso(instant(wallStart,targetZone));
        patch.end=iso(instant(wallStart+civil(Date.parse(changes.end),targetZone)-civil(Date.parse(changes.start),targetZone),targetZone));
      }
      if(changes.start || own(changes,"repeatFlag"))
        patch.repeatFlag=scopedRule(original,changes.repeatFlag,master,wallStart,zone,false,targetZone);
      ops.push({op:"update",status:e.status,error:e.error,req:patch,seriesAll:true,
        selected:anchor,initialMaster:master,replaceSelected:!!changes.start && !req.keepAnchorOverride});
      continue;
    }
    const branchId="local-series-"+e.key;
    const length=Math.max(0,last(original)-first(original))||0;
    const start=changes.start||iso(anchor), end=changes.end||iso(anchor+length);
    const zone=original.recurrence?.timeZone;
    const targetZone=changes.timeZone||zone;
    const repeatFlag=req.scope==="one" ? "" : scopedRule(original,changes.repeatFlag,anchor,civil(Date.parse(start),targetZone),zone,true,targetZone);
    const shift=time=>shiftOccurrence(time,anchor,Date.parse(start),zone,targetZone);
    const occurrences={};
    for(const at of Object.keys(original.occurrences||{}))if(Number(at)*1000>=anchor)
      occurrences[String(Math.floor(shift(Number(at)*1000)/1000))]="";
    const branch=apply(original,"update",{...changes,pid:changes.targetPid||original.pid,start,end,
      allDay:changes.allDay??!!original.allDay,repeatFlag},branchId);
    // Only the selected branch is virtual. A one-off leaves later occurrences
    // of the original on screen under the original metadata until the receipt.
    model[branchId]={...branch,occurrences};
    for(const receipt of e.expected||[])if(receipt.id!==id)
      ops.push({op:"delete",status:e.status,req:{id:receipt.id}});
    ops.push({op:"series-source",status:e.status,error:e.error,req:{id},scope:req.scope,anchor});
    const pendingMoveKey=req.scope==="one" && changes.start && changes.end &&
      e.status==="pending" && !e.wire && !e.attempts ? e.key : null;
    ops.push({op:"series-branch",status:e.status,error:e.error,req:{id:branchId},anchor,pendingMoveKey});
    if(req.scope==="future" && (changes.repeatFlag==null || changes.repeatFlag===rule(original))){
      const displays=new Map();
      for(const old of entries){
        if(old.op!=="occurrence-move" || old.detached || (old.remoteId||old.req.id)!==id)continue;
        const r=old.req, offset=first(original)-first(r.baseTask||r)||0;
        const at=Number(r.at)*1000+offset;
        const sourceAt=r.sourceAt==null ? displays.get(at)??at : Number(r.sourceAt)*1000+offset;
        displays.set(at+r.delta*MINUTE,sourceAt);
        if(sourceAt<anchor || sourceAt===anchor && !req.keepAnchorOverride)continue;
        ops.push({...old,remoteId:branchId,req:{...r,id:branchId,baseTask:branch,
          at:String(shift(at)/1000),sourceAt:String(shift(sourceAt)/1000)}});
      }
    }
  }
  return {model,ops};
}

function projectCalendar(week,tasks,entries){
  if(!week?.days)return {week,tasks};
  week=fitSavedCollegeZones(week);
  if(!entries?.length)return {week,tasks};
  const verified=entries.filter(e=>e.op==="confirmed-row" && e.record);
  if(verified.length){
    const model={...tasks};
    for(const {record,confirmedAt} of verified){
      const snapshot=model[record.id];
      if(snapshot?.version && snapshot.version===record.version || Date.parse(week.updated)>confirmedAt &&
          Date.parse(snapshot?.modifiedTime)>Date.parse(record.modifiedTime))continue;
      model[record.id]={...record,card:snapshot?.card,related:snapshot?.related};
    }
    // Rebuild days from real IDs and server recurrence rules before applying a
    // subsequent edit. A split can replace an old occurrence with several IDs.
    const base=projectCalendar(week,model,verified.map(e=>({op:model[e.req.id]?.deleted?"delete":"confirmed-row",req:e.req})));
    return projectCalendar(base.week,base.tasks,entries.filter(e=>e.op!=="confirmed-row"));
  }
  if(entries.some(e=>e.op==="series-edit")){
    const {model,ops}=expandSplits(tasks,entries);
    return projectCalendar(week,model,ops);
  }
  const days=week.days.map(d=>({...d,entries:[...d.entries]})),changed=new Set(),next={...tasks};
  const deletedWithChildren=new Set(),parentDeltas=new Map();
  const college=days.flatMap(d=>d.zones||[]).find(automaticCollege)?.pid||Object.keys(week.projects||{}).find(id=>/college|колледж/i.test(week.projects[id]));
  for(const [id,chain] of groups(entries)){
    const base=source(tasks,id,chain),ids=new Set([id,...chain.map(e=>e.req.id)]),existing=new Set(Object.keys(base?.occurrences||{}));
    let record=base?{...base,id}:{id,status:0,body:"",priority:0,items:[]};
    const exceptions=[], applicable=[];
    for(const e of chain){
      if (["complete","undo-complete"].includes(e.req.action?.type)) {
        // A rejected checkbox edit blocks its dependent redo in the sender as well.
        if (e.status==="conflict") {applicable.push(e);break;}
        const action=e.req.action;
        if (!record || record.title!==e.req.before.title || record.pid!==e.req.pid) continue;
        if(action.arrangeDay){
          const stamp=Date.parse(arrangeStamp(action));
          // During a retry the server may already have applied the date.
          if((record.deleted??record.ticktickSnapshot?.deleted) || ![0,2].includes(record.status??record.ticktickSnapshot?.status) ||
              hasTaskDate(record) && !(e.wire && record.allDay && first(record)===stamp && last(record)===stamp))continue;
        }else if((Math.floor(first(record)/1000)||null)!==action.at)continue;
      }
      if (e.req.history && (record?.status!==2 || own(record.ticktickSnapshot||{},"completedTime") &&
          own(e.req.history,"completedTime") && record.ticktickSnapshot.completedTime!==e.req.history.completedTime)) continue;
      if (record?.status===2 && e.req.baseTask?.status===0 &&
          ["update","move","unschedule","delete"].includes(e.op)) continue;
      if (e.op==="metadata" && ["tags","parent"].includes(e.req.action.type) && e.req.before &&
          (e.req.before.status!==record?.status || own(e.req.before,"completedTime") &&
           e.req.before.completedTime!==(record?.ticktickSnapshot?.completedTime??null))) continue;
      applicable.push(e);
      if(e.op==="occurrence-move"){
        const anchor=first(e.req.baseTask||e.req);
        exceptions.push({...e,anchor:Number.isFinite(anchor)?anchor:first(record)});continue;
      }
      if(e.op==="delete"&&e.req.includeChildren)for(const alias of ids)deletedWithChildren.add(alias);
      record=apply(record,e.op,updatePatch(e,record),id);
      if(record && e.remotePid && record.pid===e.req.pid)record.pid=e.remotePid;
      if(e.op==="delete"||e.op==="unschedule")exceptions.length=0;
    }
    if (!applicable.length) continue;
    for(const oldId of ids)delete next[oldId];
    for(const d of days){
      const removed=d.entries.filter(e=>ids.has(e.id));
      if(removed.length){
        d.entries=d.entries.filter(e=>!ids.has(e.id));changed.add(d);for(const e of removed)existing.add(e.at);
      }
    }
    if(!record)continue;
    if(chain.some(e=>e.op==="metadata"&&e.req.action.type==="parent") && (base?.parent||null)!==(record.parent||null)){
      for(const [parent,delta] of [[base?.parent,-1],[record.parent,1]])
        if(parent)parentDeltas.set(parent,(parentDeltas.get(parent)||0)+delta);
    }
    const state=applicable.find(e=>e.status==="conflict")||applicable.at(-1);
    const split=chain.find(e=>e.seriesAll || e.op==="series-source" || e.op==="series-branch");
    if(split)record.seriesEditPending=true;
    if(split?.pendingMoveKey)record.pendingMoveKey=split.pendingMoveKey;
    const from=first(record),until=last(record);
    record={...record,project:week.projects?.[record.pid]||record.project||"Inbox",
      listColor:week.colors?.[record.pid]||record.listColor||"",priorityLabel:priorities[record.priority]||"",
      localStatus:state.status,localError:state.error||"",schedule:Number.isFinite(from)?label(from,until,record.allDay):"No date",occurrences:{}};
    if(!chain.every(e=>e.op==="occurrence-move" || e.op==="confirmed-row"))delete record.version;
    next[id]=record;
    if(record.status===-1||!Number.isFinite(from)||!Number.isFinite(until))continue;
    const starts=startsFor(record,base,existing,days,college),duration=Math.max(0,until-from);
    const overrides=new Map();
    for(const e of exceptions){
      const r=e.req,zone=record.recurrence?.timeZone;
      const oldZone=r.baseTask?.recurrence?.timeZone||zone;
      const follow=time=>shiftOccurrence(time,e.anchor,from,oldZone,zone);
      const old=follow(Number(r.at)*1000),at=old+r.delta*MINUTE;
      if(!Number.isFinite(at))continue;
      const explicitSource=r.sourceAt!=null ? follow(Number(r.sourceAt)*1000) : null;
      const previous=explicitSource!=null?overrides.get(explicitSource):
        [...overrides.values()].find(item=>Math.floor(item.at/1000)===Math.floor(old/1000));
      const sourceAt=previous?.sourceAt??explicitSource??old;
      if(split?.seriesAll && split.replaceSelected &&
          sourceAt===shiftOccurrence(split.selected,split.initialMaster,from,oldZone,zone))continue;
      overrides.set(sourceAt,{at,sourceAt,status:e.status,allDay:r.occurrenceAllDay??previous?.allDay??record.allDay,
        length:r.occurrenceMinutes!=null?r.occurrenceMinutes*MINUTE:previous?.length??duration});
    }
    const overridden=new Set([...overrides.keys()].map(v=>Math.floor(v/1000)));
    const occurrences=[...starts].filter(at=>!overridden.has(Math.floor(at/1000)))
      .map(at=>({at,length:duration,allDay:record.allDay}));
    const finished=new Set();
    for (const {req,status} of applicable) {
      if (!req.series || status==="conflict") continue;
      if (req.action?.type==="complete") finished.add(req.action.at);
      if (req.action?.type==="undo-complete") finished.delete(req.action.at);
    }
    for(const occurrence of [...occurrences,...overrides.values()]){
      const {at,length,allDay}=occurrence,end=at+length,stamp=String(Math.floor(at/1000));
      const sourceAt=occurrence.sourceAt??at;
      if(split?.op==="series-source" && (split.selectedTimes?.has(sourceAt) || sourceAt===split.anchor || split.scope==="future"&&sourceAt>split.anchor))continue;
      for(const d of days){
        const midnight=mid(d.date);
        if(at>=nextMid(d.date)||end<midnight||end===midnight&&at<midnight)continue;
        const wallMidnight=Date.parse(d.date+"T00:00:00Z");
        const event={id,at:stamp,allDay:!!allDay,start:Math.max(0,(civil(at,timeZone)-wallMidnight)/MINUTE),end:Math.min(1440,(civil(end,timeZone)-wallMidnight)/MINUTE)};
        if(record.status===2 || finished.has(Math.floor(sourceAt/1000)))event.completed=true;
        if(occurrence.status){
          event.localStatus=occurrence.status;
          event.sourceAt=String(Math.floor(occurrence.sourceAt/1000));
          event.occurrenceMinutes=length/MINUTE;
        }
        d.entries.push(event);changed.add(d);
        record.occurrences[stamp]=label(at,end,allDay);
      }
    }
  }
  for(const [parent,delta] of parentDeltas)if(next[parent])
    next[parent]={...next[parent],children:Math.max(0,(next[parent].children||0)+delta)};
  if(deletedWithChildren.size){
    // TickTick removes descendants together with a confirmed parent. A child can
    // itself have children, including dated tasks below an undated intermediate.
    const children=new Map();
    for(const t of Object.values({...tasks,...next}))if(t.parent){
      if(!children.has(t.parent))children.set(t.parent,[]);
      children.get(t.parent).push(t.id);
    }
    for(const parent of deletedWithChildren)for(const id of children.get(parent)||[]){
      deletedWithChildren.add(id);delete next[id];
    }
    for(const d of days){
      const kept=d.entries.filter(e=>!deletedWithChildren.has(e.id));
      if(kept.length!==d.entries.length){d.entries=kept;changed.add(d);}
    }
  }
  for(const d of changed)refreshDay(d,next,college,Date.parse(week.updated));
  return {week:{...week,days},tasks:next};
}

// A later write can supersede an earlier one before either is visible in a
// snapshot. Acknowledge the longest confirmed prefix whose combined fields match.
function acknowledgedCalendarEntries(week,tasks,entries,{complete=false}={}){
  const keys=[];
  for(const [id,chain] of groups(entries||[])){
    const remote=tasks?.[id],prefix=[];
    let expected={},matched=0;
    const tagExpect=new Map();
    for(const e of chain){
      if(e.op==="occurrence-move")continue;
      if(e.status!=="sent")break;
      prefix.push(e.key);
      if(e.op==="series-edit"){
        if(confirmedSplit(e,tasks))matched=prefix.length;
        break;
      }
      const r=updatePatch(e,null);
      if(e.op==="metadata"){
        const action=r.action;
        if(action.type==="tags"){
          for(const name of action.add)tagExpect.set(name,true);
          for(const name of action.remove)tagExpect.set(name,false);
        }else if(action.type==="parent")expected.parent=action.value;
        else if(action.type==="complete"){
          if(action.arrangeDay){
            const start=arrangeStamp(action);
            Object.assign(expected,{start,end:start,allDay:true});
          }
          if(!e.req.series)expected.status=2;
          else if(remote?.status!==2 && Math.floor(first(remote||{})/1000)===action.at)break;
        }else expected.status=["reopen","undo-complete"].includes(action.type)?0:-1;
      }
      else if(e.op==="board"){
        expected={...expected,columnId:r.columnId};
        if(r.sortOrder!==undefined)expected.sortOrder=r.sortOrder;
      }
      else if(e.op==="delete")expected=null;
      else if(e.op==="unschedule"){
        expected={...expected,start:null,end:null,repeatFlag:""};delete expected.reminders;
      }
      else if(e.op==="move")expected={...expected,start:iso(first(r)+r.delta*MINUTE),end:iso(last(r)+r.delta*MINUTE),allDay:r.allDay};
      else for(const k of ["pid","title","body","kind","priority","allDay","start","end","repeatFlag","reminders","timeZone","repeatFrom",...detailKeys])
        if(own(r,k))expected[k]=r[k];
      if(e.req.history && expected) {
        expected.status=2;
        expected.completedTime=e.req.history.completedTime;
      }
      const tagsMatch=!tagExpect.size || metadataApplied(remote,{type:"tags",
        add:[...tagExpect.keys()].filter(t=>tagExpect.get(t)),remove:[...tagExpect.keys()].filter(t=>!tagExpect.get(t))});
      const matches=expected===null?complete&&!remote:!!remote&&tagsMatch&&Object.entries(expected).every(([key,value])=>{
        if(key==="start"||key==="end"){
          const actual=key==="start"?first(remote):last(remote);
          return value==null?!Number.isFinite(actual):actual===Date.parse(value);
        }
        if(key==="repeatFrom")return repeatBasis(remote)===value;
        if(detailKeys.includes(key))return detailEqual(remote,{[key]:value},key);
        if(key==="repeatFlag")return value===rule(remote);
        if(key==="timeZone")return value===(remote.timeZone||remote.recurrence?.timeZone||remote.ticktickSnapshot?.timeZone);
        if(key==="reminders")return Array.isArray(remote.reminders)&&[...value].sort().join(",")===[...remote.reminders].sort().join(",");
        if(key==="body")return value===(remote.editBody??remote.body??"");
        if(key==="completedTime")return value===(remote.ticktickSnapshot?.completedTime??null);
        if(key==="sortOrder")return value===(remote.ticktickSnapshot?.sortOrder??remote.sortOrder);
        if(key==="parent")return value===(remote.parent||null);
        if(key==="allDay")return !expected.start&&!expected.end&&expected.start===null||value===!!remote.allDay;
        return value===remote[key];
      });
      // A phone edit made after the verified remote write supersedes it. Compare
      // server timestamps only; snapshot generation time uses the Mac's clock.
      const newer=remote && e.remoteModified && Date.parse(remote.modifiedTime)>Date.parse(e.remoteModified);
      if(matches || complete&&!remote&&(expected?.status===-1 || expected?.status===2 && e.req.action?.type==="complete" &&
        !(e.req.action.arrangeDay && week?.days?.some(day=>day.date===e.req.action.arrangeDay))) || newer || !tagExpect.size && !e.req.history && remote?.version && remote.version===e.remoteVersion)matched=prefix.length;
    }
    keys.push(...prefix.slice(0,matched));
  }
  return keys;
}

module.exports={arrangeStamp,wallTime,wallStamp,freeIntervals,projectCalendar,acknowledgedCalendarEntries,shiftOccurrence,shiftCalendarDays,civil,instant};
