const {randomUUID} = require("crypto");
const {shiftCalendarDays,shiftOccurrence,civil,wallTime} = require("./calendar-projection");
const {scheduleChanges} = require("./calendar-bulk-dates");

const {timeZone}=require("./vault-settings");
const MINUTE = 60000;
const DAY = 1440 * MINUTE;
const repeatAt = entry => entry?.sourceAt ?? entry?.at;
const taskId = item => item.entry?.id ?? item.record?.id;

function seriesScopes(record, entry, allowSelected = false) {
  const source = Number(repeatAt(entry));
  const first = Math.floor(Date.parse(record.start || record.end) / 1000);
  const choices = [allowSelected ? "selected" : "one"];
  // Compare occurrence identities. A moved occurrence can be displayed on either side of the anchor.
  if (!Number.isSafeInteger(source) || source !== first) choices.push("future");
  choices.push("all");
  return choices;
}

function seriesEditRequest(calendar, record, entry, changes, form, scope, request = randomUUID()) {
  if (!["one", "selected", "future", "all"].includes(scope)) throw Error("Choose which occurrences to change.");
  const pending = calendar.plugin.calendarOutbox.list().some(item => item.status !== "local" &&
    (item.req.id === record.id || item.remoteId === record.id));
  if (record.seriesEditPending || calendar.tasks[record.id]?.seriesEditPending || pending)
    throw Error("The series is still syncing. Wait for TickTick to confirm the change.");
  const at = repeatAt(entry);
  if (!Number.isSafeInteger(Number(at)) || Number(at) <= 0 || !form?.base?.repeatFlag)
    throw Error("Select an occurrence in the calendar.");

  const confirmed = calendar.rawTasks?.[record.id] || calendar.localModel?.tasks?.[record.id];
  const source = !form.version && confirmed ? calendar.plugin.calendarTaskForm(confirmed, calendar.tasks) : form;
  const base = {...source.base, version:source.version};
  const recurrence = (!form.version && confirmed ? confirmed : record).recurrence;
  if (recurrence) {
    base.recurrence = Object.fromEntries(["repeatFrom", "timeZone", "exDate", "exDates"]
      .filter(key => Object.hasOwn(recurrence, key)).map(key => [key, recurrence[key]]));
  }
  return {id:record.id, pid:base.pid || record.pid, request, scope, at:String(at), base, changes};
}

function changesFor(action, form, week, zone) {
  switch (action.type) {
    case "priority":
      if (![0, 1, 3, 5].includes(action.value)) throw Error("Check the priority.");
      return (form.priority || 0) === action.value ? {} : {priority:action.value};
    case "list":
      if (!Object.hasOwn(week.projects, action.value)) throw Error("Choose an existing TickTick list.");
      return form.pid === action.value ? {} : {targetPid:action.value};
    case "schedule": return scheduleChanges(action.patch,form,zone);
    case "evening": {
      const start=wallTime(action.value,"20:00");
      const length=form.allDay?0:Date.parse(form.end)-Date.parse(form.start);
      if(!Number.isFinite(start)||!Number.isFinite(length))throw Error("Check the date.");
      return {start:new Date(start).toISOString(),end:new Date(start+length).toISOString(),allDay:false};
    }
    case "date":
    case "drag":
    case "shift": {
      const start = Date.parse(form.start || form.end), end = Date.parse(form.end || form.start);
      if (!Number.isFinite(start) || !Number.isFinite(end)) throw Error("This task has no scheduled interval.");
      let minutes = action.type==="drag" && form.allDay ? action.days*1440 : action.minutes;
      if(action.type==="drag" && (!Number.isSafeInteger(action.days) || !Number.isSafeInteger(action.minutes)))
        throw Error("Enter the amount to shift the group.");
      if (action.type === "date") {
        const target = Date.parse(action.value + "T00:00:00Z");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(action.value) || !Number.isFinite(target) ||
            new Date(target).toISOString().slice(0, 10) !== action.value) throw Error("Check the date.");
        const current = Math.floor(civil(start,form.allDay?zone:timeZone) / DAY) * DAY;
        minutes = (target - current) / MINUTE;
      }
      if (!Number.isSafeInteger(minutes)) throw Error("Enter a shift in minutes.");
      const allDay=!!form.allDay && minutes%1440===0;
      if (minutes === 0) return {};
      // Timed blocks follow the calendar grid. All-day bounds stay at midnight
      // in the task's own zone, even across 23-hour or 25-hour days.
      const shifted = time => new Date(allDay ? shiftCalendarDays(time, minutes/1440, zone) :
        time + minutes * MINUTE).toISOString();
      return {start:shifted(start), end:shifted(end), allDay};
    }
    default: throw Error("Unknown bulk action.");
  }
}

function uniqueGroups(items) {
  const byTask = new Map();
  for (const item of items) {
    const id = taskId(item);
    if (!byTask.has(id)) byTask.set(id, new Map());
    // A task spanning midnight has multiple painted segments with one identity.
    const key = String(repeatAt(item.entry));
    byTask.get(id).set(key, item);
  }
  return Array.from(byTask.values(), group => [...group.values()]
    .sort((a, b) => Number(repeatAt(a.entry)) - Number(repeatAt(b.entry))));
}

