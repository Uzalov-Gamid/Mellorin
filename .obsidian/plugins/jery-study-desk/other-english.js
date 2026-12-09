const {randomUUID}=require("crypto");
const {lessonWorkspace,lessonHeader,lessonSteps,lessonSplitter,lessonPanel}=require("./lesson-layout.js");
const {readRules,renderChat,conversation,lessonVocabulary}=require("./listening-chat.js");
const {checkWithJery}=require("./listening.js");
const {renderLibrary}=require("./reading-materials.js");
const {invalidReadingInput}=require("./reading.js");
const {practiceApp}=require("./english-practice.js");
const {saveEnglishResult}=require("./english-result.js");
const {renderHomework}=require("./grammar-homework.js");

function tutorFeedback(body,review){
  if(!review)return;
  const box=body.createEl("section",{cls:"je-feedback"});
  box.createEl("p",{text:review.feedback});
  for(const item of review.items||[]){
    const row=box.createDiv({cls:"je-correction"});
    row.createEl("strong",{text:item.label});row.createEl("p",{text:item.text});
  }
  if(review.revision)box.createEl("blockquote",{text:review.revision});
}
function errorRows(raw){
  let table=false;
  return raw.split("\n").filter(line=>{
    if(!line.startsWith("|")){table=false;return false;}
    if(/^\|\s*Ошибка\s*\|/i.test(line)){table=true;return false;}
    return table&&!/^\|[\s:|-]+$/.test(line);
  });
}
async function tutorContext(vault,kind,s){
  const base="Learning/English/",folder=kind==="errors"?"review":kind;
  const notes=vault.getMarkdownFiles().filter(f=>f.path.startsWith(base+folder+"/")&&
    (/^\d{4}-/.test(f.basename)||kind==="grammar"&&/^topic-/.test(f.basename))).sort((a,b)=>b.basename.localeCompare(a.basename));
  const optional=[notes[0]?.path,s.material.sourcePath,s.material.notePath].filter(path=>path&&vault.getAbstractFileByPath(path));
  const paths=[base+"errors.md",base+"progress.md",...optional];
  const [rules,docs]=await Promise.all([readRules(vault,kind),Promise.all([...new Set(paths)].map(async path=>[path,await vault.adapter.read(path)]))]);
  return {...rules,...Object.fromEntries(docs)};
}

