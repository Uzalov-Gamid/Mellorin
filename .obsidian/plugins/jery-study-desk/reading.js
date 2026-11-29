const {navigationKey}=require("./keyboard.js");
const {lessonHeader,lessonSteps,lessonSplitter,lessonEnter,lessonPanel}=require("./lesson-layout.js");
const {renderChat,conversation}=require("./listening-chat.js");

const STAGES=["Reading","Questions","Retelling","Speaking review","Translation","Summary"];
const sentenceSplitter=new Intl.Segmenter("en",{granularity:"sentence"});
const normalized=text=>text.normalize("NFC").replace(/’/g,"'").trim().toLowerCase().replace(/\s+/g," ");
const wordPattern=/([\p{L}]+(?:[’'-][\p{L}]+)*)/u;
const strings=items=>Array.isArray(items)&&items.every(x=>typeof x==="string"&&x.trim());
const text=value=>typeof value==="string"&&Boolean(value.trim());

function invalidReadingInput(value){
  if(typeof value!=="string"||!/[\p{L}\p{N}]/u.test(value))return true;
  const words=value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
  return words.length>0&&words.every(word=>["test","тест","asdf"].includes(word));
}

function readingText(parent,paragraphs,s,changed,locked){
  const article=parent.createEl("article",{cls:"rd-text jl-script",attr:{lang:"en","aria-label":s.material.title}});
  const words=[],sentences=[];
  for(const paragraph of paragraphs){
    const p=article.createEl("p");
    for(const sentence of paragraph){
      const line=p.createSpan({cls:"jl-sentence"});
      const tokens=[];
      for(const part of sentence.split(wordPattern)){
        if(!/^\p{L}/u.test(part)){line.append(part);continue;}
        const node=line.createSpan({cls:"jl-word",text:part,attr:{role:"button",tabindex:words.length?"-1":"0"}});
        const token={node,value:normalized(part)};
        words.push(token);tokens.push(token);
      }
      const number=sentences.length+1;
      const mark=line.createEl("sup").createEl("button",{cls:"jl-number",text:String(number),attr:{type:"button","aria-label":"Mark sentence "+number}});
      sentences.push({line,tokens,mark,number});p.append(" ");
      mark.onclick=()=>{
        if(locked()||dragged)return;
        toggle(s.passages,number);refresh();changed();
      };
    }
  }
  const marks=parent.createDiv({cls:"rd-marks",attr:{"aria-live":"polite"}});
  function toggle(items,value){
    const index=items.indexOf(value);
    if(index<0)items.push(value);else items.splice(index,1);
  }
  function refresh(){
    const selected=new Set(s.selected),phrases=s.selected.map(p=>(p.match(/[\p{L}]+(?:[’'-][\p{L}]+)*/gu)||[]).map(normalized)).filter(p=>p.length>1);
    const highlighted=new Set();
    for(const phrase of phrases){
      for(let i=0;i<=words.length-phrase.length;i++){
        if(phrase.every((part,j)=>words[i+j].value===part))for(let j=0;j<phrase.length;j++)highlighted.add(words[i+j].node);
      }
    }
    for(const {line,mark,number,tokens} of sentences){
      const whole=s.passages.includes(number);
      line.classList.toggle("jl-marked",whole);mark.setAttribute("aria-pressed",String(whole));
      for(const {node,value} of tokens){
        node.setAttribute("aria-pressed",String(selected.has(value)));
        node.classList.toggle("jl-in-phrase",highlighted.has(node));
      }
    }
    marks.empty();
    for(const value of [...s.selected,...s.passages]){
      const label=typeof value==="number"?"№ "+value:value;
      const remove=marks.createEl("button",{cls:"rd-mark jd-button",text:label,attr:{type:"button","aria-label":"Unmark "+label}});
      remove.onclick=()=>{if(locked())return;toggle(typeof value==="number"?s.passages:s.selected,value);refresh();changed();};
    }
  }
  function toggleWord(value){if(!locked()&&value){toggle(s.selected,normalized(value));refresh();changed();}}
  let dragged=false;
  article.onpointerdown=()=>{dragged=false;};
  article.onpointerup=()=>{
    const selection=article.ownerDocument.getSelection();
    if(!selection||selection.isCollapsed||!article.contains(selection.anchorNode)||!article.contains(selection.focusNode))return;
    const copy=selection.getRangeAt(0).cloneContents();
    copy.querySelectorAll("sup").forEach(node=>node.remove());
    const phrase=normalized(copy.textContent);
    if(phrase){dragged=true;toggleWord(phrase);selection.removeAllRanges();}
  };
  article.onclick=e=>{const token=e.target.closest(".jl-word");if(token&&!dragged)toggleWord(token.textContent);};
  article.onkeydown=e=>{
    const current=words.findIndex(w=>w.node===e.target);if(current<0)return;
    if(e.key===" "||e.key==="Enter"){e.preventDefault();toggleWord(words[current].value);return;}
    const step={ArrowRight:1,ArrowLeft:-1,h:-1,l:1}[navigationKey(e)];
    if(step&&!e.altKey&&!e.metaKey&&!e.ctrlKey){
      const next=Math.max(0,Math.min(words.length-1,current+step));
      e.preventDefault();words[current].node.tabIndex=-1;words[next].node.tabIndex=0;words[next].node.focus();
    }
  };
  refresh();
}

function renderReadingSession({root,app,s,save,draw,review,getRules,finish,workspace,setIcon,btn,Notice,leave,discard}){
  const m=s.material,stage=s.stage;
  for(const key of ["answers","selected","passages","repeats","translations"])s[key]??=[];
  s.retelling??="";
  const paragraphs=m.paragraphs.map(p=>Array.from(sentenceSplitter.segment(p),x=>x.segment.trim()).filter(Boolean));
  const header=lessonHeader(root,"Reading");
  if(s.practiceOnly)header.createEl("small",{cls:"jd-muted",text:"Practice · no record"});
  lessonSteps(header,STAGES,stage);
  const layout=root.createDiv({cls:"jl-workspace rd-workspace"});
  const {panel:exercise,content:body,actions}=lessonPanel(layout,"rd-body");exercise.dataset.stage=String(stage);
  lessonSplitter(layout,app);
  const panel=layout.createEl("aside",{cls:"jl-chat"});
  workspace.footer({setIcon,leave,discard:s.recording||s.resultSaved?null:discard});
  let fieldInFocus=null,notifyChat,primary,busy=false;
  const thread=conversation(app,s,root.ownerDocument.defaultView);
  const activeKind=[null,"readAnswers","readRetell","readRepeat","readDrills"][stage];
  const retry=s.readingRetry;
  const retryId="rd-retry-"+s.id;
  const mounted=root.isConnected;
  const alive=()=>root.contains(body)&&(!mounted||root.isConnected);
  function screen(){
    const values=stage===1?s.answers:stage===3?s.repeats:stage===4?s.translations:[];
    const total=stage===1?m.questions.length:stage===3?s.analysis.repeat.length:stage===4?s.practice.drills.length:0;
    return {fieldProgress:total?{answered:values.filter(text).length,total}:null,surface:"Reading",lessonType:"reading",material:m,title:m.title,stage:STAGES[stage],stageIndex:stage,
      exercise:body.querySelector(".jl-instruction")?.textContent,
      visibleQuestionNumbers:stage===1?m.questions.map((_,i)=>i+1):[],
      editedField:fieldInFocus,selected:[...s.selected],markedWords:[...s.selected],passages:[...s.passages],
      markedSentences:s.passages.map(number=>({number,sentence:paragraphs.flat()[number-1]})),
      answers:[...s.answers],comprehension:s.comprehension,retelling:s.retelling,analysis:s.analysis,
      knownGlossaryItems:s.knownGlossaryItems||[],repeats:[...s.repeats],practice:s.practice,translations:[...s.translations],result:s.result,readingRetry:s.readingRetry};
  }
  function changed(){save();notifyChat?.();}
  function move(next){s.stage=next;save();draw();}
  function action(label,fn){
    const button=btn(actions,label,async()=>{if(!busy)await fn();},"mod-cta jd-primary");
    primary=button;return button;
  }
  function instruction(value){body.createEl("p",{cls:"jl-instruction",text:value});}
  function field(parent,label,value,update,{rows=1,lang="en"}={}){
    const wrap=parent.createEl("label",{cls:"jl-field rd-field"});
    wrap.createSpan({cls:"jl-field-label",text:label});
    const entry=wrap.createEl("textarea",{attr:{rows:String(rows),lang,"aria-label":label}});
    entry.value=value||"";
    const number=body.querySelectorAll(".rd-field textarea").length;
    if(retry?.kind===activeKind&&retry.retryFields?.includes(number)){
      entry.setAttr("aria-invalid","true");entry.setAttr("aria-describedby",retryId);
    }
    const capture=()=>{fieldInFocus={label,value:entry.value};notifyChat?.();};
    entry.onfocus=capture;
    entry.oninput=()=>{update(entry.value);save();capture();};
    lessonEnter(entry,()=>{
      if(busy)return;
      const all=[...body.querySelectorAll(".rd-field textarea")];
      const next=all[all.indexOf(entry)+1];
      if(next)next.focus();else primary?.click();
    });
    return entry;
  }
  function requestChanges(kind,note,retryFields){
    s.readingRetry={kind,feedback:note,retryFields:[...new Set(retryFields)]};
    save();draw();
    if(kind===activeKind){
      const first=root.querySelector('.rd-field textarea[aria-invalid="true"]');
      first?.focus({preventScroll:true});
    }
  }
  function completeFields(kind,values,length){
    const invalid=Array.from({length},(_,i)=>i+1).filter(n=>invalidReadingInput(values[n-1]));
    if(!invalid.length)return true;
    const list=invalid.join(", ");
    const prompt=invalid.length===1?"Fill in field "+list:"Fill in fields "+list;
    requestChanges(kind,prompt+" with your answer. If you don’t know, say so.",invalid);
    return false;
  }
  function restoreMatchingAnswers(oldPrompts,oldAnswers,newPrompts){
    if(!oldPrompts)return oldAnswers;
    return newPrompts.map(prompt=>{
      const index=oldPrompts.indexOf(prompt);
      return index<0?"":oldAnswers[index]||"";
    });
  }
  function revisitAnswers(){
    if(s.analysis)s.previousRepeatPrompts=s.analysis.repeat;
    if(s.practice)s.previousDrillPrompts=s.practice.drills;
    for(const key of ["comprehension","analysis","practice","result"])delete s[key];
    if(s.readingRetry?.kind!=="readAnswers")delete s.readingRetry;
    move(1);
  }
  async function check(kind,content,validate,apply,override={}){
    if(busy)return;
    busy=true;
    const disabled=[...exercise.querySelectorAll("button,input,textarea"),...root.querySelectorAll(".lesson-footer button")].filter(el=>!el.disabled);
    disabled.forEach(el=>el.disabled=true);
    const status=body.createEl("p",{cls:"jd-muted",attr:{role:"status"},text:"JERY is checking…"});
    try{
      const result=await thread.exchange(kind,content,s.id+"-"+kind,async history=>{
        const rules=await getRules();
        const reply=await review(app.vault,{...screen(),...override,kind,history,rules});
        const count={readAnswers:m.questions.length,readRetell:1,readRepeat:s.analysis?.repeat.length||0,readDrills:10}[kind];
        const validFields=Array.isArray(reply?.retryFields)&&reply.retryFields.every(n=>Number.isInteger(n)&&n>=1&&n<=count);
        if(typeof reply?.ready!=="boolean"||!text(reply.feedback)||!validFields||
           (reply.ready&&(reply.retryFields.length||!validate(reply))))throw Error("JERY’s review was incomplete. Your answers are saved. Try again.");
        return reply;
      },r=>r.feedback);
      if(!alive())return;
      if(!result.ready){
        requestChanges(kind,result.feedback,result.retryFields);
        return;
      }
      if(s.readingRetry?.kind===kind)delete s.readingRetry;
      apply(result);
    }finally{
      busy=false;status.remove();disabled.forEach(el=>el.disabled=false);
    }
  }
  const checkAnswers=(selected=s.selected)=>{
    if(!completeFields("readAnswers",s.answers,m.questions.length))return;
    return check("readAnswers",s.answers.map((v,i)=>(i+1)+". "+v).join("\n"),
    r=>Array.isArray(r.words)&&r.words.every(w=>text(w.word)&&text(w.meaning))&&
      selected.every(w=>r.words.some(row=>normalized(row.word)===normalized(w)))&&
      (!s.passages.length||s.passages.every(n=>r.passageNotes?.some(p=>p.number===n&&text(p.explanation)))),
    r=>{s.selected=[...selected];s.comprehension=r;s.extraTerm="";move(2);},{selected,markedWords:selected});
  };
  function feedback(value,cls="rd-feedback"){
    if(!value)return;
    const box=body.createDiv({cls});
    for(const paragraph of value.trim().split(/\r?\n[ \t]*\r?\n/))box.createEl("p",{text:paragraph});
    return box;
  }
  if(retry?.feedback&&(retry.kind===activeKind||stage===2&&retry.kind==="readAnswers")){
    const note=feedback(retry.feedback,"rd-feedback rd-retry-feedback");
    note.id=retryId;note.setAttr("role","status");
  }

  if(stage===0){
    body.createEl("h3",{text:m.title});
    instruction("Read without a dictionary. Tap a word, select a phrase, or tap a sentence number.");
    readingText(body,paragraphs,s,changed,()=>busy);action("Go to questions",()=>move(1));
  }else if(stage===1){
    instruction("Answer in your own words. You can answer in English or Russian.");
    const source=body.createEl("details",{cls:"jl-transcript"});
    source.createEl("summary",{text:m.title});readingText(source,paragraphs,s,changed,()=>busy);
    m.questions.forEach((q,i)=>field(body,q,s.answers[i],v=>s.answers[i]=v));
    action("Check with JERY",()=>checkAnswers());
  }else if(stage===2){
    feedback(s.comprehension.feedback);
    btn(body,"Revise reading answers",revisitAnswers,"rd-edit-answers");
    const notes=s.comprehension.passageNotes||[],words=s.comprehension.words||[];
    if(words.length||notes.length){
      const vocab=body.createEl("details",{cls:"jl-checked-words rd-glossary"});vocab.open=true;
      vocab.createEl("summary",{text:"Words and expressions"});
      const dl=vocab.createEl("dl");
      for(const item of [...words.map(w=>[w.word,w.meaning]),...notes.map(n=>["№ "+n.number,n.explanation])]){
        const row=dl.createDiv();
        const term=row.createEl("dt",{text:item[0]});
        row.createEl("dd",{text:item[1]});
        if(words.some(w=>w.word===item[0])){
          const keep=row.createEl("button",{cls:"rd-known",attr:{type:"button"}});
          function refreshChoice(){
            const known=s.knownGlossaryItems?.includes(item[0])||false;
            keep.setAttribute("aria-pressed",String(known));
            keep.setAttribute("aria-label",(known?"Return to vocabulary · ":"Already know · ")+item[0]);
            keep.textContent=known?"Return to vocabulary":"Already know";
            term.classList.toggle("jd-muted",known);
          }
          keep.onclick=()=>{
            const known=new Set(s.knownGlossaryItems||[]);
            if(known.has(item[0]))known.delete(item[0]);else known.add(item[0]);
            s.knownGlossaryItems=[...known];changed();refreshChoice();
          };
          refreshChoice();
        }
      }
    }
    const more=body.createEl("details",{cls:"rd-extra-word"});
    more.createEl("summary",{text:"Unfamiliar word from the explanation"});
    const add=more.createEl("form");
    const extra=add.createEl("input",{attr:{type:"text",lang:"en","aria-label":"Word or phrase",placeholder:"Word or phrase"}});
    extra.value=s.extraTerm||"";extra.oninput=()=>{s.extraTerm=extra.value;changed();};
    add.createEl("button",{cls:"jd-button",text:"Explain",attr:{type:"submit"}});
    add.onsubmit=async e=>{e.preventDefault();const term=normalized(extra.value);if(!term||busy)return;
      try{await checkAnswers([...new Set([...s.selected,term])]);}catch(error){new Notice(error.message);}};
    instruction("Switch dictation to English. Retell the story once in 4–6 short sentences. Use he, she or they and the present tense.");
    field(body,"Your retelling",s.retelling,v=>s.retelling=v,{rows:4});
    action("Check retelling",()=>{
      if(!completeFields("readRetell",[s.retelling],1))return;
      return check("readRetell",s.retelling,r=>Array.isArray(r.lines)&&r.lines.length&&r.lines.every(l=>text(l.original)&&text(l.correction))&&
        Array.isArray(r.errors)&&r.errors.length<=2&&r.errors.every(e=>text(e.pattern)&&text(e.example))&&strings(r.repeat)&&r.repeat.length<=3&&(!r.errors.length||r.repeat.length>0),
        r=>{s.repeats=restoreMatchingAnswers(s.previousRepeatPrompts,s.repeats,r.repeat);
          delete s.previousRepeatPrompts;s.analysis=r;move(3);});
    });
  }else if(stage===3){
    feedback(s.analysis.feedback);
    const list=body.createEl("ol",{cls:"rd-review"});
    for(const line of s.analysis.lines){
      const row=list.createEl("li");row.createEl("span",{text:line.original});
      if(line.note)row.createEl("small",{text:line.note});
      if(line.correction!==line.original)row.createEl("strong",{text:line.correction});
    }
    if(s.analysis.errors.length){
      const errors=body.createEl("ul",{cls:"rd-focus-errors"});
      for(const e of s.analysis.errors)errors.createEl("li",{text:[e.pattern,e.example].filter(Boolean).join(" · ")});
    }
    const prompts=s.analysis.repeat;
    if(prompts.length)instruction("Switch dictation to English. Say just these sentences again.");
    prompts.forEach((p,i)=>field(body,p,s.repeats[i],v=>s.repeats[i]=v));
    action(prompts.length?"Check revision":"Continue to translation",()=>{
      if(!completeFields("readRepeat",s.repeats,prompts.length))return;
      return check("readRepeat",prompts.length?s.repeats.join("\n"):"Continue to reverse translation",r=>strings(r.drills)&&r.drills.length===10,
        r=>{s.translations=restoreMatchingAnswers(s.previousDrillPrompts,s.translations,r.drills);
          delete s.previousDrillPrompts;s.practice=r;move(4);});
    });
  }else if(stage===4){
    feedback(s.practice.feedback);
    instruction("Switch dictation to English. Translate each sentence into English.");
    const drills=body.createDiv({cls:"rd-drills"});
    s.practice.drills.forEach((sentence,i)=>field(drills,sentence,s.translations[i],v=>s.translations[i]=v));
    action("Check translations",()=>{
      if(!completeFields("readDrills",s.translations,10))return;
      return check("readDrills",s.translations.join("\n"),
        r=>Array.isArray(r.checks)&&r.checks.length===10&&r.checks.every(c=>typeof c.correct==="boolean"&&(c.correct||text(c.correction))),
        r=>{s.result=r;move(5);});
    });
  }else{
    feedback(s.result.feedback);
    const list=body.createEl("ol",{cls:"rd-checks"});
    for(const [i,check] of s.result.checks.entries()){
      const row=list.createEl("li");row.dataset.correct=String(check.correct);
      row.createEl("small",{text:s.practice.drills[i]});
      row.createEl("span",{text:s.translations[i]});
      if(!check.correct)row.createEl("strong",{text:check.correction});
      if(check.explanation)row.createEl("small",{text:check.explanation});
    }
    actions.addClass("jl-finish-actions");
    async function record(close){
      if(busy)return;
      busy=true;
      const controls=[...actions.querySelectorAll("button"),...root.querySelectorAll(".lesson-footer button")];
      controls.forEach(b=>b.disabled=true);
      try{await finish(close);}finally{busy=false;controls.forEach(b=>b.disabled=false);}
    }
    if(s.task&&!s.practiceOnly)btn(actions,"Finish lesson and task",()=>record(true));
    btn(actions,s.practiceOnly?"Finish practice":s.resultSaved?"Back to materials":"Save text and return",()=>record(false),"mod-cta jd-primary");
  }
  notifyChat=renderChat(panel,{app,session:s,stage:STAGES[stage],review,rules:getRules,setIcon,screen,begin:true});
}
module.exports={renderReadingSession,invalidReadingInput};
