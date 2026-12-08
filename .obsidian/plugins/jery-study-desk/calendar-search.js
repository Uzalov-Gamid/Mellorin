const {randomUUID}=require("crypto");
const {searchText}=require("./task-browser");
const {isNote,taskTags}=require("./calendar-bulk-extra");
const {inboxId}=require("./calendar-navigation");

const SMART_LISTS={all:"All tasks",today:"Today",undated:"No date"};
const GROUPS=["Tasks","Notes","Lists","Tags","Filters"];
const PREVIEW_ROWS=5;

function excerpt(details,words){
  const line=details.replace(/\s+/g," ").trim(),text=searchText(line);
  const hits=words.map(word=>text.indexOf(word)).filter(i=>i>=0);
  if(!hits.length)return "";
  const start=Math.max(0,Math.min(...hits)-30),end=Math.min(line.length,start+115);
  return (start?"…":"")+line.slice(start,end)+(end<line.length?"…":"");
}

function matches(tasks,week,directory,query){
  const needle=searchText(query);
  if(!needle)return [];
  const words=needle.split(/\s+/),groups=new Map(GROUPS.map(group=>[group,[]]));
  function add(group,item,details=""){
    const label=searchText(item.name),text=label+" "+searchText(details);
    if(!words.every(word=>text.includes(word)))return;
    const rank=label===needle?0:label.startsWith(needle)?1:label.includes(needle)?2:3;
    groups.get(group).push({...item,rank,snippet:details?excerpt(details,words):""});
  }
  const projects={...week.projects},tags=new Set(Object.keys(directory.tags||{}));
  for(const record of Object.values(tasks)){
    if(record.deleted||record.historyOnly||record.status!==0)continue;
    if(record.pid)projects[record.pid]??=record.project||"Unknown list";
    const labels=taskTags(record);for(const tag of labels)tags.add(tag);
    const note=isNote(record);
    add(note?"Notes":"Tasks",{record,name:record.title,icon:note?"sticky-note":"square",hint:projects[record.pid]},
      [record.body||record.editBody,...(record.items||[]).map(item=>item.title),...labels.map(tag=>"#"+tag)].filter(Boolean).join(" "));
  }
  const inbox=inboxId(projects,directory);
  for(const [id,title] of Object.entries(projects))
    add("Lists",{scope:id===inbox?"inbox":"p/"+id,name:title,icon:id===inbox?"inbox":"list"});
  for(const [id,title] of Object.entries(directory.folders||{}))
    add("Lists",{scope:"f/"+id,name:title,icon:"folder",hint:"Folder"});
  for(const tag of tags)add("Tags",{scope:"t/"+tag,name:"#"+tag,icon:"tag"});
  for(const [scope,name] of Object.entries(SMART_LISTS))add("Filters",{scope,name,icon:"list-filter"});
  return [...groups].filter(([,items])=>items.length).map(([name,items])=>({name,items:items.sort((a,b)=>
    a.rank-b.rank||a.name.localeCompare(b.name)||String(a.record?.id||a.scope).localeCompare(String(b.record?.id||b.scope)))}));
}

const editing='textarea,select,[role="textbox"],[role="searchbox"],[role="combobox"],input:not([type=button],[type=checkbox],[type=radio],[type=submit],[type=reset],[type=image])';
const modal=':modal,dialog[open],[aria-modal="true"],.modal-container,[role="dialog"]:popover-open,.wc-task-popover[role="dialog"]';

function findShortcut(event){
  if(event.defaultPrevented||event.isComposing||event.keyCode===229||event.altKey||event.shiftKey||!!event.metaKey===!!event.ctrlKey)return false;
  return event.key?.toLowerCase()==="f"||event.code==="KeyF"&&/^[а-яё]$/i.test(event.key);
}

function visible(el){
  return el?.isConnected&&el.getClientRects().length>0&&!el.closest('[hidden],[inert],[aria-hidden="true"]')&&
    el.ownerDocument.defaultView.getComputedStyle(el).visibility==="visible";
}

function findOrigin(event,panel){
  if(!findShortcut(event))return null;
  const doc=panel.ownerDocument,focused=doc.activeElement;
  // Obsidian forwards the original target in a keymap event whose DOM path can
  // contain just the window. Native events keep their innermost element.
  const first=event.composedPath()[0],target=first?.closest?first:event.target;
  if(!panel.contains(focused)||!panel.contains(event.target)||target.closest?.(".wc-calendar")!==panel)return null;
  if(target.isContentEditable||target.closest(editing)||Array.from(doc.querySelectorAll(modal)).some(visible))return null;
  return focused;
}

