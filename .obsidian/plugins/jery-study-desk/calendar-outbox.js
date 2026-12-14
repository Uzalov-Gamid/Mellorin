// Keep the user's intent until both TickTick and a subsequent calendar snapshot agree.
const fs = require("fs");
const path = require("path");
const os = require("os");
const {visualChecklist,mergeChecklist,completedEditHistory,detailKeys,detailValue,detailEqual,repeatBasis}=require("./calendar-details");
const {arrangeStamp,shiftOccurrence} = require("./calendar-projection");
const {createHash, randomUUID} = require("crypto");

const boardSync=require("./calendar-board-sync");
const OPERATIONS = new Set(["board", "metadata", "create", "update", "delete", "unschedule", "move", "occurrence-move", "series-edit"]);
const FIELDS = ["title", "body", "priority", "allDay", "start", "end", "repeatFlag", "reminders", "timeZone", "repeatFrom", ...detailKeys];
// Earlier versions persisted Russian error messages in the outbox.
const LEGACY_TERMINAL = /изменилась|перемещена|закрыта|уже есть|проверь (?:название|дату|время|правило|список|приоритет)|некорректн|подтверди(?:ть)? (?:перенос|удаление|изменение)|выбери действие|у задачи есть подзадачи|предыдущая запись|заданы правилом|должно быть|недоступна|не найдена|конфликт/i;
const TERMINAL_ERROR = /conflict|(?:task|history|subtasks) changed|task moved|task (?:was |has already been )closed|already exists in this list|check the (?:title|date|time(?! zone)|recurrence rule|list|priority|reminder time|task (?:list|title)|occurrence (?:date|time))|invalid (?:tag|task|relationship|interval|parent|original)|confirm (?:moving|deletion|the status change)|choose an action|this task has subtasks|previous change is awaiting|recurrence rule determines|end must be|(?:parent task|task) is unavailable|task not found/i;
const copy = value => JSON.parse(JSON.stringify(value));
const REPEAT_UNDO_MS = 8000;

function noteUpdate(req) {
  return req.kind==="NOTE" || (req.baseTask?.kind || req.baseTask?.ticktickSnapshot?.kind)==="NOTE";
}

function fieldValue(row, field) {
  if (field === "start" || field === "end") {
    const value = row[field] || row[field === "start" ? "end" : "start"];
    return value ? Date.parse(value) : null;
  }
  if(field==="repeatFrom")return repeatBasis(row);
  if (field === "reminders") return JSON.stringify([...(row.reminders || [])].sort());
  return row[field];
}

function same(left, right, field) {
  if(detailKeys.includes(field))return detailEqual(left,right,field);
  return fieldValue(left, field) === fieldValue(right, field);
}

const SCHEDULE = ["start", "end", "allDay"];
const SCALAR_FIELDS = FIELDS.filter(field => !SCHEDULE.includes(field));
const DISPLAY_FIELDS = ["schedule", ...SCALAR_FIELDS];
const FIELD_NAMES = {schedule:"schedule", title:"title", body:"description", priority:"priority",
  repeatFlag:"recurrence rule", reminders:"reminders", timeZone:"time zone", tags:"tags", columnId:"section", checklist:"checklist",repeatFrom:"recurrence base"};

function includesField(row, field) {
  return field === "schedule" ? SCHEDULE.every(key => Object.hasOwn(row, key)) : Object.hasOwn(row, field);
}

function valueOf(row, field) {
  return field === "schedule" ? {start:row.start || row.end || null, end:row.end || row.start || null,
    allDay:!!row.allDay} : row[field];
}

function sameField(left, right, field) {
  return field === "schedule" ? SCHEDULE.every(key => same(left, right, key)) : same(left, right, field);
}

function setField(row, field, source) {
  if (field === "schedule") Object.assign(row, valueOf(source, field));
  else row[field] = source[field];
}

function changesMoveTarget(op,req) {
  if (["move","occurrence-move","series-edit","unschedule","delete"].includes(op)) return true;
  if (op==="metadata") return ["complete","undo-complete","reopen","abandon"].includes(req.action?.type);
  return op==="update" && (includesField(req,"schedule") && (!req.base || !sameField(req,req.base,"schedule")) ||
    Object.hasOwn(req,"repeatFlag") && req.repeatFlag!==(req.base?.repeatFlag||""));
}

function moveTarget(req) {
  const shift = value => new Date(Date.parse(value) + req.delta * 60000).toISOString();
  return {start:shift(req.start || req.end), end:shift(req.end || req.start), allDay:!!req.allDay};
}

function freezeTree(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
  return value;
}

// Keep one override per occurrence, and one absolute target for consecutive unsent
// moves. An attempted remote write retains its request and its recovery receipt.
function combineMove(state, next) {
  const {op,req}=next;
  if (op!=="move" && op!=="occurrence-move") return false;
  const id=next.remoteId || req.id, occurrence=op==="occurrence-move";
  for (let i=state.entries.length-1; i>=0; i--) {
    const before=state.entries[i], old=before.req;
    if ((before.remoteId || old.id)!==id) continue;
    if (before.op!==op || before.wire || before.attempts || (before.status!=="local" && before.status!=="pending")) return false;
    let delta;
    if (occurrence) {
      // sourceAt disambiguates two repeats moved to the same time. Without it,
      // keep legacy records separate rather than accidentally folding neighbours.
      if (req.sourceAt==null) return false;
      if (String(req.sourceAt)!==String(old.sourceAt ?? old.at)) continue;
      if (Number(req.at)!==Number(old.at)+old.delta*60 || old.start!==req.start || old.end!==req.end) return false;
      delta=old.delta+req.delta;
    } else {
      const target=moveTarget(old);
      if (!sameField(target,req,"schedule") || old.rule!==req.rule) return false;
      delta=old.delta+req.delta;
      if (!Number.isInteger(delta) || !delta || Math.abs(delta)>7*1440) return false;
    }
    old.delta=delta;
    if (occurrence) {
      if (req.occurrenceAllDay!=null) old.occurrenceAllDay=req.occurrenceAllDay;
      if (req.occurrenceMinutes!=null) old.occurrenceMinutes=req.occurrenceMinutes;
    }
    (before.mergedKeys ||= []).push(next.key);
    return true;
  }
  return false;
}

// These move errors are raised before the backend issues a write. Reconstruct the
// absolute drop target from the original drag rather than applying its delta twice.
function canRebase(entry) {
  return entry.status==="conflict" && !entry.manualReview && entry.op==="move" &&
    /^(?:The task changed in TickTick\. Refresh the calendar\.|Задача изменилась в TickTick\. Обнови календарь\.)$/i.test(entry.error);
}

function sameCompletedTask(req,live) {
  return req.baseTask?.status===0 && !req.baseTask.historyOnly && !req.baseTask.recurrence?.repeatFlag &&
    !req.baseTask.repeatFlag && !req.rule && !req.repeatFlag && !req.series &&
    !live.series && live.status===2 && !live.deleted && !!live.completedTime;
}

function metadataPreflight(entry,message) {
  if(entry.op!=="metadata" || entry.req.series || entry.req.action?.arrangeDay || !entry.req.before)return false;
  return /^(?:Confirm completion of the selected task\.|Confirm the status change for the selected task\.|Confirm reopening the selected occurrence\.|The task changed in TickTick\. Check its parent task\.|The task moved to a different list\.|Conflict: the selected task or occurrence changed in TickTick\.|Conflict: the task date changed in TickTick\.)$/i.test(message);
}

function pendingAbsoluteWrite(entry,message) {
  return !!entry.wire && !entry.req.series && (entry.op==="move" && !entry.req.rule ||
    ["update","unschedule"].includes(entry.op) && entry.req.base) &&
    /^(?:The previous change is awaiting confirmation|Предыдущее изменение ожидает подтверждения)/i.test(message);
}

function renewAbsoluteWrite(entry) {
  // The backend reconciled the old receipt but no longer sees its exact write.
  // Rebuild only the original local intent under a fresh idempotency key.
  entry.req.request=randomUUID();
  delete entry.wire;
  entry.rebases=(entry.rebases||0)+1;
  entry.status="pending";entry.error="";
  entry.nextTry=entry.rebases===1?0:Date.now()+Math.min(300000,5000*2**Math.min(6,entry.rebases-2));
}

const staleFields=/^(?:The task changed in TickTick\. Reopen the editor\.|Задача изменилась в TickTick\. Открой редактор заново\.|Conflict: the task details changed in TickTick\.|Conflict: the recurrence base changed in TickTick\.)$/i;

const missingList="Conflict: the original list is unavailable in TickTick.";

