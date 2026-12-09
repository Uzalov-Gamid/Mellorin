const {detailValue}=require("./calendar-details");
const {randomUUID}=require("node:crypto");

const STORE="jery-calendar-project-boards";
const CHANGED="jery:calendar-project-board";
const locks=new WeakMap(),pendingMoves=new WeakMap();

function layout(app,pid){
  const value=app.loadLocalStorage(STORE)?.[pid]||{};
  return {order:value.order||[],sections:value.sections||{},cards:value.cards||{},ranks:value.ranks||{},sorts:value.sorts||{},
    detached:value.detached||{}};
}
function visibleLayout(app,pid,aliases,taskAliases){
  let state=layout(app,pid);
  if(aliases || taskAliases){
    const section=id=>aliases?.[id]||id,task=id=>taskAliases?.[id]||id;
    const canonical={...state,order:[...new Set(state.order.map(section))],
      ranks:Object.fromEntries(Object.entries(state.ranks).map(([id,rows])=>[section(id),[...new Set(rows.map(task))]])),
      detached:Object.fromEntries(Object.entries(state.detached).map(([id,col])=>[task(id),section(col)]))};
    if(JSON.stringify(state)!==JSON.stringify(canonical)){
      const all=app.loadLocalStorage(STORE)||{};app.saveLocalStorage(STORE,{...all,[pid]:canonical});state=canonical;
    }
  }
  for(const move of pendingMoves.get(app)?.values()||[])if(move.pid===pid)state=move.apply(state);
  return state;
}
function write(app,pid,change){
  const all=app.loadLocalStorage(STORE)||{},next=change(layout(app,pid));
  app.saveLocalStorage(STORE,{...all,[pid]:next});
  app.workspace.trigger(CHANGED,pid);
}
function sorted(items,order,key){
  const rank=new Map(order.map((id,i)=>[id,i]));
  return [...items].sort((a,b)=>(rank.get(key(a))??Infinity)-(rank.get(key(b))??Infinity));
}
function retainedOrder(items,order){
  return [...new Set([...order,...items])];
}
function place(order,id,anchor,after){
  if(id===anchor)return order;
  const result=order.filter(x=>x!==id),index=result.indexOf(anchor);
  result.splice(index<0?result.length:index+Number(after),0,id);
  return result;
}
// Only bridge the time between a confirmed write and the next catalogue snapshot.
// An edit from another client supersedes the local echo as soon as it is visible.
function echoed(old,value,remote){
  return {value,previous:[...new Set([...(old?.previous||[]),remote,old?.value].filter(v=>v!==undefined))]};
}
function reflects(entry,remote){return entry && (entry.value===remote||entry.previous.includes(remote));}

function rowEcho(old,target,remote,version){
  const next=echoed(old,target,remote);
  if(old&&target===remote)next.waitVersion=version||null;
  return next;
}
function settled(entry,remote,version){
  if(!entry)return false;
  if(entry.value===remote&&Object.hasOwn(entry,"waitVersion")&&(version||null)===entry.waitVersion)return false;
  return entry.value===remote||!reflects(entry,remote);
}
function rawSort(record){
  const n=record.ticktickSnapshot?.sortOrder??record.sortOrder;
  return Number.isSafeInteger(n)?n:null;
}
function movable(record,queueLocal=false){
  return record.status===0&&!record.deleted&&!record.historyOnly&&!record.seriesEditPending&&
    (queueLocal||!String(record.id||"").startsWith("local-"))&&!!record.id;
}
function currentSort(record,saved){
  const n=rawSort(record),echo=saved.sorts[record.id];
  return reflects(echo,n)?echo.value:n;
}
function placedSort(column,record,anchor,after,saved){
  if(!column.key)return null;
  const siblings=column.roots.map(n=>n.record).filter(r=>r.id!==record.id);
  if(!siblings.length)return null;
  const order=siblings.map(r=>currentSort(r,saved));
  if(order.some((n,i)=>n===null||i>0&&n<order[i-1]))return null;
  const index=siblings.findIndex(r=>r.id===anchor);
  const position=index<0?order.length:index+Number(after);
  const lo=order[position-1],hi=order[position];
  // TickTick orders are integers. Do not renumber other tasks if no safe gap remains.
  if(lo===undefined)return hi>Number.MIN_SAFE_INTEGER?Math.max(Number.MIN_SAFE_INTEGER,hi-65536):null;
  if(hi===undefined)return lo<Number.MAX_SAFE_INTEGER?Math.min(Number.MAX_SAFE_INTEGER,lo+65536):null;
  const between=Number(BigInt(lo)+(BigInt(hi)-BigInt(lo))/2n);
  return between>lo&&between<hi?between:null;
}

