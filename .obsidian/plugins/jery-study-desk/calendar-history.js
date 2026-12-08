const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {createHash,randomUUID} = require("node:crypto");

const SCHEMA = 1, FRESH_MS = 5 * 60000, PREVIEW_MS = 60000;
const DAY=86400000;
function inbox(week){return Object.keys(week?.projects||{}).find(id=>/^inbox\d+$/.test(id));}
const validDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date);
function dates(first, count) {
  const start = Date.parse(first+"T00:00:00Z");
  return Array.from({length:count},(_,i)=>new Date(start+i*DAY).toISOString().slice(0,10));
}
class CalendarHistory {
  constructor(vault, folder) {
    this.folder = folder || path.join(os.homedir(),".local/state/jery/calendar",
      "history-"+createHash("sha256").update(vault).digest("hex").slice(0,16));
    this.recent = new Map();
    this.requests = new Map();
    this.snapshots = new WeakMap();
  }
  // Every calendar window in this vault reads the same model object from readModel().
  // A replaced snapshot has its own pending reads and never receives rows from the old one.
  snapshot(model) {
    const stamp=model.updated||model.week?.updated,account=model.calendarPickers?.inbox||inbox(model.week);
    let cache=this.snapshots.get(model);
    if(!cache||cache.stamp!==stamp||cache.account!==account){
      cache={stamp,account,days:new Map(),pending:new Map(),requests:new Map()};
      this.snapshots.set(model,cache);
    }
    return cache;
  }
  loadPreview(model,missing,load) {
    const cache=this.snapshot(model),wait=new Set(),needed=[];
    for(const date of missing){
      const request=cache.pending.get(date);
      if(request)wait.add(request);else needed.push(date);
    }
    if(needed.length){
      const first=Date.parse(needed[0]),last=Date.parse(needed.at(-1)),span=1+(last-first)/DAY;
      // Neighbours share the same local read. Near the saved week, spend the padding on earlier days.
      const count=Math.min(14,Math.max(7,span+4));
      const boundary=Math.max(last+DAY,Date.parse(model.week?.days?.[0]?.date)||last+DAY);
      const left=Math.min(first-Math.floor((count-span)/2)*DAY,boundary-count*DAY);
      const start=new Date(left).toISOString().slice(0,10),batch=dates(start,count);
      const claim=new Set(batch.filter(date=>!cache.pending.has(date)));
      const request=Promise.resolve().then(()=>load(start,count)).then(result=>{
        const owner=inbox(result);
        if(cache.account&&owner&&cache.account!==owner)return false;
        // The helper reads the vault file when Python starts; a different directory belongs to a newer snapshot.
        const projects=model.week?.projects;
        if(projects&&result.projects){
          const ids=Object.keys(projects);
          if(ids.length!==Object.keys(result.projects).length||ids.some(id=>!Object.hasOwn(result.projects,id)))return false;
        }
        let stored=false;
        const expiry=Date.now()+PREVIEW_MS;
        for(const day of result.days||[]){
          if(!claim.has(day.date)||day.historyPreview!==true||day.pending||day.forecast||!Array.isArray(day.entries)||
             day.entries.some(entry=>!result.tasks?.[entry.id]))continue;
          const tasks=Object.fromEntries(day.entries.map(entry=>[entry.id,result.tasks[entry.id]]));
          cache.days.delete(day.date);
          cache.days.set(day.date,{expiry,day:{...day,gaps:[]},tasks});stored=true;
          if(cache.days.size>70)cache.days.delete(cache.days.keys().next().value);
        }
        return stored;
      }).finally(()=>{for(const date of claim)cache.pending.delete(date);});
      for(const date of claim)cache.pending.set(date,request);
      wait.add(request);
    }
    return Promise.allSettled(wait).then(results=>results.some(result=>result.status==="fulfilled"&&result.value));
  }
  keep(row) {
    this.recent.delete(row.day.date);
    this.recent.set(row.day.date,row);
    if(this.recent.size>70)this.recent.delete(this.recent.keys().next().value);
  }
  read(date) {
    if(!validDate(date))return;
    if(this.recent.has(date))return this.recent.get(date);
    try {
      const row=JSON.parse(fs.readFileSync(path.join(this.folder,date+".json"),"utf8"));
      if(row.schema!==SCHEMA || row.day?.date!==date || row.day.pending || row.day.forecast || row.day.historyPreview || !Array.isArray(row.day.entries) ||
        !Array.isArray(row.day.gaps) || !row.tasks || !Number.isFinite(row.checked) ||
        row.day.entries.some(e=>!row.tasks[e.id]))return;
      this.keep(row);return row;
    } catch {return;}
  }
  remember(week,tasks,account=inbox(week)) {
    const checked=Date.parse(week?.updated);
    if(!Number.isFinite(checked))return;
    for(const day of week.days) {
      if(!validDate(day.date) || day.pending || day.forecast || day.historyPreview ||
        !Array.isArray(day.entries) || day.entries.some(e=>!tasks?.[e.id]) || this.read(day.date)?.checked>=checked)continue;
      const records=Object.fromEntries(day.entries.map(e=>[e.id,tasks[e.id]]));
      const row={schema:SCHEMA,checked,day,tasks:records,projects:week.projects,colors:week.colors,account};
      this.keep(row);
      const dest=path.join(this.folder,day.date+".json"), tmp=dest+"."+randomUUID()+".tmp";
      try {
        fs.mkdirSync(this.folder,{recursive:true,mode:0o700});
        fs.writeFileSync(tmp,JSON.stringify(row),{mode:0o600,flag:"wx"});
        fs.renameSync(tmp,dest);
      } catch {
        try{fs.unlinkSync(tmp);}catch{}
      }
    }
  }
  range(first,model,now=Date.now(),count=7,source) {
    const tasks={},projects={},colors={},partialTasks={};
    const snapshot=source&&this.snapshot(source);
    let fresh=true,oldest=Infinity;
    const days=dates(first,count).map(date=>{
      const row=this.read(date);
      const owner=row?.account||inbox(row);
      if(!row||snapshot?.account&&owner&&snapshot.account!==owner){
        fresh=false;
        const preview=snapshot?.days.get(date);
        if(preview&&preview.expiry>now){Object.assign(partialTasks,preview.tasks);return preview.day;}
        if(preview)snapshot.days.delete(date);
        return {date,pending:true,entries:[],gaps:[],zones:[]};
      }
      oldest=Math.min(oldest,row.checked);
      fresh &&= now-row.checked>=0 && now-row.checked<FRESH_MS;
      Object.assign(tasks,row.tasks);Object.assign(projects,row.projects);Object.assign(colors,row.colors);
      return row.day;
    });
    const updated=Number.isFinite(oldest)?new Date(oldest).toISOString():model?.updated;
    return {week:{...model,updated,projects:{...projects,...model?.projects},colors:{...colors,...model?.colors},days},tasks:{...partialTasks,...tasks},fresh};
  }
  revalidate(date, load, count=7, source) {
    const snapshot=source&&this.snapshot(source);
    const key=date+"/"+count,requests=snapshot?.requests||this.requests;
    let request=requests.get(key);
    if(!request){
      request=Promise.resolve().then(load).then(result=>{
        const {tasks,...week}=result;
        const owner=inbox(week);
        if(snapshot?.account&&owner&&snapshot.account!==owner)throw Error("Calendar account changed.");
        this.remember(week,tasks,snapshot?.account||owner);
        return result;
      }).finally(()=>requests.delete(key));
      requests.set(key,request);
    }
    return request;
  }
}
module.exports={CalendarHistory};