// A split gives its visible branch a new identity before the server assigns an ID.
function draggedEntries(items,byId) {
  return items.map(item=>{
    const id=taskId(item), entry=item.entry, plan=byId.get(id);
    if(!plan)return {...entry,id};
    const r=plan.req, originalAt=String(repeatAt(entry));
    if(!plan.group.includes(item) && r.scope!=="all" && r.scope!=="future")return {...entry,id};
    if(plan.op!=="series-edit")return {id,at:String(Date.parse(r.start)/1000)};
    const branch="local-series-"+r.request;
    if(r.scope==="selected"){
      const occ=r.occurrences.find(row=>row.at===originalAt);
      return {id:branch+"-"+originalAt,at:String(Date.parse(occ.changes.start)/1000)};
    }
    if(r.scope==="one")return {id:branch,at:String(Date.parse(r.changes.start)/1000)};
    const zone=r.base.recurrence?.timeZone||plan.record.timeZone;
    const shifted=at=>String(shiftOccurrence(Number(at)*1000,Number(r.at)*1000,Date.parse(r.changes.start),zone)/1000);
    return {id:r.scope==="all"?id:branch,at:shifted(entry.at),
      ...(entry.sourceAt!=null ? {sourceAt:shifted(entry.sourceAt)} : {})};
  });
}

function currentForm(calendar, group) {
  const item = group[0], record = calendar.tasks[taskId(item)];
  if (record?.historyOnly || item.entry?.historyOnly) throw Error("Wait for TickTick to confirm this historical occurrence.");
  if (!record || record.deleted || ![0,2].includes(record.status)) throw Error("This task is no longer active.");
  if (item.record && item.record.status !== record.status)
    throw Error("The task status changed. Check your selection.");
  if (record.status === 2 && (record.repeatFlag || record.recurrence?.repeatFlag))
    throw Error("View recurrence history in TickTick.");
  if (record.seriesEditPending) throw Error("This series is waiting to sync.");
  const form = calendar.occurrenceForm(record, item.entry);
  if (!form?.pid || !form.title) throw Error("Refresh the task.");
  return {record, form, entry:item.entry};
}