// The host handles Find in its own keymap before later DOM listeners. Only push
// a child scope while focus belongs to this calendar's non-editable controls.
function bindFindScope(calendar, Scope, open, signal){
  if(!Scope)return;
  const panel=calendar.panel,doc=panel.ownerDocument,app=calendar.app;
  let scope;
  function release(){if(scope){app.keymap.popScope(scope);scope=null;}}
  function eligible(el){return panel.contains(el)&&!el.isContentEditable&&!el.closest(editing);}
  function sync(){
    if(!eligible(doc.activeElement)||Array.from(doc.querySelectorAll(modal)).some(visible)){release();return;}
    const leaf=calendar.owningCalendarLeaf?.();
    if(scope||!leaf||app.workspace.activeLeaf!==leaf)return;
    scope=new Scope(leaf.view.scope||app.scope);
    // A catch-all binding can decline a key so the parent's ordinary shortcuts
    // still run in other editors, dialogs, IME composition and keyboard layouts.
    scope.register(null,null,event=>{
      const origin=findOrigin(event,panel);
      if(!origin)return;
      open(origin);return false;
    });
    app.keymap.pushScope(scope);
  }
  panel.addEventListener("focusin",sync,{signal});
  panel.addEventListener("focusout",event=>{if(!eligible(event.relatedTarget))release();},{signal});
  doc.defaultView.addEventListener("focus",sync,{signal});
  doc.defaultView.addEventListener("blur",release,{signal});
  signal.addEventListener("abort",release,{once:true});sync();
}

