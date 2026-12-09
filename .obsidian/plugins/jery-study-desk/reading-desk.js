const {randomUUID}=require("crypto");
const {materials,renderLibrary}=require("./reading-materials.js");
const {renderReadingSession}=require("./reading.js");
const {practiceApp}=require("./english-practice.js");
const {saveResult,firstUnchecked}=require("./reading-result.js");
const {lessonWorkspace}=require("./lesson-layout.js");
const {readRules,lessonVocabulary}=require("./listening-chat.js");
const {checkWithJery}=require("./listening.js");

const catalogue="JERY/dashboard/reading-topics.json";
const journal="Learning/English/progress.md";
const errors="Learning/English/errors.md";
const draftKey=id=>"jery-reading-draft-"+id;
const selectionKey="jery-reading-selection";
const titleKey=value=>value.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
const validStrings=value=>Array.isArray(value)&&value.every(v=>typeof v==="string"&&v.trim());
function validMaterial(value){
  return value&&typeof value.title==="string"&&value.title.trim()&&typeof value.description==="string"&&value.description.trim()&&
    validStrings(value.paragraphs)&&value.paragraphs.length&&validStrings(value.questions)&&value.questions.length>=2&&value.questions.length<=3;
}
function parseCatalog(raw){
  const items=JSON.parse(raw);
  if(!Array.isArray(items)||items.some(m=>!validMaterial(m)||typeof m.id!=="string"||!m.id))throw Error("Could not read the reading catalogue.");
  return items;
}
async function readCatalog(vault){
  if(!await vault.adapter.exists(catalogue))return [];
  return parseCatalog(await vault.adapter.read(catalogue));
}
async function appendMaterial(vault,item){
  let file=vault.getAbstractFileByPath(catalogue);
  if(!file){
    try{await vault.create(catalogue,JSON.stringify([item],null,2)+"\n");return [item];}
    catch(error){file=vault.getAbstractFileByPath(catalogue);if(!file)throw error;}
  }
  let updated;
  await vault.process(file,raw=>{
    updated=parseCatalog(raw);
    if(updated.some(other=>titleKey(other.title)===titleKey(item.title)))throw Error("A text with this title already exists.");
    updated.push(item);
    return JSON.stringify(updated,null,2)+"\n";
  });
  return updated;
}

