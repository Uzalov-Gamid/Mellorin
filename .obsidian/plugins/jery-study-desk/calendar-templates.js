const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {createHash,randomUUID}=require("node:crypto");

function templateContent(state,note){
  return {kind:note?"NOTE":"TASK",title:state.title,body:state.body,priority:note?0:state.priority,
    tags:[...state.tags],items:note?[]:state.checklist.map(item=>item.title.trim()).filter(Boolean)};
}
function applyTemplate(state,template){
  const copy=template.content;
  Object.assign(state,{title:copy.title,body:copy.body,priority:copy.priority,tags:[...copy.tags],
    checklist:copy.items.map(title=>({id:randomUUID().replace(/-/g,"").slice(0,24),title,status:0}))});
  return copy.kind==="NOTE";
}
class CalendarTemplates {
  constructor(vault,folder){
    this.folder=folder||path.join(os.homedir(),".local/state/jery/calendar",
      "templates-"+createHash("sha256").update(vault).digest("hex").slice(0,16));
  }
  list(){
    let files;
    try{files=fs.readdirSync(this.folder);}catch(error){if(error.code==="ENOENT")return [];throw error;}
    return files.filter(file=>file.endsWith(".json")).map(file=>{
      const template=JSON.parse(fs.readFileSync(path.join(this.folder,file),"utf8"));
      if(template.schema!==1 || !template.content)throw Error("Could not read the local template.");
      return template;
    }).sort((a,b)=>a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }
  save(name,state,note){
    const content=templateContent(state,note);
    if(!name.trim()||!content.title.trim())throw Error("Enter a template name and a title.");
    if(!note && state.checklist.some(item=>!item.title.trim()))throw Error("Enter a title for every checklist item.");
    const id=randomUUID(), item={schema:1,id,name:name.trim(),content};
    fs.mkdirSync(this.folder,{recursive:true,mode:0o700});
    const file=path.join(this.folder,id+".json"),tmp=file+".tmp";
    try{
      fs.writeFileSync(tmp,JSON.stringify(item),{encoding:"utf8",flag:"wx",mode:0o600});
      fs.renameSync(tmp,file);
    }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
    return item;
  }
}
function templatePanel(parent,{store,state,note,canApply,button,apply}){
  const panel=parent.createDiv({cls:"wcp-template-panel",attr:{"aria-label":"Templates on this Mac"}});
  panel.createEl("strong",{text:"Templates · On this Mac"});
  const status=panel.createDiv({cls:"wcp-hint",attr:{role:"status"}});
  const shelf=panel.createDiv({cls:"wcp-template-shelf"});
  let selected,confirming=false;
  function preview(sample){
    const content=sample.content;
    const box=shelf.createDiv({cls:"wcp-template-preview"});
    box.createEl("strong",{text:content.title});
    box.createEl("small",{text:content.kind==="NOTE"?"Note":"Task"});
    if(content.body)box.createDiv({text:content.body,cls:"wcp-template-text"});
    if(content.tags.length)box.createEl("small",{text:content.tags.map(t=>"#"+t).join(" ")});
    if(content.items.length){
      const ul=box.createEl("ul");
      for(const title of content.items)ul.createEl("li",{text:title});
    }
    if(canApply)button(box,confirming?"Replace draft":"Use template","copy",()=>{
      const hasDraft=state.title.trim()||state.body.trim()||state.tags.length||state.checklist.length||state.priority;
      if(hasDraft&&!confirming){
        confirming=true;status.setText("Replace the current title, text, priority, tags and checklist?");draw();
      }else apply(sample);
    });
  }
  function draw(){
    shelf.empty();
    let rows;
    try{rows=store.list();}catch{status.setText("Could not read templates on this Mac.");return;}
    if(!rows.length)shelf.createSpan({cls:"wcp-hint",text:"No saved templates"});
    else{
      const names=shelf.createDiv({cls:"wcp-template-names",attr:{role:"group","aria-label":"Saved templates"}});
      for(const row of rows){
        const choice=button(names,row.name,null,()=>{selected=row.id;confirming=false;status.empty();draw();});
        choice.setAttr("aria-pressed",String(selected===row.id));
      }
      const active=rows.find(row=>row.id===selected);
      if(active)preview(active);
    }
  }
  draw();
  const form=panel.createEl("details",{cls:"wcp-template-save"});
  form.createEl("summary",{text:"Save as template"});
  const name=form.createEl("input",{attr:{type:"text","aria-label":"Template name",placeholder:"Template name"}});
  name.value=state.title.trim();
  button(form,"Save template","bookmark",()=>{
    if(!state.title.trim()||!name.value.trim()){status.setText("Enter a template name and a title.");return;}
    try{
      const added=store.save(name.value,state,note);
      selected=added.id;confirming=false;form.open=false;status.setText("Saved on this Mac.");draw();
    }catch(error){status.setText(error.message||"Could not save this template.");}
  });
}
module.exports={CalendarTemplates,templateContent,applyTemplate,templatePanel};
