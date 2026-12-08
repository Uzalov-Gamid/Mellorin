const {taskTree}=require("./calendar-arrange");
const {taskTags}=require("./calendar-bulk-extra");

const modes={
  manual:{label:"Custom"},
  date:{label:"Date",asc:"Oldest First",desc:"Newest First",default:"asc"},
  priority:{label:"Priority",asc:"Lowest First",desc:"Highest First",default:"desc"},
  title:{label:"Title",asc:"Ascending",desc:"Descending",default:"asc"},
  created:{label:"Created Time",asc:"Oldest First",desc:"Newest First",default:"desc"},
  modified:{label:"Modified Time",asc:"Oldest First",desc:"Newest First",default:"desc"}
};
const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:"base"});
function preference(raw){
  const field=typeof raw?.field==="string"&&Object.hasOwn(modes,raw.field)?raw.field:"manual";
  if(field==="manual")return {field};
  const direction=raw.direction==="asc"||raw.direction==="desc"?raw.direction:modes[field].default;
  return {field,direction};
}
function time(value){
  if(value==null||value==="")return null;
  const n=typeof value==="number"?value:Date.parse(value);
  return Number.isFinite(n)?n:null;
}
function value(record,field){
  const raw=record.ticktickSnapshot||{};
  switch(field){
    case "date":{
      // Local scheduling or unscheduling supersedes an older TickTick snapshot.
      const due=Object.hasOwn(record,"start")||Object.hasOwn(record,"end")?
        record.end||record.start:raw.dueDate||raw.startDate;
      return time(due);
    }
    case "priority":{
      const n=record.priority??raw.priority;
      return [1,3,5].includes(n)?n:null;
    }
    case "title":return record.title?.trim()||null;
    case "created":return time(record.createdTime??raw.createdTime);
    case "modified":return time(record.modifiedTime??raw.modifiedTime);
  }
  return null;
}
const groups={custom:"Custom",date:"Date",created:"Created Time",tag:"Tag",priority:"Priority",none:"None"};
function groupPreference(raw){return typeof raw==="string"&&Object.hasOwn(groups,raw)?raw:"custom";}
const dateNames=["Overdue","Today","Tomorrow","Next 7 Days","Later","Earlier","No Date"];
const createdNames=["Today","Yesterday","Last 7 Days","Earlier","Future","No creation date"];
const priorityNames=["High Priority","Medium Priority","Low Priority","No Priority"];
function dueGroup(delta,completed){
  if(delta==null)return "No Date";
  if(delta<0)return completed?"Earlier":"Overdue";
  if(delta===0)return "Today";
  if(delta===1)return "Tomorrow";
  return delta<=7?"Next 7 Days":"Later";
}
function createdGroup(delta){
  if(delta==null)return "No creation date";
  if(delta>0)return "Future";
  if(delta===0)return "Today";
  if(delta===-1)return "Yesterday";
  return delta>=-7?"Last 7 Days":"Earlier";
}
const allDayFormats=new Map();
function groupDay(row,stamp,group,day){
  const raw=row.ticktickSnapshot||{},zone=row.timeZone||row.recurrence?.timeZone||raw.timeZone;
  if(group!=="date"||!(row.allDay??raw.isAllDay)||!zone)return day(stamp);
  try{
    if(!allDayFormats.has(zone))allDayFormats.set(zone,new Intl.DateTimeFormat("sv-SE",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}));
    return allDayFormats.get(zone).format(stamp);
  }catch{return day(stamp);}
}
function groupedColumns(records,group,{today,day}){
  const buckets=new Map(),base=Date.parse(today+"T00:00:00Z");
  function add(row,key,title,rank=0){
    if(!buckets.has(key))buckets.set(key,{groupKey:group+"/"+key,title,rank,roots:[]});
    buckets.get(key).roots.push(row);
  }
  for(const node of taskTree(records)){
    const row=node.record;
    if(group==="tag"){
      const tags=[...new Set(taskTags(row).filter(t=>typeof t==="string"&&t.trim()))];
      if(!tags.length)add(node,"missing","No Tags",1);
      else for(const tag of tags)add(node,"tag/"+tag,"#"+tag);
    }else if(group==="priority"){
      const idx=({5:0,3:1,1:2})[value(row,"priority")]??3;
      add(node,String(idx),priorityNames[idx],idx);
    }else if(group==="date"||group==="created"){
      const stamp=value(row,group);
      const delta=stamp==null?null:(Date.parse(groupDay(row,stamp,group,day)+"T00:00:00Z")-base)/86400000;
      const title=group==="date"?dueGroup(delta,row.status===2):createdGroup(delta);
      add(node,title,title,(group==="date"?dateNames:createdNames).indexOf(title));
    }else add(node,"all","Tasks");
  }
  if(!buckets.size)return [{groupKey:group+"/empty",title:"No tasks",roots:[]}];
  return [...buckets.values()].sort((a,b)=>a.rank-b.rank||collator.compare(a.title,b.title));
}
function columns(source,choice){
  const {field,direction}=preference(choice);if(field==="manual")return source;
  const sign=direction==="asc"?1:-1;
  function siblings(nodes){
    return nodes.map(node=>({node,key:value(node.record,field)})).sort((a,b)=>{
      if(a.key==null||b.key==null)return Number(a.key==null)-Number(b.key==null);
      return sign*(field==="title"?collator.compare(a.key,b.key):a.key-b.key);
    }).map(({node})=>node.children.length?{...node,children:siblings(node.children)}:node);
  }
  return source.map(col=>({...col,roots:siblings(col.roots)}));
}

