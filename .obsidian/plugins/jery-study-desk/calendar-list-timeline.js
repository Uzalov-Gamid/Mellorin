const DAY = 86400000;
const DAYS_SHOWN = 14;
const weekDay = new Intl.DateTimeFormat("en-GB", {weekday:"short", timeZone:"UTC"});
const monthDay = new Intl.DateTimeFormat("en-GB", {day:"numeric", month:"short", timeZone:"UTC"});

function ordinal(time, day) {
  return Math.floor(Date.parse(day(time) + "T00:00:00Z") / DAY);
}

function interval(record, entry, day) {
  const start = Date.parse(record.start || record.end);
  if (!Number.isFinite(start)) return null;
  const occurrence = entry?.at != null ? Number(entry.at) * 1000 : start;
  if (!Number.isFinite(occurrence)) return null;
  const end = Date.parse(record.end || record.start);
  const duration = entry?.occurrenceMinutes != null ? entry.occurrenceMinutes * 60000 : end - start;
  // A task ending at midnight occupies the preceding day.
  const last = occurrence + (Number.isFinite(duration) ? Math.max(0, duration - 1) : 0);
  return {first:ordinal(occurrence, day), last:ordinal(last, day)};
}



function render(feed, {rows, open, day, position={}, selected=()=>null, focusKey=()=>{}}) {
  const today = ordinal(Date.now(), day);
  const prepared = rows.map(row => ({...row, range:interval(row.record, row.entry, day)}));
  const dated = prepared.filter(row => row.range).sort((a,b) => a.range.first - b.range.first);
  const undated = prepared.filter(row => !row.range);
  const next = dated.find(row => row.range.last >= today);
  const nearest = next ? Math.max(today, next.range.first) : dated.at(-1)?.range.last ?? today;
  const picked = dated.find(row => row.record.id === selected());
  let start = position.start ?? ((picked?.range.first ?? nearest) - 2);
  const layout = feed.createDiv({cls:"wc-timeline"});
  const controls = layout.createDiv({cls:"wc-timeline-controls"});
  const caption = controls.createEl("strong", {attr:{"aria-live":"polite"}});
  function control(label, text, action) {
    const button = controls.createEl("button", {text, attr:{type:"button","aria-label":label,title:label}});
    focusKey(button,"timeline/"+label);
    button.onclick = action;
  }
  control("Previous two weeks", "‹", () => {start -= DAYS_SHOWN; draw();});
  control("Today", "Today", () => {start = today - 2; draw();});
  control("Next two weeks", "›", () => {start += DAYS_SHOWN; draw();});
  const scroll = layout.createDiv({cls:"wc-timeline-scroll"});
  scroll.onscroll = () => {if(scroll.isConnected)position.left=scroll.scrollLeft;};
  const chart = scroll.createDiv({cls:"wc-timeline-chart"});
  function taskButton(parent, row, cls) {
    const button = parent.createEl("button", {cls, text:row.record.title, attr:{type:"button",title:row.record.title}});
    button.dataset.task = row.record.id;
    button.setAttribute("aria-pressed", String(selected() === row.record.id));
    focusKey(button, (cls === "wc-timeline-bar" ? "bar/" : "open/") + row.record.id);
    button.onclick = () => open(row.record, row.entry, button);
    return button;
  }
  function draw() {
    position.start = start;
    chart.empty();
    const last = start + DAYS_SHOWN - 1;
    caption.setText(monthDay.format(start * DAY) + " – " + monthDay.format(last * DAY) + " " + new Date(last * DAY).getUTCFullYear());
    const axis = chart.createDiv({cls:"wc-timeline-axis"});
    axis.createSpan({cls:"wc-timeline-name",text:"Task"});
    for (let d=start; d<=last; d++) {
      const dt = new Date(d * DAY);
      const tick = axis.createSpan({text:weekDay.format(dt) + " " + dt.getUTCDate(), attr:{title:monthDay.format(dt)}});
      if (d===today) tick.setAttribute("aria-current", "date");
    }
    const visible = dated.filter(({range}) => range.last >= start && range.first <= last);
    for (const row of visible) {
      const line = chart.createDiv({cls:"wc-timeline-row"});
      taskButton(line, row, "wc-timeline-name");
      const bar = taskButton(line, row, "wc-timeline-bar");
      const from = Math.max(start, row.range.first) - start;
      const to = Math.min(last, row.range.last) - start;
      bar.style.gridColumn = (from + 2) + " / span " + (to - from + 1);
      bar.title += " · " + monthDay.format(row.range.first * DAY) + " – " + monthDay.format(row.range.last * DAY);
    }
    if (!visible.length) chart.createDiv({cls:"wc-timeline-empty",text:"No tasks scheduled in these two weeks."});
  }
  draw();
  scroll.scrollLeft = position.left || 0;
  if (undated.length) {
    const section = layout.createDiv({cls:"wc-timeline-undated"});
    section.createEl("strong",{text:"No date"});
    for (const row of undated) taskButton(section,row,"wc-timeline-name");
  }
}

module.exports = {interval, render};
