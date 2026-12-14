const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {createHash,randomUUID} = require("node:crypto");

const SCHEMA = 1, FRESH_MS = 5 * 60000, PREVIEW_MS = 60000;
const DAY=86400000;
function inbox(week){return Object.keys(week?.projects||{}).find(id=>/^inbox\d+$/.test(id));}
const digest=value=>createHash("sha256").update(value).digest("hex");
function projectIds(row){
  const ids=new Set(Object.keys(row?.projects||{}));
  for(const task of Object.values(row?.tasks||{}))if(task.pid)ids.add(task.pid);
  return [...ids].filter(id=>id&&!/^(inbox\d*|all|today|undated)$/i.test(id)).sort();
}
function ownerOf(row){
  return row.account||inbox(row)||Object.values(row.tasks||{}).map(task=>task.pid).find(id=>/^inbox\d+$/.test(id));
}
function archiveKey(row){
  const account=ownerOf(row);
  if(account)return "account-"+digest(account);
  const projects=projectIds(row);
  return projects.length?"projects-"+digest(JSON.stringify(projects)):null;
}
function linkedProjects(row,projects){
  const known=id=>Object.hasOwn(projects,id);
  const evidence=projectIds(row);
  if(!evidence.some(known))return false;
  // A shared list alone cannot justify exposing tasks from another, unknown list.
  return Object.values(row.tasks).every(task=>task.pid?known(task.pid):evidence.every(known));
}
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
    this.fileStamps = new WeakMap();
    this.claimKeys = new WeakMap();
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
  rows(date){
    const rows=this.recent.get(date)||new Map(),dir=path.join(this.folder,date);
    const load=(file,key)=>{
      try{
        const stat=fs.statSync(file,{throwIfNoEntry:false,bigint:true});
        if(!stat)return;
        const stamp=stat.ino+"/"+stat.mtimeNs+"/"+stat.size,previous=rows.get(key);
        if(previous&&this.fileStamps.get(previous)===stamp)return;
        const row=JSON.parse(fs.readFileSync(file,"utf8"));
        if(row.schema===SCHEMA&&row.day?.date===date&&!row.day.pending&&!row.day.forecast&&!row.day.historyPreview&&
           Array.isArray(row.day.entries)&&Array.isArray(row.day.gaps)&&row.tasks&&Number.isFinite(row.checked)&&
           row.day.entries.every(entry=>row.tasks[entry.id])&&(key==="legacy"||archiveKey(row)===key)){
          if(!previous||previous.checked<=row.checked){rows.set(key,row);this.fileStamps.set(row,stamp);}
        }else rows.delete(key);
      }catch{/* No usable confirmed row at this path. */}
    }
    load(path.join(this.folder,date+".json"),"legacy");
    try{
      for(const file of fs.readdirSync(dir)){
        const key=file.slice(0,-5);
        if(/^(account|projects)-[a-f0-9]{64}\.json$/.test(file))load(path.join(dir,file),key);
      }
    }catch{/* Earlier releases only had a single file per date. */}
    if(rows.size)this.cacheRows(date,rows);
    return rows;
  }
  cacheRows(date,rows){
    this.recent.delete(date);this.recent.set(date,rows);
    if(this.recent.size>70)this.recent.delete(this.recent.keys().next().value);
  }
  keep(row){
    const key=archiveKey(row);
    if(!key)return;
    const date=row.day.date,rows=this.rows(date);rows.set(key,row);this.cacheRows(date,rows);
  }
  read(date,scope){
    if(!validDate(date))return;
    const rows=[...this.rows(date).values()].sort((a,b)=>b.checked-a.checked);
    if(!scope){
      if(rows.length===1||rows.length&&ownerOf(rows[0])&&rows.every(row=>ownerOf(row)===ownerOf(rows[0])))return rows[0];
      return;
    }
    const {account,projects={}}=scope;
    const matched=[];
    const otherProjects=new Set(rows.filter(row=>ownerOf(row)&&ownerOf(row)!==account).flatMap(projectIds));
    for(const row of rows){
      const recorded=ownerOf(row);
      const key=!recorded&&archiveKey(row);
      if(!recorded&&!key)continue;
      let owner=recorded;
      // Preserve the original legacy JSON. A small exclusive claim prevents ambiguous re-adoption.
      const dir=path.join(this.folder,date);
      if(key&&!this.claimKeys.has(row))this.claimKeys.set(row,digest(JSON.stringify([key,row.checked,row.day,row.tasks])));
      const claim=key&&path.join(dir,this.claimKeys.get(row)+".owner");
      if(claim){
        try{owner=fs.readFileSync(claim,"utf8");if(!owner)continue;}catch(error){if(error.code!=="ENOENT")continue;}
      }
      if(owner&&account){
        if(owner!==account)continue;
      }else if(!linkedProjects(row,projects))continue;
      if(!owner&&account){
        if(!projectIds(row).some(id=>Object.hasOwn(projects,id)&&!otherProjects.has(id)))continue;
        try{
          fs.mkdirSync(dir,{recursive:true,mode:0o700});
          fs.writeFileSync(claim,account,{flag:"wx",mode:0o600});owner=account;
        }catch(error){
          if(error.code!=="EEXIST")continue;
          try{owner=fs.readFileSync(claim,"utf8");}catch{continue;}
          if(owner!==account)continue;
        }
      }
      // An inferred owner may only contribute labels from this snapshot's real project IDs.
      const safe=recorded?row:{...row,
        projects:Object.fromEntries(Object.entries(row.projects||{}).filter(([id])=>Object.hasOwn(projects,id))),
        colors:Object.fromEntries(Object.entries(row.colors||{}).filter(([id])=>Object.hasOwn(projects,id)))};
      matched.push({owner,row:safe});
    }
    if(!account&&new Set(matched.map(hit=>hit.owner).filter(Boolean)).size>1)return;
    return matched[0]?.row;
  }
  remember(week,tasks,account=inbox(week)) {
    const checked=Date.parse(week?.updated);
    const declared=ownerOf({...week,tasks});
    if(!Number.isFinite(checked)||account&&declared&&account!==declared)return;
    account ||= declared;
    for(const day of week.days) {
      if(!validDate(day.date)||day.pending||day.forecast||day.historyPreview||
         !Array.isArray(day.entries)||day.entries.some(e=>!tasks?.[e.id]))continue;
      const records=Object.fromEntries(day.entries.map(e=>[e.id,tasks[e.id]]));
      const row={schema:SCHEMA,checked,day,tasks:records,projects:week.projects,colors:week.colors,account};
      const key=archiveKey(row);
      if(!key)continue;
      const rows=this.rows(day.date);
      if(rows.get(key)?.checked>=checked)continue;
      rows.set(key,row);this.cacheRows(day.date,rows);
      const dir=path.join(this.folder,day.date),dest=path.join(dir,key+".json"),tmp=dest+"."+randomUUID()+".tmp";
      try {
        fs.mkdirSync(dir,{recursive:true,mode:0o700});
        fs.writeFileSync(tmp,JSON.stringify(row),{mode:0o600,flag:"wx"});fs.renameSync(tmp,dest);
      } catch {
        try{fs.unlinkSync(tmp);}catch{}
      }
    }
  }
  range(first,model,now=Date.now(),count=7,source) {
    const tasks={},projects={},colors={},partialTasks={};
    const snapshot=source&&this.snapshot(source);
    const archived=source?.calendarPickers?.archivedProjects||{};
    const scope={account:snapshot?.account||inbox(model),projects:{...archived,...model?.projects}};
    let fresh=true,oldest=Infinity;
    const days=dates(first,count).map(date=>{
      const row=this.read(date,scope);
      if(!row){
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
    // A cached week may predate the archive. Keep its history without restoring list choices.
    for(const pid of Object.keys(archived))delete projects[pid];
    for(const [id,row] of Object.entries(tasks))if(Object.hasOwn(archived,row.pid))tasks[id]={...row,historyOnly:true};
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
        const resultScope={...week,tasks},owner=ownerOf(resultScope);
        if(snapshot){
          const identified=snapshot.account&&owner;
          if(identified?snapshot.account!==owner:!linkedProjects(resultScope,{...source.calendarPickers?.archivedProjects,...source.week?.projects}))throw Error("Calendar account changed.");
        }
        this.remember(week,tasks,snapshot?.account||owner);
        return result;
      }).finally(()=>requests.delete(key));
      requests.set(key,request);
    }
    return request;
  }
}
module.exports={CalendarHistory};
