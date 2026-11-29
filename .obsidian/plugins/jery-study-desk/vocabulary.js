const {practiceMenu,formatHeading}=require("./reading-materials.js");
const {lessonHeader,lessonSteps,lessonEnter,lessonWorkspace}=require("./lesson-layout.js");
const DICTIONARY="Learning/English/vocabulary/mywords-list.md";
const JOURNAL="Learning/English/progress.md";
const KEY="jery-vocabulary-session-v1";
const TEST_DRAFT=Symbol.for("jery.vocabulary.testDraft");
let activeVoice=null;
function stopSpeech(){
  if(activeVoice){activeVoice.kill();activeVoice=null;}
}
const stages=["Cards","Choose the meaning","Fill the gap","Translate","Dictation"];
const stageLabels=["Flashcards","Choose the meaning","Fill the gap","Translate into English","Dictation","Summary"];
const statusLabels={focus:"To review",learning:"Learning",known:"Learned"};
const forms={
  "reach for":["reached for"],"scroll through":["scrolled through"],"feel tired":["felt tired"],
  "keep doing":["kept reaching"],"notice":["noticed"],"arrive at work":["arrived at work"],
  "stay up late":["stay up"],"half past":["half past seven"]
};
const norm=s=>s.normalize("NFC").toLowerCase().replace(/’/g,"'").trim().replace(/\s+/g," ").replace(/[.!?]+$/,"");
const escapeReg=s=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
function parsed(line){
  const m=line.match(/^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*(\d\d\.\d\d\.\d{4})\s*\|\s*(focus|learning|known)\s*\|\s*$/);
  if(!m)return null;
  const [,key,meaning,source,added,status]=m;
  return {key,meaning,source,added,status};
}
function wordCounts(text){
  const counts={known:0,learning:0,focus:0};
  for(const line of text.split("\n")){
    const word=parsed(line);
    if(word)counts[word.status]++;
  }
  return counts;
}
const DAY_MS=86400000;
const REVIEW_GAPS=[1,3,7];