// Choose the side that needs fewer neighbouring integer ranks shifted by one.
function ranksForDrop(records,id){
  const at=records.findIndex(row=>row.id===id);
  const position=row=>row?rawSort(row)??0:null;
  function fit(direction){
    const neighbour=records[at-direction],start=position(neighbour);
    let rank=start===null?(position(records[at+direction])??0)-direction:start+direction;
    const changes=[];
    for(let i=at;i>=0&&i<records.length;i+=direction){
      const row=records[i],existing=position(row);
      if(i!==at && direction*(existing-rank)>=0)break;
      if(!Number.isSafeInteger(rank)||!movable(row,true))return null;
      changes.push({row,rank});
      rank+=direction;
    }
    return changes;
  }
  const options=[fit(1),fit(-1)].filter(Boolean);
  if(!options.length)throw Error("This position requires moving a read-only card.");
  return options.sort((a,b)=>a.length-b.length)[0];
}

function projectColumns(base,saved){
  const pid=base[0]?.pid,columns=new Map();
  for(const col of base){
    const rename=saved.sections[col.key];
    columns.set(col.key,{...col,title:reflects(rename,col.title)?rename.value:col.title,roots:[]});
  }
  for(const [key,entry] of Object.entries(saved.sections)){
    if(!columns.has(key)&&entry.created)columns.set(key,{pid,key,title:entry.value,roots:[]});
  }
  if(columns.has("")&&columns.size>1){
    const unassigned=base.find(c=>c.key==="");
    if(!unassigned.roots.length||base.length===1&&unassigned.roots.every(n=>!detailValue(n.record,"columnId")))columns.delete("");
  }
  const first=columns.keys().next().value;
  function add(node,inherited,parent){
    const record=node.record,id=record.id,remote=detailValue(record,"columnId");
    const echo=saved.cards[id],manual=saved.detached[id];
    let section=inherited;
    if(reflects(echo,remote)&&columns.has(echo.value))section=echo.value;
    else if(manual&&columns.has(remote))section=remote;
    const copy={record,children:[]};
    if(parent&&section===inherited)parent.children.push(copy);
    else (columns.get(section)||columns.get(first)).roots.push(copy);
    for(const child of node.children)add(child,section,copy);
  }
  for(const column of base)for(const node of column.roots)add(node,columns.has(column.key)?column.key:first,null);
  for(const column of columns.values()){
    if(column.roots.some(n=>saved.sorts[n.record.id])){
      column.roots.sort((a,b)=>(currentSort(a.record,saved)??0)-(currentSort(b.record,saved)??0)||a.record.title.localeCompare(b.record.title));
    }
    column.roots=sorted(column.roots,saved.ranks[column.key]||[],n=>n.record.id);
  }
  return sorted([...columns.values()],saved.order,c=>c.key);
}

