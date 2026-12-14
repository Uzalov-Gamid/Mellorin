// Manual calendar blocks are vault-local. TickTick owns the list palette and tasks.
const {wallTime} = require("./calendar-projection");
const STORE = "jery-calendar-blocks";
const LEGACY_STORE = "jery-school21-visits";
const CHANGED = "jery:calendar-blocks-changed";

function read(app, projects = {}) {
  const saved = app.loadLocalStorage(STORE);
  if (Array.isArray(saved)) return saved;
  const legacy = app.loadLocalStorage(LEGACY_STORE);
  if (!Array.isArray(legacy)) return [];
  const school = Object.keys(projects).find(id => /school\s*21|школа\s*21/i.test(projects[id]));
  return legacy.map(visit => ({...visit, label: "School 21", pid: school || ""}));
}

function write(app, blocks) {
  app.saveLocalStorage(STORE, blocks);
  app.workspace.trigger(CHANGED);
}

// The journal was committed before this copy. A restart can replay the
// absolute frames if Obsidian closed between the two local storage writes.
function settleFrames(app, outbox) {
  if (!outbox.state.blocks) return;
  const settled = outbox.change(state => {
    if (!state.blocks) return false;
    app.saveLocalStorage(STORE, state.blocks);
    delete state.blocks;
    return true;
  }, "silent");
  if (settled) app.workspace.trigger(CHANGED);
}

function englishSessions(entries, tasks, pid) {
  if (!pid) return [];
  const timed = entries.filter(e => !e.allDay && e.end > e.start && tasks[e.id]?.pid === pid)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const sessions = [];
  for (const entry of timed) {
    let session = sessions.at(-1);
    if (!session || entry.start > session.end) {
      session = {label: "English", pid, start: entry.start, end: entry.end, members: []};
      sessions.push(session);
    }
    session.end = Math.max(session.end, entry.end);
    session.members.push([entry.id, entry.at]);
  }
  return sessions;
}

// Walk outwards from each workout. Only neighbouring Routine entries of the
// expected kind can join a session. A gap (or an ambiguous trip) ends the chain.
function gymSessions(entries, tasks, sport, routine, manual, claimed) {
  if (!sport) return [];
  const key = e => e.id + "/" + e.at;
  const title = e => (tasks[e.id]?.title || "").trim();
  const timed = entries.filter(e => !e.allDay && e.end > e.start && !claimed.has(key(e)));
  const workouts = timed.filter(e => tasks[e.id]?.pid === sport && /^(Gym|Зал)(?:\s*[:：]|$)/i.test(title(e)))
    .sort((a,b) => a.start - b.start);
  const available = routine ? timed.filter(e => tasks[e.id]?.pid === routine) : [];
  const trip = /^(Driveway|Commute|Дорога)$/i;
  const sessions = [];
  for (const workout of workouts) {
    if (manual.some(b => /^gym$/i.test(b.label.trim()) &&
      b.start <= workout.start && b.end >= workout.end)) continue;
    const chain = [workout];
    function extend(before, patterns) {
      for (const match of patterns) {
        const adjacent = available.filter(e => !claimed.has(key(e)) && match.test(title(e)) &&
          (before ? e.end === chain[0].start : e.start === chain.at(-1).end));
        if (adjacent.length !== 1) break;
        const entry = adjacent[0];
        claimed.add(key(entry));
        if (before) chain.unshift(entry);
        else chain.push(entry);
      }
    }
    extend(true, [trip, /^Get ready to leave$/i]);
    extend(false, [trip, /^Take a shower$/i]);
    claimed.add(key(workout));
    sessions.push({label:"Gym", pid:sport, start:chain[0].start, end:chain.at(-1).end,
      members:chain.map(e => [e.id, e.at])});
  }
  return sessions;
}

function project(week, blocks, tasks = {}, englishList, sportList, routineList) {
  return {...week, days: week.days.map(day => {
    const today = blocks.filter(block => block.date === day.date);
    const sessions = englishSessions(day.entries, tasks, englishList);
    const automatic = sessions.filter(session => !today.some(block =>
      block.label.trim().toLowerCase() === "english" && block.start <= session.start && block.end >= session.end));
    const zones = [...(day.zones || []), ...automatic];
    const claimed = new Set(zones.flatMap(zone => zone.members.map(([id, at]) => id + "/" + at)));
    const workouts = gymSessions(day.entries, tasks, sportList, routineList, today, claimed);
    if (!today.length && !automatic.length && !workouts.length) return day;
    zones.push(...workouts);
    let gaps = day.gaps || [];
    // A task appears once. Automatic college zones take precedence, then the tightest fitting block.
    today.sort((a, b) => (a.end - a.start) - (b.end - b.start) || a.start - b.start || a.id.localeCompare(b.id));
    for (const {id, label, pid, start, end, listOnly} of today) {
      const members = [];
      for (const entry of day.entries) {
        const key = entry.id + "/" + entry.at;
        if (entry.allDay || entry.start < start || entry.start >= end || entry.end > end || claimed.has(key)) continue;
        if (listOnly && tasks[entry.id]?.pid !== pid) continue;
        members.push([entry.id, entry.at]);
        claimed.add(key);
      }
      zones.push({blockId: id, label, pid, start, end, members});
      gaps = gaps.flatMap(([a, b]) => end <= a || start >= b ? [[a, b]] :
        [[a, start], [end, b]].filter(([from, to]) => from < to));
    }
    return {...day, zones, gaps};
  })};
}

