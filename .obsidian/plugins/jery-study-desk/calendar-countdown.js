const {randomUUID} = require("crypto");

const PATH = "JERY/dashboard/countdown-local.json";
const DAY = 86400000;
const stores = new WeakMap();
const pad = number => String(number).padStart(2, "0");

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith("0000")) return false;
  const time = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function validRecord(row) {
  if (!row || typeof row.id !== "string" || !row.id || typeof row.title !== "string" || !row.title.trim()) return false;
  if (row.kind === "countdown") return validDate(row.date);
  if (row.kind !== "birthday" || typeof row.date !== "string") return false;
  return validDate(row.date) || (/^\d\d-\d\d$/.test(row.date) && validDate("2000-" + row.date));
}

function occurrence(row, today) {
  const birthYear = row.kind === "birthday" && row.date.length === 10 ? Number(row.date.slice(0, 4)) : null;
  let date = row.date, age = null;
  if (row.kind === "birthday") {
    const monthDay = row.date.slice(-5);
    function anniversary(year) {
      const prefix = String(year).padStart(4, "0") + "-";
      // Feb 29 birthdays are observed annually on the last day of February.
      return prefix + (monthDay === "02-29" && !validDate(prefix + monthDay) ? "02-28" : monthDay);
    }
    let year = Math.max(Number(today.slice(0, 4)), birthYear || 0);
    date = anniversary(year);
    if (date < today) date = anniversary(++year);
    if (birthYear !== null) age = year - birthYear;
  }
  const days = (Date.parse(date + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / DAY;
  return {date, days, age};
}

function emptyState() { return {version:1, local:[], overrides:[]}; }

function parseState(text) {
  const state = JSON.parse(text);
  if (state?.version !== 1 || !Array.isArray(state.local) || !Array.isArray(state.overrides) ||
      !state.local.every(validRecord) || !state.overrides.every(row => row && typeof row.id === "string")) {
    throw Error("The Countdown file has an unsupported format.");
  }
  return state;
}

function collection(imported, state, today) {
  const records = new Map(), overrides = new Map(state.overrides.map(patch => [patch.id, patch]));
  for (const base of Array.isArray(imported) ? imported : []) {
    if (!validRecord(base)) continue;
    const merged = {...base, ...overrides.get(base.id)};
    if (validRecord(merged)) records.set("import/" + base.id, {...merged, source:"import"});
  }
  for (const row of state.local) {
    if (validRecord(row)) records.set("local/" + row.id, {...row, source:"local"});
  }
  return Array.from(records.values(), row => ({...row, ...occurrence(row, today), originalDate:row.date}))
    .sort((a,b) => Number(!!b.pinned) - Number(!!a.pinned) || Number(a.days < 0) - Number(b.days < 0) ||
      Math.abs(a.days) - Math.abs(b.days) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

function applyChange(state, source, id, fields) {
  const section = source === "import" ? "overrides" : "local";
  const values = state[section].slice(), index = values.findIndex(row => row.id === id);
  const updated = {...(values[index] || {}), ...fields, id};
  if (source !== "import" && !validRecord(updated)) throw Error("Enter a title and a valid date.");
  if (index < 0) values.push(updated);
  else values[index] = updated;
  return {...state, [section]:values};
}

// One serialized writer per open vault. vault.process also preserves edits made by other callers.
function storeFor(vault) {
  if (stores.has(vault)) return stores.get(vault);
  const listeners = new Set(), refs = [];
  let queue = Promise.resolve();
  const file = () => vault.getFileByPath(PATH);
  const state = {value:emptyState(), error:null, loading:true};
  function serial(operation) {
    const job = queue.then(operation);
    queue = job.catch(() => {});
    return job;
  }
  const emit = () => {for (const listener of listeners) listener();};
  async function read() {
    try {
      const handle = file();
      state.value = handle ? parseState(await vault.read(handle)) : emptyState();
      state.error = null;
    } catch (error) {state.error = error;}
    state.loading = false;
    emit();
  }
  function refresh() {return serial(read);}
  async function write(source, id, fields) {
    return serial(async () => {
      const modify = original => JSON.stringify(applyChange(parseState(original),source,id,fields),null,2) + "\n";
      const existing = file();
      if (existing) await vault.process(existing, modify);
      else {
        for (const folder of ["JERY", "JERY/dashboard"]) {
          if (!vault.getAbstractFileByPath(folder)) {
            try {await vault.createFolder(folder);} catch (error) {if (!vault.getAbstractFileByPath(folder)) throw error;}
          }
        }
        try {await vault.create(PATH, modify(JSON.stringify(emptyState())));}
        catch (error) {
          const created = file();
          if (!created) throw error;
          await vault.process(created, modify);
        }
      }
      await read();
    });
  }
  function subscribe(listener) {
    if (!listeners.size) {
      const changed = (handle, old) => {if (handle?.path === PATH || old === PATH) refresh();};
      for (const event of ["create","modify","delete","rename"]) refs.push(vault.on(event,changed));
      refresh();
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) for (const ref of refs.splice(0)) vault.offref(ref);
    };
  }
  const store = {state, refresh, write, subscribe};
  stores.set(vault, store);
  return store;
}

const GRID_PREFERENCE = "jery-calendar-show-countdowns";
const GRID_CHANGED = "jery:calendar-countdown-visibility";

// Index by civil year so paging across New Year or back to an old birthday uses that year's anniversary.
function bindGrid(calendar, changed) {
  const {app} = calendar, store = storeFor(app.vault);
  let enabled = false, unsubscribe = null, snapshot, local;
  const years = new Map();
  function setEnabled(value) {
    if (enabled === value) return;
    enabled = value;
    if (enabled) unsubscribe = store.subscribe(changed);
    else {unsubscribe?.();unsubscribe=null;years.clear();}
    changed();
  }
  const ref = app.workspace.on(GRID_CHANGED, setEnabled);
  setEnabled(app.loadLocalStorage(GRID_PREFERENCE) === true);
  return {
    get enabled() {return enabled;},
    toggle() {
      app.saveLocalStorage(GRID_PREFERENCE, !enabled);
      app.workspace.trigger(GRID_CHANGED, !enabled);
    },
    onDate(date) {
      if (!enabled || store.state.loading) return [];
      const imported = calendar.localModel?.countdown;
      if (snapshot !== imported || local !== store.state.value) {
        snapshot=imported;local=store.state.value;years.clear();
      }
      const year = date.slice(0,4);
      if (!years.has(year)) {
        const dates = new Map();
        for (const row of collection(imported,local,year+"-01-01")) {
          if (!row.date.startsWith(year+"-")) continue;
          if (!dates.has(row.date)) dates.set(row.date,[]);
          dates.get(row.date).push(row);
        }
        if (years.size >= 2) years.delete(years.keys().next().value);
        years.set(year,dates);
      }
      return years.get(year).get(date) || [];
    },
    dispose() {unsubscribe?.();app.workspace.offref(ref);}
  };
}

function paintGridEvents(parts, column, rows, {setIcon, open, allDay=column.entries.filter(entry=>entry.allDay)}) {
  const events = rows.filter(row=>row.source!=="import"||!column.entries.some(entry=>entry.id===row.id));
  const key = JSON.stringify(events.map(row=>[row.source,row.id,row.kind,row.title]));
  const changed=parts.countdownKey!==key || (events.length>0 && parts.countdownRows?.parentElement!==parts.list);
  if (changed) {
    parts.countdownKey=key;
    parts.countdownRows?.remove();parts.countdownRows=null;
    if (events.length) {
      const host=parts.countdownRows=parts.list.createDiv({cls:"wc-countdown-entries"});
      for (const row of events) {
        const label=(row.kind==="birthday"?"Birthday":"Countdown")+" · "+row.title;
        const chip=host.createEl("button",{cls:"wc-countdown-chip",attr:{type:"button","data-kind":row.kind,
          title:label,"aria-label":label}});
        setIcon(chip.createSpan({attr:{"aria-hidden":"true"}}),row.kind==="birthday"?"cake":"calendar-heart");
        chip.createSpan({cls:"wc-countdown-title",text:row.title});
        chip.onclick=()=>open(row);
      }
    }
  }
  const count=column.pending?"…":String(allDay.length+events.length);
  const description=column.pending?"Loading":events.length?"All-day items: "+count:"All-day tasks: "+count;
  if(parts.count.textContent!==count)parts.count.setText(count);
  if(parts.count.getAttribute("aria-label")!==description)parts.count.setAttr("aria-label",description);
  return changed;
}

const tabs = [["all","All"],["countdown","Countdown"],["birthday","Birthday"]];
const formatDate = value => value.split("-").reverse().join(".");

function mount(calendar, pane, {setIcon, day}) {
  const doc = pane.ownerDocument, win = doc.defaultView, store = storeFor(calendar.app.vault);
  const controller = new win.AbortController();
  let tab = calendar.countdownTab || "all", dialog = null, menu = null, revision = 0, last = null;
  pane.addClass("wc-countdown");
  const head = pane.createDiv({cls:"wcd-head"});
  head.createEl("h2",{text:"Countdown"});
  function iconButton(parent, title, icon) {
    const button = parent.createEl("button",{cls:"wcd-icon",attr:{type:"button","aria-label":title,title}});
    setIcon(button.createSpan({attr:{"aria-hidden":"true"}}),icon);
    return button;
  }
  const add = iconButton(head,"Add countdown or birthday","plus");
  add.setAttribute("aria-haspopup","menu");
  const nav = pane.createEl("div",{cls:"wcd-tabs",attr:{role:"tablist","aria-label":"Event type"}});
  const buttons = new Map();
  const panelId = "wcd-" + randomUUID();
  for (const [value,title] of tabs) {
    const button = nav.createEl("button",{text:title,attr:{type:"button",role:"tab",id:panelId+"-"+value,"aria-controls":panelId}});
    buttons.set(value,button);
    button.onclick = () => {tab=calendar.countdownTab=value;render();};
    button.onkeydown = event => {
      const order=tabs.map(([key])=>key),i=order.indexOf(value);
      const positions={ArrowLeft:(i+2)%3,ArrowRight:(i+1)%3,Home:0,End:2};
      if (!Object.hasOwn(positions,event.key)) return;
      event.preventDefault();const choice=buttons.get(order[positions[event.key]]);choice.click();choice.focus();
    };
  }
  const grid = pane.createDiv({cls:"wcd-grid",attr:{id:panelId,role:"tabpanel"}});
  const feedback = pane.createDiv({cls:"wcd-feedback",attr:{role:"status"}});
  const setFeedback = value => {feedback.textContent=value;feedback.hidden=!value;};
  setFeedback("");
  function focusAfter(anchor) {
    if (anchor?.isConnected) {anchor.focus({preventScroll:true});return;}
    const source = anchor?.closest(".wcd-card");
    const replacement = source && Array.from(grid.children).find(card =>
      card.dataset.source === source.dataset.source && card.dataset.id === source.dataset.id);
    const button = replacement?.querySelector(anchor?.classList.contains("wcd-card-menu") ? ".wcd-card-menu" : ".wcd-card-open");
    (button || add).focus({preventScroll:true});
  }
  function closeMenu(focus=false) {
    if (!menu) return;
    const old=menu;menu=null;old.el.remove();old.anchor.setAttribute("aria-expanded","false");
    if (focus) focusAfter(old.anchor);
  }
  function openMenu(anchor, items) {
    if (menu?.anchor === anchor) {closeMenu(true);return;}
    closeMenu();
    const el=doc.body.createDiv({cls:"wcd-menu",attr:{popover:"auto",role:"menu","aria-label":anchor.getAttribute("aria-label")}});
    menu={el,anchor};anchor.setAttribute("aria-expanded","true");
    for (const [label,icon,action] of items) {
      const button=el.createEl("button",{attr:{type:"button",role:"menuitem"}});
      setIcon(button.createSpan({attr:{"aria-hidden":"true"}}),icon);button.createSpan({text:label});
      button.onclick=()=>{closeMenu();action();};
    }
    el.addEventListener("toggle",e=>{if(e.newState==="closed"&&menu?.el===el)closeMenu();});
    el.onkeydown=e=>{
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();closeMenu(true);return;}
      if(!["ArrowUp","ArrowDown","Home","End"].includes(e.key))return;
      e.preventDefault();const choices=Array.from(el.querySelectorAll("button")),i=choices.indexOf(doc.activeElement);
      const next=e.key==="Home"?0:e.key==="End"?choices.length-1:(i+(e.key==="ArrowUp"?-1:1)+choices.length)%choices.length;
      choices[next].focus();
    };
    el.showPopover();
    const r=anchor.getBoundingClientRect(),width=el.offsetWidth,height=el.offsetHeight;
    el.style.left=Math.max(6,Math.min(win.innerWidth-width-6,r.right-width))+"px";
    el.style.top=Math.max(6,r.bottom+height+6<=win.innerHeight?r.bottom+3:r.top-height-3)+"px";
    el.querySelector("button")?.focus({preventScroll:true});
  }
  function closeEditor(restore=true) {
    if (!dialog) return;
    const old=dialog;dialog=null;old.form.remove();if(restore)focusAfter(old.anchor);
  }
  function editor(anchor, kind, row=null) {
    closeMenu();closeEditor(false);
    const form=doc.body.createEl("form",{cls:"wcd-editor",attr:{popover:"manual",role:"dialog","aria-label":(row?"Edit ":"Add ")+kind}});
    dialog={form,anchor};
    const heading=form.createDiv({cls:"wcd-editor-heading"});
    heading.createEl("h3",{text:(row?"Edit ":"Add ")+kind});
    iconButton(heading,"Close","x").onclick=()=>closeEditor();
    function field(parent,label,type,value,extra={}) {
      const wrapper=parent.createEl("label");wrapper.createSpan({text:label});
      const input=wrapper.createEl("input",{attr:{type,...extra}});input.value=value;return input;
    }
    const title=field(form,"Title","text",row?.title||"",{required:"",autocomplete:"off"});
    const today=day(Date.now()),date=row?.originalDate||today;
    let full,month,dom,year;
    if(kind==="countdown"){
      full=field(form,"Date","date",date,{required:""});
      calendar.plugin.calendarField?.(full,"date");
    }else{
      const dates=form.createDiv({cls:"wcd-birthday-fields"}),parts=date.split("-");
      dom=field(dates,"Day","number",parts.at(-1),{min:"1",max:"31",required:""});
      month=field(dates,"Month","number",parts.at(-2),{min:"1",max:"12",required:""});
      year=field(dates,"Birth year (optional)","number",row&&parts.length===3?parts[0]:"",{min:"1",max:"9999"});
    }
    const error=form.createDiv({cls:"wcd-error",attr:{role:"alert"}});error.hidden=true;
    const actions=form.createDiv({cls:"wcd-actions"});
    actions.createEl("button",{text:"Cancel",attr:{type:"button"}}).onclick=()=>closeEditor();
    const save=actions.createEl("button",{text:row?"Save":"Create",cls:"mod-cta",attr:{type:"submit"}});
    form.onkeydown=e=>{
      if(e.key==="Escape"&&!e.defaultPrevented){e.preventDefault();e.stopPropagation();closeEditor();}
      if(e.key==="Tab"){
        const focusable=Array.from(form.querySelectorAll("button:not(:disabled),input:not(:disabled)")).filter(el=>el.getClientRects().length);
        const first=focusable[0],last=focusable.at(-1);
        if(e.shiftKey&&doc.activeElement===first){e.preventDefault();last?.focus();}
        else if(!e.shiftKey&&doc.activeElement===last){e.preventDefault();first?.focus();}
      }
    };
    form.onsubmit=async e=>{
      e.preventDefault();if(save.disabled||!form.reportValidity())return;
      const birth=month&&pad(month.valueAsNumber)+"-"+pad(dom.valueAsNumber);
      const value=full?full.value:(year.value?String(year.valueAsNumber).padStart(4,"0")+"-":"")+birth;
      const result={kind,title:title.value.trim(),date:value};
      if(!validRecord({...result,id:"draft"})){error.textContent="Enter a title and a valid date.";error.hidden=false;return;}
      const patch=row?Object.fromEntries(Object.entries(result).filter(([k,v])=>v!==(k==="date"?row.originalDate:row[k]))):result;
      if(row&&!Object.keys(patch).length){closeEditor();return;}
      save.disabled=true;
      try{
        await store.write(row?.source||"local",row?.id||randomUUID(),patch);
        if(dialog?.form===form)closeEditor();
      }catch{error.textContent="Could not save this event in MainStorage.";error.hidden=false;save.disabled=false;}
    };
    form.showPopover();title.focus({preventScroll:true});
  }
  add.onclick=()=>openMenu(add,[["Countdown","calendar-days",()=>editor(add,"countdown")],["Birthday","cake",()=>editor(add,"birthday")]]);
  function render() {
    const today=day(Date.now()),source=calendar.localModel?.countdown;
    if (last && last.today===today && last.source===source && last.tab===tab && last.revision===revision) return;
    last={today,source,tab,revision};
    closeMenu();
    for(const [key,b] of buttons){b.setAttribute("aria-selected",String(key===tab));b.tabIndex=key===tab?0:-1;}
    grid.setAttribute("aria-labelledby",panelId+"-"+tab);
    grid.empty();
    if(store.state.loading){setFeedback("Loading events…");return;}
    const rows=collection(source,store.state.value,today).filter(r=>tab==="all"||tab===r.kind);
    const emptyMessage = tab === "birthday" ? "No birthdays yet." : tab === "countdown" ? "No countdowns yet." : "No events yet.";
    setFeedback(store.state.error ? "Could not read the local Countdown file." : rows.length ? "" : emptyMessage);
    for(const row of rows){
      const card=grid.createEl("article",{cls:"wcd-card",attr:{"data-kind":row.kind,"data-id":row.id,"data-source":row.source}});
      const open=card.createEl("button",{cls:"wcd-card-open",attr:{type:"button"}});
      const label=row.title+(row.age===null||row.showAge===false?"":" ("+row.age+" yrs)");
      open.createSpan({cls:"wcd-card-title",text:label,attr:{title:label}});
      open.createEl("strong",{text:row.days===0?"Today":String(Math.abs(row.days))});
      open.createSpan({cls:"wcd-card-date",text:(row.days===0?"":row.days>0?"Days until ":"Days since ")+formatDate(row.date)});
      open.onclick=()=>editor(open,row.kind,row);
      if(row.pinned)setIcon(card.createSpan({cls:"wcd-pin",attr:{"aria-label":"Pinned",role:"img"}}),"pin");
      const more=iconButton(card,"Options for "+row.title,"ellipsis");more.addClass("wcd-card-menu");more.setAttribute("aria-haspopup","menu");
      more.onclick=()=>openMenu(more,[["Edit","pencil",()=>editor(more,row.kind,row)],
        [row.pinned?"Unpin":"Pin","pin",async()=>{
          try{await store.write(row.source,row.id,{pinned:!row.pinned});focusAfter(more);}
          catch{setFeedback("Could not save the pin in MainStorage.");}
        }]]);
    }
  }
  const unsubscribe=store.subscribe(()=>{revision++;render();});
  win.addEventListener("focus",render,{signal:controller.signal});
  const clock = win.setInterval(() => {if (day(Date.now()) !== last?.today) render();}, 60000);
  render();
  function openEvent(row) {
    if (tab!=="all" && tab!==row.kind) tab=calendar.countdownTab=row.kind;
    render();
    const card=Array.from(grid.children).find(el=>el.dataset.id===row.id && el.dataset.source===row.source);
    const button=card?.querySelector(".wcd-card-open");
    if (button) {button.scrollIntoView({block:"nearest"});button.click();}
    else setFeedback("This event is no longer available.");
  }
  return {render,openEvent,dispose(){win.clearInterval(clock);controller.abort();unsubscribe();closeMenu();closeEditor(false);}};
}

module.exports={mount, bindGrid, paintGridEvents, validRecord, occurrence, parseState, collection, emptyState, applyChange, storeFor};
