const CHAT = "jery-listening-chat-v1";
const pending = new Map();
const actionPrompts={
  opening:"Начинаю занятие. Дай первый шаг.",
  hint:"Дай одну подсказку к текущему полю или этапу урока, чтобы я сам смог ответить.",
  explainMarks:"Помоги понять отмеченные слова и предложения в этом диалоге."
};
const readingReceipts={
  readAnswers:"Reading answers submitted",readRetell:"Retelling submitted",
  readRepeat:"Sentence practice submitted",readDrills:"Translations submitted"
};
const receipts={
  ...readingReceipts,activityStep:"Answer sent to JERY",
  hint:"Hint",explainMarks:"Review marks",answers:"Answers 1–3 submitted",
  words:"Transcript answers and marks submitted",retelling:"Retelling submitted",
  rewrite:"Revised retelling submitted",result:"Lesson summary submitted"
};
// Older drafts used the same kind for typed messages and button prompts.
function turnKind(msg){
  if(msg.kind==="chat"){
    for(const [kind,text] of Object.entries(actionPrompts))if(msg.content===text)return kind;
  }
  return msg.kind;
}
const files = [
  ["AGENTS.md", "Учёба — всегда"],
  ["JERY/how-we-study.md", "7. Английский"],
  ["Learning/English/AGENTS.md"],
  ["Learning/English/README.md"]
];