function dayNumber(label){
  return Date.parse(label.split(".").reverse().join("-"))/DAY_MS;
}
function reviewHistory(entry){
  const days=new Map();
  for(const m of entry.source.matchAll(/урок слов (\d\d\.\d\d(?:\.\d{4})?)\s*([✓✗])/g)){
    const label=m[1].length===5?m[1]+"."+entry.added.slice(-4):m[1];
    const day=dayNumber(label);
    if(Number.isFinite(day))days.set(day,days.get(day)!==false&&m[2]==="✓");
  }
  return days;
}
function studyDates(raw){
  const dates=new Set();
  for(const row of raw.split("\n")){
    const entry=parsed(row);
    if(entry)for(const n of reviewHistory(entry).keys())dates.add(new Date(n*DAY_MS).toISOString().slice(0,10));
  }
  return dates;
}
function reviewSchedule(entry,days){
  const added=dayNumber(entry.added);
  let first, last, passes=0, retainedAt=0;
  for(const [date,passed] of [...days].sort((a,b)=>a[0]-b[0])){
    last=date;
    if(!passed){first=undefined;passes=0;retainedAt=0;continue;}
    first??=date;
    passes++;
    if(!retainedAt&&passes>=5&&date-first>=30)retainedAt=passes;
  }
  if(last===undefined)return {due:entry.status==="known"?added+30:added,reviewed:false};
  if(!passes)return {due:last+1,status:"focus",reviewed:true};
  if(retainedAt||entry.status==="known"){
    const extra=retainedAt?passes-retainedAt:0;
    return {due:last+Math.min(90,30*(1+extra)),status:"known",reviewed:true};
  }
  const gap=REVIEW_GAPS[passes-1];
  const due=gap?last+gap:Math.max(first+30,last+1);
  return {due,status:"learning",reviewed:true};
}
function shuffled(items){
  const copy=[...items];
  for(let i=copy.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));[copy[i],copy[j]]=[copy[j],copy[i]];
  }
  return copy;
}
function originalSentences(text){
  const block=text.match(/^## (?:Текст|Script)(?:[ \t][^\n]*)?\n([\s\S]*?)(?=^## |(?![\s\S]))/mi);
  if(!block)return [];
  return block[1].split(/\n/).map(l=>l.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹*_]/g,"").replace(/^(?:>\s*)?(?:[A-Z][a-z]+:\s*)?/,"").trim())
    .filter(l=>l&&!/[а-яё]/i.test(l)&&!l.includes("http"))
    .flatMap(l=>l.match(/[^.!?]+[.!?]+/g)||[]).map(s=>s.trim()).filter(s=>s.length>=12&&s.length<=290);
}
async function buildDeck(vault,today){
  const dictionary=vault.getAbstractFileByPath(DICTIONARY);
  if(!dictionary)throw Error("Vocabulary file missing.");
  const words=(await vault.cachedRead(dictionary)).split("\n").map(parsed).filter(Boolean);
  const notes=vault.getMarkdownFiles().filter(f=>/^Learning\/English\/(reading|listening)\/\d{4}-/.test(f.path));
  const sources=(await Promise.all(notes.map(async f=>originalSentences(await vault.cachedRead(f)).map(sentence=>({sentence,path:f.path}))))).flat();
  const date=dayNumber(today);
  const candidates=words.map(w=>({...w,schedule:reviewSchedule(w,reviewHistory(w))}))
    .filter(w=>w.schedule.due<=date);
  // Try due known words first to reserve one slot even when some lack a usable example.
  function rank(w){
    if(w.status==="known")return 0;
    if(w.schedule.reviewed||w.status==="focus")return 1;
    return 2;
  }
  candidates.sort((a,b)=>rank(a)-rank(b)||a.schedule.due-b.schedule.due);
  const deck=[];
  let knownWord;
  for(const w of candidates){
    if(w.status==="known"&&knownWord)continue;
    if(w.key.includes("↔"))continue;
    const answers=w.key.replace(/\([^)]*\)/g,"").split(/\s*\/\s*/).map(s=>s.trim()).filter(s=>/^[a-z][a-z ’'-]*$/i.test(s));
    if(!answers.length)continue;
    const choices=[...new Set([...answers,...(forms[answers[0]]||[])])].sort((a,b)=>b.length-a.length);
    const pattern=new RegExp("(?<![a-z'])("+choices.map(escapeReg).join("|")+")(?![a-z'])","i");
    const src=sources.find(s=>pattern.test(s.sentence));
    if(!src)continue;
    const gap=src.sentence.match(pattern)[0];
    const distractors=shuffled([...new Set(words.map(o=>o.meaning))].filter(x=>x!==w.meaning)).slice(0,3);
    const card={key:w.key,word:answers[0],answers,status:w.status,meaning:w.meaning,...src,gap,cloze:src.sentence.replace(pattern,"_____"),options:shuffled([w.meaning,...distractors])};
    if(w.status==="known")knownWord=card;
    else deck.push(card);
    if(deck.length+(knownWord?1:0)===10)break;
  }
  if(knownWord)deck.push(knownWord);
  return deck;
}
function addResults(raw,s,date){
  const seen=new Set();
  const body=raw.split("\n").map(line=>{
    const entry=parsed(line);
    if(!entry||!s.deck.some(w=>w.key===entry.key))return line;
    if(seen.has(entry.key))throw Error("Duplicate vocabulary entry: "+entry.key);
    seen.add(entry.key);
    const answers=s.answers.filter(a=>a.key===entry.key);
    if(![1,2,3,4].every(stage=>answers.some(a=>a.stage===stage))){
      throw Error("Missing exercise results for word: "+entry.key);
    }
    const days=reviewHistory(entry);
    const day=dayNumber(date);
    const passed=days.get(day)!==false&&answers.every(a=>a.ok);
    days.set(day,passed);
    const {status}=reviewSchedule(entry,days);
    const src=entry.source.replace(new RegExp("; урок слов "+escapeReg(date)+" [✓✗]","g"),"");
    return "| "+[entry.key,entry.meaning,src+"; урок слов "+date+" "+(passed?"✓":"✗"),entry.added,status].join(" | ")+" |";
  }).join("\n");
  if(seen.size!==s.deck.length)throw Error("The dictionary has changed. Check the original words before saving.");
  return body;
}
async function commit(vault,s){
  if(s.practiceOnly)return;
  const dictionary=vault.getAbstractFileByPath(DICTIONARY), journal=vault.getAbstractFileByPath(JOURNAL);
  if(!dictionary||!journal)throw Error("No dictionary or progress journal was found.");
  const date=s.finished.split("-").reverse().join(".");
  await vault.process(dictionary,raw=>addResults(raw,s,date));
  const mark="<!-- vocabulary-session "+s.id+" -->";
  const errors=s.answers.filter(a=>!a.ok);
  const errorsText=errors.map(a=>stages[a.stage]+": "+a.key+" — "+JSON.stringify(a.value.replace(/[\r\n]/g," ").slice(0,180)));
  const summary="\n- "+date+" · Урок слов · "+s.deck.length+" слов · правильных ответов "+(s.answers.length-errors.length)+"/"+s.answers.length+". "+mark+"\n";
  const heading="\n## Уроки слов в "+vault.getName()+"\n";
  await vault.process(journal,raw=>raw.includes(mark)?raw:raw+(raw.includes(heading)?"":heading)+summary+errorsText.map(t=>"  - "+t+"\n").join(""));
}
const {navigationKey}=require("./keyboard.js");
function vocabularyKeys(root){
  function handle(e){
    if(!root.classList.contains("jv-session")||e.defaultPrevented||e.isComposing||e.ctrlKey||e.metaKey)return;
    const panel=root.querySelector(".jv-prompt");
    if(!panel||root.querySelector(".lesson-discard-popover"))return;
    const key=navigationKey(e);
    const editing=e.target.closest("input,textarea,select,[contenteditable=true]");
    const audio=root.querySelector(".jv-listen,.jv-audio button");
    let action;
    if(audio&&e.code==="KeyR"&&(e.altKey||(!editing&&key==="r")))action=()=>audio.click();
    else if(e.altKey||e.shiftKey)return;
    else if(editing){
      if(key==="Escape")action=()=>{panel.tabIndex=-1;panel.focus();};
    }else if(key==="i"){
      const input=panel.querySelector(".jv-answer input");if(input)action=()=>input.focus();
    }else if(["h","j","k","l"].includes(key)){
      const choices=[...panel.querySelectorAll(".jv-choice")];
      const inGrid=choices.length&&(choices.includes(e.target)||e.target===panel);
      const controls=inGrid?choices:[...root.querySelectorAll("button:not(:disabled),a[href],input")].filter(el=>el.getClientRects().length);
      const idx=controls.indexOf(e.target);
      const columns=inGrid?getComputedStyle(choices[0].parentElement).gridTemplateColumns.split(" ").length:1;
      const step={h:-1,j:columns,k:-columns,l:1}[key];
      const target=controls[idx<0?0:Math.max(0,Math.min(controls.length-1,idx+step))];
      if(target)action=()=>target.focus();
    }
    if(action){e.preventDefault();e.stopPropagation();action();}
  }
  root.addEventListener("keydown",handle);
  return ()=>root.removeEventListener("keydown",handle);
}
module.exports=({btn,day,Notice,setIcon})=>({
  buildDeck,commit,stopSpeech,wordCounts,studyDates,
  mount(el,app,lessons){
    const root=el;root.addClass("jv-trainer");
    root.jvRemoveKeys?.();
    root.jvRemoveKeys=vocabularyKeys(root);
    // A test run lives only in this Obsidian process, including across page changes.
    const saved=app.loadLocalStorage(KEY);
    if(saved?.practiceOnly){
      app[TEST_DRAFT]=saved;
      app.saveLocalStorage(KEY,null);
    }
    let practice=false;
    const get=()=>practice?structuredClone(app[TEST_DRAFT]||null):app.loadLocalStorage(KEY);
    const save=s=>{
      if(s?.practiceOnly)app[TEST_DRAFT]=structuredClone(s);
      else if(!s&&practice)delete app[TEST_DRAFT];
      else app.saveLocalStorage(KEY,s);
    };
    const workspace=lessonWorkspace(root,()=>paint());
    let dictionaryStatuses;
    function showStatus(card,word){
      const badge=card.createSpan({cls:"jv-status"});
      const display=status=>{
        if(statusLabels[status]){
          badge.dataset.status=status;
          badge.textContent=statusLabels[status];
        }
      };
      display(word.status);
      const file=app.vault.getAbstractFileByPath(DICTIONARY);
      if(!file)return;
      // Older saved lessons have no status on their cards.
      dictionaryStatuses??=app.vault.cachedRead(file).then(raw=>new Map(
        raw.split("\n").map(parsed).filter(Boolean).map(entry=>[entry.key,entry.status])
      )).catch(()=>new Map());
      dictionaryStatuses.then(entries=>display(entries.get(word.key)));
    }
    const paint=()=>{
      root.empty();const s=get();
      const active=workspace.active(s);
      root.toggleClass("jv-session",active);
      if(!active){
        dictionaryStatuses=undefined;
        const brief=root.createEl("section",{cls:"jv-deck-brief"});
        const position=s?stageLabels[s.stage]+(s.stage<stages.length?" · "+(s.index+1)+" of "+s.deck.length:""):"Scheduled vocabulary review with examples from your lessons.";
        const overview=brief.createDiv({cls:"jv-deck-heading"});
        formatHeading(overview,"VOCABULARY",setIcon);
        overview.createEl("p",{text:position});
        const controls=brief.createDiv({cls:"lesson-actions"});
        const today=day(Date.now());
        const candidates=s?[]:lessons?.tasks(today)||[];
        let picker;
        if(candidates.length>1){
          picker=controls.createEl("label",{text:"Lesson task",cls:"jd-field"}).createEl("select");
          for(const task of candidates)picker.createEl("option",{text:task.title+" · "+task.schedule,attr:{value:task.id}});
        }
        let preview=s?.deck;
        function begin(test){
          practice=test;
          lessons?.beginEntry?.();
          if(!get()){
            if(day(Date.now())!==today||!preview?.length){practice=false;paint();return;}
            const selected=picker?candidates.find(t=>t.id===picker.value):candidates[0];
            const task=selected?{id:selected.id,pid:selected.pid,start:selected.start,title:selected.title}:null;
            save({id:crypto.randomUUID(),practiceOnly:test,task:test?null:task,stage:0,index:0,deck:preview,order:preview.map((_,i)=>i),answers:[],flipped:false,input:"",step:0});
          }
          workspace.enter();
        }
        const test=practiceMenu(controls,app[TEST_DRAFT],()=>begin(true),setIcon,btn);
        const start=btn(controls,s?"Continue lesson":"Start lesson",()=>begin(false),"mod-cta lesson-start");
        test.disabled=!app[TEST_DRAFT]&&!preview?.length;
        start.disabled=!preview?.length;
        const stats=brief.createDiv({cls:"jv-deck-stats"});
        const words=brief.createEl("section",{cls:"jv-deck-words"});
        words.createEl("h4",{text:"Lesson vocabulary"});
        const list=words.createEl("ul",{cls:"jv-word-list"});
        const route=brief.createEl("section",{cls:"jv-deck-route"});
        route.createEl("h4",{text:"Exercises"});
        brief.append(controls);
        const steps=route.createEl("ol");
        stageLabels.slice(0,-1).forEach((name,i)=>{
          const step=steps.createEl("li",{text:name});
          if(s&&i===s.stage)step.setAttr("aria-current","step");
        });
        function showDeck(deck){
          if(!root.contains(brief))return;
          preview=deck;start.disabled=!deck.length;test.disabled=!app[TEST_DRAFT]&&!deck.length;
          list.empty();
          if(!deck.length){
            words.createEl("p",{text:"No words with examples are due for review today."});
            return;
          }
          const counts={focus:0,learning:0,known:0};
          for(const card of deck){
            if(card.status in counts)counts[card.status]++;
            list.createEl("li",{text:card.word});
          }
          const figures=[["In this set",deck.length]];
          if(Object.values(counts).some(Boolean))for(const [status,count] of Object.entries(counts)){
            figures.push([statusLabels[status],count]);
          }
          for(const [label,count] of figures){
            const figure=stats.createDiv();figure.createEl("strong",{text:String(count)});figure.createSpan({text:label});
          }
        }
        if(s)showDeck(s.deck);
        else{
          words.setAttr("aria-busy","true");
          const pending=words.createEl("p",{text:"Selecting words from your vocabulary…"});
          buildDeck(app.vault,today).then(showDeck).catch(()=>{
            if(!root.contains(brief))return;
            words.createEl("p",{text:"Could not load vocabulary or examples."});
            btn(words,"Retry",paint);
          }).finally(()=>{pending.remove();words.removeAttribute("aria-busy");});
        }
        return;
      }
      const header=lessonHeader(root,"Vocabulary");
      if(s.practiceOnly)header.createEl("small",{cls:"jd-muted",text:"Practice · no record"});
      lessonSteps(header,stageLabels,s.stage);
      const keys=header.createEl("details",{cls:"jv-key-help"});
      keys.createEl("summary",{text:"Keyboard shortcuts"});
      keys.createEl("small",{text:"h ← · j ↓ · k ↑ · l → · Enter to select · Tab for next control · i to type · Esc to leave a field · Alt+R to replay audio"});
      const body=root.createDiv({cls:"jv-session-body"});
      const back=workspace.footer({setIcon,leave:()=>{stopSpeech();practice=false;workspace.leave();},discard:s.finished?null:()=>{
        const current=get();
        if(current?.id===s.id&&current.step===s.step&&!current.finished){
          stopSpeech();save(null);
          if(practice){practice=false;workspace.leave();return;}
        }
        paint();
      }});
      const update=fn=>{
        const fresh=get();
        if(!fresh||fresh.id!==s.id||fresh.step!==s.step){paint();return;}
        fn(fresh);fresh.step++;save(fresh);paint();
      };
      const panel=body.createDiv({cls:"jv-prompt"});
      const content=panel.createDiv({cls:"jv-exercise-content"});
      const actions=panel.createDiv({cls:"jv-controls jv-footer jd-links lesson-stage-actions"});
      const summary=s.stage>=stages.length;
      const misses=new Set(s.answers.filter(a=>!a.ok).map(a=>a.key));
      if(summary){
        panel.addClass("jv-summary");
        content.createEl("h4",{text:"Lesson Review"});
        content.createEl("p",{text:"No mistakes · "+(s.deck.length-misses.size)+" / "+s.deck.length});
        if(misses.size){
          const review=content.createEl("ul",{cls:"jv-review",attr:{"aria-label":"Words to review"}});
          for(const word of s.deck.filter(w=>misses.has(w.key))){
            const row=review.createEl("li");
            row.createSpan({cls:"jv-review-mark",text:"×",attr:{"aria-hidden":"true"}});
            row.createEl("strong",{text:word.word});
            const missedStages=new Set(s.answers.filter(a=>a.key===word.key&&!a.ok).map(a=>stageLabels[a.stage]));
            row.createEl("small",{text:[...missedStages].join(" · ")});
          }
        }
        if(s.task&&!s.practiceOnly)content.createEl("p",{cls:"jd-muted",text:"TickTick · "+s.task.title+" · "+day(s.task.start)});
        const label=s.practiceOnly?"Finish practice":s.resultSaved?"Retry sync":s.task?"Finish lesson and task":"Save result";
        if(s.resultSaved)content.createEl("p",{text:"Lesson result saved. Task completion is awaiting confirmation in TickTick."});
        btn(actions,label,async()=>{
          const fresh=get();if(fresh?.id!==s.id){paint();return;}
          if(fresh.practiceOnly){
            stopSpeech();save(null);practice=false;workspace.leave();new Notice("Practice finished.");
            return;
          }
          fresh.finished=fresh.finished||day(Date.now());save(fresh);
          root.querySelector(".lesson-exit")?.remove();
          if(!fresh.resultSaved){
            back.disabled=true;
            try{await commit(app.vault,fresh);}finally{back.disabled=false;}
            if(get()?.id!==fresh.id){paint();return;}
            fresh.resultSaved=true;save(fresh);
          }
          let message="Result recorded in your vocabulary and progress log.";
          back.disabled=true;
          try{if(fresh.task)message=await lessons.finish(fresh.task,fresh.id);}
          catch(err){paint();throw err;}finally{back.disabled=false;}
          if(get()?.id===fresh.id)save(null);
          root.removeClass("jv-session");paint();new Notice(message);
        },"mod-cta jd-primary");
        return;
      }
      const w=s.deck[s.order[s.index]];
      const bar=content.createDiv({cls:"jv-stage"});
      const dots=bar.createDiv({cls:"jv-dots",attr:{"aria-hidden":"true"}});
      for(let i=0;i<s.deck.length;i++){
        dots.createSpan({cls:i<s.index?"is-done":i===s.index?"is-current":""});
      }
      bar.createEl("small",{text:"Word "+(s.index+1)+" of "+s.deck.length});
      const speak=()=>{
        stopSpeech();
        const voice=require("child_process").execFile("/usr/bin/say",["-v","Samantha","-r","150",w.word],err=>{
          if(activeVoice!==voice)return;
          activeVoice=null;
          if(err)new Notice("Could not play the word.");
        });
        activeVoice=voice;
      };
      const next=()=>update(d=>{
        stopSpeech();
        d.flipped=false;d.feedback=null;d.input="";d.index++;
        if(d.index===d.deck.length){d.index=0;d.stage++;d.order=shuffled(d.order);}
      });
      const nextButton=()=>{
        const forward=btn(actions,"Next",next,"mod-cta jv-next");
        panel.tabIndex=-1;
        lessonEnter(panel,()=>forward.click(),forward);
        forward.focus({preventScroll:true});
      };
      if(s.stage===0){
        panel.addClass("jv-card-mode");
        showStatus(bar,w);
        content.createEl("p",{cls:"jv-word",text:w.word});
        const audio=content.createDiv({cls:"jv-controls jv-audio jd-links"});
        btn(audio,"Listen",speak);
        audio.createEl("a",{cls:"jd-link",text:"YouGlish",href:"https://youglish.com/pronounce/"+encodeURIComponent(w.word)+"/english"});
        const flip=btn(audio,s.flipped?"Hide translation":"Show translation",()=>update(d=>{d.flipped=!d.flipped;}),"jv-flip");
        flip.setAttr("aria-expanded",String(s.flipped));
        if(s.flipped){
          content.createEl("strong",{cls:"jv-meaning",text:w.meaning});
          if(w.answers.length>1)content.createEl("small",{text:w.answers.join(" / ")});
        }
        const example=content.createDiv({cls:"jv-example"});
        const sentence=example.createEl("p");
        const at=w.sentence.indexOf(w.gap);
        if(at<0||!w.gap)sentence.textContent=w.sentence;
        else{
          sentence.appendText(w.sentence.slice(0,at));
          sentence.createEl("mark",{text:w.gap});
          sentence.appendText(w.sentence.slice(at+w.gap.length));
        }
        const path=w.path.slice(0,-3);
        example.createEl("a",{cls:"internal-link jv-source",text:"Source lesson",href:path,attr:{"data-href":path}});
        if(s.index>0)btn(actions,"Back",()=>update(d=>{d.index--;d.flipped=false;}));
        nextButton();return;
      }
      if(s.stage===4){
        btn(content,"Play word",speak,"jv-listen");
        if(!s.feedback&&s.spokenIndex!==s.index){
          s.spokenIndex=s.index;save(s);speak();
        }
      }
      else content.createEl("p",{cls:"jv-question",text:[null,w.word,w.cloze,w.meaning][s.stage]});
      const expected=s.stage===1?w.meaning:s.stage===2?w.gap:w.word;
      const check=value=>update(d=>{
        if(d.feedback)return;
        const valid=s.stage===3?w.answers:[expected];
        const ok=valid.some(t=>norm(value)===norm(t));
        d.feedback={ok,value};d.answers.push({stage:d.stage,key:w.key,ok,value});
      });
      if(s.feedback){
        const {ok,value}=s.feedback;
        panel.dataset.verdict=ok?"correct":"incorrect";
        const feedback=content.createDiv({cls:"jv-feedback",attr:{role:"status"}});
        const verdict=feedback.createEl("strong",{cls:"jv-verdict"});
        verdict.createSpan({text:ok?"✓":"×",attr:{"aria-hidden":"true"}});
        verdict.createSpan({text:ok?"Correct":"Mistake"});
        if(ok){
          feedback.createSpan({text:value});
        }else{
          const comparison=feedback.createEl("dl",{cls:"jv-comparison"});
          comparison.createEl("dt",{text:"Your answer"});
          comparison.createEl("dd",{text:value==="—"?"I don’t remember":value});
          comparison.createEl("dt",{text:"Correct answer"});
          comparison.createEl("dd",{text:expected,cls:"jv-correction"});
        }
        nextButton();
        return;
      }
      if(s.stage===1){
        const options=content.createDiv({cls:"jv-options"});
        for(const option of w.options){
          const choice=btn(options,option,()=>check(option),"jv-choice");
          lessonEnter(choice,()=>choice.click());
        }
        panel.tabIndex=-1;
        panel.focus({preventScroll:true});
        return;
      }
      if(s.stage===2)content.createEl("small",{text:[...new Set(s.deck.map(x=>x.gap))].sort().join(" · "),cls:"jd-muted"});
      const form=content.createEl("form",{cls:"jv-answer"});
      const input=form.createEl("input",{attr:{type:"text",placeholder:"Answer in English","aria-label":"Answer",spellcheck:"false",autocomplete:"off",autocorrect:"off",autocapitalize:"off",maxlength:"240"}});
      input.value=s.input;
      input.oninput=()=>{const fresh=get();if(fresh?.id===s.id&&fresh.step===s.step){fresh.input=input.value;save(fresh);}};
      form.id="jv-answer-"+crypto.randomUUID();
      btn(actions,"I don’t remember",()=>check("—"));
      actions.createEl("button",{text:"Check",cls:"jd-button mod-cta jd-primary",attr:{type:"submit",form:form.id}});
      lessonEnter(input,()=>form.requestSubmit());
      input.focus({preventScroll:true});
      form.onsubmit=e=>{e.preventDefault();if(input.value.trim())check(input.value.trim());};
    };
    workspace.mount({topic:()=>practice?"practice":null,select:key=>{practice=key==="practice"&&Boolean(app[TEST_DRAFT]);return !key||practice;},hasDraft:()=>Boolean(get()),onLeave:stopSpeech});
  }
});