// Only the backend's definite pre-write refusal permits retiring a wire request.
// In particular, do not replay status changes or deletes against a replacement.
function redirectRejectedCreate(state,entry,batch){
  if(entry.op!=="create" || !entry.wire || entry.originalPid || entry.remoteId ||
      entry.error!=="List item was not created. "+missingList)return false;
  const {id,pid}=entry.req;
  if(!id.startsWith("local-") || state.aliases[id] || entry.req.duplicateOf || entry.req.restoredFrom ||
      entry.req.columnId || entry.req.repeatFlag || entry.wire.pid!==pid)return false;
  const later=state.entries.slice(state.entries.indexOf(entry)+1).filter(e=>e.req.id===id);
  if(later.some(e=>e.op!=="update" || !e.req.base || e.req.history || e.req.series || e.wire ||
      e.status!=="pending" || e.remoteId || e.attempts || batch && !batch.has(e.key)))return false;
  const moves=later.filter(e=>e.req.targetPid && e.req.targetPid!==e.req.pid);
  if(moves.length!==1 || moves[0].req.pid!==pid)return false;
  const target=moves[0].req.targetPid;
  // Keep the local ID, later edits and original receipt. The new list needs a
  // distinct backend request because the receipt fingerprints the entire wire.
  entry.originalPid=pid;
  entry.req={...entry.req,pid:target,request:randomUUID()};
  delete entry.wire;
  Object.assign(entry,{status:"pending",nextTry:0,attempts:0,error:""});
  for(const item of later)if(item.req.pid===pid)item.req.pid=target;
  return true;
}

function retryReceipt(entry, message) {
  if(!entry.wire)return false;
  if(entry.op==="delete" && entry.wire.id===entry.wire.confirmedId)
    return /previous change is awaiting confirmation|has not confirmed deletion|предыдущее изменение|не подтвердил удаление/i.test(message);
  if(entry.op==="create")return !message.endsWith(missingList) &&
    /list item creation started|copy creation started|создание копии начато|previous change is awaiting confirmation/i.test(message);
  return entry.op==="series-edit" && /series split started|разделение серии начато/i.test(message);
}

// Keep phone-only membership changes. Identified checklist items can change on
// both devices: choose the local value only for the item properties it edited.
function mergeDetail(field, before, desired, current) {
  if(field==="tags"){
    const retained=current.filter(tag=>!before.includes(tag) || desired.includes(tag));
    return [...new Set([...retained,...desired.filter(tag=>!before.includes(tag))])];
  }
  return field==="checklist"?mergeChecklist(before,desired,current):desired;
}

// A form in another window may still hold the provisional item IDs after
// the receipt itself has been acknowledged and removed from the queue.
function remapChecklistRequest(req,aliases){
  if(!aliases)return;
  const remap=items=>items.map(item=>Object.hasOwn(aliases,item.id)?{...item,id:aliases[item.id]}:item);
  for(const row of [req,req.base,req.baseTask,req.changes]){
    if(Array.isArray(row?.checklist))row.checklist=remap(row.checklist);
    if(Array.isArray(row?.ticktickSnapshot?.items))row.ticktickSnapshot.items=remap(row.ticktickSnapshot.items);
  }
}

function splitIds(entry) {
  return new Set([entry.req.id,entry.remoteId,"local-series-"+entry.key,"local-series-tail-"+entry.key,
    ...(entry.req.ats||[]).map(at=>"local-series-"+entry.key+"-"+at),
    ...(entry.expected||[]).map(row=>row.id)].filter(Boolean));
}

// Legacy local-only drags keep their storage policy after a verified split.
// Move their identity to the matching new series; never turn them into writes.
function rehomeOverrides(entries,split,tasks,remove) {
  const {req}=split, id=split.remoteId||req.id, cut=Number(req.at);
  const originalStart=Date.parse(req.base.start||req.base.end);
  const byDisplay=new Map();
  for(const item of entries){
    if(item.op!=="occurrence-move" || item.detached || (item.remoteId||item.req.id)!==id)continue;
    const old=item.req, base=old.baseTask||old;
    const zone=req.base.recurrence?.timeZone||req.baseTask?.recurrence?.timeZone;
    const adjust=value=>shiftOccurrence(Number(value)*1000,Date.parse(base.start||base.end),originalStart,zone)/1000;
    const at=adjust(old.at);
    const source=old.sourceAt==null ? byDisplay.get(at)??at : adjust(old.sourceAt);
    byDisplay.set(at+old.delta*60,source);
    if(req.scope==="selected"){
      const slice=split.expected.find(row=>source>=Number(row.fromAt) && (row.untilAt==null||source<Number(row.untilAt)));
      if(!slice)continue;
      if(slice.selected){remove.add(item.key);continue;}
      const row=tasks?.[slice.id];
      if(!row)continue;
      item.remoteId=slice.id;
      Object.assign(old,{id:slice.id,pid:row.pid,at:String(at),sourceAt:String(source),
        start:row.start||row.end,end:row.end||row.start,baseTask:row});
      continue;
    }
    if(source<cut && req.scope!=="all")continue;
    if(source===cut && !req.keepAnchorOverride && (req.scope!=="all" || req.changes.start)){remove.add(item.key);continue;}
    const target=req.scope==="one" ? split.tailId : split.branchId;
    const row=tasks?.[target];
    const originalRule=req.base.repeatFlag || req.baseTask?.recurrence?.repeatFlag;
    if(!row || req.scope!=="one" && req.changes.repeatFlag!=null && req.changes.repeatFlag!==originalRule){
      item.detached=true;
      item.error="This local move referred to an earlier recurrence rule.";
      continue;
    }
    const shift=value=>req.scope!=="one" && req.changes.start ?
      shiftOccurrence(value*1000,cut*1000,Date.parse(req.changes.start),zone,req.changes.timeZone||zone)/1000 : value;
    item.remoteId=target;
    old.id=target; old.pid=row.pid; old.at=String(shift(at)); old.sourceAt=String(shift(source));
    old.start=row.start||row.end; old.end=row.end||row.start; old.baseTask=row;
  }
}

function settleSeries(state,entry,rows) {
  const remove=new Set([entry.key]);
  rehomeOverrides(state.entries,entry,rows,remove);
  state.seriesRows ||= {};
  const confirmedAt=Date.now();
  for(const row of Object.values(rows))state.seriesRows[row.id]={row,confirmedAt};
  state.entries=state.entries.filter(item=>!remove.has(item.key));
}

function validateScoped(req) {
  if (!["one","selected","future","all"].includes(req.scope) || !Number.isSafeInteger(Number(req.at)) ||
      Number(req.at)<=0 || !req.base || !req.changes || Array.isArray(req.changes))
    throw Error("Check the selected occurrence and its changes.");
  if(req.scope==="selected"){
    if(!Array.isArray(req.ats) || req.ats.length<2 || req.ats[0]!==req.at ||
        !Array.isArray(req.occurrences) || req.occurrences.length!==req.ats.length ||
        req.ats.some((at,i)=>!Number.isSafeInteger(Number(at)) || Number(at)<=0 ||
          i>0 && Number(at)<=Number(req.ats[i-1]) || at!==req.occurrences[i]?.at))
      throw Error("Check the selected occurrence dates.");
    for(const {changes} of req.occurrences){
      if(!changes || Object.keys(changes).length!==3 || typeof changes.allDay!=="boolean" ||
          !Number.isFinite(Date.parse(changes.start)) || !(Date.parse(changes.end)>=Date.parse(changes.start)))
        throw Error("Check the time of each occurrence.");
    }
  }
  const keys=Object.keys(req.changes);
  if (!keys.length || keys.some(key=>!FIELDS.includes(key) && key!=="targetPid"))
    throw Error("Check the modified occurrence fields.");
  if (SCHEDULE.some(key=>keys.includes(key))) {
    const {start,end,allDay}=req.changes;
    if (typeof allDay!=="boolean" || !Number.isFinite(Date.parse(start)) || !(Date.parse(end)>=Date.parse(start)))
      throw Error("Check the occurrence date and time.");
  }
}

function readState(file) {
  try {
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    if (state.schema !== 1 || !Array.isArray(state.entries) || !state.aliases || typeof state.aliases !== "object")
      throw Error("Could not read the calendar queue format.");
    return state;
  } catch (error) {
    if (error.code === "ENOENT") return {schema: 1, entries: [], aliases: {}};
    throw error;
  }
}

