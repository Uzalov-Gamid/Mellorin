const {randomUUID} = require("crypto");

// A selection containing a parent must not copy only its visible children.
// Project data may omit completed descendants. Use both directions of the
// stored relationship because a historical projection may have only one.
function selectedBranches(tasks, selected) {
  const children = new Map();
  function link(parent, child) {
    if (!children.has(parent)) children.set(parent, new Set());
    children.get(parent).add(child);
  }
  for (const [id, row] of Object.entries(tasks)) {
    const parent = row.parent || row.ticktickSnapshot?.parentId;
    if (parent) link(parent, id);
    for (const child of row.ticktickSnapshot?.childIds || []) link(id, child);
  }
  const blocked = new Set();
  const pending = [...selected].filter(id => tasks[id]?.children || children.has(id));
  while (pending.length) {
    const id = pending.pop();
    if (blocked.has(id)) continue;
    blocked.add(id);
    for (const child of children.get(id) || []) pending.push(child);
  }
  return blocked;
}

function duplicateProblem(row){
  if(!row||![0,2].includes(row.status)||row.deleted)return "Task unavailable.";
  if(row.seriesEditPending)return "Wait for the series to finish syncing.";
  const raw=row.ticktickSnapshot;
  if(raw?.attachments?.length||raw?.exDate?.length||raw?.exDates?.length)
    return "To copy a task with attachments or recurrence exceptions, open it in TickTick.";
  return "";
}
function canDuplicateTask(tasks,id){return !duplicateProblem(tasks[id])&&!selectedBranches(tasks,[id]).size;}

function duplicateSelection(calendar, items) {
  const result = {applied:0, unchanged:0, cancelled:!!calendar.disposed, errors:[], remaining:[]};
  if (result.cancelled) return {...result, remaining:items};
  const groups = new Map();
  for (const item of items) {
    const id = item.entry?.id ?? item.record?.id;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(item);
  }
  const branches = selectedBranches(calendar.tasks, groups.keys());
  if (branches.size) result.errors.push("To copy a task with subtasks, open it in TickTick.");
  // One selected master yields one independent series even when the rectangle
  // crosses several of its occurrences or both halves of an overnight task.
  for (const [id, selected] of groups) {
    if (branches.has(id)) {
      result.remaining.push(...selected);
      continue;
    }
    const row = calendar.tasks[id];
    try {
      const problem=duplicateProblem(row);
      if(problem)throw Error(problem);
      const form = calendar.plugin.calendarTaskForm(row, calendar.tasks);
      if (!form?.pid || !form.title) throw Error("Refresh the original task.");
      const raw = row.ticktickSnapshot;
      const sourceStatus = row.status;
      const preview = {status:0, kind:row.kind || "TEXT", items:row.items || [], parent:row.parent || null,
        children:0, start:form.start, end:form.end, recurrence:row.recurrence, occurrences:row.occurrences,
        tags:row.tags ?? raw?.tags, timeZone:form.timeZone ?? raw?.timeZone};
      calendar.plugin.calendarOutbox.enqueue("create", {...form.base, request:randomUUID(),
        duplicateOf:{id,version:row.version,sourceStatus}, baseTask:preview});
      result.applied++;
    } catch (error) {
      result.errors.push((row?.title ? row.title + " — " : "") + error.message);
      result.remaining.push(...selected);
    }
  }
  return result;
}
module.exports = {duplicateSelection,canDuplicateTask};