// Retire confirmed changes so later edits on another device remain authoritative.
function reconcile(app,pid,sections,records){
  const state=layout(app,pid);
  const names={...state.sections},cards={...state.cards},sorts={...state.sorts};
  let changed=false;
  for(const [id,entry] of Object.entries(names)){
    if(!Object.hasOwn(sections,id))continue;
    if(entry.value===sections[id]||!reflects(entry,sections[id])){delete names[id];changed=true;}
  }
  for(const row of records){
    const sort=sorts[row.id],remoteSort=rawSort(row);
    if(settled(sort,remoteSort,row.version)){delete sorts[row.id];changed=true;}
    if(settled(cards[row.id],detailValue(row,"columnId"),row.version)){delete cards[row.id];changed=true;}
  }
  if(changed){
    const all=app.loadLocalStorage(STORE)||{};
    app.saveLocalStorage(STORE,{...all,[pid]:{...state,sections:names,cards,sorts}});
  }
}

function controller(app,pid,columns,command,manualOrder=true,batch){
  async function once(key,run){
    let active=locks.get(app);
    if(!active){active=new Set();locks.set(app,active);}
    key=pid+"/"+key;
    if(active.has(key))throw Error("This board change is still saving.");
    active.add(key);
    try{return await run();}finally{active.delete(key);}
  }
  const section=key=>columns.find(c=>c.key===key);
  function visibleOrder(state){
    return retainedOrder(columns.map(c=>c.key),state.order);
  }
  return {
    moveSection(id,anchor,after){
      if(!id||!section(id)||!section(anchor)||id===anchor)return;
      write(app,pid,s=>({...s,order:place(visibleOrder(s),id,anchor,after)}));
    },
    async create(name,anchor,after=true,request=randomUUID()){
      name=name.trim();if(!name)return;
      return once("create",async()=>{
        const result=await command({action:"createSection",projectId:pid,name,request});
        if(typeof result?.id!=="string"||!result.id)throw Error("TickTick did not return the new section ID.");
        write(app,pid,s=>({...s,order:place(visibleOrder(s),result.id,anchor,after),
          sections:result.queued?s.sections:{...s.sections,[result.id]:{created:true,previous:[],value:name}}}));
        return result.id;
      });
    },
    async rename(id,name){
      name=name.trim();const col=section(id);
      if(!id||!col||!name||col.title===name)return;
      await once("section/"+id,async()=>{
        const result=await command({action:"renameSection",projectId:pid,columnId:id,name,before:col.title});
        if(result?.queued)return;
        write(app,pid,s=>({...s,sections:{...s.sections,
          [id]:{...echoed(s.sections[id],name,col.title),created:s.sections[id]?.created===true}}}));
      });
    },
    async moveCard(record,source,target,anchor=null,after=false){
      const col=section(target),id=record.id,raw=detailValue(record,"columnId");
      if(!col||!section(source)||source===target&&(!manualOrder||id===anchor)||record.pid!==pid||!movable(record,!!batch))return;
      // The unnamed placeholder has no TickTick ID. Only a real section can accept a transfer.
      if(!batch&&source!==target&&!target)throw Error("Choose a named section for this task.");
      const current=col.roots.map(n=>n.record.id),desired=place(current,id,anchor,after);
      if(source===target&&current.length===desired.length&&current.every((v,i)=>desired[i]===v))return;
      await once("task/"+id,async()=>{
        const sortOrder=manualOrder?placedSort(col,record,anchor,after,visibleLayout(app,pid)):null;
        const apply=s=>{
          const ranks={...s.ranks},sorts={...s.sorts};
          if(manualOrder){
            const order=retainedOrder(col.roots.map(n=>n.record.id),s.ranks[target]||[]);
            if(sortOrder===null||ranks[target])ranks[target]=place(order,id,anchor,after);
            if(sortOrder!==null)sorts[id]=rowEcho(sorts[id],sortOrder,rawSort(record),record.version);
            if(source!==target&&ranks[source])ranks[source]=ranks[source].filter(key=>key!==id);
          }
          const cards={...s.cards},detached={...s.detached};
          if(source!==target){
            cards[id]=rowEcho(cards[id],target,raw,record.version);
            if(record.parent){
              const parentInTarget=node=>node.record.id===record.parent||node.children.some(parentInTarget);
              if(col.roots.some(parentInTarget))delete detached[id];
              else detached[id]=target;
            }
          }
          return {...s,ranks,cards,detached,sorts};
        };
        if(batch){
          const requests=[];
          const move=(row,rank)=>{
            const req={action:"moveCard",projectId:pid,columnId:target,taskId:row.id,before:detailValue(row,"columnId")};
            if(rank!=null)req.sortOrder=rank;
            requests.push(req);
          };
          if(manualOrder && sortOrder===null && desired.length>1){
            // TickTick orders are integers. When the target gap is exhausted,
            // persist the new order together so a restart never loses half the move.
            const rows=new Map(col.roots.map(n=>[n.record.id,n.record]));rows.set(id,record);
            for(const {row,rank} of ranksForDrop(desired.map(key=>rows.get(key)),id))move(row,rank);
          }else if(source!==target || sortOrder!==null)move(record,sortOrder);
          if(requests.length)await batch(requests);
          write(app,pid,s=>{
            const {detached}=apply(s),ranks={...s.ranks};
            delete ranks[target];
            if(source!==target && ranks[source])ranks[source]=ranks[source].filter(key=>key!==id);
            return {...s,detached,ranks};
          });
          return;
        }
        if(sortOrder!==null||source!==target&&(raw!==target||layout(app,pid).cards[id])){
          let pending=pendingMoves.get(app);
          if(!pending){pending=new Map();pendingMoves.set(app,pending);}
          const key=pid+"/"+id;
          pending.set(key,{pid,apply});
          try{
            app.workspace.trigger(CHANGED,pid);
            const confirmed=layout(app,pid).cards[id];
            const request={action:"moveCard",projectId:pid,columnId:target,taskId:id,
              before:reflects(confirmed,raw)?confirmed.value:raw};
            if(sortOrder!==null)request.sortOrder=sortOrder;
            await command(request);
          }catch(error){
            pending.delete(key);app.workspace.trigger(CHANGED,pid);throw error;
          }
          pending.delete(key);
        }
        write(app,pid,apply);
      });
    }
  };
}