function control(header,iconButton,change,changeGroup){
  const trigger=iconButton(header,"Sort","arrow-down-up",null);
  const menu=header.createDiv({cls:"wc-list-options wc-board-sort",attr:{popover:"auto",role:"group","aria-label":"Group & Sort"}});
  trigger.popoverTargetElement=menu;trigger.setAttribute("aria-haspopup","dialog");
  menu.addEventListener("toggle",e=>trigger.setAttribute("aria-expanded",String(e.newState==="open")));
  function choices(label,entries,select){
    const block=menu.createDiv({cls:"wc-board-sort-group",attr:{role:"group","aria-label":label}});
    block.createSpan({cls:"wc-board-sort-caption",text:label});
    const rows=block.createDiv({cls:"wc-board-sort-choices"}),buttons=new Map();
    for(const [key,text] of entries){
      const b=rows.createEl("button",{text,attr:{type:"button"}});b.onclick=()=>select(key);buttons.set(key,b);
    }
    return buttons;
  }
  let selected=preference(),group="custom";
  const grouping=choices("Group by",Object.entries(groups),next=>{if(next!==group)changeGroup(next);});
  const options=choices("Sort by",Object.entries(modes).map(([field,m])=>[field,m.label]),
    field=>{if(selected.field!==field)change(preference({field}));});
  const directions=new Map();
  const order=menu.createDiv({cls:"wc-board-sort-order",attr:{role:"group","aria-label":"Sort direction"}});
  for(const direction of ["asc","desc"]){
    const b=order.createEl("button",{attr:{type:"button"}});
    b.onclick=()=>change({field:selected.field,direction});directions.set(direction,b);
  }
  function hide(){
    if(!menu.matches(":popover-open"))return false;
    menu.hidePopover();trigger.focus({preventScroll:true});return true;
  }
  menu.onkeydown=e=>{
    if(e.key==="Escape"&&!e.isComposing){e.preventDefault();e.stopPropagation();hide();}
  };
  return {hide,update(visible,choice,currentGroup,inProject){
    trigger.hidden=!visible;
    if(!visible&&menu.matches(":popover-open"))menu.hidePopover();
    selected=preference(choice);group=groupPreference(currentGroup);
    grouping.get("custom").setText(inProject?"Custom":"List");
    for(const [key,b] of grouping)b.setAttribute("aria-pressed",String(key===group));
    trigger.title="Group by "+(group==="custom"&&!inProject?"List":groups[group])+" · Sort by "+modes[selected.field].label;
    for(const [field,b] of options)b.setAttribute("aria-pressed",String(field===selected.field));
    order.hidden=selected.field==="manual";
    if(!order.hidden)for(const [direction,b] of directions){
      b.setText(modes[selected.field][direction]);b.setAttribute("aria-pressed",String(direction===selected.direction));
    }
  }};
}
module.exports={preference,groupPreference,groupedColumns,columns,control};