async function readRules(vault,kind="listening") {
  const method=kind==="errors"?"Learning/English/errors.md":"Learning/English/"+kind+"/process.md";
  return Object.fromEntries(await Promise.all([...files,[method]].map(async ([file, heading]) => {
    const body = await vault.adapter.read(file);
    if (!heading) return [file, body];
    const sections = body.split(/^## /m);
    const relevant = sections.find(section => section.startsWith(heading));
    if (!relevant) throw Error("Could not find the study section in "+file);
    return [file, relevant.trim()];
  })));
}

function vocabularyKey(word) {
  return word.normalize("NFC").replace(/’/g, "'").trim().replace(/\s+/g, " ").toLowerCase();
}

function mergeVocabulary(...groups) {
  const entries = new Map();
  for (const group of groups) {
    for (const item of group || []) {
      if (typeof item?.word !== "string" || !item.word.trim() ||
          typeof item.meaning !== "string" || !item.meaning.trim()) continue;
      entries.set(vocabularyKey(item.word), {word:item.word.trim(), meaning:item.meaning.trim()});
    }
  }
  return [...entries.values()];
}

async function lessonVocabulary(app, session) {
  const read = () => app.loadLocalStorage(chatKey(session));
  const state = read();
  if (state?.id !== session.id) return [];
  await Promise.all(state.messages.map(message => pending.get(message.turn)).filter(Boolean));
  const latest = read();
  return latest?.id === session.id ? latest.vocabulary || [] : [];
}

function chatKey(session){return session.chatKey||CHAT;}
function clearChat(app,id) {
  if (app.loadLocalStorage(CHAT)?.id===id) app.saveLocalStorage(CHAT,null);
}
function conversation(app,session,win){
  const id=session.id,key=chatKey(session);
  const read=()=>{const v=app.loadLocalStorage(key);return v?.id===id?v:{id,messages:[],draft:""};};
  const save=v=>app.saveLocalStorage(key,v);
  const notify=()=>win.dispatchEvent(new CustomEvent("jery-listening-chat",{detail:id}));
  function append(role,content,turn,kind,words){
    const v=read(), index=v.messages.findIndex(m=>m.turn===turn&&m.role===role);
    const item={role,content,turn,kind};
    if(index>=0)v.messages[index]=item;
    else if(role==="assistant"){
      const at=v.messages.findIndex(m=>m.turn===turn);
      v.messages.splice(at<0?v.messages.length:at+1,0,item);
    }else v.messages.push(item);
    if(words?.length)v.vocabulary=mergeVocabulary(v.vocabulary,words);
    save(v);notify();
  }
  async function exchange(kind,content,turn,request,answer){
    if(pending.has(turn))return pending.get(turn);
    append("user",content,turn,kind);
    const promise=Promise.resolve().then(()=>request(read().messages)).then(result=>{
      if(app.loadLocalStorage(key)?.id===id)append("assistant",answer(result),turn,kind,result.words);
      return result;
    }).finally(()=>{pending.delete(turn);notify();});
    pending.set(turn,promise);notify();return promise;
  }
  return {read,save,append,exchange};
}

function renderChat(panel, {app,session,stage,review,rules,setIcon,screen=()=>({}),begin=false}) {
  const id=session.id, win=panel.ownerDocument.defaultView;
  const {read,save,exchange}=conversation(app,session,win);
  const header=panel.createDiv({cls:"jl-chat-head"});setIcon(header.createSpan(),"messages-square");
  header.createEl("h4",{text:"JERY"});
  header.createSpan({cls:"jl-chat-stage",text:stage});
  if(session.lesson.title!==stage)panel.createDiv({cls:"jl-chat-topic",text:session.lesson.title});
  const log=panel.createDiv({cls:"jl-chat-log",attr:{role:"log","aria-label":"Chat with JERY","aria-live":"polite"}});
  const tools=panel.createDiv({cls:"jl-tutor-tools"});
  const context=tools.createSpan({cls:"jl-context"});
  const hint=tools.createEl("button",{cls:"jd-button jl-hint",attr:{type:"button"}});
  setIcon(hint.createSpan({attr:{"aria-hidden":"true"}}),"lightbulb");
  const hintLabel=hint.createSpan({cls:"jl-hint-label",text:"Hint"});
  const form=panel.createEl("form",{cls:"jl-compose"});
  const field=form.createEl("textarea",{attr:{"aria-label":"Message JERY",placeholder:"Ask about the lesson…",rows:"1"}});
  field.value=read().draft;
  const send=form.createEl("button",{cls:"jl-send",attr:{type:"submit","aria-label":"Send message"}});setIcon(send,"arrow-up");
  const status=panel.createDiv({cls:"jl-chat-status",attr:{role:"status"}});
  function sync(){
    const atEnd=log.scrollHeight-log.scrollTop-log.clientHeight<12,previous=log.scrollTop;
    const state=read();log.empty();
    for(const msg of state.messages){
      if(msg.role==="user"){
        const kind=turnKind(msg);
        if(kind==="opening")continue;
        if(receipts[kind]){log.createDiv({cls:"jl-receipt",text:receipts[kind]});continue;}
      }
      if(msg.role==="assistant"&&(readingReceipts[msg.kind]||msg.kind==="activityStep"))continue;
      if(msg.role==="assistant"&&msg.kind==="retelling"&&session.stage===5&&session.review)continue;
      const row=log.createDiv({cls:"jl-msg jl-msg-"+msg.role});
      row.createEl("small",{text:msg.role==="user"?"You":"JERY"});
      row.createDiv({text:msg.content});
    }
    log.scrollTop=atEnd?log.scrollHeight:previous;
    status.empty();
    const waiting=state.messages.some(m=>pending.has(m.turn));
    hint.disabled=waiting;
    if(waiting) status.setText("JERY is replying…");
    else if(state.messages.at(-1)?.role==="user" && ["chat","message","hint","explainMarks","opening"].includes(turnKind(state.messages.at(-1)))){
      status.createSpan({text:"No response. "});
      const retry=status.createEl("button",{text:"Retry",cls:"jd-button",attr:{type:"button"}});
      retry.onclick=()=>submit(turnKind(state.messages.at(-1)),true);
    }
    send.disabled=waiting||!field.value.trim();
  }
  function updateContext(){
    const state=screen(),live=state.editedField;
    const answers=session.stage===3&&session.scriptAnswers?session.scriptAnswers:session.answers;
    const marks=(session.passages?.length||0)+session.selected.length;
    const counts=[];
    if(live)counts.push(live.label);
    else if(state.fieldProgress)counts.push("Answers: "+state.fieldProgress.answered+"/"+state.fieldProgress.total);
    else if(state.surface!=="Reading"&&answers.length&&[0,1,3].includes(session.stage))counts.push("Answers: "+answers.filter(a=>a.trim()).length+"/"+answers.length);
    if(marks)counts.push("Marks: "+marks);
    context.textContent=counts.join(" · ");
    hintLabel.textContent=marks&&(state.surface==="Reading"?[0,1]:[2,3]).includes(session.stage)?"Review marks":"Hint";
  }
  hint.onclick=()=>{void submit(hintLabel.textContent==="Review marks"?"explainMarks":"hint");};
  field.oninput=()=>{const state=read();state.draft=field.value;save(state);send.disabled=state.messages.some(m=>pending.has(m.turn))||!field.value.trim();};
  field.onkeydown=e=>{
    if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit();}
  };
  async function submit(kind="message",again=false){
    const state=read();
    if(state.messages.some(m=>pending.has(m.turn)))return;
    const last=state.messages.at(-1);
    const contextPrompt=kind==="explainMarks"&&screen().surface==="Reading"?"Помоги понять отмеченные слова и предложения в тексте.":actionPrompts[kind];
    const content=again?last?.content:(contextPrompt||field.value.trim());
    if(!content)return;
    const turn=again&&last?.turn?last.turn:crypto.randomUUID();
    if(!again&&kind==="message"){field.value="";state.draft="";save(state);}
    const data={kind:"chat",title:session.lesson.title,stage,questions:session.lesson.questions,
      answers:[...session.answers],markedWords:[...session.selected],markedSentences:[...(session.passages||[])],
      retelling:session.retelling,rewrite:session.rewrite,checks:{fromMemory:session.checked?.feedback,afterReading:session.gloss?.feedback,glossary:session.gloss?.words,retelling:session.review},
      ...screen()};
    if(session.stage>=2)data.script=session.lesson.script;
    try{
      await exchange(kind,content,turn,async history=>review(app.vault,{...data,rules:await rules(),history}),r=>r.feedback);
    }catch{ /* The unanswered message remains in the conversation. */ }
  }
  form.onsubmit=e=>{e.preventDefault();void submit();};
  const refreshed=e=>{if(e.detail===id)sync();};
  win.addEventListener("jery-listening-chat",refreshed);
  const observer=new MutationObserver(()=>{
    if(panel.isConnected)return;
    observer.disconnect();win.removeEventListener("jery-listening-chat",refreshed);
  });
  observer.observe(panel.ownerDocument,{childList:true,subtree:true});
  updateContext();sync();if(begin&&!read().messages.length)void submit("opening");return updateContext;
}

module.exports={readRules,renderChat,clearChat,conversation,lessonVocabulary,mergeVocabulary,vocabularyKey};
