// Manual calendar blocks are vault-local. TickTick owns the list palette and tasks.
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

function project(week, blocks, tasks = {}, englishList) {
  return {...week, days: week.days.map(day => {
    const today = blocks.filter(block => block.date === day.date);
    const sessions = englishSessions(day.entries, tasks, englishList);
    if (!today.length && !sessions.length) return day;
    const automatic = sessions.filter(session => !today.some(block =>
      block.label.trim().toLowerCase() === "english" && block.start <= session.start && block.end >= session.end));
    const zones = [...(day.zones || []), ...automatic];
    const claimed = new Set(zones.flatMap(zone => zone.members.map(([id, at]) => id + "/" + at)));
    let gaps = day.gaps || [];
    // A task appears once. Automatic college zones take precedence, then the tightest fitting block.
    today.sort((a, b) => (a.end - a.start) - (b.end - b.start) || a.start - b.start || a.id.localeCompare(b.id));
    for (const {id, label, pid, start, end} of today) {
      const members = [];
      for (const entry of day.entries) {
        const key = entry.id + "/" + entry.at;
        if (entry.allDay || entry.start < start || entry.start >= end || entry.end > end || claimed.has(key)) continue;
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
      const blocks = () => read(this.app, projects);
      const form = this.contentEl.createEl("form", {cls: "wc-block-form"});
      const field = (parent, label, type, name) => {
        const wrapper = parent.createEl("label", {cls: "wc-block-field"});
        wrapper.createSpan({text: label});
        return wrapper.createEl("input", {attr: {type, name, required: ""}});
      };
      const title = field(form, "Block name", "text", "title");
      title.placeholder = "e.g. School 21";
      title.autocomplete = "off";
      const schedule = form.createDiv({cls: "wc-block-schedule"});
      const date = field(schedule, "Date", "date", "date");
      date.value = this.date;
      const start = field(schedule, "Start", "time", "start");
      const end = field(schedule, "End", "time", "end");
      start.step = end.step = "900";

      const palette = form.createEl("fieldset", {cls: "wc-block-colors"});
      palette.createEl("legend", {text: "List color"});
      const choices = palette.createDiv({cls: "wc-block-choices"});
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
            write(this.app, blocks().filter(record => record.id !== block.id));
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
        write(this.app, [...rows.filter(record => record.id !== block.id), block]);
        this.close();
      };
    }
  };
}

module.exports = {CHANGED, read, write, project, timedTree, editor};