function renderBoard(feed,{columns,state,calendar,iconButton,drawRow,projectId,derived=false,manualOrder=true,showInputBox,command,batch,redraw,notify}){
  const doc=feed.ownerDocument,win=doc.defaultView;
  const actions=projectId&&!derived?controller(calendar.app,projectId,columns,command,manualOrder,batch):null;
  const editable=!!(actions&&command);
  let dragging=null,marked=null,markClass="";
  function clearMark(){
    if(marked)marked.classList.remove(markClass);
    marked=null;
  }
  function mark(element,cls){
    if(marked===element&&markClass===cls)return;
    clearMark();marked=element;markClass=cls;element.classList.add(cls);
  }
  function endDrag(){clearMark();dragging=null;}
  function run(action){Promise.resolve().then(action).catch(error=>notify(error.message));}
  function edit(kind,anchor="",side=true,sectionPid=projectId){
    if(state.boardEditor?.busy)return;
    const value=kind==="rename"?columns.find(c=>c.key===anchor)?.title||"":"";
    state.boardEditor={projectId,sectionPid,kind,anchor,side,value,body:"",focus:true};
    redraw();
  }
  function drawEditor(parent,editor){
    const form=parent.createEl("form",{cls:"wc-board-editor"}),editName=editor.kind==="rename"?"Rename section":"Add section";
    const field=form.createEl("input",{attr:{type:"text","aria-label":editName,placeholder:"Section name",autocomplete:"off"}});
    field.dataset.boardInput="name";field.value=editor.value;field.disabled=!!editor.busy;
    const confirm=iconButton(form,editName,"check",null);confirm.type="submit";confirm.disabled=!!editor.busy||!field.value.trim();
    const cancel=()=>{
      if(editor.busy)return;
      delete state.boardEditor;redraw();
    };
    const close=iconButton(form,"Cancel","x",cancel);close.disabled=!!editor.busy;
    field.oninput=()=>{editor.value=field.value;confirm.disabled=!editor.value.trim();};
    field.onkeydown=e=>{
      if(e.key==="Escape"&&!e.isComposing){e.preventDefault();e.stopPropagation();cancel();}
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      if(editor.busy||!editor.value.trim())return;
      editor.busy=true;confirm.disabled=true;field.disabled=true;close.disabled=true;
      try{
        if(editor.kind==="rename")await actions.rename(editor.anchor,editor.value);
        else{
          const name=editor.value.trim();
          if(editor.submittedName!==name){editor.request=randomUUID();editor.submittedName=name;}
          await actions.create(name,editor.anchor,editor.side,editor.request);
        }
        if(state.boardEditor===editor)delete state.boardEditor;
      }catch(error){notify(error.message);editor.focus=true;}
      finally{editor.busy=false;redraw();}
    };
    if((editor.focus||editor.caret)&&!editor.busy){
      field.focus({preventScroll:true});
      if(editor.caret)field.setSelectionRange(...editor.caret);
      else field.select();
      editor.focus=false;delete editor.caret;
      field.scrollIntoView({block:"nearest",inline:"nearest"});
    }
  }
  function taskEditor(parent,editor){
    const form=parent.createEl("form",{cls:"wc-board-task-draft",attr:{"aria-label":"Add task"}});
    const title=form.createEl("input",{attr:{type:"text",placeholder:"Add task","aria-label":"Task title",autocomplete:"off"}});
    const description=form.createEl("textarea",{attr:{rows:"2",placeholder:"Description","aria-label":"Description"}});
    title.dataset.boardInput="title";description.dataset.boardInput="body";
    title.value=editor.value;description.value=editor.body;
    const bar=form.createDiv({cls:"wc-board-draft-actions"});
    const submit=bar.createEl("button",{text:"Add",attr:{type:"submit"}});
    const cancel=iconButton(bar,"Cancel task","x",()=>{
      if(!editor.busy&&state.boardEditor===editor){delete state.boardEditor;redraw();}
    });
    function update(){
      title.disabled=description.disabled=cancel.disabled=!!editor.busy;
      submit.disabled=!!editor.busy||!editor.value.trim();
    }
    title.oninput=()=>{editor.value=title.value;update();};
    description.oninput=()=>{editor.body=description.value;};
    form.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();cancel.click();}
      if(e.key==="Enter"&&(e.metaKey||e.ctrlKey)){e.preventDefault();form.requestSubmit();}
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      if(editor.busy||!editor.value.trim()||!editor.sectionPid)return;
      editor.busy=true;update();editor.request||=randomUUID();
      const request={request:editor.request,pid:editor.sectionPid,title:editor.value.trim(),body:editor.body,
        priority:0,start:null,end:null,allDay:false};
      if(editor.anchor)request.columnId=editor.anchor;
      try{
        const saved=await calendar.saveCalendarForm("create",request);
        if(saved===false)throw Error("Could not save this task.");
        if(state.boardEditor===editor)delete state.boardEditor;
      }catch(error){notify(error.message);editor.focus=true;}
      finally{editor.busy=false;redraw();}
    };
    update();
    if((editor.focus||editor.caret)&&!editor.busy){
      const field=editor.focusedField==="body"?description:title;
      field.focus({preventScroll:true});
      if(editor.caret)field.setSelectionRange(...editor.caret);
      editor.focus=false;delete editor.caret;
    }
  }
  const editor=!derived&&state.boardEditor?.projectId===projectId?state.boardEditor:null;
  function newColumn(){
    const col=feed.createEl("section",{cls:"wc-board-column wc-board-draft",attr:{"aria-label":"New section"}});
    drawEditor(col,editor);
  }
  const newAt=editor?.kind==="create"?columns.findIndex(c=>c.key===editor.anchor):-1;
  function sectionMenu(head,column){
    const more=iconButton(head,"Section options for "+column.title,"ellipsis",null);
    const menu=head.createDiv({cls:"wc-list-options wc-board-menu",attr:{popover:"auto",role:"group","aria-label":"Section options"}});
    more.popoverTargetElement=menu;more.setAttribute("aria-haspopup","dialog");
    head.oncontextmenu=e=>{
      if(e.target.closest("form,.wc-board-menu"))return;
      e.preventDefault();e.stopPropagation();
      if(!menu.matches(":popover-open"))more.click();
    };
    menu.addEventListener("toggle",e=>more.setAttribute("aria-expanded",String(e.newState==="open")));
    function item(label,callback){
      const option=menu.createEl("button",{text:label,attr:{type:"button"}});
      option.onclick=()=>{menu.hidePopover();callback();};
    }
    if(column.key)item("Rename",()=>edit("rename",column.key));
    item("Add Section to the Left",()=>edit("create",column.key,false));
    item("Add Section to the Right",()=>edit("create",column.key,true));
  }
  function attachHeaderDrag(head,column){
    if(!actions||!column.key)return;
    head.draggable=true;
    head.ondragstart=e=>{
      if(e.altKey||e.target.closest("input,button,form")){e.preventDefault();return;}
      dragging={kind:"section",id:column.key};e.dataTransfer.effectAllowed="move";
      e.dataTransfer.setData("application/x-mellorin-board-section",column.key);
    };
    head.ondragend=endDrag;
  }
  function attachCard(row,node,depth,column){
    row.dataset.boardRoot=depth===0?"true":"false";
    if(derived){
      row.querySelector(".wc-list-task-name").draggable=false;
      row.ondragstart=e=>{e.preventDefault();e.stopPropagation();};return;
    }
    if(!editable||!movable(node.record,!!batch))return;
    row.draggable=true;
    row.ondragstart=e=>{
      if(e.altKey||e.target.closest(".wc-complete-task,.wc-list-icon,input")){e.preventDefault();return;}
      dragging={kind:"card",record:node.record,source:column.key,nested:depth>0};
      e.dataTransfer.effectAllowed="move";
      e.dataTransfer.setData("application/x-mellorin-board-card",node.record.id);
    };
    row.ondragend=endDrag;
  }
  function attachDrop(element,column,body){
    const position=e=>{
      if(!dragging)return null;
      if(dragging.kind==="section"){
        if(!column.key||dragging.id===column.key)return null;
        const rect=element.getBoundingClientRect(),after=e.clientX>=rect.left+rect.width/2;
        return {target:element,cls:after?"wc-board-right":"wc-board-left",after};
      }
      if(!editable||!column.key&&column.key!==dragging.source||dragging.nested&&column.key===dragging.source)return null;
      if(!manualOrder)return column.key!==dragging.source?{target:body,cls:"wc-board-drop-empty",anchor:null,after:false}:null;
      let target=e.target.closest(".wc-list-task");
      // A subtask's visible siblings travel with their parent. Drop before/after that whole card.
      while(target&&target.dataset.boardRoot!=="true")target=target.previousElementSibling;
      if(!target||!body.contains(target))return {target:body,cls:"wc-board-drop-empty",anchor:null,after:true};
      if(target.dataset.task===dragging.record.id)return null;
      const rect=target.getBoundingClientRect(),after=e.clientY>=rect.top+rect.height/2;
      if(after){
        let last=target;
        while(last.nextElementSibling?.dataset.boardRoot==="false")last=last.nextElementSibling;
        return {target:last,cls:"wc-board-below",anchor:target.dataset.task,after:true};
      }
      return {target,cls:"wc-board-above",anchor:target.dataset.task,after:false};
    };
    element.ondragover=e=>{
      if(dragging&&e.altKey){clearMark();e.dataTransfer.dropEffect="none";return;}
      const pos=position(e);if(!pos){clearMark();return;}
      e.preventDefault();e.dataTransfer.dropEffect="move";mark(pos.target,pos.cls);
    };
    element.ondragleave=e=>{if(!element.contains(e.relatedTarget))clearMark();};
    element.ondrop=e=>{
      if(dragging&&e.altKey){e.preventDefault();e.stopPropagation();endDrag();return;}
      const pos=position(e),source=dragging;if(!pos||!source)return;
      e.preventDefault();e.stopPropagation();endDrag();
      // Keep the source in the DOM until Chromium sends dragend to the shared calendar drag handler.
      win.setTimeout(()=>run(()=>source.kind==="section"?
        actions.moveSection(source.id,column.key,pos.after):
        actions.moveCard(source.record,source.source,column.key,pos.anchor,pos.after)),0);
    };
  }
  for(const [index,column] of columns.entries()){
    if(editable&&index>0){
      const gutter=feed.createDiv({cls:"wc-board-between"});
      iconButton(gutter,"Add section before "+column.title,"plus",()=>edit("create",column.key,false));
    }
    if(newAt===index&&!editor.side)newColumn();
    const {pid,key,title,roots}=column;
    const element=feed.createEl("section",{cls:"wc-board-column",attr:{"aria-label":title}});
    if(derived)element.dataset.boardGroup=column.groupKey;
    else element.dataset.boardSection=key;
    const head=element.createDiv({cls:"wc-board-heading"}),body=element.createDiv({cls:"wc-board-body"});
    if(editor?.kind==="rename"&&key===editor.anchor)drawEditor(head,editor);
    else{
      const heading=head.createEl("strong",{text:title,attr:{title}});
      if(editable&&key)heading.ondblclick=()=>edit("rename",key);
      head.createEl("small",{text:String(roots.length)});
      if(!derived&&pid)iconButton(head,"Add task in "+title,"plus",()=>edit("task",key,true,pid));
      if(editable)sectionMenu(head,column);
      attachHeaderDrag(head,column);
    }
    if(editor?.kind==="task"&&editor.sectionPid===pid&&editor.anchor===key)taskEditor(body,editor);
    else if(!derived&&showInputBox&&projectId){
      const input=body.createEl("input",{cls:"wc-board-quick-input",attr:{type:"text",placeholder:"Add task","aria-label":"Add task to "+title}});
      input.onfocus=()=>edit("task",key,true,pid);
    }
    for(const node of roots)drawRow(node,0,body,(row,n,depth)=>attachCard(row,n,depth,column));
    if(actions)attachDrop(element,column,body);
    const columnKey=derived?column.groupKey:pid+"/"+key;state.boardScroll||={};
    element.scrollTop=state.boardScroll[columnKey]||0;
    element.onscroll=()=>{state.boardScroll[columnKey]=element.scrollTop;};
    if(newAt===index&&editor.side)newColumn();
  }
  if(editor?.kind==="create"&&newAt<0)newColumn();
  if(editable&&editor?.kind!=="create"){
    const add=feed.createEl("button",{cls:"wc-board-add",text:"＋  Add Section",attr:{type:"button","aria-label":"Add Section"}});
    add.onclick=()=>edit("create",columns.at(-1)?.key,true);
  }
  return {addSection:editable?()=>edit("create",columns[0]?.key,false):null};
}