module.exports=({kind,config,btn,day,Notice,setIcon,displayName,review=checkWithJery})=>({
  async mount(root,app,links){
    const token=Symbol(kind);root.englishMount=token;
    const alive=()=>root.englishMount===token&&root.isConnected;
    root.addClass("rd-trainer","jl-trainer","jv-trainer");
    const base="jery-activity-"+kind,temporary=practiceApp(app);
    const key=id=>base+"-draft-"+id;
    const storage=state=>state?.practiceOnly?temporary:app;
    const load=(id,practice=false)=>(practice?temporary:app).loadLocalStorage(key(id));
    let topics=config.materials,loadingError="",busy=false,rulesPromise,s;
    try{if(config.loadMaterials)topics=await config.loadMaterials(app.vault,topics);}
    catch(err){loadingError="Materials unavailable. "+err.message;}
    if(root.englishMount!==token)return;
    const customKey=base+"-topics";
    if(config.customTopic)topics=[...topics,...(app.loadLocalStorage(customKey)||[])];
    const remembered=app.loadLocalStorage(base+"-selected");
    const prior=remembered&&load(remembered);
    if(prior&&!topics.some(m=>m.id===remembered))topics=[prior.material,...topics];
    let selected=topics.find(m=>m.id===remembered)||topics[0];
    if(selected)s=load(selected.id);
    const workspace=lessonWorkspace(root,draw);
    const rules=()=>rulesPromise??=tutorContext(app.vault,kind,s).catch(e=>{rulesPromise=null;throw e;});
    function select(id){
      const practice=String(id).startsWith("practice:");
      if(practice)id=id.slice(9);
      if(!selected&&!id)return true;
      const existing=topics.find(m=>m.id===id);
      if(id&&!existing)return false;
      if(existing)selected=existing;
      s=load(selected.id,practice);rulesPromise=null;
      app.saveLocalStorage(base+"-selected",selected.id);return true;
    }
    function valid(session){
      const current=storage(session).loadLocalStorage(key(session.material.id));
      if(root.englishMount!==token||s!==session||current?.id!==session.id||current.version!==session.version){
        if(s===session){s=current;draw();}
        throw Error("This draft changed in another window. The latest version is open.");
      }
    }
    function save(session){
      valid(session);
      storage(session).saveLocalStorage(key(session.material.id),{...session,version:session.version+1});
      session.version++;
    }
    function start(practiceOnly=false){
      links.beginEntry?.();rulesPromise=null;
      s=practiceOnly?temporary.loadLocalStorage(key(selected.id)):load(selected.id);
      if(!s){
        const id=randomUUID(),date=day(Date.now()),tasks=practiceOnly?[]:links.tasks(date);
        s={id,date,version:0,stage:0,practiceOnly,material:selected,inputs:{},reviews:[],turns:[],
          lesson:{title:selected.title,questions:[]},answers:[],selected:[],passages:[],chatKey:base+"-chat-"+id,
          task:tasks.length===1?tasks[0]:null};
        storage(s).saveLocalStorage(key(selected.id),s);
      }
      workspace.enter();
    }
    function remove(session){
      valid(session);storage(session).saveLocalStorage(session.chatKey,null);storage(session).saveLocalStorage(key(session.material.id),null);
      s=load(selected.id);workspace.leave();
    }
    function draw(){
      root.empty();const active=workspace.active(s);root.toggleClass("jl-session",active);
      if(!active){
        renderLibrary({root,kind,items:topics,selected,select:id=>{select(id);draw();workspace.topicChanged();},
          start,draft:selected&&load(selected.id),testDraft:selected&&load(selected.id,true),error:loadingError,setIcon,
          custom:config.customTopic&&{...config.customTopic,add:title=>{
            const material=config.customTopic.build(title);
            if(!topics.some(m=>m.id===material.id)){
              const saved=app.loadLocalStorage(customKey)||[];
              app.saveLocalStorage(customKey,[...saved.filter(m=>m.id!==material.id),material]);
              topics.push(material);
            }
            select(material.id);draw();workspace.topicChanged();
          }}});
        if(kind==="grammar")renderHomework(root,app,setIcon);
        return;
      }
      const session=s,stage=config.stages[s.stage],fields=stage?.fields(s)||[],sessionApp=storage(s);
      const header=lessonHeader(root,config.title);
      lessonSteps(header,[...config.stages.map(step=>step.label),"Summary"],s.stage);
      if(s.practiceOnly)header.createEl("small",{cls:"jd-muted",text:"Practice · no record"});
      const layout=root.createDiv({cls:"jl-workspace rd-workspace je-workspace"});
      const {content:body,actions}=lessonPanel(layout);lessonSplitter(layout,app);
      const chat=layout.createEl("aside",{cls:"jl-chat"});
      workspace.footer({setIcon,disabled:busy,discard:session.recording?null:()=>remove(session)});
      let editedField=null,contextChanged,primary;
      function screen(){
        return {lessonType:kind,surface:config.title,stage:stage?.label||"Summary",material:session.material,
          instruction:stage?.instruction,fields,editedField,inputs:{...session.inputs},reviews:session.reviews,turns:session.turns,
          lastRetry:session.retry||null};
      }
      function lock(value){
        root.querySelectorAll(".jl-body button,.jl-body textarea,.lesson-footer button").forEach(el=>el.disabled=value);
      }
      async function commit(close){
        valid(session);if(busy)return;
        if(session.stage!==config.stages.length||config.stages.some((_,i)=>session.reviews[i]?.ready!==true))throw Error("Complete the exercises first.");
        if(session.practiceOnly){remove(session);new Notice("Practice finished.");return;}
        busy=true;lock(true);
        try{
          if(!session.resultSaved){
            session.recording=true;save(session);await saveEnglishResult(app.vault,kind,session,config,displayName,await lessonVocabulary(app,session));
            session.resultSaved=true;save(session);
          }
          const completion=close&&session.task?await links.finish(session.task,session.id):"";
          remove(session);new Notice(completion||"Lesson saved.");
        }finally{busy=false;draw();}
      }
      function retry(message,numbers){
        session.retry={message,fields:numbers};save(session);draw();
        root.querySelector('[aria-invalid="true"]')?.focus({preventScroll:true});
      }
      async function submit(){
        if(busy)return;valid(session);
        const bad=fields.flatMap((f,i)=>invalidReadingInput(session.inputs[f.key])?[i+1]:[]);
        if(bad.length){retry("Enter your answer in the marked fields.",bad);return;}
        busy=true;lock(true);
        const waiting=body.createEl("p",{cls:"jd-muted",text:"JERY is checking…",attr:{role:"status"}});
        try{
          const context=await rules();
          session.knownErrors??=errorRows(context["Learning/English/errors.md"]);
          const thread=conversation(sessionApp,session,root.ownerDocument.defaultView);
          const submission=fields.map(f=>f.label+"\n"+session.inputs[f.key]).join("\n\n")||stage.label;
          const reviewed=await thread.exchange("activityStep",submission,session.id+"-"+s.stage+"-"+s.version,async history=>{
            const reply=await review(app.vault,{...screen(),kind:"activityStep",teacherMethod:stage.prompt,mastery:!!stage.mastery,
              knownErrors:session.knownErrors,rules:context,history});
            if(typeof reply?.ready!=="boolean"||!reply.feedback?.trim()||!Array.isArray(reply.retryFields)||
              reply.retryFields.some(n=>!Number.isInteger(n)||n<1||n>fields.length)||
              reply.ready&&(!["items","words","errors","exercises"].every(k=>Array.isArray(reply[k]))||
                reply.retryFields.length||stage.repeatable&&!reply.exercises[0]?.trim()||
                kind==="writing"&&session.stage===1&&!reply.revision?.trim()))throw Error("JERY returned an incomplete review. Try checking again.");
            return reply;
          },r=>r.feedback);
          if(!root.contains(body))return;
          valid(session);
          if(!reviewed.ready){retry(reviewed.feedback,reviewed.retryFields);return;}
          delete session.retry;
          session.reviews[session.stage]=reviewed;
          if(stage.repeatable){
            session.turns.push({question:fields[0].label,answer:session.inputs[fields[0].key],review:reviewed});
            session.inputs[fields[0].key]="";
          }else session.stage++;
          save(session);
        }finally{busy=false;waiting.remove();if(alive())draw();}
      }
      if(session.retry)body.createEl("p",{cls:"je-retry",attr:{role:"alert"},text:session.retry.message});
      if(stage){
        const prev=stage.repeatable?session.turns.at(-1)?.review:session.reviews[session.stage-1];
        if(prev&&!(kind==="speaking"&&!stage.repeatable))tutorFeedback(body,prev);
        body.createEl("p",{cls:"jl-instruction",text:stage.instruction});
        stage.render?.(body,session,app);
        if(kind==="grammar"&&session.stage===0)renderHomework(body,app,setIcon);
        fields.forEach((f,i)=>{
          const label=body.createEl("label",{cls:"jl-field rd-field"});
          label.createSpan({cls:"jl-field-label",text:f.label});
          const input=label.createEl("textarea",{attr:{rows:String(f.rows||2),lang:f.lang||"en","aria-label":f.label,
            "aria-invalid":String(session.retry?.fields.includes(i+1)||false)}});
          input.value=session.inputs[f.key]||"";
          input.onfocus=()=>{editedField={label:f.label,value:input.value};contextChanged?.();};
          input.oninput=()=>{session.inputs[f.key]=input.value;save(session);input.onfocus();};
          input.onkeydown=e=>{
            if(e.key!=="Enter"||e.isComposing||e.metaKey||e.ctrlKey||e.altKey||e.repeat)return;
            if(kind==="writing"?!e.shiftKey:e.shiftKey)return;
            e.preventDefault();e.stopPropagation();
            const next=body.querySelectorAll("textarea")[i+1];if(next)next.focus();else primary.click();
          };
        });
        if(stage.repeatable&&session.turns.length){
          const finish=btn(actions,"Finish conversation",()=>{
            if(session.inputs.reply?.trim())throw Error("Send your current reply or clear the field first.");
            session.stage++;delete session.retry;save(session);draw();
          },"lesson-end-conversation");
          const icon=finish.createSpan({attr:{"aria-hidden":"true"}});
          setIcon(icon,"message-square-check");finish.prepend(icon);
        }
        primary=btn(actions,stage.button||"Check with JERY",submit,"mod-cta jd-primary");
      }else{
        tutorFeedback(body,session.reviews.at(-1));config.renderResult?.(body,session,app);
        if(kind==="grammar")renderHomework(body,app,setIcon);
        if(session.task&&!session.practiceOnly)btn(actions,"Finish lesson and task",()=>commit(true));
        btn(actions,session.practiceOnly?"Finish practice":"Save lesson",()=>commit(false),"mod-cta jd-primary");
      }
      contextChanged=renderChat(chat,{app:sessionApp,session,stage:stage?.label||"Summary",review,rules,setIcon,screen,begin:true});
    }
    workspace.mount({topic:()=>selected?((root.classList.contains("english-in-session")&&s?.practiceOnly?"practice:":"")+selected.id):null,select,hasDraft:()=>Boolean(s),busy:()=>busy});
  }
});
