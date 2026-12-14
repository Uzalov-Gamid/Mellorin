const {randomUUID}=require("crypto");

const detailKeys=["tags","columnId","checklist"];
function canonical(value){
  if(Array.isArray(value))return value.map(canonical);
  if(value && typeof value==="object")return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
  return value;
}
function completedEditHistory(record){
  if(record?.status!==2 || record.deleted || record.historyOnly || record.repeatFlag || record.recurrence?.repeatFlag)return;
  const raw=record.ticktickSnapshot||{};
  return Object.hasOwn(raw,"completedTime")?{completedTime:raw.completedTime}:{};
}
function repeatBasis(row){
  const value=row?.repeatFrom??row?.recurrence?.repeatFrom??row?.ticktickSnapshot?.repeatFrom;
  return value==null?"":String(value);
}
function visualChecklist(items){
  return items.every(item=>Number.isInteger(item.sortOrder))?
    [...items].sort((a,b)=>a.sortOrder-b.sortOrder):items;
}
// Preserve visual order if a new item and an independently edited remote item
// now have overlapping ranks. Existing ranks need no changes in the usual case.
function rankChecklist(items){
  if(items.every((item,i)=>Number.isSafeInteger(item.sortOrder) && (!i||item.sortOrder>items[i-1].sortOrder)))return items;
  return items.map((item,i)=>({...item,sortOrder:i*65536}));
}
// Replay only local changes onto identified items, including mobile additions.
function mergeChecklist(before,desired,current){
  if(![before,desired,current].every(list=>list.every(item=>item.id) &&
      new Set(list.map(item=>item.id)).size===list.length))return desired;
  const byId=list=>new Map(list.map(item=>[item.id,item]));
  const original=byId(before),local=byId(desired),remote=byId(current),merged=new Map();
  for(const item of desired){
    const base=original.get(item.id),live=remote.get(item.id);
    if(!base){merged.set(item.id,{...live,...item});continue;}
    const touched=[...new Set([...Object.keys(item),...Object.keys(base)])].filter(key=>
      key!=="sortOrder" && JSON.stringify(item[key])!==JSON.stringify(base[key]));
    if(!live && !touched.length)continue;
    const value={...(live||item)};
    for(const key of touched){
      if(Object.hasOwn(item,key))value[key]=item[key];
      else delete value[key];
    }
    merged.set(item.id,value);
  }
  for(const item of current)if(!original.has(item.id)&&!local.has(item.id))merged.set(item.id,item);
  const oldOrder=before.filter(item=>local.has(item.id)).map(item=>item.id);
  const newOrder=desired.filter(item=>original.has(item.id)).map(item=>item.id);
  const ordered=JSON.stringify(oldOrder)===JSON.stringify(newOrder)?[...current,...desired]:[...desired,...current];
  const result=[...new Set(ordered.map(item=>item.id))].filter(id=>merged.has(id)).map(id=>merged.get(id));
  return result.some(item=>Number.isSafeInteger(item.sortOrder))?rankChecklist(result):result;
}
function detailValue(row,key){
  const raw=row?.ticktickSnapshot;
  if(key==="tags")return [...(row?.tags??raw?.tags??[])].sort();
  if(key==="columnId")return row?.columnId??raw?.columnId??"";
  return visualChecklist(row?.checklist??raw?.items??[]);
}
function detailEqual(left,right,key){
  const comparable=row=>{
    const value=detailValue(row,key);
    // TickTick may renumber an entire list without changing its visual order.
    return key==="checklist"?value.map(({sortOrder,...fields})=>fields):value;
  };
  return JSON.stringify(canonical(comparable(left)))===JSON.stringify(canonical(comparable(right)));
}
function initialDetails(record){
  return Object.fromEntries(detailKeys.map(key=>[key,structuredClone(detailValue(record,key))]));
}
function applyDetails(row,request){
  for(const key of detailKeys)if(Object.hasOwn(request,key))row[key]=request[key];
  if(Object.hasOwn(request,"checklist")){
    row.kind="CHECKLIST";
    row.checklist=visualChecklist(request.checklist);
    row.items=row.checklist.map(item=>({title:item.title,done:!!item.status}));
  }
}
function writeDetails(request,state,original,note){
  for(const key of detailKeys){
    if(key==="checklist" && note || key==="columnId" && request.targetPid)continue;
    if(!detailEqual(state,original,key))request[key]=detailValue(state,key);
  }
}
function renderDetails(parent,{state,note,snapshot,editor,calendar,button,selectOptions,reposition,updateSubmit}) {
  const raw=calendar.localModel?.calendarPickers||{};
  const options=calendar.plugin?.calendarOutbox?.boardDirectory?.(raw)||raw;
  const current=options.sections?.[state.pid]||{};
  const knownSections=new Map(Object.entries(current));
  for(const record of Object.values(calendar.tasks||{})){
    const raw=record.ticktickSnapshot;
    if(record.pid===state.pid && raw?.columnId && raw.columnName && !knownSections.has(raw.columnId))
      knownSections.set(raw.columnId,raw.columnName);
  }
  if(state.columnId && !knownSections.has(state.columnId))
    knownSections.set(state.columnId,snapshot?.ticktickSnapshot?.columnName||"Current section");
  if(!editor){
    const labels=[knownSections.get(state.columnId),...state.tags.map(t=>"#"+t)].filter(Boolean);
    if(labels.length)parent.createDiv({cls:"wcp-detail-summary",text:labels.join(" · ")});
    return;
  }
  const wrap=parent.createDiv({cls:"wcp-details"});
  const bar=wrap.createDiv({cls:"wcp-detail-bar"});
  const box=wrap.createDiv({cls:"wcp-detail-box"});box.hidden=true;
  const tabs=new Map();
  function show(key){
    const wasOpen=state.detailPanel===key;
    state.detailPanel=wasOpen?"":key;
    draw();
    if(!wasOpen)box.querySelector("input,button")?.focus({preventScroll:true});
  }
  const tags=button(bar,"Tags","tag",()=>show("tags"));tabs.set("tags",tags);
  if(!note){
    const list=button(bar,"Checklist","list-checks",()=>show("checklist"));tabs.set("checklist",list);
  }
  if(knownSections.size && (!snapshot || snapshot.pid===state.pid)){
    const area=bar.createDiv({cls:"wcp-section"});
    selectOptions(area,"Section",[["","No section"],...knownSections],state.columnId,v=>{state.columnId=v;},"section");
  }
  function draw(){
    const active=tabs.has(state.detailPanel)?state.detailPanel:"";
    for(const [key,tab] of tabs){
      const size=key==="tags"?state.tags.length:state.checklist.length;
      tab.lastElementChild.setText((key==="tags"?"Tags":"Checklist")+(size?" · "+size:""));
      tab.setAttr("aria-expanded",String(key===active));
    }
    box.empty();box.hidden=!active;
    if(active==="tags"){
      const search=box.createEl("input",{attr:{type:"search",placeholder:"Find or add a tag","aria-label":"Find or add a tag"}});
      const choices=box.createDiv({cls:"wcp-tag-choices"});
      const used=Object.values(calendar.tasks||{}).flatMap(task=>detailValue(task,"tags"));
      const all=new Set([...Object.keys(options.tags||{}),...state.tags,...used]);
      function filter(){
        const query=search.value.trim();
        choices.empty();
        const matches=[...all].filter(t=>t.toLocaleLowerCase().includes(query.toLocaleLowerCase())).sort();
        function toggle(name){
          const selected=state.tags.includes(name);
          state.tags=selected?state.tags.filter(t=>t!==name):[...state.tags,name].sort();
          all.add(name);filter();tags.lastElementChild.setText("Tags"+(state.tags.length?" · "+state.tags.length:""));
          search.focus({preventScroll:true});
        }
        for(const name of matches){
          const option=button(choices,name,null,()=>toggle(name));
          option.setAttr("aria-pressed",String(state.tags.includes(name)));
        }
        if(query && !query.includes(",") && !matches.some(t=>t.toLocaleLowerCase()===query.toLocaleLowerCase()))
          button(choices,"Add “"+query+"”","plus",()=>toggle(query));
        if(!choices.childElementCount)choices.createSpan({cls:"wcp-hint",text:query?"No matching tags":"Type a tag to add it"});
      }
      search.oninput=filter;
      search.onkeydown=e=>{
        if(e.key==="Enter"&&!e.isComposing){e.preventDefault();e.stopPropagation();choices.querySelector("button")?.click();}
      };
      filter();
    }else if(active==="checklist"){
      // A compact historical row has no item IDs or server metadata to round-trip.
      if(snapshot?.items?.length && !snapshot.ticktickSnapshot && !snapshot.checklist ||
         state.checklist.some(item=>![0,1].includes(item.status??0))){
        box.createSpan({cls:"wcp-hint",text:"Open the latest task to edit these checklist items."});return;
      }
      for(const [index,item] of state.checklist.entries()){
        const row=box.createDiv({cls:"wcp-check-row"});
        const check=row.createEl("input",{attr:{type:"checkbox","aria-label":"Complete checklist item "+(index+1)}});
        check.checked=!!item.status;check.onchange=()=>{
          item.status=check.checked?1:0;
          if(check.checked)item.completedTime=new Date().toISOString();else delete item.completedTime;
        };
        const title=row.createEl("input",{attr:{type:"text","aria-label":"Checklist item "+(index+1),placeholder:"Item title"}});
        title.value=item.title;title.oninput=()=>{item.title=title.value;updateSubmit();};
        button(row,"Remove item","x",()=>{
          state.checklist.splice(index,1);draw();updateSubmit();box.querySelector("input,button")?.focus();
        },"wcp-icon",true);
      }
      button(box,"Add item","plus",()=>{
        const last=state.checklist.at(-1);
        const item={id:randomUUID().replace(/-/g,"").slice(0,24),title:"",status:0,sortOrder:last?last.sortOrder+1:0};
        state.checklist=rankChecklist([...state.checklist,item]);
        draw();updateSubmit();box.querySelector(".wcp-check-row:last-of-type input[type=text]")?.focus();
      });
    }
    reposition();
  }
  draw();
}
module.exports={visualChecklist,mergeChecklist,completedEditHistory,repeatBasis,detailKeys,detailValue,detailEqual,initialDetails,writeDetails,applyDetails,renderDetails};