function store(file, state) {
  const folder = path.dirname(file);
  fs.mkdirSync(folder, {mode: 0o700, recursive: true});
  const temp = file + "." + randomUUID() + ".tmp";
  let fd;
  try {
    fd = fs.openSync(temp, "wx", 0o600);
    fs.writeFileSync(fd, JSON.stringify(state), "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temp, file);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(temp); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
}

function discardKeys(entries, key) {
  const index = entries.findIndex(entry => entry.key === key);
  if (index < 0) return [];
  const selected = entries[index];
  const id = selected.remoteId || selected.req.id;
  const chain = entries.slice(index).filter(e => (e.remoteId || e.req.id) === id);
  if (selected.op !== "occurrence-move") return chain.map(e => e.key);
  // The next drag stores the displayed time. Use an offset from the series
  // anchor so later whole-series edits do not break the chain of this occurrence.
  let expected, original;
  const keys = [];
  for (const entry of chain) {
    if (entry.op === "delete" || entry.op === "unschedule") break;
    if (entry.op !== "occurrence-move") continue;
    const req = entry.req;
    const anchor = Date.parse(req.baseTask?.start || req.baseTask?.end || req.start || req.end) || 0;
    const offset = Number(req.at) * 1000 - anchor;
    const source = req.sourceAt == null ? null : Number(req.sourceAt) * 1000 - anchor;
    if (keys.length && (source == null ? expected !== offset : original !== source)) continue;
    if (!keys.length) original = source ?? offset;
    keys.push(entry.key);
    expected = offset + req.delta * 60000;
  }
  return keys;
}

class CalendarOutbox {
  constructor(plugin, options = {}) {
    this.plugin = plugin;
    const vault = plugin.app?.vault?.adapter?.getBasePath?.();
    if (!options.path && !vault) throw Error("Local calendar storage was not found.");
    this.file = options.path || path.join(os.homedir(), ".local/state/jery/calendar",
      "outbox-" + createHash("sha256").update(vault).digest("hex").slice(0, 16) + ".json");
    this.remote = options.remote || ((op, req) => plugin.command(op==="board"
      ?["calendar-board",JSON.stringify(req)]:["calendar-edit",op,JSON.stringify(req)]));
    this.onChange = options.onChange || (() => {});
    this.onSynced = options.onSynced || (() => {});
    this.sendImmediately = options.sendImmediately || (() => true);
    this.online = () => {
      if (this.sendImmediately()) this.retry(undefined, false, this.sendImmediately).catch(() => this.schedule(30000));
    };
    this.state = readState(this.file);
    this.enabled = false;
    this.worker = null;
    this.timer = null;
    this.snapshotChecks = new Map();
    this.confirmedRanges = new Map();
    this.confirmedChecks = new Map();
  }

  list() {
    if (!this.visibleEntries) this.visibleEntries=freezeTree(this.state.entries.map(({wire, mergedKeys, ...entry}) =>
      copy({...entry,...(wire ? {wire} : {}),status:canRebase(entry) ? "pending" : entry.status})));
    return this.visibleEntries;
  }

  // A refresh can see individual rows before a multi-occurrence write completes.
  // The backend's atomic checkpoint identifies just the rows belonging to this drag.
  previewEntries(updated) {
    // Older open ranges can outlive a full refresh. Use the verified record
    // until the particular range has caught up with that snapshot.
    const rows=new Map();
    const rangeTime=Date.parse(updated);
    for(const [id,item] of this.confirmedRanges){
      if(Number.isFinite(rangeTime) && rangeTime<item.snapshotTime)rows.set(id,item);
    }
    for(const [id,item] of Object.entries(this.state.seriesRows||{}))rows.set(id,item);
    let entries=this.list();
    if(this.state.sectionAliases)entries=entries.map(e=>{
      const req=boardSync.canonicalRequest(e.req,this.state.sectionAliases);
      return req===e.req?e:{...e,req};
    });
    if(rows.size)entries=[...Array.from(rows.values(),({row,confirmedAt})=>({op:"confirmed-row",req:{id:row.id},record:row,confirmedAt})),...entries];
    if (!entries.some(e=>e.req.scope==="selected" && e.wire && !e.expected)) return entries;
    return entries.map(e=>{
      if(e.req.scope!=="selected" || !e.wire || e.expected ||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(e.key)) return e;
      const receipt=path.join(path.dirname(this.file),"series-"+e.key+".json");
      try {
        const saved=JSON.parse(fs.readFileSync(receipt,"utf8"));
        if(saved.result?.id===e.req.id)
          return {...e,stagedIds:saved.result.expected?.map(part=>part.id)};
        if(saved.source?.id!==e.req.id || !saved.ranges) return e;
        const stagedIds=Object.values(saved.parts).map(part=>part.id||part.stageId).filter(Boolean);
        return {...e,stagedIds};
      } catch(error) {
        if(error.code!=="ENOENT") console.warn("JERY: the move status has not been read yet.");
        return e;
      }
    });
  }

  // All journal edits run synchronously within the owning plugin instance. Re-read
  // before committing so an older renderer returning after plugin reload cannot
  // replace edits accepted in the new renderer.
  change(edit, kind="data") {
    const state = readState(this.file);
    const changed = edit(state);
    if (changed) store(this.file, state);
    this.state = state;
    this.visibleEntries = null;
    if (changed && kind!=="silent") {
      try { this.onChange(typeof changed === "string" ? changed : kind); }
      catch (error) { console.error("JERY: could not refresh the calendar queue view.", error); }
    }
    return changed;
  }

  enqueueBoard(requests){
    const edits=requests.map(boardSync.boardEdit);
    this.enqueueBatch(edits);
    return edits.map(({req})=>({id:req.action==="moveCard"?req.id:(this.state.sectionAliases?.[req.columnId]||req.columnId),queued:true}));
  }

  boardDirectory(raw){
    return boardSync.directory(raw,this.list(),this.state.sectionAliases);
  }

  enqueue(op, req) {
    return this.enqueueBatch([{op,req}])[0];
  }

  // The offer belongs to this vault's queue, shared by every calendar window.
  // The inverse itself is a durable journal edit once a user presses Undo.
  offerMoveUndo(key, record) {
    const entries=this.state.entries,aliases=this.state.aliases;
    const id=aliases[record.id]||record.id;
    const index=entries.findIndex(e=>(e.remoteId||e.req.id)===id && (e.mergedKeys?.at(-1)||e.key)===key);
    const entry=entries[index];
    if (!entry || entry.status==="conflict" || !["move","update"].includes(entry.op) || record.deleted ||
        record.historyOnly || record.repeatFlag || record.recurrence?.repeatFlag || record.seriesEditPending ||
        ![0,2].includes(record.status) || entries.slice(index+1).some(e=>(e.remoteId||e.req.id)===id && changesMoveTarget(e.op,e.req))) return null;
    const before=valueOf(record,"schedule"), after=entry.op==="move" ? moveTarget(entry.req) : valueOf(entry.req,"schedule");
    if (sameField(before,after,"schedule")) return null;
    this.forgetMoveUndo(this.moveUndo);
    return this.moveUndo={key,id:record.id,before,after,status:record.status};
  }

  forgetMoveUndo(token) {
    if (!token || this.moveUndo!==token) return;
    this.moveUndo=null;
    token.dismiss?.();
  }

  undoMove(token, record) {
    if (!token || this.moveUndo!==token) return false;
    const aliases=this.state.aliases;
    if (!record || (aliases[token.id]||token.id)!==(aliases[record.id]||record.id) ||
        record.deleted || record.historyOnly || record.seriesEditPending || record.status!==token.status ||
        record.repeatFlag || record.recurrence?.repeatFlag || !sameField(record,token.after,"schedule")) {
      this.forgetMoveUndo(token);
      return false;
    }
    const changed=this.change(state=>{
      const original=state.entries.find(e=>e.key===token.key || e.mergedKeys?.includes(token.key));
      if (original?.status==="conflict") return false;
      if (original?.status==="pending" && !original.attempts && !original.wire &&
          !state.entries.some(e=>e.historyAfter===original.key)) {
        if (original.mergedKeys?.length) {
          if (original.mergedKeys.at(-1)!==token.key) return false;
          original.mergedKeys.pop();
          original.req.delta=(Date.parse(token.before.start)-Date.parse(original.req.start))/60000;
        } else state.entries.splice(state.entries.indexOf(original),1);
      } else {
        const base={pid:record.pid,title:record.title,body:record.editBody??record.body??"",priority:record.priority||0,...token.after};
        const history=completedEditHistory(record);
        this.appendEdit(state,"update",{...base,...token.before,id:record.id,base,baseTask:record,
          version:record.version,undoMoveOf:token.key,...(history?{history}:{})});
      }
      return true;
    });
    this.forgetMoveUndo(token);
    if (changed) this.schedule(0);
    return !!changed;
  }

  moveUnsentOccurrence(record,changes) {
    this.change(state=>{
      const entry=state.entries.find(item=>item.key===record.pendingMoveKey);
      if(!entry || record.id!=="local-series-"+entry.key || entry.op!=="series-edit" || entry.req.scope!=="one" ||
          entry.status!=="pending" || entry.wire || entry.attempts || !sameField(entry.req.changes,record,"schedule"))
        throw Error("The occurrence changed. Pick up its current calendar card again.");
      const req={...entry.req,changes:{...entry.req.changes,...changes}};
      validateScoped(req);
      entry.req=req;
      return true;
    });
    this.schedule(0);
  }

  undoCompletion(req) {
    if (req.confirmedId!==req.id || req.action?.type!=="undo-complete" || req.before?.status!==2)
      throw Error("Confirm reopening this occurrence.");
    this.change(state=>{
      const id=state.aliases[req.id]||req.id;
      const taskEntries=state.entries.filter(e=>(e.remoteId||e.req.id)===id);
      const last=taskEntries.findLast(e=>
        ["complete","undo-complete"].includes(e.req.action?.type) && e.req.action.at===req.action.at);
      if (last?.req.action.type==="undo-complete") {
        if (last.status==="conflict") throw Error(last.error);
        return false;
      }
      if (last && req.completionKey && req.completionKey!==last.key)
        throw Error("The completion changed. Check this occurrence again.");
      if (last && taskEntries.at(-1)===last && last.status==="pending" && !last.wire && !last.attempts) {
        state.entries.splice(state.entries.indexOf(last),1);
        return true;
      }
      const {completionKey,...intent}=req;
      const key=last?.key || completionKey;
      if (key) intent.action={...req.action,completionRequest:key};
      return this.appendEdit(state,"metadata",intent).changed;
    });
    this.schedule(0);
    return true;
  }

  enqueueBatch(edits, updateBlocks) {
    const results=[];
    const token=this.moveUndo;
    let replacesMove=false;
    this.change(state=>{
      let changed=false;
      for (const {op,req} of edits) {
        const append=this.appendEdit(state,op,req);
        changed ||= append.changed;
        if (token && append.changed && append.id===(state.aliases[token.id]||token.id) && changesMoveTarget(op,req)) replacesMove=true;
        results.push({id:append.id,operation:op,queued:op!=="occurrence-move"});
      }
      // Commit the local block frames and their TickTick intents in the same journal write.
      if (updateBlocks) {
        state.blocks = updateBlocks(state.blocks);
        changed = true;
      }
      return changed;
    });
    if (replacesMove) this.forgetMoveUndo(token);
    if (results.some(result=>result.queued)) this.schedule(0);
    return results;
  }

  appendEdit(state, op, input) {
    if (!OPERATIONS.has(op)) throw Error("Unknown calendar action.");
    const req = copy(input);
    if(op==="update" && noteUpdate(req)) req.kind="NOTE";
    const key = req.request || randomUUID();
    req.request = key;
    if (op === "create") req.id = "local-" + key;
    if (!req.id || !req.pid) throw Error("Specify a task and a list.");
    if (op === "series-edit") validateScoped(req);
    if (op === "delete" && req.confirmedId !== req.id) throw Error("Confirm deletion of the selected task.");
    if (op === "occurrence-move") req.sourceAt ??= req.at;
    const existing = state.entries.find(entry => entry.key === key || entry.mergedKeys?.includes(key));
    if (existing) {
      if ((existing.originalOp || existing.op) !== op || existing.req.id !== req.id || (existing.originalPid || existing.req.pid) !== req.pid)
        throw Error("This entry ID is already in use.");
      return {id:existing.remoteId || existing.req.id, changed:false};
    }
    const remoteId = state.aliases[req.id];
    const id = remoteId || req.id;
    remapChecklistRequest(req,state.checklistAliases?.[id]);
    if (state.entries.some(e=>e.op==="series-edit" && splitIds(e).has(id)))
      throw Error("Series change saved. You can edit it again after syncing.");
    const entry = {key, op, req, status: op === "occurrence-move" ? "local" : "pending",
      error: "", attempts: 0, nextTry: 0};
    if (op==="metadata" && req.series && req.action.type==="complete") {
      entry.undoUntil=Date.now()+REPEAT_UNDO_MS;
      entry.nextTry=entry.undoUntil;
    }
    if (req.history && !req.version) {
      const previous=state.entries.findLast(item=>(item.remoteId || item.req.id)===id && item.status!=="local");
      const followsCompletion=previous?.op==="metadata" && previous.req.action?.type==="complete" &&
        !previous.req.series && previous.req.pid===req.pid;
      const priorHistory=previous?.req.history;
      if (!followsCompletion && (!priorHistory || !["update","unschedule"].includes(previous.op) ||
          Object.hasOwn(req.history,"completedTime") && Object.hasOwn(priorHistory,"completedTime") &&
          priorHistory.completedTime!==req.history.completedTime))
        throw Error("Wait for TickTick to confirm the previous change to task history.");
      if (!Object.hasOwn(req.history,"completedTime")) {
        if(priorHistory)req.history={...priorHistory};
        else if(Object.hasOwn(previous,"completedTime"))req.history={completedTime:previous.completedTime};
      }
      if (previous.remoteVersion) req.version=previous.remoteVersion;
      else entry.historyAfter=previous.key;
    }
    if (remoteId) entry.remoteId = remoteId;
    if (!combineMove(state,entry)) state.entries.push(entry);
    return {id,changed:true};
  }

  start() {
    if (this.enabled) return;
    this.enabled = true;
    this.change(state=>{
      let changed=false;
      for(const entry of state.entries){
        if(entry.status!=="conflict")continue;
        if(pendingAbsoluteWrite(entry,entry.error)){renewAbsoluteWrite(entry);changed=true;continue;}
        if(this.canRetryCompletedEdit(entry))entry.req.history=completedEditHistory(entry.req.baseTask);
        else if(["update","unschedule"].includes(entry.op) && entry.req.base && entry.wire && staleFields.test(entry.error)){
          delete entry.wire;
        }else if(metadataPreflight(entry,entry.error)){
          delete entry.wire;entry.refreshMetadata=true;
        }else if(entry.op==="series-edit" && entry.wire &&
            (/^(?:The task changed in TickTick\. Check the modified series field\.|Conflict: the series details changed in TickTick\.)$/i.test(entry.error) ||
             entry.req.changes?.targetPid && !entry.req.changes.columnId && entry.error==="The task changed in TickTick. Check the series list.")){
          if(entry.checkedSeriesPriority)continue;
          entry.checkedSeriesPriority=true;
        }else if(!retryReceipt(entry,entry.error)){
          if(!this.rejectedBeforeWrite(entry))continue;
          entry.checkedLegacyPriority=true;
        }
        entry.status="pending";entry.error="";entry.nextTry=0;changed=true;
      }
      return changed;
    },"status");
    globalThis.addEventListener?.("online", this.online);
    const pending=this.candidates();
    const recovering = this.state.entries.some(entry => entry.status === "sending");
    this.schedule(recovering ? 0 : Math.min(...pending.map(entry => entry.nextTry)) - Date.now());
  }

  stop() {
    this.forgetMoveUndo(this.moveUndo);
    this.enabled = false;
    clearTimeout(this.timer);
    globalThis.removeEventListener?.("online", this.online);
  }

  schedule(delay) {
    if (!this.enabled || this.worker) return;
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.sendImmediately() || !Number.isFinite(delay)) return;
    this.timer = setTimeout(() => { this.flush(this.sendImmediately).catch(() => this.schedule(30000)); }, Math.max(0, delay));
    this.timer.unref?.();
  }

  acknowledge(keys,tasks,updated) {
    const seen = new Set(keys);
    this.change(state => {
      const remove=new Set();
      for(const item of state.entries)if(item.status==="sent" && seen.has(item.key)){
        remove.add(item.key);
        if(item.op==="series-edit")rehomeOverrides(state.entries,item,tasks,remove);
        const id=item.remoteId||item.req.id;
        // A subsequent ordinary move may already be visible in the dashboard
        // before it ever showed the intermediate split version.
        const rescheduled=item.op==="move" || item.req.action?.arrangeDay || item.op==="unschedule" || item.op==="update" && includesField(item.req,"schedule") &&
          (!item.req.base || !sameField(item.req,item.req.base,"schedule"));
        if(rescheduled || item.confirmedChecklist || state.seriesRows?.[id] || this.confirmedRanges.has(id)){
          const row=tasks?.[id],snapshotTime=Date.parse(updated);
          if(row?.version){
            const confirmedAt=item.sentAt||Date.now();
            if(Number.isFinite(snapshotTime)){
              // An open popout can repaint its previous range as soon as the shared queue clears.
              this.confirmedRanges.set(id,{row,confirmedAt,snapshotTime});
              if(state.seriesRows)delete state.seriesRows[id];
            }else{
              state.seriesRows ||= {};
              state.seriesRows[id]={row,confirmedAt};
            }
          }else if(item.op==="delete"){
            if(state.seriesRows)delete state.seriesRows[id];
            this.confirmedRanges.delete(id);
          }
        }
      }
      const kept = state.entries.filter(entry => !remove.has(entry.key));
      if (kept.length === state.entries.length) return false;
      state.entries = kept;
      return true;
    });
  }

  async legacySeriesRow(receipt,snapshot) {
    // Old receipts contain IDs but no task bodies. The split already succeeded:
    // recover today's row, including a later phone edit or a move to another list.
    const grave={id:receipt.id,pid:receipt.pid,deleted:true};
    try {
      const live=await this.remote("inspect",{id:receipt.id,pid:snapshot?.pid||receipt.pid,calendarRecord:true});
      if(live.id!==receipt.id)throw Error("TickTick returned a different task.");
      if(live.deleted)return grave;
      if(live.record?.id===live.id && live.record.pid===live.pid && live.version && live.record.version===live.version)
        return live.record;
      if(snapshot?.version && live.version===snapshot.version && live.pid===snapshot.pid)return snapshot;
    } catch(error) {
      if(/(?:task not found in TickTick|задача не найдена в TickTick)/i.test(String(error.message)))return grave;
      throw error;
    }
    throw Error("TickTick has not confirmed the series record yet.");
  }

  async reconcileSeriesRows(tasks,updated) {
    const snapshotTime=Date.parse(updated)||Date.now();
    const settled=new Map();
    for(const [id,{row,confirmedAt}] of Object.entries(this.state.seriesRows||{})){
      const snapshot=tasks[id];
      if(snapshot?.version && snapshot.version===row.version || snapshotTime>confirmedAt &&
          Date.parse(snapshot?.modifiedTime)>Date.parse(row.modifiedTime)){
        settled.set(id,{verified:row,latest:snapshot,confirmedAt});continue;
      }
      // A stale local range or two writes with the same modifiedTime cannot
      // retire a verified edit. Compare the subsequent snapshot with the live ID.
      if(snapshotTime<=confirmedAt)continue;
      const key=id+":"+row.version+":"+(snapshot?.version||"");
      if((this.confirmedChecks.get(key)||0)>Date.now())continue;
      this.confirmedChecks.set(key,Date.now()+60000);
      try{
        const live=await this.remote("inspect",{id,pid:snapshot?.pid||row.pid});
        if(snapshot?.version && live.id===id && live.version===snapshot.version ||
            !snapshot && (live.deleted || [-1,2].includes(live.status))){
          settled.set(id,{verified:row,latest:snapshot,confirmedAt});
        }
      }catch(error){
        if(!snapshot && /(?:task not found in TickTick|задача не найдена в TickTick)/i.test(String(error.message)))
          settled.set(id,{verified:row,latest:null,confirmedAt});
      }
    }
    if(!this.enabled || !settled.size)return;
    this.change(state=>{
      let changed=false;
      for(const [id,{verified,latest,confirmedAt}] of settled){
        if(state.seriesRows?.[id]?.row.version!==verified.version || state.seriesRows[id].confirmedAt!==confirmedAt)continue;
        this.confirmedRanges.set(id,{row:latest||{id,pid:verified.pid,deleted:true},snapshotTime,confirmedAt});
        delete state.seriesRows[id];
        changed=true;
      }
      if(state.seriesRows&&!Object.keys(state.seriesRows).length)delete state.seriesRows;
      return changed;
    },"silent");
  }

  // Some TickTick clients omit modifiedTime or send multiple edits in the same
  // second. A fresh read after our successful write establishes ordering even
  // for old receipts: retire the overlay only if the snapshot agrees with it.
  async reconcileSnapshot(tasks, updated, directory, duringSync = false) {
    if (!this.enabled || !tasks || (!duringSync && !this.sendImmediately())) return;
    const boardKeys=boardSync.acknowledgedSections(this.list(),directory?.sections,updated,this.state.sectionAliases);
    if(boardKeys.length)this.acknowledge(boardKeys,tasks,updated);
    if(this.state.seriesRows)await this.reconcileSeriesRows(tasks,updated);
    const groups=new Map();
    for (const e of this.state.entries) {
      if (e.status!=="sent" || boardSync.isSection(e)) continue;
      const id=e.remoteId || e.req.id;
      if (!groups.has(id)) groups.set(id,[]);
      groups.get(id).push(e);
    }
    for (const id of this.snapshotChecks.keys()) if (!groups.has(id)) this.snapshotChecks.delete(id);
    for (const [id,entries] of groups) {
      const e=entries.at(-1);
      // A full project fetch started after the verified board write. A subsequent
      // phone drag (even back to the old rank) now owns the placement.
      if(e.op==="board"){
        if(directory?.sections?.[e.req.pid] && Date.parse(updated)>e.sentAt)
          this.acknowledge(entries.map(item=>item.key),tasks,updated);
        continue;
      }
      const receipts=e.op==="series-edit" ? e.expected||[] : [{id,remoteModified:e.remoteModified,remoteVersion:e.remoteVersion,
        pid:e.remotePid || e.wire?.targetPid || e.req.targetPid || e.wire?.pid || e.req.pid}];
      if (!receipts.length || e.op!=="series-edit" && receipts.some(r=>tasks[r.id]&&!tasks[r.id].version ||
          Date.parse(tasks[r.id]?.modifiedTime)<Date.parse(r.remoteModified))) continue;
      const token=e.key+":"+receipts.map(r=>tasks[r.id]?.version||"").join(":");
      const previous=this.snapshotChecks.get(id);
      if (previous?.token===token && (previous.busy || previous.retry>Date.now())) continue;
      const check={token,busy:true,retry:0};
      this.snapshotChecks.set(id,check);
      let settled=true;
      const recovered=e.op==="series-edit"?{}:null;
      try {
        for(const receipt of receipts){
          const row=tasks[receipt.id];
          if(recovered){
            try{recovered[receipt.id]=await this.legacySeriesRow(receipt,row);}
            catch{settled=false;break;}
            continue;
          }
          if(row?.version && (Date.parse(row.modifiedTime)>Date.parse(receipt.remoteModified) ||
              row.version===receipt.remoteVersion && !e.req.history && !entries.some(item=>item.op==="metadata")))continue;
          try {
            const live=await this.remote("inspect",{id:receipt.id,pid:row?.pid || receipt.pid,...(!row?{verifyDeleted:true}:{})});
            settled=!!row && live.id===receipt.id && live.pid===row.pid && live.version===row.version;
            if (settled && e.req.history) {
              const raw=row.ticktickSnapshot||{};
              settled=row.status===live.status && (Object.hasOwn(raw,"completedTime") ?
                raw.completedTime===(live.completedTime??null) : (live.completedTime??null)===e.req.history.completedTime);
            }
            if (!row && e.req.history && e.op !== "delete") {
              // Completed rows outside the refreshed date range can only be verified by ID.
              settled=live.id===receipt.id && live.pid===receipt.pid && !live.deleted && live.status===2 &&
                live.version===e.remoteVersion && (live.completedTime??null)===e.req.history.completedTime;
            }
            // Once the write is confirmed, a later phone completion, abandonment
            // or deletion must not leave the original active card over the new snapshot.
            if(!row && live.id===receipt.id && (live.deleted || !e.req.history && [2,-1].includes(live.status)))
              settled=true;
            // The date index can lag a completed task. Keep its saved all-day
            // entry visible until a range containing the day has caught up.
            if(!row && e.req.action?.arrangeDay && live.status===2 && !live.deleted &&
                live.allDay && Date.parse(live.start||live.end)===Date.parse(arrangeStamp(e.req.action)))settled=false;
            if(settled && row && entries.some(item=>item.op==="metadata")){
              const snapshotTags=row.tags??row.ticktickSnapshot?.tags??[];
              settled=JSON.stringify([...snapshotTags].sort())===JSON.stringify([...(live.tags||[])].sort())
                && (row.parent||null)===(live.parent||null) && row.status===live.status;
            }
          } catch(error) {
            settled=!row && e.op!=="series-edit" && /(?:task not found in TickTick|задача не найдена в TickTick)/i.test(String(error.message));
          }
          if(!settled)break;
        }
      } finally {
        check.busy=false;
        check.retry=Date.now()+60000;
      }
      if (!this.enabled) return;
      if (settled && this.snapshotChecks.get(id)===check) {
        if(recovered){
          this.change(state=>{
            const item=state.entries.find(item=>item.key===e.key && item.status==="sent");
            if(!item)return false;
            settleSeries(state,item,recovered);return true;
          });
        }else this.acknowledge(entries.map(item=>item.key),tasks,updated);
        this.snapshotChecks.delete(id);
      }
    }
  }

  discardImpact(key) { return discardKeys(this.state.entries, key); }

  listItemNeedsRecovery(entry) {
    return entry.op==="create" && !entry.req.duplicateOf && !!entry.wire &&
      (/^List item creation started\./i.test(entry.error) || entry.req.kind==="NOTE" || Object.hasOwn(entry.req,"repeatFrom") ||
       detailKeys.some(key=>Object.hasOwn(entry.req,key)) || entry.req.start==null && entry.req.end==null) &&
      !/List item was not created\./i.test(entry.error);
  }

  missingCreateList(entry) {
    return entry.op==="create" && entry.status==="conflict" && entry.error?.endsWith(missingList);
  }

  retryOriginalList(key) {
    this.change(state=>{
      const entry=state.entries.find(e=>e.key===key);
      if(!entry || !this.missingCreateList(entry))return false;
      entry.status="pending";
      entry.nextTry=0;
      return true;
    });
  }

  discard(key) {
    const token=this.moveUndo;
    let discardsMove=false;
    const changed=this.change(state => {
      const keys = new Set(discardKeys(state.entries, key));
      if (!keys.size) return false;
      if (state.entries.some(e => keys.has(e.key) && (e.status === "sending" || e.status === "sent")))
        throw Error("Sending has already started. Check the task in TickTick.");
      if (state.entries.some(e=>keys.has(e.key) && this.listItemNeedsRecovery(e)))
        throw Error("List item creation may have started. Retry with the original entry.");
      if (state.entries.some(e=>keys.has(e.key) && e.req.duplicateOf && e.wire &&
          !(e.status==="conflict" && !/(?:copy creation started|создание копии начато)/i.test(e.error))))
        throw Error("Copy creation may have started. Retry with the original entry.");
      if (state.entries.some(e=>keys.has(e.key) && e.op==="series-edit" && e.wire &&
          !(/(?:Open in TickTick:|The task changed|The task was closed|Check |Открой в TickTick:|Задача изменилась|Задача закрыта|Проверь )/i.test(e.error) &&
            !/(?:series split started|разделение серии начато)/i.test(e.error))))
        throw Error("The series change may have started. Retry with the original entry.");
      discardsMove=token && state.entries.some(e=>keys.has(e.key) && (e.key===token.key || e.mergedKeys?.includes(token.key)));
      state.entries = state.entries.filter(item => !keys.has(item.key));
      return true;
    });
    if (discardsMove) this.forgetMoveUndo(token);
    return changed;
  }

  async checkDeletion(key) {
    const entry=this.state.entries.find(e=>e.key===key);
    if(entry?.op!=="delete" || entry.status!=="conflict" || !entry.wire)
      throw Error("Refresh Calendar sync to see the current deletion.");
    const result=await this.remote("check-delete",entry.wire);
    if(result?.id!==entry.wire.id || result.operation!=="delete")
      throw Error("TickTick has not confirmed deletion yet.");
    this.change(state=>{
      const current=state.entries.find(e=>e.key===key);
      if(current?.status!=="conflict" || current.op!=="delete")return false;
      current.status="sent";current.sentAt=Date.now();current.remoteId=result.id;current.error="";
      return true;
    });
    await this.onSynced();
  }

  canRetryCompletedEdit(entry) {
    const {req}=entry, record=req.baseTask;
    return entry.status==="conflict" && entry.op==="update" && !entry.wire && !req.history &&
      !!req.version && req.version===record?.version && req.id===record.id && req.pid===record.pid &&
      !req.repeatFlag && !!completedEditHistory(record) && /closed or deleted|закрыта или удалена/i.test(entry.error);
  }

  rejectedBeforeWrite(entry) {
    if(entry.wire || entry.checkedLegacyPriority)return false;
    if(entry.req.history && ["update","unschedule"].includes(entry.op) && entry.req.history.completedTime &&
        entry.error==="Task history changed in TickTick. Review the entry again.")return true;
    if(entry.op==="update" && entry.req.base)
      return /^Conflict: (?:the note's .+ was also edited|the (?:tags|section|checklist|recurrence base) (?:also )?changed) in TickTick/i.test(entry.error);
    return ["unschedule","delete"].includes(entry.op) && entry.req.base &&
      /^The task (?:changed in TickTick\. (?:Check the |Review it)|moved in TickTick\.)/.test(entry.error);
  }

  retry(key, includeConflicts = true, maySend) {
    this.change(state => {
      let changed = false;
      for (const entry of state.entries) {
        if (key && entry.key !== key) continue;
        if(this.missingCreateList(entry) && redirectRejectedCreate(state,entry)){changed=true;continue;}
        if (entry.status === "pending" || includeConflicts && entry.status === "conflict") {
          if(key && this.canRetryCompletedEdit(entry))entry.req.history=completedEditHistory(entry.req.baseTask);
          entry.status = "pending"; entry.nextTry = entry.undoUntil||0; changed = true;
        }
      }
      return changed;
    }, "status");
    return this.flush(maySend);
  }

  // One unsent edit blocks only later edits to the same task.
  candidates() {
    const seen = new Set(), pending = [];
    for (const e of this.state.entries) {
      if (e.status === "sent" || e.status === "local") continue;
      const id = boardSync.resource(e,this.state.sectionAliases,this.state.aliases);
      if (seen.has(id)) continue;
      const source=e.req.duplicateOf?.id;
      const waiting=source && (seen.has(source) || seen.has(this.state.aliases[source]));
      seen.add(id);
      if(waiting || boardSync.blocked(e,this.state.sectionAliases))continue;
      if (e.status === "pending" || canRebase(e)) pending.push(e);
    }
    return pending;
  }

  flush(maySend = () => true) {
    const allowed = () => this.enabled && maySend();
    if (!allowed()) return Promise.resolve();
    if (this.worker) return this.worker;
    clearTimeout(this.timer);
    // Edits made while a deferred batch is in flight belong to the next sync.
    const batch = this.sendImmediately() ? null : new Set(this.state.entries.map(entry => entry.key));
    const drain = async () => {
      if (!allowed()) return;
      this.change(state => {
        let changed = false;
        for (const e of state.entries) {
          if (e.status === "sending") { e.status = "pending"; changed = true; }
        }
        return changed;
      }, "status");
      await this.drain(allowed,batch);
    };
    // Obsidian pop-out windows and a reloaded plugin share a vault. Let an older
    // worker finish reconciling an uncertain write before another worker replays it.
    const locks = globalThis.navigator?.locks;
    this.worker = Promise.resolve().then(() => locks
      ? locks.request("jery-calendar-outbox:" + this.file, drain)
      : drain()).finally(() => {
      this.worker = null;
      const next = Math.min(...this.candidates().map(e => e.nextTry));
      this.schedule(next - Date.now());
    });
    return this.worker;
  }

  async conflict(key) {
    return (await this.readConflict(key)).comparison;
  }

  async readConflict(key) {
    const entry=this.state.entries.find(e=>e.key===key);
    if (!entry || entry.status!=="conflict") throw Error("The conflict is already resolved. Refresh the list.");
    const req=entry.req, id=entry.remoteId || this.state.aliases[req.id] || req.id;
    const result={key, op:entry.op, title:req.title || req.baseTask?.title || "Task", fields:[],
      liveVersion:null, canApply:false, reason:entry.error};
    if (req.history || !["move","update"].includes(entry.op) || id.startsWith("local-") ||
        !/(?:the task changed in TickTick|задача изменилась в TickTick)/i.test(entry.error)) return {comparison:result,entry};
    const live=await this.remote("inspect",{id,pid:req.pid});
    if (live.id!==id || !live.pid || !live.version)
      throw Error("TickTick returned a different task. Refresh the calendar.");
    const base=entry.op==="move" ? req : req.base;
    const desired=entry.op==="move" ? moveTarget(req) : req;
    if (!base) return {comparison:result,entry,live};
    const basePid=base.pid || req.pid;
    if (req.targetPid && req.targetPid!==basePid)
      result.fields.push({field:"pid",base:basePid,local:req.targetPid,remote:live.pid});
    for (const field of DISPLAY_FIELDS) {
      if (!includesField(desired,field) || (entry.op==="move" && field!=="schedule")) continue;
      const known=includesField(base,field);
      if (known && sameField(desired,base,field)) continue;
      result.fields.push({field,base:known ? valueOf(base,field) : null,local:valueOf(desired,field),remote:valueOf(live,field)});
    }
    result.liveVersion=live.version;
    if(Object.hasOwn(req,"repeatFrom") && ((live.repeatFlag||"")!==(base.repeatFlag||"") ||
        repeatBasis(live)!==repeatBasis(base) && repeatBasis(live)!==req.repeatFrom))
      result.reason="Conflict: the recurrence base changed in TickTick.";
    else if (detailKeys.some(field=>Object.hasOwn(req,field) && !detailEqual(live,base,field) && !detailEqual(live,req,field)))
      result.reason="Conflict: these task details changed in TickTick. Review the current card.";
    else if (live.series && !req.series) result.reason="The task became a series in TickTick. Check its recurrence rule.";
    else if (live.deleted || (live.status!=null && live.status!==0 && !sameCompletedTask(req,live))) result.reason="The task is no longer active in TickTick.";
    else if (entry.op==="move" && (live.repeatFlag||"")!==(req.rule||"")) result.reason="The recurrence rule changed in TickTick. Check the dates before moving it.";
    else if (entry.op==="move" && /;BY/i.test(live.repeatFlag)) result.reason="The recurrence rule determines the days for this series.";
    else if (result.fields.length) result.canApply=true;
    return {comparison:result,entry,live};
  }

  async resolve(key, choice, liveVersion) {
    if (choice!=="mine") throw Error("Unknown conflict resolution option.");
    const {comparison,entry,live}=await this.readConflict(key);
    if (!comparison.canApply) throw Error(comparison.reason);
    if (!liveVersion || comparison.liveVersion!==liveVersion) throw Error("The TickTick version changed again. Compare both versions again.");
    this.applyRebase(entry,comparison,live);
  }

  applyRebase(entry,comparison,live) {
    const {key}=entry, liveVersion=live.version;
    const base={pid:live.pid,...Object.fromEntries(FIELDS.filter(f=>Object.hasOwn(live,f)).map(f=>[f,live[f]]))};
    const next={...entry.req,base,pid:live.pid,version:liveVersion,request:randomUUID(),title:live.title,body:live.body,
      priority:live.priority,...valueOf(live,"schedule")};
    delete next.delta; delete next.rule; delete next.repeatFlag; delete next.reminders; delete next.timeZone; delete next.targetPid; delete next.repeatFrom;
    for(const key of detailKeys)delete next[key];
    const desired=entry.op==="move" ? moveTarget(entry.req) : entry.req;
    for (const {field} of comparison.fields) {
      if (field==="pid") next.targetPid=desired.targetPid;
      else setField(next,field,desired);
    }
    this.change(state=>{
      const e=state.entries.find(item=>item.key===key);
      if (!e || e.status!=="conflict" || e.req.request!==entry.req.request) throw Error("The conflict changed.");
      e.originalOp ||= e.op;
      e.originalPid ||= e.req.pid;
      Object.assign(e,{op:"update",req:next,status:"pending",error:"",attempts:0,nextTry:0});
      delete e.rebases;
      delete e.wire;
      return true;
    });
    this.schedule(0);
  }

  async prepare(entry) {
    if (entry.wire) return entry.wire;
    if(entry.op==="board")return boardSync.wire(entry,this.state.aliases,this.state.sectionAliases);
    const intent=boardSync.canonicalRequest(entry.req,this.state.sectionAliases);
    const {base, baseTask, keepAnchorOverride, undoMoveOf, ...req}=intent;
    if(entry.op==="update" && noteUpdate(entry.req)) req.kind="NOTE";
    const remoteId = entry.remoteId || this.state.aliases[req.id];
    if (remoteId) {
      if (req.confirmedId === req.id) req.confirmedId = remoteId;
      req.id = remoteId;
    }
    if (entry.op === "create") {
      if(req.duplicateOf){
        const source=req.duplicateOf.id,id=this.state.aliases[source];
        if(!id && source.startsWith("local-"))throw Error("The original local task is unavailable in TickTick.");
        if(id)req.duplicateOf={...req.duplicateOf,id};
      }
      return req;
    }
    if (req.id.startsWith("local-")) throw Error("Conflict linking the local task to TickTick.");
    if (entry.op === "metadata"){
      if(!entry.refreshMetadata)return req;
      const live=await this.remote("inspect",{id:req.id,pid:req.pid});
      if(live.id!==req.id || !live.pid || live.series || live.deleted || !live.version)
        throw Error("Conflict: the selected task is no longer available for this change.");
      if(req.before.status===2 && Object.hasOwn(req.before,"completedTime") &&
          live.status===2 && live.completedTime!==req.before.completedTime)
        throw Error("Task history changed in TickTick.");
      const kind=req.action.type;
      if(["complete","undo-complete","abandon","reopen"].includes(kind) &&
          (live.kind==="NOTE" || live.children || req.confirmedId!==live.id))
        throw Error("Conflict: the original confirmation does not cover this item.");
      const before={...req.before,title:live.title};
      if(kind==="parent")before.parent=live.parent||null;
      const action={...req.action};
      if(["complete","undo-complete"].includes(kind)){
        const start=Date.parse(live.start||live.end);
        action.at=Number.isFinite(start)?Math.floor(start/1000):null;
      }
      return {...req,pid:live.pid,before,action};
    }
    if (entry.op === "series-edit") {
      if (base.version) return {...req,base};
      // A preceding queued edit has no server version yet. Bind the split to a
      // verified current series only when its anchor, rule and fields still match.
      const live=await this.remote("inspect",{id:req.id,pid:req.pid});
      if (live.id!==req.id || !live.pid || (req.changes.columnId!=null && live.pid!==req.pid) ||
          !live.version || !live.series || !includesField(base,"schedule") || !sameField(base,live,"schedule") ||
          !base.repeatFlag || base.repeatFlag!==live.repeatFlag)
        throw Error("The task changed in TickTick. Select the occurrence again.");
      return {...req,pid:live.pid,base:{...base,version:live.version}};
    }
    if(entry.op==="delete" && (!req.history || Object.hasOwn(req.history,"completedTime"))){
      if(req.includeChildren){
        req.expectedChildren=base?.children??baseTask?.children;
        const ids=baseTask?.ticktickSnapshot?.childIds;
        if(Array.isArray(ids) && ids.length===req.expectedChildren)req.expectedChildIds=ids;
      }
      return req;
    }
    const move=entry.op==="move",update=entry.op==="update",unschedule=entry.op==="unschedule";
    if(!move && !base && req.version)return req;
    if(!move && !base)throw Error("No original data is available to compare. The task remains on the calendar.");
    const live=await this.remote("inspect",{id:req.id,pid:req.pid,verifyDeleted:true});
    if(live.id!==req.id)throw Error("TickTick returned a different task.");
    if(live.deleted){
      const error=Error("The task was deleted in TickTick.");
      error.remoteDeleted=live.confirmedDeleted===true;throw error;
    }
    if(!live.pid || !live.version)throw Error("TickTick has not confirmed the current task yet.");
    if(undoMoveOf && (live.status!==baseTask.status || live.series || live.repeatFlag ||
        !sameField(live,base,"schedule") && !sameField(live,req,"schedule")))
      throw Error("Conflict: this task changed after the move. Its current time was kept in TickTick.");
    if(move){
      if(live.status!==0 && !sameCompletedTask(entry.req,live))throw Error("The task was closed or deleted in TickTick.");
      if(live.status===2 || !sameField(live,{...req,allDay:!!req.allDay},"schedule") || (live.repeatFlag||"")!==(req.rule||""))
        throw Error("The task changed in TickTick. Refresh the calendar.");
      return {...req,pid:live.pid};
    }
    if (req.history) {
      if (!["update","delete","unschedule"].includes(entry.op) || live.status !== 2 ||
          live.series || !req.version || (live.version!==req.version && !req.history.completedTime) ||
          Object.hasOwn(req.history,"completedTime") && (live.completedTime ?? null) !== req.history.completedTime)
        throw Error("Task history changed in TickTick. Review the entry again.");
      req.history = {completedTime: live.completedTime ?? null};
    } else if((update || unschedule) && sameCompletedTask(entry.req,live)){
      req.history={completedTime:live.completedTime};
    } else if (live.deleted || live.status != null && live.status !== 0) {
      throw Error("The task was closed or deleted in TickTick.");
    }
    if(update){
      if(Object.hasOwn(req,"repeatFrom")){
        if(!Object.hasOwn(base,"repeatFrom") || (live.repeatFlag||"")!==(base.repeatFlag||""))
          throw Error("Conflict: the recurrence base changed in TickTick. Reopen the task.");
        req.basisBefore={rule:live.repeatFlag||"",value:repeatBasis(live)};
      }
      for(const field of detailKeys.filter(field=>Object.hasOwn(req,field))){
        if(!Object.hasOwn(base,field))throw Error("No original data is available for the "+FIELD_NAMES[field]+".");
        const current=detailValue(live,field);
        if(detailEqual(intent,base,field)){delete req[field];continue;}
        req[field]=mergeDetail(field,detailValue(base,field),detailValue(intent,field),current);
        (req.detailsBefore ||= {})[field]=current;
      }
    }
    if(update && req.kind==="NOTE"){
      if(live.kind!=="NOTE")throw Error("Conflict: this item changed type in TickTick. Reopen it from the list.");
    }
    if(update && live.kind==="NOTE" && req.kind!=="NOTE")
      throw Error("Conflict: this task is now a note in TickTick. Reopen it from the list.");
    if (update) {
      const basePid = base.pid || req.pid;
      if (!req.targetPid || req.targetPid === basePid || req.targetPid === live.pid) delete req.targetPid;
      if (live.series && !req.series) throw Error("Choose an action for the entire series.");
      req.pid = live.pid;
    }
    if(unschedule){
      if(live.series && !req.series)throw Error("Choose an action for the entire series.");
      return {...req,pid:live.pid,version:live.version};
    }
    if (!update && req.version && req.version !== live.version)
      throw Error("The task changed in TickTick. Review it before editing.");
    for (const field of DISPLAY_FIELDS) {
      if (!includesField(base,field) || update && !includesField(req,field)) continue;
      if (update && sameField(base,intent,field)) {
        if (field==="repeatFlag" || field==="reminders" || field==="timeZone" || field==="repeatFrom" || detailKeys.includes(field)) delete req[field];
        else setField(req,field,live);
      } else if (!update && !sameField(live,base,field)) {
        throw Error("The task changed in TickTick. Check the "+FIELD_NAMES[field]+".");
      }
    }
    if (entry.op === "delete" && req.includeChildren && base.children !== live.children)
      throw Error("The subtasks changed. Confirm deletion again.");
    if (update) {
      // A regular all-day to timed edit may add a default reminder. Undo only changes the interval.
      if (undoMoveOf && live.allDay && !req.allDay) req.reminders=live.reminders||[];
      req.start = req.start || req.end;
      req.end = req.end || req.start;
    }
    req.version = live.version;
    return req;
  }

  async drain(allowed,batch) {
    let sent = false;
    while (allowed()) {
      this.state = readState(this.file);
      const entry = this.candidates().find(e => e.nextTry <= Date.now() && (!batch || batch.has(e.key)));
      if (!entry) break;
      const modify = (change, kind="status") => this.change(state => {
        const current = state.entries.find(e => e.key === entry.key);
        if (!current || current.status === "sent") return false;
        change(current, state); return true;
      },kind);
      try {
        if (canRebase(entry)) {
          const {comparison,live}=await this.readConflict(entry.key);
          if (comparison.canApply) this.applyRebase(entry,comparison,live);
          else modify(e=>{ e.manualReview=true; e.error=comparison.reason; });
          continue;
        }
        modify(e => { e.status = "sending"; });
        const wire = await this.prepare(entry);
        // Keep the exact server request across a crash between execution and ack.
        // The backend's receipt for the UUID is the authority on uncertain writes.
        if (!allowed()) { modify(e => { e.status = "pending"; }); break; }
        const rebased=entry.op==="update" && (wire.pid!==entry.req.pid || DISPLAY_FIELDS.some(field=>
          includesField(wire,field) && !sameField(entry.req,wire,field)));
        if (!entry.wire && !modify(e => {
          e.wire = wire;
          if (wire.history) e.req.history=wire.history;
        },rebased ? "data" : "silent")) continue;
        const reply=await this.remote(entry.op,wire);
        const result=entry.op==="board"?boardSync.result(entry,wire,reply):reply;
        if (!result?.id || result.operation !== entry.op) throw Error("TickTick has not confirmed the change yet.");
        if (entry.op==="series-edit" && (result.id!==wire.id || !Array.isArray(result.expected) ||
            !result.expected.length || !result.branchId || !result.expected.some(row=>row.id===result.id) ||
            !result.expected.some(row=>row.id===result.branchId) ||
            result.expected.some(row=>!row.id || !row.pid || !row.remoteVersion)))
          throw Error("TickTick has not confirmed all series segments yet.");
        if (entry.op==="series-edit" && wire.scope==="selected") {
          const parts=result.expected, branches=result.branches;
          const confirmed=Array.isArray(branches) && branches.length===wire.ats.length &&
            branches.every((b,i)=>String(b.at)===wire.ats[i] && parts.some(p=>p.id===b.id && p.selected && String(p.fromAt)===wire.ats[i])) &&
            parts.every((part,i)=>typeof part.selected==="boolean" && Number.isSafeInteger(Number(part.fromAt)) &&
              (part.untilAt==null ? i===parts.length-1 : Number(part.untilAt)>Number(part.fromAt)) &&
              (i===0 || Number(parts[i-1].untilAt)===Number(part.fromAt)));
          if(!confirmed) throw Error("TickTick has not confirmed all selected occurrences yet.");
        }
        modify((e, state) => {
          if(e.op==="board" && e.req.action==="createSection"){
            state.sectionAliases ||= {};
            state.sectionAliases[e.req.columnId]=result.sectionId;
          }
          if (e.op==="series-edit") {
            e.expected=result.expected;
            e.branchId=result.branchId;
            if(result.branches)e.branches=result.branches;
            if (result.tailId) e.tailId=result.tailId;
            if(result.expected.every(part=>part.record?.id===part.id && part.record.pid===part.pid &&
                part.record.version===part.remoteVersion && part.record.status===0)){
              const rows=Object.fromEntries(result.expected.map(part=>[part.id,part.record]));
              settleSeries(state,e,rows);
            }
          }
          e.status = "sent"; e.remoteId = result.id; e.error = ""; e.sentAt = Date.now();
          if (result.pid) e.remotePid=result.pid;
          if (result.remoteModified) e.remoteModified=result.remoteModified;
          if (result.remoteVersion) {
            e.remoteVersion=result.remoteVersion;
            if(e.req.action?.type==="complete" && Object.hasOwn(result,"completedTime"))
              e.completedTime=result.completedTime;
            for (const next of state.entries) if (next.historyAfter===e.key) {
              next.req.version=result.remoteVersion;
              if (!Object.hasOwn(next.req.history,"completedTime")){
                if(wire.history)next.req.history={...wire.history};
                else if(Object.hasOwn(e,"completedTime"))next.req.history={completedTime:e.completedTime};
              }
              delete next.historyAfter;
            }
          }
          if (entry.op === "create") {
            state.aliases[entry.req.id] = result.id;
            if(entry.req.restoredFrom){
              state.aliases[entry.req.restoredFrom]=result.id;
              for(const [alias,id] of Object.entries(state.aliases))if(id===entry.req.restoredFrom)state.aliases[alias]=result.id;
            }
            for(const item of state.entries){
              if(item===e || item.status==="sent" || item.wire)continue;
              const source=item.req.duplicateOf;
              if(entry.req.restoredFrom && source && state.aliases[source.id]===result.id){
                item.req.duplicateOf={...source,id:result.id,version:result.remoteVersion};
                item.req.pid=result.pid||entry.req.pid;
              }
              if(item.req.id===entry.req.id || entry.req.restoredFrom && (item.remoteId===entry.req.restoredFrom ||
                  state.aliases[item.req.id]===result.id))item.remoteId=result.id;
            }
          }
          if(Array.isArray(result.checklist)){
            e.confirmedChecklist=visualChecklist(result.checklist);
            if(result.checklistAliases && Object.keys(result.checklistAliases).length){
              state.checklistAliases ||= {};
              const aliases=Object.assign(state.checklistAliases[result.id] ||= {},result.checklistAliases);
              for(const next of state.entries){
                const id=next.remoteId||state.aliases[next.req.id]||next.req.id;
                if(id===result.id && next!==e && next.status!=="sent" && !next.wire)remapChecklistRequest(next.req,aliases);
              }
            }
          }
        },Array.isArray(result.checklist) || entry.op==="create" || entry.op==="board" || entry.op==="series-edit" || result.pid && result.pid!==(wire.targetPid||wire.pid) ? "data" : "status");
        sent = true;
      } catch (error) {
        if(error.remoteDeleted && !entry.wire){
          const removedId=entry.remoteId||this.state.aliases[entry.req.id]||entry.req.id;
          const replaced=this.change(state=>{
            const index=state.entries.findIndex(e=>e.key===entry.key && e.status==="sending" && !e.wire);
            if(index<0)return false;
            const laterDelete=state.entries.slice(index+1).some(e=>e.op==="delete" && e.req.confirmedId===e.req.id &&
              (e.remoteId||state.aliases[e.req.id]||e.req.id)===removedId);
            if(laterDelete){state.entries.splice(index,1);return true;}
            const current=state.entries[index];
            const replacement=!current.req.undoMoveOf && require("./calendar-recovery").replacementForDeleted(current);
            if(!replacement)return false;
            current.originalOp ||= current.op;
            current.originalPid ||= current.req.pid;
            current.req={...replacement,id:current.req.id,restoredFrom:removedId};
            Object.assign(current,{op:"create",status:"pending",error:"",attempts:0,nextTry:0});
            delete current.remoteId;
            return true;
          });
          if(replaced)continue;
        }
        const message = String(error.message || "Could not reach TickTick.").slice(0, 380);
        const currentEntry=this.state.entries.find(e=>e.key===entry.key);
        if(currentEntry && pendingAbsoluteWrite(currentEntry,message)){
          modify(renewAbsoluteWrite,"data");
          continue;
        }
        // The server rejected the version before writing. Re-read and merge an
        // unrelated edit made between inspect and submit; ambiguous writes always
        // keep their original wire request and receipt.
        if(metadataPreflight(entry,message) && currentEntry?.wire){
          modify(e=>{
            delete e.wire;e.refreshMetadata=true;e.status="pending";e.error=message;e.attempts++;
            e.nextTry=e.attempts===1?0:Date.now()+Math.min(300000,5000*2**Math.min(6,e.attempts-2));
          });
          continue;
        }
        if (["update","unschedule"].includes(entry.op) && entry.req.base &&
            staleFields.test(message) && currentEntry?.wire) {
          modify(e=>{
            delete e.wire;
            e.rebases=(e.rebases||0)+1;
            e.status="pending";
            e.nextTry=e.rebases<3 ? 0 : Date.now()+Math.min(300000,5000*2**Math.min(6,e.rebases-3));
          },"data");
          continue;
        }
        const terminal=/open in TickTick|series split started|открой в TickTick|разделение серии начато/i.test(message) || TERMINAL_ERROR.test(message) || LEGACY_TERMINAL.test(message) || /^(?:No original data|Нет исходных)/i.test(message);
        const completionConflict=terminal && ["complete","undo-complete"].includes(entry.req.action?.type);
        modify((e,state) => {
          e.attempts++;
          if (!canRebase(entry) || terminal) {
            e.error=message;
            e.status=terminal && !retryReceipt(e,message) ? "conflict" : "pending";
          }
          if(this.missingCreateList(e) && redirectRejectedCreate(state,e,batch))return;
          const retryNow=!canRebase(entry) && canRebase(e);
          e.nextTry=retryNow ? 0 : Date.now()+Math.min(300000,5000*2**Math.min(6,e.attempts-1));
        },completionConflict||message.endsWith(missingList)?"data":"status");
      }
    }
    if (sent && this.enabled) await this.onSynced();
  }
}

module.exports = {CalendarOutbox};
