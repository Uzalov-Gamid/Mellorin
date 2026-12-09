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
// Dictionary comparison signs separate words; they are not part of their spelling.
const comparisonSign=/[↔⇔→←≠]/u;
const spokenEnglish=text=>text.replace(/[↔⇔→←≠]/gu," ").replace(/\s+/g," ").trim();
function matchesAnswer(value,expected){
  if(!comparisonSign.test(expected))return norm(value)===norm(expected);
  return norm(spokenEnglish(value))===norm(spokenEnglish(expected));
}
// Glossary notes can include the English answer after the translation.
function quizMeaning(meaning){
  const gloss=meaning.split(";")[0].replace(/\([^()]*[a-z][^()]*\)/gi,"");
  const latin=gloss.search(/[a-z]/i);
  if(latin<0)return gloss.trim();
  return gloss.slice(0,latin).split(/[:]|\s+[—–]\s+|[.!?]\s+/)[0]
    .replace(/[\s~`(,=—–:]+$/g,"").trim();
}
function wordVariants(base){
  const sides=base.split(/([↔⇔→←≠])/u);
  if(sides.length!==3)return base.split(/\s*\/\s*/).filter(Boolean);
  return sides[0].split("/").flatMap(left=>sides[2].split("/").map(right=>
    [left.trim(),sides[1],right.trim()].join(" ")));
}
const escapeReg=s=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
const masteryMark=/\s*<!-- mastery (\d{1,3}) -->/;
const rotationMark=/\s*<!-- rotation (\d+) (\d+) -->/;
const roundMark=/^<!-- vocabulary-round (\d+) -->$/m;
const ROTATE_AFTER=3, REST_ROUNDS=2, RETURN_SLOTS=2;
function parsed(line){
  const m=line.match(/^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*(\d\d\.\d\d\.\d{4})\s*\|\s*(focus|learning|known)\s*\|\s*$/);
  if(!m)return null;
  const [,key,meaning,source,added,status]=m;
  const entry={key,meaning,source,added,status};
  const rotation=source.match(rotationMark);
  entry.streak=rotation?Number(rotation[1]):0;
  entry.lastRound=rotation?Number(rotation[2]):0;
  const mark=source.match(masteryMark);
  // The dictionary's status can also be changed by another lesson or by hand.
  const recorded=mark?Number(mark[1]):[...reviewHistory(entry).values()].filter(Boolean).length*5;
  entry.progress=status==="known"?100:Math.min(95,recorded);
  return entry;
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
const ACTIVE_SET_SIZE=10;

function selectWords(words,today,mode,excludedKeys,activeKeys,round){
  if(mode==="flashcards"){
    const seen=new Set(excludedKeys);
    return words.filter(word=>!seen.has(word.key)).slice(0,ACTIVE_SET_SIZE);
  }

  const date=dayNumber(today);
  const active=words.filter(word=>word.status!=="known"&&word.progress!==100);
  const resting=active.filter(word=>word.streak>=ROTATE_AFTER)
    .sort((a,b)=>a.lastRound-b.lastRound);
  const due=resting.filter(word=>round-word.lastRound>=REST_ROUNDS);
  const byKey=new Map(active.filter(word=>word.streak<ROTATE_AFTER).map(word=>[word.key,word]));
  const misses=activeKeys.filter(key=>byKey.get(key)?.lastRound===round && round>0 && byKey.get(key).streak===0);
  const returning=due.slice(0,Math.min(RETURN_SLOTS,Math.max(0,ACTIVE_SET_SIZE-misses.length)));
  const coreSize=ACTIVE_SET_SIZE-returning.length;
  const selected=[];
  const keep=activeKeys.filter(key=>byKey.has(key));
  for(const key of keep.length>coreSize?[...misses,...keep]:keep){
    if(byKey.has(key)){
      selected.push(byKey.get(key));
      byKey.delete(key);
      if(selected.length===coreSize)break;
    }
  }

  // Keep the words still being learned, then fill vacancies from the dictionary.
  const waiting=[...byKey.values()].map(word=>({word,schedule:reviewSchedule(word,reviewHistory(word))}));
  function priority({word,schedule}){
    if(schedule.due<=date&&(schedule.reviewed||word.status==="focus"))return 0;
    return schedule.reviewed?2:1;
  }
  waiting.sort((a,b)=>priority(a)-priority(b)||a.schedule.due-b.schedule.due);
  for(const {word} of waiting.slice(0,coreSize-selected.length))selected.push(word);
  selected.push(...returning.map(word=>({...word,returning:true})));
  // A small dictionary can run out of alternatives. Offer the least recently seen
  // remaining words first, so even a one-word dictionary stays usable.
  if(selected.length<ACTIVE_SET_SIZE){
    const used=new Set(returning.map(word=>word.key));
    for(const word of resting){
      if(used.has(word.key))continue;
      selected.push({...word,returning:true});
      if(selected.length===ACTIVE_SET_SIZE)break;
    }
  }

  const review=words.filter(word=>word.status==="known")
    .map(word=>({word,due:reviewSchedule(word,reviewHistory(word)).due}))
    .filter(entry=>entry.due<=date).sort((a,b)=>a.due-b.due)[0];
  if(review)selected.push({...review.word,retention:true});
  return selected;
}

async function buildDeck(vault,today,mode="test",excludedKeys=[],activeKeys=[]){
  const dictionary=vault.getAbstractFileByPath(DICTIONARY);
  if(!dictionary)throw Error("Vocabulary file missing.");
  const raw=await vault.cachedRead(dictionary);
  const words=raw.split("\n").map(parsed).filter(Boolean);
  const round=Number(raw.match(roundMark)?.[1]||0);
  const selected=selectWords(words,today,mode,excludedKeys,Array.isArray(activeKeys)?activeKeys:[],round);
  if(!selected.length)return [];
  const notes=vault.getMarkdownFiles().filter(f=>/^Learning\/English\/(reading|listening)\/\d{4}-/.test(f.path));
  const sources=(await Promise.all(notes.map(async f=>originalSentences(await vault.cachedRead(f)).map(sentence=>({sentence,path:f.path}))))).flat();
  return selected.map(w=>{
    const base=w.key.replace(/\([^)]*\)/g," ").replace(/\s+/g," ").trim()||w.key;
    const answers=wordVariants(base);
    const word=answers[0]||base;
    const choices=[...new Set([...answers,...(forms[word]||[])])].sort((a,b)=>b.length-a.length);
    const pattern=new RegExp("(?<![a-z'])("+choices.map(escapeReg).join("|")+")(?![a-z'])","i");
    const src=sources.find(s=>pattern.test(s.sentence));
    const sentence=src?.sentence||"";
    const gap=sentence.match(pattern)?.[0]||"";
    const meaning=quizMeaning(w.meaning);
    const distractors=shuffled([...new Set(words.map(o=>quizMeaning(o.meaning)))].filter(x=>x&&x!==meaning)).slice(0,3);
    return {key:w.key,word,answers:answers.length?answers:[word],status:w.status,meaning:w.meaning,
      progress:w.progress,reviewState:{added:w.added,source:w.source},retention:Boolean(w.retention),returning:Boolean(w.returning),
      sentence,path:src?.path||"",gap,cloze:sentence.replace(pattern,"_____"),options:shuffled([meaning,...distractors])};
  });
}
function independent(answer){
  return answer.ok===true&&!answer.hinted;
}
function wordResult(entry,answers,date){
  const days=reviewHistory(entry);
  const day=dayNumber(date);
  const correct=answers.every(independent);
  // Multiple exercises may earn points on the same day, but count as one SRS check.
  const passed=days.get(day)!==false&&correct;
  days.set(day,passed);
  const schedule=reviewSchedule(entry,days);
  let progress=entry.progress;
  if(correct)progress=Math.min(100,progress+5);
  if(schedule.status==="known"&&passed)progress=100;
  if(!passed)progress=Math.min(95,progress);
  return {progress,passed,status:progress===100?"known":schedule.status};
}
function projectedProgress(card,answers,date){
  const entry={...card.reviewState,status:card.status,progress:card.progress??(card.status==="known"?100:0)};
  if(!answers.length)return entry.progress;
  entry.source??="";
  entry.added??="01.01.1970";
  return wordResult(entry,answers,date||new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Moscow"}).format(new Date())).progress;
}
function validateResults(s){
  if(!s.deck?.length||!Array.isArray(s.answers)||new Set(s.deck.map(w=>w.key)).size!==s.deck.length){
    throw Error("Invalid vocabulary session.");
  }
  const byKey=new Map(s.deck.map(w=>[w.key,[]]));
  for(const answer of s.answers){
    if(!byKey.has(answer.key)||typeof answer.ok!=="boolean"||typeof answer.value!=="string"){
      throw Error("Invalid vocabulary answer.");
    }
    byKey.get(answer.key).push(answer);
  }
  for(const [word,answers] of byKey){
    let valid;
    if(s.mode==="flashcards")valid=answers.length===0&&new Set(s.matched).size===s.deck.length;
    else if(s.mode==="test")valid=answers.length===1&&[1,3].includes(answers[0].stage);
    else if(s.mode==="spelling")valid=answers.length===1&&answers[0].stage===4;
    else valid=!s.mode&&answers.length===4&&[1,2,3,4].every(stage=>answers.some(a=>a.stage===stage));
    if(!valid)throw Error("Missing exercise results for word: "+word);
  }
  return byKey;
}
function addResults(raw,byKey,date,mark,rotate){
  // Write the receipt with the updates, so retrying a failed journal write cannot award points twice.
  if(raw.includes(mark))return raw;
  const round=Number(raw.match(roundMark)?.[1]||0)+1;
  const seen=new Set();
  const body=raw.split("\n").map(line=>{
    const entry=parsed(line);
    if(!entry||!byKey.has(entry.key))return line;
    if(seen.has(entry.key))throw Error("Duplicate vocabulary entry: "+entry.key);
    const receipt=seen.size===0?" "+mark:"";
    seen.add(entry.key);
    const {progress,passed,status}=wordResult(entry,byKey.get(entry.key),date);
    let src=entry.source.replace(masteryMark,"").replace(new RegExp("; урок слов "+escapeReg(date)+" [✓✗]","g"),"");
    if(rotate){
      const streak=byKey.get(entry.key).every(independent)?Math.min(ROTATE_AFTER,entry.streak+1):0;
      src=src.replace(rotationMark,"")+" <!-- rotation "+streak+" "+round+" -->";
    }
    const source=src+"; урок слов "+date+" "+(passed?"✓":"✗")+" <!-- mastery "+progress+" -->"+receipt;
    return "| "+[entry.key,entry.meaning,source,entry.added,status].join(" | ")+" |";
  }).join("\n");
  if(seen.size!==byKey.size)throw Error("The dictionary has changed. Check the original words before saving.");
  if(!rotate)return body;
  const counter="<!-- vocabulary-round "+round+" -->";
  return roundMark.test(body)?body.replace(roundMark,counter):body.replace(/^\|/m,counter+"\n\n|");
}
async function commit(vault,s){
  if(s.practiceOnly)return;
  if(!s.id||!s.finished||!/^\d{4}-\d{2}-\d{2}$/.test(s.finished))throw Error("Invalid vocabulary session date or ID.");
  const byKey=validateResults(s);
  const journal=vault.getAbstractFileByPath(JOURNAL);
  if(!journal)throw Error("Progress journal not found.");
  const date=s.finished.split("-").reverse().join(".");
  const mark="<!-- vocabulary-session "+s.id+" -->";
  // Older builds wrote only the journal receipt, after completing the dictionary update.
  if(!s.mode&&(await vault.cachedRead(journal)).includes(mark))return;
  if(s.mode!=="flashcards"){
    const dictionary=vault.getAbstractFileByPath(DICTIONARY);
    if(!dictionary)throw Error("Vocabulary file missing.");
    await vault.process(dictionary,raw=>addResults(raw,byKey,date,mark,s.mode==="test"||s.mode==="spelling"));
  }
  const errors=s.answers.filter(a=>!independent(a));
  const errorsText=errors.map(a=>stages[a.stage]+": "+a.key+" — "+JSON.stringify(a.value.replace(/[\r\n]/g," ").slice(0,180)));
  const kind={test:"Test",spelling:"Spelling",flashcards:"Flashcards"}[s.mode];
  const score=s.answers.length?" · правильных ответов "+(s.answers.length-errors.length)+"/"+s.answers.length:"";
  const wordCount=s.deck.length+(s.mode==="flashcards"?(s.seenCards||[]).length:0);
  const summary="\n- "+date+" · Урок слов"+(kind?" · "+kind:"")+" · "+wordCount+" слов"+score+". "+mark+"\n";
  const heading="\n## Уроки слов в "+vault.getName()+"\n";
  await vault.process(journal,raw=>raw.includes(mark)?raw:raw+(raw.includes(heading)?"":heading)+summary+errorsText.map(t=>"  - "+t+"\n").join(""));
}
const {navigationKey}=require("./keyboard.js");
// YouGlish widget 4.3 message protocol. Keep its remote code inside the player frame.
const ygOrigin="https://youglish.com";
const ygCommand={play:1,replay:2,pause:3,previous:4,next:5,move:6,speed:9};
const ygEvent={error:1,results:20,track:21,caption:22,ready:40,state:41,speed:42};

function videoExamples(aside,word,setIcon,preferences){
  const win=aside.ownerDocument.defaultView;
  const url=ygOrigin+"/pronounce/"+encodeURIComponent(word)+"/english";
  const status=aside.createEl("small",{cls:"jv-video-count",attr:{role:"status"}});
  const surface=aside.createDiv({cls:"jv-video-surface"});
  const frame=surface.createEl("iframe",{attr:{title:"YouGlish examples for "+word,scrolling:"no",
    sandbox:"allow-scripts allow-same-origin allow-presentation",
    allow:"autoplay; encrypted-media; fullscreen 'none'"}});
  const caption=aside.createEl("p",{cls:"jv-video-caption"});
  const toolbar=aside.createDiv({cls:"jv-video-controls",attr:{role:"group","aria-label":"Video controls"}});
  let id,total,track,ready,playbackFailed,playing,loadTimer;
  function send(action,fields={}){
    frame.contentWindow?.postMessage(JSON.stringify({source:"youglish",action,...fields}),ygOrigin);
  }
  function labelButton(button,label,icon){
    button.setAttr("aria-label",label);
    button.title=label;
    if(setIcon)setIcon(button,icon);
    else button.textContent=label;
  }
  function control(label,icon,handler){
    const button=toolbar.createEl("button",{cls:"jd-button jv-video-control",attr:{type:"button"}});
    labelButton(button,label,icon);
    button.onclick=handler;
    return button;
  }
  const previous=control("Previous example","skip-back",()=>send(ygCommand.previous));
  const rewind=control("Back 5 seconds","rewind",()=>send(ygCommand.move,{delta:-5}));
  const replay=control("Replay example","rotate-ccw",()=>send(ygCommand.replay));
  const play=control("Play","play",()=>send(playing?ygCommand.pause:ygCommand.play));
  const next=control("Next example","skip-forward",()=>send(ygCommand.next));
  const filters=aside.createDiv({cls:"jv-video-settings"});
  function picker(label,options){
    const field=filters.createEl("label",{text:label});
    const select=field.createEl("select",{attr:{"aria-label":label}});
    for(const [value,text] of options)select.createEl("option",{text,attr:{value:String(value)}});
    return select;
  }
  const rates=[0.25,0.5,0.75,1,1.25,1.5,1.75,2];
  const speed=picker("Playback speed",rates.map(rate=>[rate,rate+"×"]));
  const accent=picker("Accent",[["all","All accents"],["us","US"],["uk","UK"],["aus","Australia"],
    ["ca","Canada"],["ie","Ireland"],["sco","Scotland"],["nz","New Zealand"]]);
  accent.value=preferences.accent;
  speed.onchange=()=>{preferences.speed=Number(speed.value);send(ygCommand.speed,{speed:preferences.speed});};
  accent.onchange=()=>{preferences.accent=accent.value;load();};
  aside.createEl("a",{cls:"jd-link",text:"Powered by YouGlish.com",href:url,attr:{target:"_blank",rel:"noopener noreferrer"}});
  function refresh(){
    const canNavigate=ready||playbackFailed;
    previous.disabled=!(canNavigate&&track>1);
    next.disabled=!(canNavigate&&track>0&&track<total);
    for(const control of [play,rewind,replay,speed])control.disabled=!ready;
    if(total>0)status.textContent="Example "+(track||1)+" of "+total.toLocaleString("en-US");
  }
  function load(){
    id="mellorin-"+crypto.randomUUID();
    ready=false;playbackFailed=false;playing=false;total=0;track=0;
    labelButton(play,"Play","play");
    speed.value=String(preferences.speed);
    status.textContent="Loading examples…";caption.empty();refresh();
    win.clearTimeout(loadTimer);
    loadTimer=win.setTimeout(()=>{if(!ready&&!total)status.textContent="YouGlish did not respond. Reopen the player to retry.";},20000);
    frame.src=url+"/"+accent.value+"/emb=1&e_id="+id+"&e_comp=0&e_start=1&e_hidepwdby=1&e_bg_color=%23000000&e_partbg_color=%23000000";
  }
  function onMessage(event){
    if(event.source!==frame.contentWindow||event.origin!==ygOrigin||typeof event.data!=="string")return;
    let data;
    try{data=JSON.parse(event.data);}catch{return;}
    if(data?.wid!==id)return;
    switch(data.action){
      case ygEvent.results:
        win.clearTimeout(loadTimer);
        total=Number(data.totalResult)||0;
        refresh();
        if(!total)status.textContent="No examples found.";
        break;
      case ygEvent.track:
        track=Number(data.trackNumber)||1;
        refresh();
        break;
      case ygEvent.ready:
        win.clearTimeout(loadTimer);
        ready=true;refresh();
        if(preferences.speed!==1)send(ygCommand.speed,{speed:preferences.speed});
        break;
      case ygEvent.state:
        playing=[1,3].includes(Number(data.state));
        labelButton(play,playing?"Pause":"Play",playing?"pause":"play");
        break;
      case ygEvent.speed:
        if(rates.includes(Number(data.speed)))speed.value=String(data.speed);
        break;
      case ygEvent.caption:{
        if(typeof data.caption!=="string")break;
        let text=data.caption;
        try{text=decodeURIComponent(text);}catch{/* An unencoded caption may contain a literal percent sign. */}
        caption.empty();
        text.split(/(\[\[\[[\s\S]*?\]\]\])/).forEach(part=>{
          if(part.startsWith("[[["))caption.createEl("mark",{text:part.slice(3,-3)});
          else caption.appendText(part);
        });
        break;
      }
      case ygEvent.error:
        win.clearTimeout(loadTimer);
        ready=false;playbackFailed=true;refresh();
        status.textContent=total>1?"Playback unavailable. Try another example.":"Playback unavailable.";
        break;
    }
  }
  win.addEventListener("message",onMessage);
  // Obsidian can remove the whole lesson when it closes a pane or reloads the plugin.
  const removal=new win.MutationObserver(()=>{
    if(frame.isConnected)return;
    removal.disconnect();win.clearTimeout(loadTimer);win.removeEventListener("message",onMessage);
  });
  removal.observe(aside.ownerDocument.body,{childList:true,subtree:true});
  load();
}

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
    }else if(panel.classList.contains("jv-card-mode")&&["KeyT","KeyN"].includes(e.code)){
      const button=panel.querySelector(e.code==="KeyT"?".jv-flip":".jv-next");
      if(button)action=()=>{if(!e.repeat)button.click();};
    }else if(key==="i"){
      const input=panel.querySelector(".jv-answer input");if(input)action=()=>input.focus();
    }else if(["h","j","k","l"].includes(key)){
      const match=panel.querySelector(".jv-match");
      if(match&&(match.contains(e.target)||e.target===panel)){
        const buttons=[...match.querySelectorAll("button:not(:disabled)")];
        let target=buttons[0];
        if(match.contains(e.target)){
          const columns=[...match.children], column=e.target.parentElement;
          const siblings=[...column.children];
          const row=siblings.indexOf(e.target);
          if(key==="j"||key==="k"){
            const ordered=key==="j"?siblings.slice(row+1):siblings.slice(0,row).reverse();
            target=ordered.find(button=>!button.disabled);
          }else{
            const nextColumn=columns[key==="h"?0:1];
            const neighbours=[...nextColumn.children].map((button,i)=>({button,distance:Math.abs(i-row)}));
            target=neighbours.filter(item=>!item.button.disabled).sort((a,b)=>a.distance-b.distance)[0]?.button;
          }
        }
        if(target){e.preventDefault();e.stopPropagation();target.focus();}
        return;
      }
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
  buildDeck,commit,stopSpeech,wordCounts,studyDates,projectedProgress,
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
    const modeNames={test:"Test",flashcards:"Flashcards",spelling:"Spelling"};
    let selectedMode=saved?.mode||"test";
    let promptLanguage="en";
    let practice=false;
    let examplesOpen=false;
    const videoPreferences={speed:1,accent:"all"};
    const get=()=>practice?structuredClone(app[TEST_DRAFT]||null):app.loadLocalStorage(KEY);
    const save=s=>{
      if(s?.practiceOnly)app[TEST_DRAFT]=structuredClone(s);
      else if(!s&&practice)delete app[TEST_DRAFT];
      else app.saveLocalStorage(KEY,s);
    };
    for(const draft of [saved,app[TEST_DRAFT]]){
      if(!draft||draft.finished||!Array.isArray(draft.answers))continue;
      let corrected=false;
      for(const answer of draft.answers){
        if(answer.ok||answer.stage!==4)continue;
        const card=draft.deck.find(w=>w.key===answer.key);
        if(!card||!comparisonSign.test(card.word)||!matchesAnswer(answer.value,card.word))continue;
        answer.ok=true;
        if(draft.stage===4&&draft.deck[draft.order[draft.index]]?.key===card.key&&draft.feedback?.value===answer.value)draft.feedback.ok=true;
        corrected=true;
      }
      if(corrected)save(draft);
    }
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
    function startRound(deck,mode,test,task,language){
      if(!test&&mode!=="flashcards"){
        app.saveLocalStorage("jery-vocabulary-active-v1",deck.filter(card=>!card.retention).map(card=>card.key));
      }
      const indices=deck.map((_,i)=>i);
      const order=mode==="flashcards"?indices:[
        ...shuffled(indices.filter(i=>!deck[i].retention)),...indices.filter(i=>deck[i].retention)
      ];
      save({id:crypto.randomUUID(),practiceOnly:test,task:test?null:task,mode,promptLanguage:language,
        stage:{test:1,flashcards:0,spelling:4}[mode],index:0,deck,order,
        matchOrder:mode==="flashcards"?shuffled(order):[],matched:[],answers:[],flipped:false,input:"",step:0});
    }
    let savingRound=false;
    const paint=()=>{
      root.empty();const s=get();
      const active=workspace.active(s);
      root.toggleClass("jv-session",active);
      if(!active||s.stage!==0)examplesOpen=false;
      if(!active){
        dictionaryStatuses=undefined;
        const brief=root.createEl("section",{cls:"jv-deck-brief"});
        const position=s?(modeNames[s.mode]||"Vocabulary")+" · "+(s.stage>=stages.length?"Summary":"Continue your set"):"Choose an exercise.";
        const overview=brief.createDiv({cls:"jv-deck-heading"});
        formatHeading(overview,"VOCABULARY",setIcon);
        overview.createEl("p",{text:position});
        if(!s){
          const modes=brief.createDiv({cls:"jv-modes",attr:{role:"group","aria-label":"Vocabulary mode"}});
          for(const [key,label] of Object.entries(modeNames)){
            const option=btn(modes,label,()=>{selectedMode=key;paint();root.querySelector(".jv-mode[aria-pressed=true]")?.focus();},"jv-mode");
            option.setAttr("aria-pressed",String(selectedMode===key));
          }
          if(selectedMode==="spelling"){
            const language=brief.createEl("label",{cls:"jd-field",text:"Spoken language"}).createEl("select");
            for(const [value,label] of [["en","English"],["ru","Russian"]])language.createEl("option",{text:label,attr:{value}});
            language.value=promptLanguage;language.onchange=()=>{promptLanguage=language.value;};
          }
        }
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
            startRound(preview,selectedMode,test,task,promptLanguage);
          }
          workspace.enter();
        }
        const test=practiceMenu(controls,app[TEST_DRAFT],()=>begin(true),setIcon,btn);
        const start=btn(controls,s?"Continue":"Start",()=>begin(false),"mod-cta lesson-start");
        test.disabled=!app[TEST_DRAFT]&&!preview?.length;
        start.disabled=!preview?.length;
        const stats=brief.createDiv({cls:"jv-deck-stats"});
        const words=brief.createEl("section",{cls:"jv-deck-words"});
        words.createEl("h4",{text:"Lesson vocabulary"});
        const list=words.createEl("ul",{cls:"jv-word-list"});
        brief.append(controls);
        function showDeck(deck){
          if(!root.contains(brief))return;
          preview=deck;start.disabled=!deck.length;test.disabled=!app[TEST_DRAFT]&&!deck.length;
          list.empty();
          if(!deck.length){
            words.createEl("p",{text:"No words are due for review today."});
            return;
          }
          const counts={focus:0,learning:0,known:0};
          for(const card of deck){
            if(card.status in counts)counts[card.status]++;
            list.createEl("li",{text:card.word});
          }
          const figures=deck.some(card=>card.retention)
            ?[["Active words",deck.filter(card=>!card.retention).length],["Retention check",1]]
            :[["In this set",deck.length]];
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
          buildDeck(app.vault,today,selectedMode,[],app.loadLocalStorage("jery-vocabulary-active-v1")||[]).then(showDeck).catch(()=>{
            if(!root.contains(brief))return;
            words.createEl("p",{text:"Could not load vocabulary."});
            btn(words,"Retry",paint);
          }).finally(()=>{pending.remove();words.removeAttribute("aria-busy");});
        }
        return;
      }
      const header=lessonHeader(root,modeNames[s.mode]||"Vocabulary");
      if(s.practiceOnly)header.createEl("small",{cls:"jd-muted",text:"Practice · no record"});
      if(!s.mode)lessonSteps(header,stageLabels,s.stage);
      else if(s.mode==="flashcards")lessonSteps(header,["Flashcards","Match pairs","Summary"],s.stage===0?0:s.stage===5?2:1);
      const keys=header.createEl("details",{cls:"jv-key-help"});
      keys.createEl("summary",{text:"Keyboard shortcuts"});
      keys.createEl("small",{text:"h ← · j ↓ · k ↑ · l → · Enter to select · Tab for next control · i to type · Esc to leave a field · Alt+R to replay audio"+(s.stage===0?" · T to toggle translation · N or Enter on Next to reveal, then advance":"")});
      const body=root.createDiv({cls:"jv-session-body"});
      const back=workspace.footer({setIcon,leave:()=>{stopSpeech();practice=false;workspace.leave();},discard:s.finished?null:()=>{
        const current=get();
        if(current?.id===s.id&&current.step===s.step&&!current.finished){
          stopSpeech();save(null);
          if(practice){practice=false;workspace.leave();return;}
        }
        paint();
      }});
      const update=(fn,render=paint)=>{
        const fresh=get();
        if(!fresh||fresh.id!==s.id||fresh.step!==s.step||fresh.finished){paint();return;}
        fn(fresh);fresh.step++;save(fresh);render(fresh);
      };
      const panel=body.createDiv({cls:"jv-prompt"});
      const content=panel.createDiv({cls:"jv-exercise-content"});
      const actions=panel.createDiv({cls:"jv-controls jv-footer jd-links lesson-stage-actions"});
      const summary=s.stage>=stages.length;
      const misses=new Set(s.answers.filter(a=>!a.ok).map(a=>a.key));
      if(summary){
        panel.addClass("jv-summary");
        content.createEl("h4",{text:"Lesson Review"});
        if(s.mode){
          const graded=s.mode!=="flashcards";
          content.createEl("p",{text:graded?"Correct answers — "+s.answers.filter(a=>a.ok&&!a.hinted).length+" / "+s.deck.length:"Pairs matched — "+s.matched.length+" / "+s.deck.length});
          const results=content.createDiv({cls:"jv-results"});
          for(const card of s.deck){
            const attempts=s.answers.filter(a=>a.key===card.key);
            const earned=graded&&attempts.some(a=>a.ok&&!a.hinted);
            const percent=projectedProgress(card,attempts,s.finished||day(Date.now()));
            const row=results.createDiv({cls:"jv-result"+(graded?(earned?" is-correct":" is-wrong"):"")});
            const word=row.createDiv({cls:"jv-result-word"});
            word.createEl("strong",{text:card.word});word.createEl("small",{text:card.meaning});
            if(graded)word.createEl("small",{text:earned?"Correct":attempts.some(a=>a.hinted)?"Used hint":"To review"});
            const ring=row.createSpan({cls:"jv-result-ring",text:percent+" %",attr:{"aria-label":"Word progress: "+percent+" percent"}});
            ring.style.setProperty("--jv-progress",percent+"%");
          }
        }else{
          content.createEl("p",{text:"No mistakes · "+(s.deck.length-misses.size)+" / "+s.deck.length});
          if(misses.size){
            const review=content.createEl("ul",{cls:"jv-review",attr:{"aria-label":"Words to review"}});
            for(const word of s.deck.filter(w=>misses.has(w.key))){
              const row=review.createEl("li");
              row.createEl("strong",{text:word.word});
              const missedStages=new Set(s.answers.filter(a=>a.key===word.key&&!a.ok).map(a=>stageLabels[a.stage]));
              row.createEl("small",{text:[...missedStages].join(" · ")});
            }
          }
        }
        if(s.mode==="flashcards"&&!s.finished){
          const excluded=[...(s.seenCards||[]),...s.deck.map(card=>card.key)];
          const continueSet=btn(actions,"Continue with next set",()=>{});
          const loadNext=async()=>{
            continueSet.disabled=true;
            try{
              const nextDeck=await buildDeck(app.vault,day(Date.now()),"flashcards",excluded);
              if(!root.contains(continueSet))return;
              if(!nextDeck.length){
                continueSet.remove();
                content.createEl("p",{text:"You have reviewed every available word."});
                return;
              }
              continueSet.onclick=()=>update(d=>{
                d.seenCards=excluded;d.deck=nextDeck;d.index=0;d.stage=0;
                d.order=nextDeck.map((_,i)=>i);d.matchOrder=shuffled(d.order);
                d.matched=[];d.matchedRight=[];d.matchPick=null;d.matchError=false;d.flipped=false;
              });
              continueSet.disabled=false;
            }catch{
              if(!root.contains(continueSet))return;
              continueSet.textContent="Retry loading next set";continueSet.onclick=loadNext;continueSet.disabled=false;
            }
          };
          loadNext();
        }
        if(s.task&&!s.practiceOnly)content.createEl("p",{cls:"jd-muted",text:"TickTick · "+s.task.title+" · "+day(s.task.start)});
        const awaitingTask=s.closingTask??Boolean(s.resultSaved&&s.task);
        const label=s.practiceOnly?"Finish practice":s.resultSaved&&awaitingTask?"Retry sync":s.task?"Finish lesson and task":"Finish and save";
        if(s.resultSaved&&awaitingTask)content.createEl("p",{text:"Lesson result saved. Task completion is awaiting confirmation in TickTick."});
        async function finishRound(again){
          const fresh=get();
          if(savingRound||!fresh||fresh.id!==s.id)return;
          if(again&&(fresh.closingTask??Boolean(fresh.resultSaved&&fresh.task))){paint();return;}
          if(fresh.practiceOnly){
            stopSpeech();save(null);practice=false;workspace.leave();new Notice("Practice finished.");
            return;
          }
          savingRound=true;
          back.disabled=true;
          try{
            fresh.finished??=day(Date.now());
            if(fresh.task)fresh.closingTask=!again;
            save(fresh);
            root.querySelector(".lesson-exit")?.remove();
            if(!fresh.resultSaved){
              await commit(app.vault,fresh);
              if(get()?.id!==fresh.id)return;
              fresh.resultSaved=true;save(fresh);
            }
            if(again){
              const keys=fresh.deck.filter(card=>!card.retention).map(card=>card.key);
              const deck=await buildDeck(app.vault,day(Date.now()),"test",[],keys);
              if(get()?.id!==fresh.id)return;
              if(!deck.length){new Notice("Progress saved. No words are due for another round.");paint();return;}
              startRound(deck,"test",false,fresh.task,fresh.promptLanguage);
              dictionaryStatuses=undefined;
              paint();
              return;
            }
            let message=fresh.mode==="flashcards"?"Flashcard review saved to your progress log.":"Result recorded in your vocabulary and progress log.";
            if(fresh.task)message=await lessons.finish(fresh.task,fresh.id);
            if(get()?.id===fresh.id)save(null);
            root.removeClass("jv-session");paint();new Notice(message);
          }catch(err){paint();throw err;}
          finally{savingRound=false;back.disabled=false;}
        }
        if(s.mode==="test"&&!s.practiceOnly&&!awaitingTask){
          btn(actions,"Продолжить обучение",()=>finishRound(true));
        }
        btn(actions,label,()=>finishRound(false),"mod-cta jd-primary");
        return;
      }
      if(s.mode==="flashcards"&&s.stage===1){
        content.addClass("jv-match-exercise");
        const heading=content.createDiv({cls:"jv-match-heading"});
        heading.createEl("h4",{text:"Match each word with its translation"});
        heading.createEl("small",{text:s.matched.length+" / "+s.deck.length+" pairs"});
        const grid=content.createDiv({cls:"jv-match"});
        for(const side of ["word","meaning"]){
          const column=grid.createDiv({cls:"jv-match-column",attr:{role:"group","aria-label":side==="word"?"Words":"Translations"}});
          for(const id of side==="word"?s.order:s.matchOrder){
            const card=s.deck[id];
            const item=btn(column,side==="meaning"?quizMeaning(card.meaning):card.word,()=>{
              update(d=>{
                d.matchError=false;
                if(!d.matchPick||d.matchPick.side===side){
                  d.matchPick=d.matchPick?.id===id?null:{side,id};return;
                }
                const left=side==="word"?id:d.matchPick.id;
                const right=side==="meaning"?id:d.matchPick.id;
                if(quizMeaning(d.deck[left].meaning)===quizMeaning(d.deck[right].meaning)){
                  d.matched.push(left);
                  (d.matchedRight??=[]).push(right);
                  if(d.matched.length===d.deck.length)d.stage=5;
                }else d.matchError={word:left,meaning:right};
                d.matchPick=null;
              });
              const focus=root.querySelector(`[data-match-side="${side}"][data-match-id="${id}"]:not(:disabled)`)
                ||root.querySelector('[data-match-side="word"]:not(:disabled)');
              focus?.focus({preventScroll:true});
            });
            item.dataset.matchSide=side;
            item.dataset.matchId=String(id);
            item.disabled=(side==="word"?s.matched:(s.matchedRight||[])).includes(id);
            item.setAttr("aria-pressed",String(s.matchPick?.side===side&&s.matchPick.id===id));
            if(s.matchError?.[side]===id)item.addClass("is-mismatch");
          }
        }
        const feedback=content.createEl("p",{cls:"jv-match-feedback",attr:{role:"status"}});
        if(s.matchError){
          const word=s.deck[s.matchError.word]?.word;
          const meaning=quizMeaning(s.deck[s.matchError.meaning]?.meaning||"");
          feedback.textContent=word&&meaning?`“${word}” and “${meaning}” don’t match. Try again.`:"Try another pair.";
        }
        panel.tabIndex=-1;panel.focus({preventScroll:true});
        return;
      }
      const w=s.deck[s.order[s.index]];
      const meaning=quizMeaning(w.meaning);
      const translationOptions=[...new Set(w.options.map(quizMeaning).filter(Boolean))];
      const exercise=s.mode==="test"?(s.index%2===0&&translationOptions.length>1?1:3):s.stage;
      const bar=content.createDiv({cls:"jv-stage"});
      const dots=bar.createDiv({cls:"jv-dots",attr:{"aria-hidden":"true"}});
      for(let i=0;i<s.deck.length;i++){
        const key=s.deck[s.order[i]].key;
        const answer=s.answers.find(a=>a.key===key&&(s.mode||a.stage===s.stage));
        dots.createSpan({cls:answer?(!answer.ok||answer.hinted?"is-wrong":"is-done"):i<s.index?"is-done":i===s.index?"is-current":""});
      }
      bar.createEl("small",{text:"Word "+(s.index+1)+" of "+s.deck.length+(w.retention?" · Retention check":w.returning?" · Returning word":"")});
      const speak=()=>{
        stopSpeech();
        const russian=s.mode==="spelling"&&s.promptLanguage==="ru";
        const voice=require("child_process").execFile("/usr/bin/say",["-v",russian?"Milena":"Samantha","-r","150",russian?meaning:spokenEnglish(w.word)],err=>{
          if(activeVoice!==voice)return;
          activeVoice=null;
          if(err)new Notice("Could not play the word.");
        });
        activeVoice=voice;
      };
      const advance=d=>{
        stopSpeech();
        d.flipped=false;d.feedback=null;d.input="";d.hinted=false;d.hintOpen=false;d.index++;
        if(d.index===d.deck.length){
          d.index=0;
          d.stage=s.mode?(s.mode==="flashcards"&&d.stage===0?1:5):d.stage+1;
          if(!s.mode)d.order=shuffled(d.order);
        }
      };
      const next=()=>update(advance);
      const nextButton=(onNext=next)=>{
        const forward=btn(actions,s.feedback?"Continue":"Next",onNext,"mod-cta jv-next");
        panel.tabIndex=-1;
        lessonEnter(panel,()=>forward.click(),forward);
        forward.focus({preventScroll:true});
      };
      if(s.stage===0){
        panel.addClass("jv-card-mode");
        showStatus(bar,w);
        const layout=content.createDiv({cls:"jv-flash-layout"});
        const card=layout.createDiv({cls:"jv-flash-word"});
        card.createEl("p",{cls:"jv-word",text:w.word});
        const audio=card.createDiv({cls:"jv-controls jv-audio jd-links"});
        btn(audio,"Listen",speak);
        const examples=btn(audio,"YouGlish",()=>showExamples(!examplesOpen));
        const flip=btn(audio,"Show translation",()=>update(d=>{d.flipped=!d.flipped;},fresh=>{
          Object.assign(s,fresh);
          showTranslation();
        }),"jv-flip");
        const translation=card.createDiv({cls:"jv-flash-translation"});
        translation.createEl("strong",{cls:"jv-meaning",text:w.meaning});
        if(w.answers.length>1)translation.createEl("small",{text:w.answers.join(" / ")});
        function showTranslation(){
          translation.hidden=!s.flipped;
          flip.textContent=s.flipped?"Hide translation":"Show translation";
          flip.setAttr("aria-expanded",String(s.flipped));
        }
        let drawer;
        function showExamples(open){
          examplesOpen=open;
          examples.setAttr("aria-expanded",String(open));
          body.toggleClass("jv-examples-open",open);
          if(!open){
            examples.removeAttribute("aria-controls");
            if(!drawer)return;
            const closing=drawer;
            drawer=null;
            closing.inert=true;
            closing.getAnimations().forEach(animation=>animation.cancel());
            const motion=body.ownerDocument.defaultView.matchMedia("(prefers-reduced-motion: reduce)");
            if(motion.matches){closing.remove();return;}
            closing.animate([{transform:"translateX(0)",opacity:1},{transform:"translateX(100%)",opacity:0}],
              {duration:180,easing:"ease-in",fill:"forwards"}).finished.then(()=>closing.remove(),()=>closing.remove());
            return;
          }
          body.querySelector(".jv-video-examples[inert]")?.remove();
          const aside=drawer=body.createEl("aside",{cls:"jv-video-examples",attr:{"aria-label":"Video examples"}});
          aside.id="jv-video-"+crypto.randomUUID();
          examples.setAttr("aria-controls",aside.id);
          const heading=aside.createDiv({cls:"jv-video-heading"});
          heading.createEl("strong",{text:"Video examples"});
          const close=btn(heading,"×",()=>{showExamples(false);examples.focus();});
          close.setAttr("aria-label","Close video examples");
          videoExamples(aside,w.word,setIcon,videoPreferences);
        }
        showTranslation();
        showExamples(examplesOpen);
        if(w.sentence&&w.path){
          const example=card.createDiv({cls:"jv-example"});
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
        }
        if(s.index>0)btn(actions,"Back",()=>update(d=>{d.index--;d.flipped=false;}));
        if(!examplesOpen&&!s.flipped&&s.spokenIndex!==s.index){
          s.spokenIndex=s.index;save(s);speak();
        }
        nextButton(()=>s.flipped?next():flip.click());return;
      }
      if(s.stage===4){
        panel.addClass("jv-spelling");
        const center=content.createDiv({cls:"jv-spelling-audio"});
        const listen=btn(center,"",speak,"jv-listen");
        listen.title="Play word (Alt+R)";
        listen.setAttr("aria-label","Play word");
        setIcon?.(listen,"volume-2");
        if(!s.feedback&&s.spokenIndex!==s.index){
          s.spokenIndex=s.index;save(s);speak();
        }
      }
      else content.createEl("p",{cls:"jv-question",text:[null,w.word,w.cloze,meaning][exercise]});
      const expected=exercise===1?meaning:exercise===2?w.gap:w.word;
      const check=value=>update(d=>{
        if(d.feedback)return;
        const translating=exercise===3||(s.mode==="spelling"&&s.promptLanguage==="ru");
        const valid=translating?(comparisonSign.test(w.word)?wordVariants(w.key.replace(/\([^)]*\)/g,"")):w.answers):[expected];
        const ok=valid.some(t=>exercise===1?norm(value)===norm(t):matchesAnswer(value,t));
        d.answers.push({stage:exercise,key:w.key,ok,value,hinted:Boolean(d.hinted)});
        if(s.mode&&ok)advance(d);
        else d.feedback={ok,value};
      },fresh=>{
        paint();
        if((s.mode==="spelling"||(s.mode==="test"&&exercise===3))&&independent(fresh.answers.at(-1))){
          root.querySelector(".jv-prompt")?.addClass("jv-answer-correct");
        }
      });
      if(s.feedback){
        const {ok,value}=s.feedback;
        panel.dataset.verdict=ok?"correct":"incorrect";
        const feedback=(ok?content:actions).createDiv({cls:ok?"jv-feedback":"jv-feedback jv-feedback-panel",attr:{role:"status"}});
        const verdict=feedback.createEl("strong",{cls:"jv-verdict"});
        verdict.createSpan({text:ok?"✓":"×",attr:{"aria-hidden":"true"}});
        verdict.createSpan({text:ok?"Correct":"Mistake"});
        if(ok){
          feedback.createSpan({text:value});
        }else{
          for(const [label,answer,state] of [
            ["Your answer",value==="—"?"I don’t remember":value,"is-wrong"],
            ["Correct answer",expected,"is-correct"]
          ]){
            const response=feedback.createDiv({cls:"jv-response "+state});
            response.createEl("small",{text:label});
            response.createEl("strong",{text:answer});
          }
        }
        nextButton();
        return;
      }
      function addHint(parent,iconOnly=false){
        const label=s.hintOpen?"Hide hint":"Hint";
        const hint=btn(parent,iconOnly?"":label,()=>update(d=>{d.hinted=true;d.hintOpen=!d.hintOpen;}));
        if(iconOnly){
          setIcon?.(hint,"lightbulb");hint.title=label;hint.setAttr("aria-label",label);
        }
        hint.setAttr("aria-expanded",String(Boolean(s.hintOpen)));
      }
      const inlineEntry=s.stage===4||(s.mode==="test"&&exercise===3);
      if(s.mode){
        if(!inlineEntry)addHint(actions);
        if(s.hintOpen)content.createEl("p",{text:expected,cls:"jv-meaning"});
      }
      if(exercise===1){
        const options=content.createDiv({cls:"jv-options"});
        for(const option of translationOptions){
          const choice=btn(options,option,()=>check(option),"jv-choice");
          lessonEnter(choice,()=>choice.click());
        }
        panel.tabIndex=-1;
        panel.focus({preventScroll:true});
        return;
      }
      if(s.stage===2)content.createEl("small",{text:[...new Set(s.deck.map(x=>x.gap))].sort().join(" · "),cls:"jd-muted"});
      const row=inlineEntry?content.createDiv({cls:"jv-entry-row"}):content;
      if(inlineEntry&&s.mode)addHint(row,true);
      const form=row.createEl("form",{cls:"jv-answer"});
      const input=form.createEl("input",{attr:{type:"text",placeholder:"Answer in English","aria-label":"Answer",spellcheck:"false",autocomplete:"off",autocorrect:"off",autocapitalize:"off",maxlength:"240"}});
      input.value=s.input;
      input.oninput=()=>{const fresh=get();if(fresh?.id===s.id&&fresh.step===s.step){fresh.input=input.value;save(fresh);}};
      form.id="jv-answer-"+crypto.randomUUID();
      const skip=btn(inlineEntry?row:actions,inlineEntry?"":"I don’t remember",()=>check("—"));
      if(inlineEntry){
        skip.title="I don’t remember";skip.setAttr("aria-label",skip.title);setIcon?.(skip,"circle-help");
      }
      actions.createEl("button",{text:"Check",cls:"jd-button mod-cta jd-primary",attr:{type:"submit",form:form.id}});
      lessonEnter(input,()=>form.requestSubmit());
      input.focus({preventScroll:true});
      form.onsubmit=e=>{e.preventDefault();if(input.value.trim())check(input.value.trim());};
    };
    workspace.mount({topic:()=>practice?"practice":null,select:key=>{practice=key==="practice"&&Boolean(app[TEST_DRAFT]);return !key||practice;},hasDraft:()=>Boolean(get()),onLeave:stopSpeech});
  }
});