// Build a display tree only. The planner still consumes the flat zones as occupancy intervals.
function timedTree(day) {
  const roots = [];
  const zones = (day.zones || []).map(zone => ({...zone, children: []}));
  const byDuration = [...zones].sort((a, b) =>
    (a.end - a.start) - (b.end - b.start) || a.start - b.start);
  const membership = new Map();
  for (const zone of zones) {
    for (const [id, at] of zone.members)
      membership.set(id + "/" + at, zone);
    // Strict containment keeps two equal intervals in separate lanes and prevents cycles.
    const parent = byDuration.find(candidate => candidate.start <= zone.start && candidate.end >= zone.end &&
      (candidate.start < zone.start || candidate.end > zone.end));
    (parent ? parent.children : roots).push(zone);
  }
  for (const entry of day.entries) {
    if (entry.allDay) continue;
    const owner = membership.get(entry.id + "/" + entry.at);
    (owner ? owner.children : roots).push(entry);
  }
  return roots;
}

// Only simultaneous top-level blocks share the background. Task lanes stay independent.
function backdropBands(layout) {
  const blocks = layout.filter(slot => slot.entry.children).sort((a, b) => a.lane - b.lane);
  const boundaries = [...new Set(blocks.flatMap(slot => [slot.top, slot.bottom]))].sort((a, b) => a - b);
  const bands = [];
  for (let i = 1; i < boundaries.length; i++) {
    const top = boundaries[i - 1], bottom = boundaries[i];
    const active = blocks.filter(slot => slot.top <= top && slot.bottom >= bottom);
    active.forEach((slot, index) => {
      bands.push({block: slot.entry, top, bottom, index, count: active.length});
    });
  }
  return bands;
}

// A block can use a neighbouring lane for its caption until the next event in that lane starts.
function captionClearance(layout, slot) {
  const room = Array(slot.lanes - slot.lane - 1).fill(slot.bottom - slot.top);
  for (const other of layout) {
    const index = other.lane - slot.lane - 1;
    if (index < 0 || index >= room.length || other.bottom <= slot.top || other.top >= slot.bottom) continue;
    room[index] = Math.min(room[index], Math.max(0, other.top - slot.top));
  }
  return room;
}

function sizeCaptions(container) {
  const captions = container.querySelectorAll(".wc-zone-name");
  if (!captions.length) return;
  const css = container.ownerDocument.defaultView.getComputedStyle(captions[0]);
  const line = parseFloat(css.lineHeight);
  const hour = parseFloat(css.getPropertyValue("--wc-hour"));
  if (!line || !hour) return;
  for (const caption of captions) {
    // DOM order is outermost first. Only the space above a parent's task lane is inherited.
    const ancestor = caption.parentCaption;
    const offset = ancestor ? Math.max(0, ancestor.taskClearance - caption.minutesFromParent * hour / 60) : 0;
    if (ancestor) caption.parentElement.style.setProperty("--wc-caption-offset", offset + "px");
    // A block caption may use empty time before its first child, but never shorten that child.
    const free = caption.firstStartMinutes * hour / 60 - offset;
    const sideBySide = free < Math.min(line, 12) + 1;
    const height = sideBySide ? line : Math.min(line, free - 1);
    caption.style.setProperty("--wc-caption-height", height + "px");
    caption.taskClearance = sideBySide ? offset : offset + height + 1;
    caption.parentElement.classList.toggle("wc-side-caption", sideBySide);
    caption.parentElement.classList.toggle("wc-low-caption", caption.blockMinutes * hour / 60 < line);
    if (!caption.clearMinutes) continue;
    const blocked = caption.clearMinutes.findIndex(minutes => minutes * hour / 60 < line);
    caption.style.setProperty("--wc-caption-extra", String(blocked < 0 ? caption.clearMinutes.length : blocked));
  }
}

function blockContents(zone) {
  const zones = [], entries = [];
  function visit(node) {
    if (node.children) {
      zones.push(node);
      node.children.forEach(visit);
    } else entries.push(node);
  }
  visit(zone);
  return {zones, entries};
}

