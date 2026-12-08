// Group actions stay attached to their trigger as the calendar scrolls or resizes.
function createBulkToolbar(root,{setIcon,projectName,projects,apply,signal,calendar}){
  const doc=root.ownerDocument, win=doc.defaultView;
  const dock=root.createDiv({cls:"wc-bulk-dock"});
  const bar=dock.createDiv({cls:"wc-bulk-toolbar",attr:{role:"toolbar","aria-label":"Selected task actions"}});
  const count=bar.createSpan({cls:"wc-bulk-count",attr:{"aria-live":"polite"}});
  const controls=bar.createDiv({cls:"wc-bulk-controls"});
  let popup,opener,busy=false,selection=[],resize,frame;
  dock.hidden=true;
  const items=()=>selection.map(entry=>({entry,record:calendar.tasks[entry.id]})).filter(item=>item.record);
  const allTasks=()=>Object.values({...calendar.localModel?.tasks,...calendar.tasks});
  function closeMenu(focus=false){
    resize?.disconnect();resize=null;win.cancelAnimationFrame(frame);
    popup?.remove();popup=null;
    opener?.setAttribute("aria-expanded","false");
    if(focus)opener?.focus({preventScroll:true});
    opener=null;
  }
  function position(){
    if(!popup)return;
    const anchor=opener.getBoundingClientRect(),base=bar.getBoundingClientRect();
    const bounds=root.getBoundingClientRect(), margin=6;
    const left=Math.max(margin,bounds.left+margin),right=Math.min(win.innerWidth-margin,bounds.right-margin);
    const width=popup.offsetWidth;
    const x=Math.max(left,Math.min((anchor.left+anchor.right-width)/2,right-width));
    popup.style.left=(x-base.left-bar.clientLeft)+"px";
    // The calendar can occupy a short pane, or be scrolled partly out of view.
    const above=base.top-Math.max(0,bounds.top)-margin*2;
    const below=Math.min(win.innerHeight,bounds.bottom)-base.bottom-margin*2;
    const flip=above<Math.min(popup.scrollHeight,190)&&below>above;
    popup.classList.toggle("wc-bulk-below",flip);
    popup.style.maxHeight=Math.max(52,flip?below:above)+"px";
  }
  function requestPosition(){win.cancelAnimationFrame(frame);frame=win.requestAnimationFrame(position);}
  doc.addEventListener("scroll",requestPosition,{capture:true,passive:true,signal});
  win.addEventListener("resize",requestPosition,{signal});
  signal.addEventListener("abort",()=>closeMenu(),{once:true});
  async function run(action){
    if(busy)return;
    closeMenu();busy=true;bar.setAttribute("aria-busy","true");
    for(const b of controls.children)b.disabled=true;
    try{await apply(action);}
    finally{
      busy=false;bar.removeAttribute("aria-busy");
      for(const b of controls.children)b.disabled=false;
      update(selection);
    }
  }
  function flag(parent){
    const svg=parent.createSvg("svg",{attr:{viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",
      "stroke-width":"1.65","stroke-linejoin":"round","aria-hidden":"true"}});
    svg.createSvg("path",{attr:{d:"M4 22V3m0 2h16l-4 5 4 5H4"}});
  }
  function control(label,icon,handler,menu=false){
    const b=controls.createEl("button",{cls:"wc-bulk-tool",attr:{type:"button",title:label,"aria-label":label}});
    if(icon==="flag")flag(b);else setIcon(b,icon);
    if(menu)b.setAttribute("aria-expanded","false");
    b.onclick=()=>handler(b);return b;
  }
  function open(b,label,cls=""){
    const same=b===opener;
    closeMenu();
    if(same)return null;
    opener=b;b.setAttribute("aria-expanded","true");
    popup=bar.createDiv({cls:"wc-bulk-menu "+cls,attr:{role:"group","aria-label":label}});
    resize=new win.ResizeObserver(position);resize.observe(popup);resize.observe(bar);
    return popup;
  }
  function glyph(parent,name){
    const holder=parent.createSpan({cls:"wc-action-glyph",attr:{"aria-hidden":"true"}});
    if(name==="priority")flag(holder);
    else if(name)setIcon(holder,name);
    return holder;
  }
  function option(menu,text,icon,handler){
    const b=menu.createEl("button",{cls:"wc-bulk-option",attr:{type:"button"}});
    glyph(b,icon);b.createSpan({text});b.onclick=handler;return b;
  }
  function focusFirst(menu){
    position();
    (menu.querySelector("[aria-checked=true]")||menu.querySelector("input,button:not(:disabled)"))?.focus({preventScroll:true});
  }
  function searchable(menu,label,render){
    const input=menu.createEl("input",{cls:"wc-bulk-search",attr:{type:"search","aria-label":label,placeholder:label}});
    const rows=menu.createDiv({cls:"wc-bulk-choices"});
    const update=()=>{rows.empty();render(rows,input.value.trim());position();};
    input.oninput=update;update();return input;
  }
  function parents(menu){
    const selected=items(), ids=new Set(selected.map(i=>i.record.id));
    const lists=new Set(selected.map(i=>i.record.pid));
    if(lists.size!==1){
      menu.createDiv({cls:"wc-bulk-heading",text:"Select tasks from a single list."});position();return;
    }
    const tasks=new Map(allTasks().map(t=>[t.id,t]));
    const candidates=[...tasks.values()].filter(t=>{
      if(t.pid!==selected[0].record.pid||t.status!==0||t.deleted||t.id.startsWith("local-"))return false;
      const seen=new Set();
      for(let id=t.id;id;id=tasks.get(id)?.parent){
        if(ids.has(id)||seen.has(id))return false;
        seen.add(id);
      }
      return true;
    });
    const search=searchable(menu,"Find a parent task",(rows,q)=>{
      if(!q&&selected.some(i=>i.record.parent))
        option(rows,"Unlink parent","unlink",()=>run({type:"parent",value:null}));
      for(const t of candidates.filter(t=>t.title.toLowerCase().includes(q.toLowerCase())))
        option(rows,t.title,"list-tree",()=>run({type:"parent",value:t.id}));
      if(!rows.children.length)rows.createDiv({cls:"wc-bulk-heading",text:"No matching tasks"});
    });
    search.focus();
  }
  function tags(menu){
    const selected=items().map(i=>new Set(i.record.tags??i.record.ticktickSnapshot?.tags??[]));
    const catalogue=calendar.localModel?.calendarPickers?.tags||{};
    const names=new Set([...Object.keys(catalogue),...allTasks().flatMap(t=>t.tags??t.ticktickSnapshot?.tags??[])]);
    const add=new Set(),remove=new Set();
    const changed=()=>{save.disabled=add.size+remove.size===0;};
    let refresh;
    const search=searchable(menu,"Find or add a tag",(rows,q)=>{
      refresh=()=>search.dispatchEvent(new win.Event("input"));
      const filtered=[...names].filter(n=>n.toLowerCase().includes(q.toLowerCase())).sort();
      if(q&&!q.includes(",")&&!filtered.some(n=>n.toLowerCase()===q.toLowerCase()))filtered.unshift(q);
      for(const name of filtered){
        const baseline=selected.every(s=>s.has(name))?"true":selected.some(s=>s.has(name))?"mixed":"false";
        const state=add.has(name)?"true":remove.has(name)?"false":baseline;
        const b=option(rows,catalogue[name]||name,"tag",()=>{
          add.delete(name);remove.delete(name);
          if(state==="false"||state==="mixed"){if(baseline!=="true")add.add(name);}
          else if(baseline!=="false")remove.add(name);
          names.add(name);refresh();changed();
        });
        b.setAttribute("role","checkbox");b.setAttribute("aria-checked",state);
        if(state!=="false")glyph(b,state==="true"?"check":"minus");
      }
      if(!filtered.length)rows.createDiv({cls:"wc-bulk-heading",text:"Enter a tag name"});
    });
    const save=menu.createEl("button",{cls:"wc-bulk-apply",text:"Apply",attr:{type:"button"}});
    save.disabled=true;save.onclick=()=>run({type:"tags",add:[...add],remove:[...remove]});
    search.focus();position();
  }
  for(const [label,icon,method] of [["Change date","calendar-days","dateMenu"],["Postpone","history","postponeMenu"]]){
    control(label,icon,b=>{
      const menu=open(b,label);if(!menu)return;
      calendar.plugin.calendarBulkDates[method](menu,{run,setIcon,items:items(),calendar});
      focusFirst(menu);
    },true);
  }
  control("Change priority","flag",b=>{
    const menu=open(b,"Priority","wc-bulk-priority");if(!menu)return;
    const priorities=new Set(items().map(i=>i.record.priority??0));
    menu.setAttribute("role","radiogroup");
    for(const [value,text] of [[5,"High"],[3,"Medium"],[1,"Low"],[0,"Normal"]]){
      const row=option(menu,text,"priority",()=>run({type:"priority",value}));
      const checked=priorities.size===1&&priorities.has(value);
      row.dataset.priority=String(value);row.setAttribute("role","radio");row.setAttribute("aria-checked",String(checked));
      if(checked)glyph(row,"check");
    }
    focusFirst(menu);
  },true);
  control("Change list","folder-input",b=>{
    const menu=open(b,"Move to list");if(!menu)return;
    const {names,colors}=projects(),pids=new Set(items().map(i=>i.record.pid));
    const directory=calendar.localModel?.calendarPickers||{};
    const folders=directory.folders||{}, membership=directory.projectFolders||{};
    let folder=null,input;
    function showFolder(id){
      folder=id;input.value="";input.dispatchEvent(new win.Event("input"));input.focus();
    }
    menu.onBulkBack=()=>{if(folder===null)return false;showFolder(null);return true;};
    input=searchable(menu,"Find a list",(rows,q)=>{
      if(folder!==null)option(rows,projectName(folders[folder]),"arrow-left",()=>showFolder(null));
      if(!q&&folder===null){
        for(const [id,name] of Object.entries(folders)){
          if(Object.keys(names).some(pid=>membership[pid]===id))
            option(rows,projectName(name)||name,"folder",()=>showFolder(id));
        }
      }
      for(const [value,name] of Object.entries(names)){
        const text=projectName(name)||name,m=membership[value];
        if(folder!==null&&m!==folder||!q&&folder===null&&Object.hasOwn(folders,m))continue;
        if(!text.toLowerCase().includes(q.toLowerCase()))continue;
        const row=option(rows,text,null,()=>run({type:"list",value}));
        const dot=row.firstElementChild.createSpan({cls:"wc-bulk-dot"});
        if(colors?.[value]&&CSS.supports("color",colors[value]))dot.style.backgroundColor=colors[value];
        if(pids.size===1&&pids.has(value))glyph(row,"check");
      }
      if(!rows.children.length)rows.createDiv({cls:"wc-bulk-heading",text:"No matching list"});
    });
    input.focus();position();
  },true);
  control("Tags","tag",b=>{const menu=open(b,"Tags");if(menu)tags(menu);},true);
  control("Delete selected","trash-2",()=>run({type:"delete"})).classList.add("wc-bulk-danger");
  control("More","ellipsis",b=>{
    const menu=open(b,"More");if(!menu)return;
    if(items().some(i=>i.record.status===0))option(menu,"Won’t do","square-dashed",()=>run({type:"abandon"}));
    if(items().some(i=>i.record.status!==0))option(menu,"Reopen","rotate-ccw",()=>run({type:"reopen"}));
    option(menu,"Link to parent task","list-tree",()=>{
      menu.empty();menu.setAttribute("aria-label","Parent task");parents(menu);
    });
    option(menu,"Duplicate","copy-plus",()=>run({type:"duplicate"}));
    option(menu,"Copy text","copy",()=>run({type:"copy"}));
    focusFirst(menu);
  },true);
  win.addEventListener("keydown",e=>{
    if(!popup||e.key!=="Escape"||popup.querySelector(".wc-field-picker:popover-open,select:open"))return;
    e.preventDefault();e.stopImmediatePropagation();if(!popup.onBulkBack?.())closeMenu(true);
  },{capture:true,signal});
  bar.addEventListener("keydown",e=>{
    if(!popup||!popup.contains(e.target)||!["BUTTON","INPUT"].includes(e.target.tagName)||!["ArrowUp","ArrowDown","Home","End"].includes(e.key))return;
    if(e.target.closest(".wc-field-picker,.wc-bulk-date-picker")||e.target.tagName==="INPUT"&&e.key!=="ArrowDown")return;
    const choices=[...popup.querySelectorAll("button:not(:disabled),input:not(:disabled)")].filter(n=>n.getClientRects().length);
    const i=choices.indexOf(e.target);
    const next=e.key==="Home"?0:e.key==="End"?choices.length-1:(i+(e.key==="ArrowDown"?1:-1)+choices.length)%choices.length;
    if(choices[next]){e.preventDefault();choices[next].focus();}
  },{signal});
  function update(entries){
    selection=entries;
    if(!entries.length)closeMenu();
    const history=items().some(({record})=>record.status===2&&(record.repeatFlag||record.recurrence?.repeatFlag));
    for(const b of controls.children){
      if(!["Change date","Postpone","Change priority","Change list","Delete selected"].includes(b.getAttribute("aria-label")))continue;
      b.disabled=busy||history;b.title=history?"View recurrence history in TickTick":b.getAttribute("aria-label");
    }
    dock.hidden=!entries.length;count.textContent="Selected: "+entries.length;
  }
  return {closeMenu,update};
}
module.exports={createBulkToolbar};