module.exports=({btn,day,Notice,setIcon,review=checkWithJery})=>{
  async function mount(root,app,links){
    const {vault}=app;
    const token=Symbol("reading");
    root.jdReadingMount=token;
    root.addClass("rd-trainer","jl-trainer","jv-trainer");
    const currentMount=()=>root.jdReadingMount===token;
    let items=[...materials],catalogError="",generating=false,finishing=false,contextPromise;
    try{items.push(...await readCatalog(vault));}catch(error){catalogError=error.message;}
    if(!currentMount())return;
    let selected=items.find(m=>m.id===app.loadLocalStorage(selectionKey))||items[0];
    const sandbox=practiceApp(app);
    const draftApp=session=>session?.practiceOnly?sandbox:app;
    function loadDraft(practice=false){
      const key=draftKey(selected.id);
      const stored=(practice?sandbox:app).loadLocalStorage(key);
      if(!stored||stored.resultSaved||stored.stage<2)return stored;
      const pending=firstUnchecked(stored);
      if(pending&&pending.stage<stored.stage){
        stored.stage=pending.stage;
        stored.readingRetry={...pending,feedback:"Review your answers and send them to JERY again."};
        for(const key of ["comprehension","analysis","practice","result"].slice(pending.stage-1))delete stored[key];
        stored.version++;draftApp(stored).saveLocalStorage(key,stored);
      }
      return stored;
    }
    let s=loadDraft();
    const workspace=lessonWorkspace(root,draw);
    function getRules(){
      if(!contextPromise)contextPromise=Promise.all([readRules(vault,"reading"),vault.adapter.read(errors),vault.adapter.read(journal)])
        .then(([rules,knownErrors,progress])=>({...rules,[errors]:knownErrors,
          readingTheme:progress.split("## Текущая тема чтения")[1]?.split("\n## ")[0]?.trim()}))
        .catch(error=>{contextPromise=null;throw error;});
      return contextPromise;
    }
    function select(id){
      const practice=String(id).startsWith("practice:");
      if(practice)id=id.slice(9);
      const target=items.find(m=>m.id===id);
      if(!target&&id)return false;
      if(target)selected=target;
      app.saveLocalStorage(selectionKey,selected.id);
      s=loadDraft(practice);
      return true;
    }
    function ensureCurrent(session){
      const latest=draftApp(session).loadLocalStorage(draftKey(session.material.id));
      if(!currentMount()||s!==session||latest?.id!==session.id||latest.version!==session.version){
        if(currentMount()&&s===session){s=latest;draw();}
        throw Error("This draft changed in another window. The latest version is open.");
      }
    }
    function save(session){
      ensureCurrent(session);
      const next={...session,version:session.version+1};
      draftApp(session).saveLocalStorage(draftKey(session.material.id),next);
      session.version=next.version;
    }
    function start(practiceOnly=false){
      links.beginEntry?.();
      contextPromise=null;
      const key=draftKey(selected.id);
      s=practiceOnly?sandbox.loadLocalStorage(key):loadDraft();
      if(!s){
        const id=randomUUID(),date=day(Date.now()),tasks=practiceOnly?[]:links.tasks(date);
        s={id,version:0,date,practiceOnly,chatKey:"jery-reading-chat-"+id,stage:0,material:selected,
          lesson:{title:selected.title,questions:selected.questions,script:selected.paragraphs},
          selected:[],passages:[],answers:Array(selected.questions.length).fill(""),retelling:"",
          repeats:[],translations:[],task:tasks.length===1?tasks[0]:null};
        draftApp(s).saveLocalStorage(key,s);
      }
      workspace.enter();
    }
    function remove(session){
      ensureCurrent(session);
      draftApp(session).saveLocalStorage(draftKey(session.material.id),null);
      draftApp(session).saveLocalStorage(session.chatKey,null);
      s=loadDraft();workspace.leave();
    }
    async function generate(){
      if(generating)return;
      const stillSelected=links.beginEntry?.();
      generating=true;catalogError="";draw();
      try{
        const rules=await getRules();
        const previousTitles=items.map(m=>m.title);
        const previousFiles=(vault.getMarkdownFiles?.()||[]).filter(f=>/^Learning\/English\/reading\/\d{4}-/.test(f.path)).map(f=>f.basename);
        let reason;
        for(let attempt=0;attempt<2;attempt++){
          const value=await review(vault,{kind:"readMaterial",readingTheme:rules.readingTheme,
            method:rules["Learning/English/reading/process.md"],previousTitles,previousFiles,revisionRequest:reason});
          if(validMaterial(value)){
            const count=(value.paragraphs.join(" ").match(/[\p{L}]+(?:['’-][\p{L}]+)*/gu)||[]).length;
            if(count>=250&&count<=300&&!previousTitles.some(t=>titleKey(t)===titleKey(value.title))){
              const item={id:randomUUID(),title:value.title.trim(),description:value.description.trim(),level:"B1",source:"JERY",
                paragraphs:value.paragraphs.map(p=>p.trim()),questions:value.questions.map(q=>q.trim())};
              const generated=await appendMaterial(vault,item);
              if(currentMount()){
                items=[...materials,...generated];
                if(stillSelected?.()!==false&&!workspace.hasPendingRestore()){select(item.id);workspace.topicChanged();}
              }
              return;
            }
            reason="Last candidate had "+count+" words or a repeated title. Target 270 English words and a new title.";
          }else reason="Supply paragraphs, a teaser, title, and 2 or 3 inference questions.";
        }
        throw Error("The new text did not meet the length or structure requirements. Try again.");
      }catch(error){catalogError=error.message;}
      finally{generating=false;if(currentMount())draw();}
    }
    async function finish(session,closeTask){
      if(finishing)return;
      ensureCurrent(session);
      if(session.stage!==5||firstUnchecked(session)||session.result?.checks?.length!==10)throw Error("Finish checking your translations first.");
      if(session.practiceOnly){remove(session);new Notice("Practice finished.");return;}
      finishing=true;
      try{
        if(!session.resultSaved){
          session.recording=true;save(session);
          await saveResult(vault,session,await lessonVocabulary(app,session));
          session.resultSaved=true;save(session);
        }
        const completion=closeTask&&session.task?await links.finish(session.task,session.id):"";
        remove(session);
        new Notice(completion||"Reading lesson saved. You can choose the next text.");
      }finally{finishing=false;if(currentMount())draw();}
    }
    function draw(){
      root.empty();
      const active=workspace.active(s);
      root.toggleClass("jl-session",active);
      if(!active){
        renderLibrary({root,items,selected,select:id=>{select(id);draw();workspace.topicChanged();},start,draft:app.loadLocalStorage(draftKey(selected.id)),testDraft:sandbox.loadLocalStorage(draftKey(selected.id)),
          generate,busy:generating,error:catalogError,setIcon});
        return;
      }
      const session=s;
      renderReadingSession({root,app:draftApp(session),s:session,save:()=>save(session),draw,review,getRules,finish:close=>finish(session,close),
        workspace,setIcon,btn,Notice,leave:workspace.leave,discard:()=>remove(session)});
    }
    workspace.mount({topic:()=>(root.classList.contains("english-in-session")&&s?.practiceOnly?"practice:":"")+selected.id,select,hasDraft:()=>Boolean(s),busy:()=>finishing||generating});
  }
  return {mount,saveResult};
};
