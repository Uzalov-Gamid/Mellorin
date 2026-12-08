const MIN_DAYS = 1, MAX_DAYS = 14;
const STORE = "jery-calendar-range";
const MODES = {day:"Day", multi:"Multi-Day", week:"Week"};

function preference(saved) {
  const mode = Object.hasOwn(MODES, saved?.mode) ? saved.mode : "week";
  const count = saved?.count;
  return {mode, count:Number.isInteger(count) && count >= MIN_DAYS && count <= MAX_DAYS ? count : 5};
}

function length({mode, count}) {
  if (mode === "multi") return count;
  return mode === "day" ? 1 : 7;
}

function startDate(range, weekStart, today, chosenDate) {
  return chosenDate || (range.mode === "week" ? weekStart : today);
}

function controls(nav, {range, start, changeRange, showDate, fieldPicker}) {
  const group = nav.createDiv({cls:"wc-nav-group wc-range-controls"});
  const mode = group.createEl("select", {attr:{"aria-label":"Calendar view"}});
  for (const [value, text] of Object.entries(MODES)) {
    mode.createEl("option", {text, attr:{value}});
  }
  const stepper = group.createDiv({cls:"wc-day-stepper",attr:{role:"group","aria-label":"Number of days"}});
  const minus = stepper.createEl("button",{text:"−",attr:{type:"button","aria-label":"Show one fewer day"}});
  const value = stepper.createEl("output", {attr:{"aria-live":"polite"}});
  const plus = stepper.createEl("button",{text:"+",attr:{type:"button","aria-label":"Show one more day"}});
  let days = range.count;
  function paint() {
    stepper.hidden = mode.value !== "multi";
    value.setText(days + (days === 1 ? " day" : " days"));
    minus.disabled = days <= MIN_DAYS;
    plus.disabled = days >= MAX_DAYS;
  }
  function change(delta) {
    days = Math.min(MAX_DAYS, Math.max(MIN_DAYS, days + delta));
    paint();
    changeRange({mode:mode.value, count:days});
  }
  mode.value = range.mode;
  paint();
  mode.onchange = () => change(0);
  minus.onclick = () => change(-1);
  plus.onclick = () => change(1);
  const date = group.createEl("input", {attr:{type:"date", "aria-label":"Start date", required:""}});
  date.value = start;
  fieldPicker?.(date,"Start date");
  date.onchange = () => {
    if (date.validity.valid && /^\d{4}-\d{2}-\d{2}$/.test(date.value)) showDate(date.value);
    else date.value = start;
  };
}

module.exports = {STORE, preference, length, startDate, controls};