// The window owns the search surface; replacing the grid or switching a list doesn't move it.
function mount(calendar,options){
  const doc=calendar.panel.ownerDocument,win=doc.defaultView,existing=calendar.searchOverlay;
  if(existing?.document===doc){existing.attach(options);return existing;}
  existing?.dispose();
  const id="wc-global-search-"+randomUUID();
  let dialog,input,body,closeButton,controller,invoker,buttons=[],active=-1;
  const lifetime=new win.AbortController();
  const hint=/Mac|iPhone|iPad/.test(win.navigator.platform)?"⌘F":"Ctrl+F";
  const expanded=new Set();
  function attach(next){
    options=next;
    const trigger=calendar.searchButton;
    trigger?.setAttribute("aria-haspopup","dialog");
    trigger?.setAttribute("aria-keyshortcuts","Meta+F Control+F");
    if(trigger)trigger.title="Search all tasks ("+hint+")";
    trigger?.setAttribute("aria-expanded",String(!!dialog));
    if(dialog)trigger?.setAttribute("aria-controls",id);else trigger?.removeAttribute("aria-controls");
  }
  function close(focus=true){
    if(!dialog)return;
    controller.abort();dialog.remove();dialog=input=body=closeButton=controller=null;buttons=[];active=-1;expanded.clear();
    attach(options);
    if(focus){
      let target=invoker;
      if(!visible(target)||target.matches(":disabled")){
        const attr=["data-list-focus","data-arrange-focus","data-scope","data-folder"].find(key=>invoker?.hasAttribute(key));
        target=attr?calendar.panel.querySelector("["+attr+'="'+win.CSS.escape(invoker.getAttribute(attr))+'"]'):null;
      }
      if(!visible(target)||target.matches(":disabled"))target=calendar.searchButton;
      if(!visible(target))target=Array.from(calendar.panel.querySelectorAll('.wc-scroll,.wc-list-choice[aria-pressed="true"]')).find(visible);
      target?.focus({preventScroll:true});
    }
    invoker=null;
  }
  function highlight(index,scroll=false){
    if(!buttons[index])return;
    buttons[active]?.setAttribute("aria-selected","false");active=index;
    buttons[index].setAttribute("aria-selected","true");input.setAttribute("aria-activedescendant",buttons[index].id);
    if(scroll)buttons[index].scrollIntoView({block:"nearest"});
  }
  function pick(item){
    if(item.record){
      const record=calendar.arranger.catalogue().tasks[item.record.id];
      if(!record||record.deleted||record.historyOnly||record.status!==0){draw();return;}
      const entry=calendar.arranger.occurrence(record);
      close(false);options.openRecord(record,entry);
    }else{
      close(false);options.openScope(item.scope);
    }
  }
  function draw(){
    const query=input.value.trim();
    const {tasks,week}=calendar.arranger.catalogue();
    const groups=matches(tasks,week,calendar.localModel?.calendarPickers||{},query);
    body.empty();buttons=[];active=-1;input.removeAttribute("aria-activedescendant");
    const list=body.createDiv({cls:"wc-search-results",attr:{id:id+"-results",role:"listbox","aria-label":"Search results"}});
    list.hidden=!groups.length;input.setAttribute("aria-expanded",String(!list.hidden));
    if(!groups.length){
      const empty=body.createDiv({cls:"wc-search-empty",attr:{role:"status"}});
      options.setIcon(empty.createSpan({cls:"wc-search-illustration",attr:{"aria-hidden":"true"}}),"binoculars");
      empty.createSpan({text:query?"No results":"Search tasks, tags, lists and filters"});
      return;
    }
    for(const group of groups){
      const container=list.createEl("div",{attr:{role:"group","aria-label":group.name}});
      container.createEl("div",{cls:"wc-search-group",text:group.name,attr:{"aria-hidden":"true"}});
      function choice(cls,activate){
        const index=buttons.length;
        const el=container.createEl("button",{cls:"wc-search-result "+cls,attr:{type:"button",role:"option",tabindex:"-1",
          "aria-selected":"false",id:id+"-"+index}});
        el.onpointermove=()=>highlight(index);
        el.onclick=()=>activate(index);
        buttons.push(el);return el;
      }
      const visible=expanded.has(group.name)?group.items:group.items.slice(0,PREVIEW_ROWS);
      for(const item of visible){
        const el=choice("",()=>pick(item));
        options.setIcon(el.createSpan({cls:"wc-search-glyph",attr:{"aria-hidden":"true"}}),item.icon);
        const title=group.name==="Lists"?options.projectName(item.name)||item.name:item.name;
        const text=el.createSpan({cls:"wc-search-text"});
        text.createSpan({cls:"wc-search-name",text:title});
        if(item.snippet)text.createSpan({cls:"wc-search-snippet",text:item.snippet});
        if(item.hint)el.createEl("small",{text:options.projectName(item.hint)||item.hint});
      }
      if(visible.length<group.items.length){
        const more=choice("wc-search-more",index=>{
          expanded.add(group.name);draw();highlight(index,true);input.focus({preventScroll:true});
        });
        more.setText("View more");more.setAttribute("aria-label","View more "+group.name.toLowerCase());
      }
    }
    highlight(0);
  }
  function open(from=doc.activeElement){
    if(dialog){input.focus({preventScroll:true});return;}
    invoker=calendar.panel.contains(from)?from:calendar.searchButton;
    dialog=doc.body.createDiv({cls:"wc-global-search",attr:{id,popover:"manual",role:"dialog","aria-label":"Search"}});
    const head=dialog.createDiv({cls:"wc-search-head"});
    options.setIcon(head.createSpan({cls:"wc-search-glyph",attr:{"aria-hidden":"true"}}),"search");
    input=head.createEl("input",{attr:{type:"text",role:"combobox",autocomplete:"off",spellcheck:"false",placeholder:"Search",
      "aria-label":"Search tasks, notes, lists, tags, and filters","aria-autocomplete":"list","aria-expanded":"true","aria-controls":id+"-results"}});
    closeButton=head.createEl("button",{cls:"wc-search-close",attr:{type:"button",title:"Close search","aria-label":"Close search"}});
    options.setIcon(closeButton,"x");closeButton.onclick=()=>close();
    body=dialog.createDiv({cls:"wc-search-body"});
    attach(options);draw();dialog.showPopover();input.focus({preventScroll:true});
    input.oninput=()=>{expanded.clear();draw();};
    dialog.onkeydown=event=>{
      if(event.isComposing)return;
      if(event.key==="Escape"){event.preventDefault();event.stopPropagation();close();return;}
      if(event.key==="Tab"){
        event.preventDefault();(doc.activeElement===input?closeButton:input).focus({preventScroll:true});return;
      }
      if(event.target!==input||!buttons.length)return;
      if(event.key==="ArrowDown"||event.key==="ArrowUp"){
        event.preventDefault();highlight((active+(event.key==="ArrowDown"?1:-1)+buttons.length)%buttons.length,true);
      }else if(event.key==="Enter"){event.preventDefault();buttons[active]?.click();}
    };
    controller=new win.AbortController();
    doc.addEventListener("pointerdown",event=>{
      if(!dialog.contains(event.target)&&!calendar.searchButton?.contains(event.target))close(false);
    },{capture:true,signal:controller.signal});
  }
  bindFindScope(calendar,options.Scope,open,lifetime.signal);
  win.addEventListener("keydown",event=>{
    const focused=findOrigin(event,calendar.panel);
    if(!focused)return;
    event.preventDefault();event.stopImmediatePropagation();
    open(focused);
  },{capture:true,signal:lifetime.signal});
  const api={document:doc,attach,open,close,dispose(){lifetime.abort();close(false);},toggle:()=>dialog?close():open(calendar.searchButton)};
  attach(options);calendar.register?.(()=>api.dispose());return api;
}

module.exports={mount,matches,findShortcut,findOrigin,bindFindScope};