async function moveBlock(calendar, zone, date, {days, minutes}) {
  const unchanged = {applied:0, cancelled:!!calendar.disposed, errors:[]};
  if (calendar.disposed || (!days && !minutes)) return unchanged;
  if (!Number.isSafeInteger(days) || !Number.isSafeInteger(minutes) ||
      zone.start + minutes < 0 || zone.end + minutes > 1440)
    throw Error("Keep the block within a single calendar day.");
  const target = new Date(date + "T12:00:00Z");
  target.setUTCDate(target.getUTCDate() + days);
  const targetDate = target.toISOString().slice(0, 10);
  const atMinute = (day, offset) => wallTime(day,
    String(Math.floor(offset / 60)).padStart(2, "0") + ":" + String(Math.floor(offset) % 60).padStart(2, "0"));
  const elapsed = (atMinute(targetDate, zone.start + minutes) - atMinute(date, zone.start)) / 60000;
  if (!Number.isSafeInteger(elapsed)) throw Error("Choose an existing time on that day.");
  // An unrelated lesson or manual block can fall inside the workout's time
  // range. Only the direct task children belong to the automatic Gym route.
  const contents = !zone.blockId && zone.label === "Gym"
    ? {zones:[zone], entries:zone.children.filter(child => !child.children)}
    : blockContents(zone);
  const manual = new Map(contents.zones.filter(row => row.blockId).map(row => [row.blockId,row]));
  const stale = () => Error("The block changed. Pick it up again.");
  // A refresh may replace the projection while the user is holding the caption.
  function checkContents() {
    const currentDay = calendar.week.days.find(row => row.date === date);
    if (!currentDay) throw stale();
    const nodes = timedTree(currentDay).filter(row => row.children).flatMap(root => blockContents(root).zones);
    const current = nodes.find(row => row.blockId === zone.blockId && row.label === zone.label &&
      row.pid === zone.pid && row.start === zone.start && row.end === zone.end);
    if (!current || JSON.stringify(current) !== JSON.stringify(zone)) throw stale();
  }
  function shiftFrames(rows) {
    const shifted = new Set();
    const next = rows.map(row => {
      const expected = manual.get(row.id);
      if (!expected) return row;
      if (row.date !== date || row.start !== expected.start || row.end !== expected.end) throw stale();
      shifted.add(row.id);
      return {...row, date:targetDate, start:row.start + minutes, end:row.end + minutes};
    });
    if (shifted.size !== manual.size) throw stale();
    return next;
  }
  function commit(edits) {
    checkContents();
    calendar.enqueueEdits(edits, manual.size ? shiftFrames : undefined);
  }
  if (!contents.entries.length) {
    if (manual.size) commit([]);
    return unchanged;
  }
  checkContents();
  const selection = contents.entries.map(entry => ({entry, record:calendar.tasks[entry.id]}));
  const action = {type:"drag", days, minutes:elapsed};
  return calendar.plugin.calendarBulk.applyBulk(calendar, selection, action, {
    // A block owns only the occurrences displayed inside it.
    chooseScope: (_record, _entry, _changes, count) => count > 1 ? "selected" : "one",
    commitDrag: commit
  });
}