const openingWindows=new WeakMap();
const TASK_VIEW="jery-task-detail";
const returnRoutes=new WeakMap();
function rememberWindowOrigin(workspace,leaf,origin){
  const taskDoc=leaf.view.containerEl.ownerDocument;
  if(!origin||origin.panel.ownerDocument===taskDoc)return;
  const previous=returnRoutes.get(leaf);
  if(previous){previous.origin=origin;return;}
  const route={origin};returnRoutes.set(leaf,route);
  const win=taskDoc.defaultView;
  function cleanup(){workspace.offref(ref);returnRoutes.delete(leaf);win.removeEventListener("unload",cleanup);}
  const ref=workspace.on("window-close",(_parent,closed)=>{
    if(closed!==win)return;
    cleanup();
    if(workspace.activeLeaf!==leaf||leaf.view.getViewType()!==TASK_VIEW)return;
    const {source,panel,anchor,id}=route.origin;
    const foreground=taskDoc.hasFocus()||panel.ownerDocument.hasFocus()||workspace.containerEl.ownerDocument.hasFocus();
    // Obsidian selects its main leaf synchronously when a secondary window closes.
    queueMicrotask(()=>{
      if(!source.view.containerEl.isConnected||!panel.isConnected)return;
      workspace.setActiveLeaf(source,{focus:false});
      if(!foreground)return;
      panel.ownerDocument.defaultView.focus();
      const escape=panel.ownerDocument.defaultView.CSS?.escape;
      const key=anchor?.dataset?.arrangeFocus;
      const target=anchor?.isConnected?anchor:key?
        panel.querySelector('[data-arrange-focus="'+escape(key)+'"]')||panel.querySelector(".wc-arrange:not([hidden]) .wc-arrange-picker"):
        panel.querySelector('[data-task="'+escape(id)+'"] .wc-list-task-name');
      target?.focus({preventScroll:true});
    });
  });
  win.addEventListener("unload",cleanup,{once:true});
}
async function openTaskWindow(calendar,record,entry,originButton){
  const app=calendar.app,workspace=app.workspace,at=entry?.at?String(entry.at):"";
  let opening=openingWindows.get(app);
  if(!opening){opening=new Map();openingWindows.set(app,opening);}
  const key=record.id+"/"+at;
  const panel=calendar.panel;
  const source=calendar.fillLeaf||calendar.owningCalendarLeaf?.()||workspace.activeLeaf;
  const focused=originButton||panel?.ownerDocument.activeElement;
  const anchor=focused?.closest(".wc-list-task,.wc-arrange-task")?.dataset.task===record.id?focused:null;
  const origin=panel&&source?.view.containerEl.ownerDocument===panel.ownerDocument?{source,panel,id:record.id,anchor}:null;
  const open=async()=>{
    const primary=workspace.containerEl.ownerDocument;
    const existing=workspace.getLeavesOfType(TASK_VIEW).find(leaf=>{
      const state=leaf.view.getState();
      return leaf.view.containerEl.ownerDocument!==primary&&state.board&&state.id===record.id&&state.at===at;
    });
    if(existing){await workspace.revealLeaf(existing);return existing;}
    const leaf=workspace.getLeaf("window");
    try{
      const state={id:record.id,at,board:true};
      if(!calendar.localModel?.tasks?.[record.id])state.snapshot=record;
      await leaf.setViewState({type:TASK_VIEW,active:true,state});
      await workspace.revealLeaf(leaf);return leaf;
    }catch(error){leaf.detach();throw error;}
  };
  const pending=opening.get(key)||open();opening.set(key,pending);
  try{
    const leaf=await pending;
    rememberWindowOrigin(workspace,leaf,origin);return leaf;
  }finally{if(opening.get(key)===pending)opening.delete(key);}
}
function renderTaskChildren(root,record,tasks,leaf){
  const related=Object.values(tasks).filter(r=>r.pid===record.pid&&!r.deleted&&!r.historyOnly);
  const children=related.filter(r=>r.parent===record.id).sort((a,b)=>(rawSort(a)??0)-(rawSort(b)??0)||a.title.localeCompare(b.title));
  const parent=record.parent&&related.find(r=>r.id===record.parent);
  if(!children.length&&!parent)return;
  const section=root.createEl("section",{cls:"wc-board-task-family"});
  function link(task){
    const button=section.createEl("button",{text:task.title,attr:{type:"button"}});
    if(task.status===2)button.classList.add("is-completed");
    button.onclick=()=>leaf.setViewState({type:TASK_VIEW,active:true,state:{id:task.id,at:"",board:true}});
  }
  if(parent){section.createEl("h4",{text:"Parent task"});link(parent);}
  if(children.length){section.createEl("h4",{text:"Subtasks"});for(const child of children)link(child);}
}

module.exports={STORE,CHANGED,layout,visibleLayout,reconcile,controller,projectColumns,renderBoard,openTaskWindow,renderTaskChildren};