// Collect confirmations before the first durable write. Once enqueued, an intent
// belongs to the ordinary offline journal and can finish syncing after restart.
async function applyBulk(calendar, selection, action, hooks = {}) {
  const groups = uniqueGroups(selection), items = groups.flat();
  const result = {applied:0, unchanged:0, cancelled:false, errors:[], remaining:items};
  if (!items.length || calendar.disposed) return {...result, cancelled:!!calendar.disposed};
  if (action.type === "copy") {
    try {
      const titles = items.map(item => calendar.tasks[taskId(item)]?.title || item.record?.title);
      if (titles.some(title => !title)) throw Error("One of the selected tasks is no longer available.");
      await hooks.copyText(titles.join("\n"));
      result.applied = items.length;
    } catch (error) { result.errors.push(error.message || "Could not copy the text."); }
    return result;
  }
  const plans = [];
  let checking;
  try {
    for (const selectionGroup of groups) {
      checking = selectionGroup[0].record;
      let group=selectionGroup;
      if (action.type==="drag") {
        group=group.filter(item=>{
          const {form}=currentForm(calendar,[item]);
          if ((form.allDay ? action.days : action.minutes)!==0) return true;
          result.unchanged++;
          return false;
        });
        if (!group.length) continue;
      }
      const {record, entry, form} = currentForm(calendar, group);
      const req = {id:record.id, pid:record.pid, base:form.base, version:form.version, request:randomUUID()};
      if (record.status === 2) {
        req.history = {};
        if (Object.hasOwn(record.ticktickSnapshot || {}, "completedTime"))
          req.history.completedTime=record.ticktickSnapshot.completedTime;
        if (action.type === "schedule" && action.patch?.repeatFlag)
          throw Error("A completed task cannot have a new recurrence rule.");
      }
      const plan = {record, form, entry, group, req};
      if (action.type === "unschedule") {
        if(form.series&&!action.confirmedSeriesIds?.includes(record.id))
          throw Error("Confirm that you want to clear the date and recurrence for the entire series.");
        plan.op="unschedule";req.series=!!form.series;
      } else if (action.type === "delete") {
        plan.op = "delete";
        req.confirmedId = record.id;
        req.series = !!form.series;
        req.base = {...form.base, children:form.children};
      } else {
        plan.changes = changesFor(action, form, calendar.week,
          record.timeZone || record.recurrence?.timeZone || record.ticktickSnapshot?.timeZone);
        if (group.length > 1 && form.series && (["date","evening"].includes(action.type)||
            action.type==="schedule" && ("fromDay" in action.patch||"toDay" in action.patch)))
          throw Error("To set a date, select one occurrence. To move a group, shift all occurrences by the same interval.");
        if (!Object.keys(plan.changes).length) { result.unchanged += group.length; continue; }
        if (form.series) plan.op = "series-edit";
        else {
          plan.op = "update";
          Object.assign(req, {title:form.title, body:form.body || "", priority:form.priority || 0,
            start:form.start, end:form.end, allDay:!!form.allDay}, plan.changes);
        }
      }
      plans.push(plan);
    }
    if (action.type === "delete") {
      const targets = plans.map(({record, form}) => ({
        id:record.id, title:form.title, series:!!form.series, children:form.children || 0
      }));
      const choice = await hooks.confirmDelete(targets);
      if ((choice !== true && choice?.includeChildren !== true) || calendar.disposed) return {...result, cancelled:true};
      checking = null;
      if (targets.some(t => t.children) && choice.includeChildren !== true)
        throw Error("Confirm deletion of the task and its subtasks.");
      for (const plan of plans) plan.req.includeChildren = !!plan.form.children && choice.includeChildren === true;
    }
    for (const plan of plans.filter(p => p.op === "series-edit")) {
      checking = plan.record;
      const {record, entry, form, changes, group} = plan;
      const scope = await hooks.chooseScope(record, entry, changes, group.length);
      if (!scope || calendar.disposed) return {...result, cancelled:true};
      if (scope === "one" && group.length > 1)
        throw Error("Select one occurrence at a time to edit it separately.");
      if(scope==="selected" && (action.type!=="drag" || group.length<2))
        throw Error("Select multiple occurrences to move them together.");
      const zone=record.timeZone||record.recurrence?.timeZone||record.ticktickSnapshot?.timeZone;
      let firstChanges=changes;
      // A broad drag shifts the server series from its true anchor. Existing
      // local offsets and resized occurrences remain relative to that series.
      if(action.type==="drag" && (scope==="all" || scope==="future")){
        const canonical=calendar.occurrenceForm(record,{at:repeatAt(entry),allDay:form.base.allDay});
        firstChanges=changesFor(action,canonical,calendar.week,zone);
        if(!Object.keys(firstChanges).length)throw Error("Move individual occurrences or choose a different day for the entire series.");
      }
      plan.req = seriesEditRequest(calendar, record, entry, firstChanges, form, scope, plan.req.request);
      if (scope==="selected"){
        plan.req.occurrences=group.map(item=>({at:String(repeatAt(item.entry)),
          changes:changesFor(action,calendar.occurrenceForm(record,item.entry),calendar.week,zone)}));
        plan.req.ats=plan.req.occurrences.map(occ=>occ.at);
      } else if(action.type==="drag" && scope!=="one") plan.req.keepAnchorOverride=true;
    }
    // A periodic refresh may land while the scope or deletion dialog is open.
    for (const plan of plans) {
      checking = plan.record;
      const {form} = currentForm(calendar, plan.group);
      if (form.version !== plan.form.version || JSON.stringify(form.base) !== JSON.stringify(plan.form.base) ||
          (plan.op === "delete" && form.children !== plan.form.children))
        throw Error("The task changed. Check your selection.");
    }
  } catch (error) {
    result.errors.push((checking?.title ? checking.title + " — " : "") + error.message);
    return result;
  }
  if (calendar.disposed) return {...result, cancelled:true};
  const byId = new Map(plans.map(plan => [plan.record.id, plan]));
  if (action.type === "delete") {
    for (const plan of plans) {
      const seen = new Set([plan.record.id]);
      let parent = plan.record.parent;
      while (parent && !seen.has(parent)) {
        seen.add(parent);
        const ancestor = byId.get(parent);
        if (ancestor?.req.includeChildren) plan.coveredBy = ancestor;
        parent = calendar.tasks[parent]?.parent;
      }
    }
  }
  const dragged=action.type==="drag" ? draggedEntries(items,byId) : null;
  if (dragged && calendar.enqueueEdits) {
    try {
      const edits=plans.map(({op,req})=>({op,req}));
      if(hooks.commitDrag) hooks.commitDrag(edits);
      else calendar.enqueueEdits(edits);
      result.applied=plans.reduce((count,plan)=>count+plan.group.length,0);
      result.remaining=[];
      result.dragged=dragged;
    } catch (error) {
      result.errors.push(error.message);
    }
    return result;
  }
  const failed = new Set();
  for (const plan of plans) {
    if (plan.coveredBy) continue;
    try { calendar.enqueueEdit(plan.op, plan.req); }
    catch (error) {
      failed.add(plan);
      result.errors.push(plan.form.title + " — " + error.message);
    }
  }
  result.remaining = [];
  for (const plan of plans) {
    if (failed.has(plan.coveredBy || plan)) result.remaining.push(...plan.group);
    else result.applied += plan.group.length;
  }
  if(dragged && !result.errors.length)result.dragged=dragged;
  return result;
}

module.exports = {applyBulk, seriesEditRequest, seriesScopes};
