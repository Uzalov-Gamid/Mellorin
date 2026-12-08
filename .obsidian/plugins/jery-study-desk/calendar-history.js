const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {createHash,randomUUID} = require("node:crypto");

const SCHEMA = 1, FRESH_MS = 5 * 60000;
const validDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date);
function dates(first, count) {
  const start = Date.parse(first+"T00:00:00Z");
  return Array.from({length:count},(_,i)=>new Date(start+i*86400000).toISOString().slice(0,10));
}
class CalendarHistory {
  constructor(vault, folder) {
    this.folder = folder || path.join(os.homedir(),".local/state/jery/calendar",
      "history-"+createHash("sha256").update(vault).digest("hex").slice(0,16));
    this.recent = new Map();
    this.requests = new Map();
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
      if(row.schema!==SCHEMA || row.day?.date!==date || !Array.isArray(row.day.entries) ||
        !Array.isArray(row.day.gaps) || !row.tasks || !Number.isFinite(row.checked) ||
        row.day.entries.some(e=>!row.tasks[e.id]))return;
      this.keep(row);return row;
    } catch {return;}
  }
  remember(week,tasks) {
    const checked=Date.parse(week?.updated);
    if(!Number.isFinite(checked))return;
    for(const day of week.days) {
      if(!validDate(day.date) || day.pending || day.forecast || day.historyPreview ||
        !Array.isArray(day.entries) || day.entries.some(e=>!tasks?.[e.id]) || this.read(day.date)?.checked>=checked)continue;
      const records=Object.fromEntries(day.entries.map(e=>[e.id,tasks[e.id]]));
      const row={schema:SCHEMA,checked,day,tasks:records,projects:week.projects,colors:week.colors};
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
  range(first,model,now=Date.now(),count=7) {
    const tasks={},projects={},colors={};
    let fresh=true,oldest=Infinity;
    const days=dates(first,count).map(date=>{
      const row=this.read(date);
      if(!row){fresh=false;return {date,pending:true,entries:[],gaps:[],zones:[]};}
      oldest=Math.min(oldest,row.checked);
      fresh &&= now-row.checked>=0 && now-row.checked<FRESH_MS;
      Object.assign(tasks,row.tasks);Object.assign(projects,row.projects);Object.assign(colors,row.colors);
      return row.day;
    });
    const updated=Number.isFinite(oldest)?new Date(oldest).toISOString():model?.updated;
    return {week:{...model,updated,projects:{...projects,...model?.projects},colors:{...colors,...model?.colors},days},tasks,fresh};
  }
  revalidate(date, load, count=7) {
    const key=date+"/"+count;
    let request=this.requests.get(key);
    if(!request){
      request=Promise.resolve().then(load).then(result=>{
        const {tasks,...week}=result;
        this.remember(week,tasks);
        return result;
      }).finally(()=>this.requests.delete(key));
      this.requests.set(key,request);
    }
    return request;
  }
}
module.exports={CalendarHistory};