function editor({Modal, btn, Notice, projectName, weekTime, randomUUID, setIcon}) {
  return class CalendarBlockEditor extends Modal {
    constructor(calendar, date, id) {
      super(calendar.app);
      this.calendar = calendar;
      this.date = date;
      this.blockId = id;
    }
    onOpen() {
      this.modalEl.addClass("wc-block-dialog");
      const {projects, colors} = this.calendar.week;
      const blocks = () => this.calendar.manualBlocks();
      const saveBlocks = update => this.calendar.enqueueEdits([], update);
      const form = this.contentEl.createEl("form", {cls: "wc-block-form"});
      const field = (parent, label, type, name) => {
        const wrapper = parent.createEl("label", {cls: "wc-block-field"});
        wrapper.createSpan({text: label});
        return wrapper.createEl("input", {attr: {type, name, required: ""}});
      };
      const title = field(form, "Block name", "text", "title");
      title.placeholder = "e.g. Workshop";
      title.autocomplete = "off";
      const schedule = form.createDiv({cls: "wc-block-schedule"});
      const date = field(schedule, "Date", "date", "date");
      date.value = this.date;
      const start = field(schedule, "Start", "time", "start");
      const end = field(schedule, "End", "time", "end");
      start.step = end.step = "900";
      for(const [input,label] of [[date,"Date"],[start,"Start time"],[end,"End time"]])this.calendar.plugin.calendarField(input,label);

      const palette = form.createEl("fieldset", {cls: "wc-block-colors"});
      palette.createEl("legend", {text: "List color"});
      const choices = palette.createDiv({cls: "wc-block-choices"});
      const membership = form.createEl("label");
      const listOnly = membership.createEl("input", {attr: {type: "checkbox"}});
      membership.createSpan({text: "Only include tasks from the selected list"});
      const defaultPid = Object.keys(projects)[0] || "";
      const accent = pid => colors?.[pid] || "var(--text-muted)";
      const listLabel = pid => Object.hasOwn(projects, pid) ? projectName(projects[pid]) : "Default color";
      const drawPalette = pid => {
        choices.empty();
        const ids = Object.keys(projects);
        if (!ids.includes(pid)) ids.push(pid);
        for (const id of ids) {
          const chip = choices.createEl("label", {cls: "wc-block-chip"});
          chip.style.setProperty("--wc-chip-color", accent(id));
          const radio = chip.createEl("input", {attr: {type: "radio", name: "list", value: id}});
          radio.checked = id === pid;
          chip.createSpan({cls: "wc-block-dot", attr: {"aria-hidden": "true"}});
          chip.createSpan({text: listLabel(id)});
        }
      };

      const saved = form.createEl("section", {cls: "wc-block-saved"});
      const savedLabel = saved.createEl("h3", {text: "Blocks on this date"});
      savedLabel.id = "wc-block-saved-" + randomUUID();
      saved.setAttr("aria-labelledby", savedLabel.id);
      const list = saved.createDiv({cls: "wc-block-list"});
      const actions = form.createDiv({cls: "wc-block-actions"});
      const newBlock = btn(actions, "New block", () => select());
      const cancel = btn(actions, "Cancel", () => this.close());
      cancel.addClass("wc-block-cancel");
      const save = actions.createEl("button", {cls: "jd-button mod-cta", attr: {type: "submit"}});
      let editing;
      const select = block => {
        editing = block;
        this.setTitle(block ? "Edit block" : "Add block");
        if (block) date.value = block.date;
        title.value = block?.label || "";
        title.setCustomValidity("");
        end.setCustomValidity("");
        start.value = block ? weekTime(block.start) : "09:00";
        end.value = block ? weekTime(block.end % 1440) : "10:00";
        drawPalette(block?.pid ?? defaultPid);
        listOnly.checked = !!block?.listOnly;
        save.setText(block ? "Save changes" : "Add block");
        newBlock.hidden = !block;
        renderList();
        title.focus({preventScroll: true});
      };
      const renderList = () => {
        list.empty();
        const day = blocks().filter(block => block.date === date.value).sort((a, b) => a.start - b.start);
        saved.hidden = !day.length;
        for (const block of day) {
          const row = list.createDiv({cls: "wc-block-row"});
          row.style.setProperty("--wc-chip-color", accent(block.pid));
          const edit = btn(row, "", () => select(block), "wc-block-edit");
          edit.setAttr("aria-label", "Edit " + block.label + ", " + weekTime(block.start) + "–" + weekTime(block.end));
          if (editing?.id === block.id) edit.setAttr("aria-current", "true");
          edit.createSpan({cls: "wc-block-dot", attr: {"aria-hidden": "true"}});
          edit.createSpan({cls: "wc-block-row-name", text: block.label});
          edit.createSpan({cls: "wc-block-row-time", text: weekTime(block.start) + "–" + weekTime(block.end)});
          const remove = btn(row, "", () => {
            saveBlocks(rows => rows.filter(record => record.id !== block.id));
            if (editing?.id === block.id) select();
            else { renderList(); (list.querySelector("button") || title).focus(); }
          }, "wc-block-remove");
          remove.setAttr("aria-label", "Remove " + block.label);
          remove.title = "Remove block";
          setIcon(remove, "trash-2");
        }
      };
      date.onchange = renderList;
      title.oninput = () => title.setCustomValidity("");
      start.oninput = end.oninput = () => end.setCustomValidity("");
      select(blocks().find(block => block.id === this.blockId));
      form.onsubmit = event => {
        event.preventDefault();
        const from = start.valueAsNumber / 60000;
        const until = end.valueAsNumber / 60000;
        const to = until === 0 && from > 0 ? 1440 : until;
        title.setCustomValidity(title.value.trim() ? "" : "Enter a block name.");
        end.setCustomValidity(from >= to ? "Set an end time after the start." : "");
        if (!form.reportValidity()) return;
        const rows = blocks();
        if (editing && !rows.some(block => block.id === editing.id)) {
          new Notice("This block has already been removed."); select(); return;
        }
        const block = {id: editing?.id || randomUUID(), label: title.value.trim(), pid: form.elements.list.value, date: date.value, start: from, end: to};
        if (listOnly.checked) block.listOnly = true;
        saveBlocks(current => [...current.filter(record => record.id !== block.id), block]);
        this.close();
      };
    }
  };
}

module.exports = {CHANGED, read, write, settleFrames, project, timedTree, backdropBands, captionClearance, sizeCaptions, moveBlock, editor};
