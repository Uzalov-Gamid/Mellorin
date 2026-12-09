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
function detailValue(row,key){
  const raw=row?.ticktickSnapshot;
  if(key==="tags")return [...(row?.tags??raw?.tags??[])].sort();
  if(key==="columnId")return row?.columnId??raw?.columnId??"";
  return row?.checklist??raw?.items??[];
}
function detailEqual(left,right,key){
  return JSON.stringify(canonical(detailValue(left,key)))===JSON.stringify(canonical(detailValue(right,key)));
}
function initialDetails(record){
  return Object.fromEntries(detailKeys.map(key=>[key,structuredClone(detailValue(record,key))]));
}
function applyDetails(row,request){
  for(const key of detailKeys)if(Object.hasOwn(request,key))row[key]=request[key];
  if(Object.hasOwn(request,"checklist")){
    row.kind="CHECKLIST";
    row.items=request.checklist.map(item=>({title:item.title,done:!!item.status}));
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
        state.checklist.push({id:randomUUID().replace(/-/g,"").slice(0,24),title:"",status:0});
        draw();updateSubmit();box.querySelector(".wcp-check-row:last-of-type input[type=text]")?.focus();
      });
    }
    reposition();
  }
  draw();
}
module.exports={completedEditHistory,repeatBasis,detailKeys,detailValue,detailEqual,initialDetails,writeDetails,applyDetails,renderDetails};
