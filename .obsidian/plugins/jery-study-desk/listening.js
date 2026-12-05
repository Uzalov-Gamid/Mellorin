const {lessonHeader,lessonIntro,lessonEnter,lessonWorkspace,lessonSplitter,lessonSteps,lessonPanel}=require("./lesson-layout.js");
const {practiceMenu,formatHeading}=require("./reading-materials.js");
const {practiceApp}=require("./english-practice.js");
const {invalidReadingInput}=require("./reading.js");
const {execFile} = require("child_process");
const path = require("path");
const {readRules,renderChat,clearChat,conversation,lessonVocabulary,mergeVocabulary}=require("./listening-chat.js");
const CONFIG = "JERY/dashboard/listening-lesson.json";
const TOPICS = "JERY/dashboard/listening-topics.json";
const DICTIONARY = "Learning/English/vocabulary/mywords-list.md";
const ERRORS = "Learning/English/errors.md";
const JOURNAL = "Learning/English/progress.md";
const DRAFT = "jery-listening-session-v1";
const STAGES = ["By ear", "Review", "With transcript", "Reading", "Retelling", "Corrections"];
const superscript = n => String(n).replace(/\d/g, d => "⁰¹²³⁴⁵⁶⁷⁸⁹"[d]);
const plainQuestion = text => text.trim().replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+$/u,"").trimEnd();
const normalize = s => s.toLowerCase().replace(/’/g, "'").trim().replace(/\s+/g, " ");
const cell = s => s.replace(/[|\r\n]+/g, " ").trim();

async function loadLesson(config, requestUrl) {
  if(config.questions?.length!==3)throw Error("Three questions are required for the recording.");
  return readRecording(config,requestUrl);
}
async function readRecording(config,requestUrl){
  const source = new URL(config.source);
  if (source.protocol !== "https:" || !["elllo.org","www.elllo.org"].includes(source.hostname)
      || !config.title) throw Error("Check the ELLLO lesson settings.");
  const response = await requestUrl({url:source.href});
  const doc = new DOMParser().parseFromString(response.text, "text/html");
  const frame = doc.querySelector('iframe[src^="https://w.soundcloud.com/player/"]');
  const player = frame && new URL(frame.getAttribute("src"));
  if (!player || !/^https:\/\/api\.soundcloud\.com\/tracks\/\d+$/.test(player.searchParams.get("url") || ""))
    throw Error("Could not find the full recording on the ELLLO page.");
  player.searchParams.set("auto_play", "false");
  player.searchParams.set("color", "#267868");
  const segmenter = new Intl.Segmenter("en", {granularity:"sentence"});
  const script = [];
  for (const p of doc.querySelectorAll("#view1 .transcript p")) {
    const speaker = p.querySelector("strong");
    if (!speaker) continue;
    const name = speaker.textContent.trim().replace(/:$/, "");
    speaker.remove();
    const speech = p.textContent.trim().replace(/^:\s*/, "").replace(/\s+/g, " ");
    if (speech) script.push({name, sentences:Array.from(segmenter.segment(speech), x=>x.segment.trim())});
  }
  if (!script.length) throw Error("Could not find a transcript on the ELLLO page.");
  const description=config.description||doc.querySelector(".lesson2blurb")?.textContent.trim();
  const terms=config.terms||Array.from(doc.querySelectorAll("#view3 p.items"),node=>node.textContent.trim()).filter(Boolean).slice(0,3);
  const speakers=[...new Set(script.map(line=>line.name))];
  return {...config,description,terms,speakers,player:player.href,script};
}

const CATALOG="https://www.elllo.org/levels/views/B1-views.html";
const lessonNumber=url=>Number(String(url).match(/\/(\d+)-[^/]+\.html?$/i)?.[1])||0;
async function prepareNextLesson(app,previous,requestUrl,review,rules){
  const completed=new Set([lessonNumber(previous.source)]);
  const titles=new Set([normalize(previous.title)]);
  for(const file of app.vault.getMarkdownFiles()){
    if(!/^Learning\/English\/listening\/\d{4}-/.test(file.path))continue;
    const meta=app.metadataCache.getFileCache(file)?.frontmatter||{};
    const number=lessonNumber(meta.lesson_source)||Number(file.basename.match(/elllo-(\d+)/i)?.[1]);
    if(number)completed.add(number);
    if(meta.topic)titles.add(normalize(String(meta.topic)));
  }
  const doc=new DOMParser().parseFromString((await requestUrl({url:CATALOG})).text,"text/html");
  const options=new Map();
  for(const a of doc.querySelectorAll("a[href]")){
    const title=a.textContent.trim(),url=new URL(a.getAttribute("href"),CATALOG);
    if(!title||url.hostname!=="www.elllo.org"&&url.hostname!=="elllo.org"||!/^\/english\/\d+\/\d+-/.test(url.pathname))continue;
    const number=lessonNumber(url.href);
    if(number&&!completed.has(number)&&!titles.has(normalize(title)))options.set(number,{title,source:url.href,number,level:"B1"});
  }
  const anchor=lessonNumber(previous.source);
  const shortlist=[...options.values()].sort((a,b)=>Math.abs(a.number-anchor)-Math.abs(b.number-anchor)).slice(0,24);
  if(!shortlist.length)throw Error("No new B1 lesson found in the ELLLO catalogue.");
  const pick=await review(app.vault,{kind:"topic",previous:previous.title,options:shortlist.map(o=>({number:o.number,title:o.title})),rules:await rules()});
  const order=[...new Set(pick.choices)].map(n=>shortlist.find(o=>o.number===n)).filter(Boolean);
  for(const {title,source,level} of order){
    let recording;try{recording=await readRecording({title,source,level},requestUrl);}catch{continue;}
    const quiz=await review(app.vault,{kind:"questions",title,script:recording.script,rules:await rules()});
    const questions=quiz.questions?.map(plainQuestion);
    if(questions?.length!==3||questions.some(q=>!q)||new Set(questions).size!==3)throw Error("JERY did not return three distinct questions.");
    const next={title,level,source,questions,description:recording.description,speakers:recording.speakers,terms:recording.terms};
    const file=app.vault.getAbstractFileByPath(CONFIG);
    const saved=await app.vault.process(file,text=>JSON.parse(text).source===previous.source?JSON.stringify(next,null,2)+"\n":text);
    return JSON.parse(saved);
  }
  throw Error("Could not verify the audio and transcript. Try choosing a lesson again.");
}

const speeds=[0.75,0.9,1,1.25,1.5,2];
async function setWidgetSpeed(frame, speed){
  if(!frame?.isConnected||!speeds.includes(speed))return false;
  // SoundCloud's message API has no rate setter. The desktop host owns this one
  // named lesson frame. Apply the native media setting there, including to
  // detached Audio instances that the widget creates when playback starts.
  const target=frame.ownerDocument.defaultView.require("@electron/remote").getCurrentWebContents().mainFrame.framesInSubtree
    .find(f=>f.url.startsWith("https://w.soundcloud.com/player/") && new URL(f.url).searchParams.get("jery_player")===frame.name);
  if(!target)return false;
  return target.executeJavaScript(`(()=>{
    const key=Symbol.for("jery.listening.rate");
    if(!window[key]){
      const state={rate:1,media:null}, nativePlay=HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play=function(...args){
        state.media=this;this.playbackRate=state.rate;this.preservesPitch=true;
        return nativePlay.apply(this,args);
      };
      window[key]=state;
    }
    const state=window[key];state.rate=${speed};
    if(state.media)state.media.playbackRate=state.rate;
    return true;
  })()`);
}
// SoundCloud supplies amplitude samples separately from the streamed recording.
function createWaveform(rail){
  const svg=rail.createSvg("svg",{cls:"jl-wave",attr:{"aria-hidden":"true",preserveAspectRatio:"none"}});
  const remaining=svg.createSvg("path");
  const played=svg.createSvg("path",{cls:"jl-wave-played"});
  let samples,maximum,request;
  function draw(){
    const width=Math.round(rail.clientWidth);
    if(!samples||width<1)return;
    const count=Math.min(samples.length,Math.max(1,Math.floor(width/4)));
    const paths=[];
    for(let i=0;i<count;i++){
      const start=Math.floor(i*samples.length/count),end=Math.floor((i+1)*samples.length/count);
      let energy=0;
      for(let j=start;j<end;j++)energy+=samples[j]*samples[j];
      const level=Math.sqrt(energy/(end-start))/maximum;
      const height=Math.max(1,Math.round(level*18)),tail=Math.round(height*.2);
      paths.push("M"+(i*4)+" "+(18-height)+"h2.6v"+(height+tail)+"h-2.6z");
    }
    const d=paths.join("");
    svg.setAttribute("viewBox","0 0 "+(count*4)+" 22");
    remaining.setAttribute("d",d);played.setAttribute("d",d);
    rail.classList.add("has-wave");
  }
  const resize=new ResizeObserver(draw);
  resize.observe(rail);
  function reset(){
    request?.abort();request=null;samples=null;rail.classList.remove("has-wave");
  }
  async function load(source){
    if(typeof source!=="string")return;
    const url=new URL(source);
    if(url.origin!=="https://wave.sndcdn.com"||!url.pathname.endsWith(".json"))return;
    reset();
    const active=request=new AbortController();
    const response=await fetch(url,{signal:active.signal,credentials:"omit"});
    if(!response.ok)return;
    const data=await response.json();
    if(active!==request||!Array.isArray(data.samples)||!data.samples.length||
       !data.samples.every(v=>Number.isFinite(v)&&v>=0))return;
    samples=data.samples;
    maximum=samples.reduce((max,v)=>Math.max(max,v),1);
    draw();
  }
  return {load,reset,disconnect(){reset();resize.disconnect();}};
}
function renderPlayer(parent, lesson, setIcon, app) {
  const origin="https://w.soundcloud.com";
  const box=parent.createDiv({cls:"jl-player"});
  const play=box.createEl("button",{cls:"jl-play",attr:{type:"button","aria-label":"Play"}});
  const info=box.createDiv({cls:"jl-track-info"});
  info.createEl("strong",{text:lesson.title});
  info.createEl("a",{text:"ELLLO · "+lesson.level,href:lesson.source,attr:{target:"_blank",rel:"noopener"}});
  const transport=box.createDiv({cls:"jl-transport"});
  function skip(seconds){
    const button=transport.createEl("button",{text:(seconds>0?"+":"−")+"10",cls:"jd-button",attr:{type:"button","aria-label":seconds>0?"Forward 10 seconds":"Back 10 seconds"}});
    button.onclick=()=>{if(duration){position=Math.min(duration,Math.max(0,position+seconds*1000));send("seekTo",position);update();}};
    return button;
  }
  const back=skip(-10),forward=skip(10);
  const rate=transport.createEl("select",{attr:{"aria-label":"Playback speed"}});
  for(const speed of speeds)rate.createEl("option",{text:speed+"×",value:String(speed)});
  const savedSpeed=Number(app.loadLocalStorage("jery-listening-speed"));
  rate.value=String(speeds.includes(savedSpeed)?savedSpeed:1);
  rate.disabled=true;
  rate.onchange=async()=>{
    const requested=Number(rate.value);
    try{if(!await setWidgetSpeed(frame,requested))throw Error();
      app.saveLocalStorage("jery-listening-speed",requested);
    }catch{rate.value="1";rate.disabled=true;hint.textContent="Only normal speed is available for this recording.";}
  };
  const time=box.createEl("span",{cls:"jl-time"});
  const rail=box.createDiv({cls:"jl-rail"});
  const waveform=createWaveform(rail);
  const seek=rail.createEl("input",{cls:"jl-seek",attr:{type:"range",min:"0",max:"1",step:"0.1","aria-label":"Playback position"}});
  const hint=box.createDiv({cls:"jl-audio-status",attr:{role:"status"}});
  let frame, ready=false, playing=false, pendingPlay=false, duration=0, position=0, dragging=false, timer;
  const win=box.ownerDocument.defaultView;
  const format=ms=>{const sec=Math.floor(ms/1000);return Math.floor(sec/60)+":"+String(sec%60).padStart(2,"0");};
  const send=(method,value)=>frame?.contentWindow?.postMessage(JSON.stringify({method,value}),origin);
  function update(){
    const icon=playing?"pause":"play";
    if(play.dataset.icon!==icon){setIcon(play,icon);play.dataset.icon=icon;}
    play.setAttribute("aria-label",playing?"Pause":"Play");
    time.textContent=format(position)+" / "+(duration?format(duration):"–:––");
    back.disabled=forward.disabled=seek.disabled=!duration;
    seek.max=String(duration/1000 || 1);
    seek.value=String(position/1000);
    seek.setAttribute("aria-valuetext",format(position));
    rail.style.setProperty("--jl-percent",(duration?100*position/duration:0)+"%");
  }
  function reset(){
    clearTimeout(timer);
    waveform.reset();frame?.remove();frame=null;
    playing=false;ready=false;pendingPlay=false;rate.disabled=true;duration=0;position=0;update();
  }
  function failed(){
    reset();hint.textContent="The recording did not load. Try again or open ELLLO.";
  }
  async function receive(event){
    if(event.origin!==origin || !frame || event.source!==frame.contentWindow)return;
    let message;try{message=JSON.parse(event.data);}catch{return;}
    const value=message.value;
    switch(message.method){
    case "ready":
      if(ready)return;
      clearTimeout(timer);hint.textContent="";
      for(const name of ["play","pause","finish","playProgress","seek","error"])send("addEventListener",name);
      send("getDuration");send("getCurrentSound");
      {
        const active=frame;
        const available=await setWidgetSpeed(active,Number(rate.value)).catch(()=>false);
        if(frame!==active)return;
        ready=true;rate.disabled=!available;if(!available)rate.value="1";
        if(pendingPlay)send("play");
      }
      break;
    case "getCurrentSound":
      // Seeking remains available on the plain timeline if peaks cannot be loaded.
      void waveform.load(value?.waveform_url).catch(()=>{});return;
    case "getDuration": if(Number.isFinite(value)&&value>0)duration=value;break;
    case "play": playing=true;pendingPlay=false;hint.textContent="";break;
    case "pause": playing=false;pendingPlay=false;break;
    case "finish": playing=false;position=0;break;
    case "playProgress": case "seek":
      if(!dragging && Number.isFinite(value?.currentPosition))position=value.currentPosition;
      break;
    case "error": failed();return;
    default:return;
    }
    update();
  }
  function connect(){
    const url=new URL(lesson.player);
    if(url.origin!==origin){failed();return;}
    frame=box.createEl("iframe",{attr:{tabindex:"-1","aria-hidden":"true",allow:"autoplay",title:"SoundCloud"}});
    frame.name="jery-listening-"+crypto.randomUUID();
    url.searchParams.set("jery_player",frame.name);
    frame.src=url.href;
    timer=win.setTimeout(failed,20000);
  }
  play.onclick=()=>{
    if(!frame){pendingPlay=true;hint.textContent="Loading audio…";connect();return;}
    if(!ready){pendingPlay=!pendingPlay;hint.textContent=pendingPlay?"Loading audio…":"";return;}
    send(playing?"pause":"play");
  };
  seek.oninput=()=>{dragging=true;position=Number(seek.value)*1000;update();};
  seek.onchange=()=>{position=Number(seek.value)*1000;send("seekTo",position);dragging=false;update();};
  seek.onpointercancel=()=>{dragging=false;};
  win.addEventListener("message",receive);
  const observer=new MutationObserver(()=>{
    if(box.isConnected)return;
    observer.disconnect();waveform.disconnect();clearTimeout(timer);win.removeEventListener("message",receive);
  });
  observer.observe(box.ownerDocument,{childList:true,subtree:true});
  update();
  connect();
}

function checkWithJery(vault, payload) {
  return new Promise((resolve, reject) => {
    const script = path.join(vault.adapter.getBasePath(), "JERY/dashboard/listening_review.py");
    const child = execFile("/opt/homebrew/bin/python3", ["-B", script],
      {timeout:155000, env:{...process.env, PATH:"/opt/homebrew/bin:/usr/local/bin:"+process.env.PATH}},
      (error, stdout) => {
        try {
          if (error) throw error;
          const result = JSON.parse(stdout);
          if(payload.kind==="readMaterial"){resolve(result);return;}
          if(payload.kind==="topic"||payload.kind==="questions"){
            const entries=payload.kind==="topic"?result.choices:result.questions;
            if(!Array.isArray(entries)||!entries.length)throw Error("invalid lesson plan");
            resolve(result);return;
          }
          if(payload.kind==="words" && (!Array.isArray(result.words)||result.words.some(x=>!x.word?.trim()||!x.meaning?.trim())
            || (payload.passages?.length&&!result.words.length)))throw Error("empty glossary");
          if (!result.feedback?.trim() || (payload.kind === "retelling" && !result.revision?.trim()))
            throw Error("empty review");
          if (payload.kind === "words" && !payload.selected.every(w =>
            result.words.some(x=>normalize(x.word)===normalize(w) && x.meaning?.trim()))) throw Error("missing translation");
          if(payload.kind==="words"){
            const seen=new Set();
            result.words=result.words.filter(entry=>{
              const word=normalize(entry.word);
              if(seen.has(word))return false;
              seen.add(word);return true;
            });
          }
          resolve(result);
        } catch {reject(Error("JERY did not finish checking. Your answers are saved. Try again."));}
      });
    child.stdin.on("error", ()=>{});
    child.stdin.end(JSON.stringify(payload));
  });
}

function addWords(raw, words, source, date) {
  const rows = raw.trimEnd().split("\n");
  for (const {word,meaning} of words) {
    const key = normalize(word);
    const index = rows.findIndex(line => {
      const parts = line.split("|");
      return parts.length===7 && parts[1].split(/\s+\/\s+/).some(alias=>
        [alias,alias.replace(/\s*\([^)]*\)/g,"")].some(s=>normalize(s)===key));
    });
    if (index<0) rows.push("| "+[cell(word),cell(meaning),source,date,"learning"].join(" | ")+" |");
    else {
      const parts = rows[index].split("|");
      if (!parts[3].includes(source)) parts[3]=parts[3].trimEnd()+"; "+source+" ";
      if (parts[5].trim()==="known") parts[5]=" focus ";
      rows[index]=parts.join("|");
    }
  }
  return rows.join("\n")+"\n";
}

async function saveResult(vault, s, vocabulary = []) {
  const l = s.lesson, basename = s.date+"-"+l.title.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/-$/,"")+"-"+s.id.slice(0,8);
  const file = "Learning/English/listening/"+basename+".md";
  const words = mergeVocabulary(s.checked?.words, s.gloss?.words, s.review?.words, vocabulary);
  let n=0;
  const script=l.script.map(p=>"**"+p.name+"** "+p.sentences.map(t=>t+superscript(++n)).join(" ")).join("\n\n");
  const metadata = ["---","subject: english","skill: listening","created: "+s.date,
    "topic: "+JSON.stringify(l.title),"lesson_source: "+JSON.stringify(l.source),"tags: [english, listening]","study_key: en-listening",
    "recorded: "+JSON.stringify(s.date),"---"].join("\n");
  const body = [metadata, "# "+l.title, "[ELLLO · "+l.level+"]("+l.source+")","## Вопросы и ответы",
    ...l.questions.map((q,i)=>plainQuestion(q)+"\n\n"+s.answers[i]), "## Разбор",s.checked.feedback,
    "## Script",script,...(s.scriptAnswers?["## Ответы после чтения",...s.scriptAnswers.map((a,i)=>"№"+(i+1)+" · "+a),s.gloss?.feedback||""]:[]),...(s.passages?.length?["Отмечены предложения "+s.passages.join(", ")+"."]:[]),"## Слова",...words.map(w=>"- "+w.word+" — "+w.meaning),
    "## Пересказ",s.retelling,"## Правки",s.review.feedback,s.review.revision,"## Исправленный пересказ",s.rewrite,...(s.finalFeedback?["## Итог JERY",s.finalFeedback]:[])].join("\n\n");
  if (!vault.getAbstractFileByPath(file)) await vault.create(file, body+"\n");
  const source = "[["+file.slice(0,-3)+"]]";
  const date = s.date.split("-").reverse().join(".");
  if(s.repeatedErrors?.length)await vault.process(vault.getAbstractFileByPath(ERRORS),raw=>{
    if(raw.includes(source))return raw;
    const heading="## Повторы из Listening";
    const entries=s.repeatedErrors.map(e=>"- «"+cell(e.quote)+"» · ранее в журнале: "+e.example).join("\n");
    return raw.trimEnd()+"\n\n"+(raw.includes(heading)?"":heading+"\n\n")+date+" · "+source+"\n"+entries+"\n";
  });
  if (words.length) await vault.process(vault.getAbstractFileByPath(DICTIONARY),raw=>addWords(raw,words,source,date));
  await vault.process(vault.getAbstractFileByPath(JOURNAL),raw=>{
    if (raw.includes(source)) return raw;
    const monday = new Date(s.date+"T12:00:00Z");
    monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
    const week=monday.toISOString().slice(0,10).split("-").reverse().join(".");
    const lines=raw.split("\n"), section=lines.indexOf("## Недельный журнал");
    let end=lines.findIndex((l,i)=>i>section && l.startsWith("|"));
    if (section<0 || end<0) throw Error("The weekly table is missing from the learning log.");
    for (;end<lines.length && lines[end].startsWith("|");end++) {
      if (lines[end].startsWith("| "+week+" |")) {
        const parts=lines[end].split("|");
        parts[4]=" "+[parts[4].trim(),source].filter(Boolean).join(" · ")+" ";
        lines[end]=parts.join("|");return lines.join("\n");
      }
    }
    lines.splice(end,0,"| "+week+" | | | "+source+" | | | | |");return lines.join("\n");
  });
}

module.exports = ({btn, day, Notice, requestUrl, setIcon, review=checkWithJery}) => {
  async function mount(el, realApp, links) {
    const sandbox=practiceApp(realApp);
    let app=realApp;
    const token=Symbol("listening mount");
    el.jdListeningMount=token;
    const mounted=()=>el.jdListeningMount===token;
    el.addClass("jl-trainer","jv-trainer");
    const legacy=app.loadLocalStorage(DRAFT);
    const [initial,library]=await Promise.all([
      app.vault.adapter.read(CONFIG).then(JSON.parse).catch(err=>{if(legacy)return legacy.lesson;throw err;}),
      app.vault.adapter.read(TOPICS).then(JSON.parse)
    ]);
    if(!mounted())return;
    let config=initial,busy=false,bound;
    const date=day(Date.now()), tasks=links.tasks(date);
    bound=tasks.length===1 ? tasks[0] : null;
    const id=topic=>String(lessonNumber(topic.source)||topic.source);
    const indexKey=DRAFT+"-topics";
    const index=()=>app.loadLocalStorage(indexKey)||{};
    const topics=new Map();
    function addTopic(topic){
      topics.set(id(topic),{...topics.get(id(topic)),...topic});
    }
    addTopic(initial);
    for(const item of library)addTopic(item);
    for(const item of Object.values(index()))addTopic(item);
    if(legacy)addTopic(legacy.lesson);
    addTopic(initial);
    let selected=topics.get(id(legacy?.lesson||initial));
    const slotFor=(topic,storage=app)=>{
      const old=storage.loadLocalStorage(DRAFT);
      return old&&id(old.lesson)===id(topic)?DRAFT:DRAFT+"-"+id(topic);
    };
    let slot=slotFor(selected);
    const current=()=>app.loadLocalStorage(slot);
    let s=current();
    const store=()=>{
      app.saveLocalStorage(slot,s);
      if(app===sandbox||slot===DRAFT)return;
      const catalog=index(), key=id(selected);
      if(s&&!catalog[key]){
        const {title,level,source,description,questions,speakers,terms,teaser}=s.lesson;
        catalog[key]={title,level,source,description,questions,speakers,terms,teaser};
        app.saveLocalStorage(indexKey,catalog);
      }else if(!s&&catalog[key]){
        delete catalog[key];app.saveLocalStorage(indexKey,catalog);
      }
    };
    const clearConversation=()=>{
      if(!s.chatKey){clearChat(app,s.id);return;}
      if(app.loadLocalStorage(s.chatKey)?.id===s.id)app.saveLocalStorage(s.chatKey,null);
    };
    const valid=()=>{const saved=current();return saved?.id===s?.id && saved?.version===s?.version;};
    const persist=()=>{if (!valid()) throw Error("This lesson changed in another window. Reopen this tab.");s.version++;store();};
    const workspace=lessonWorkspace(el,draw);
    let editing=null;
    function screen(){
      const card=el.querySelector(".jl-body");
      return {surface:"Listening",level:s.lesson.level,source:s.lesson.source,
        exercise:card?.querySelector(".jl-instruction")?.textContent,
        playing:el.querySelector(".jl-play")?.dataset.icon==="pause",
        visibleCorrection:s.stage===5?s.review?.revision:undefined,visibleQuestionNumbers:[0,1,3,4].includes(s.stage)?s.lesson.questions.map((_,i)=>i+1):[],
        scriptVisible:s.stage===2||Boolean(card?.querySelector(".jl-transcript[open]")),controls:card?[...card.querySelectorAll("button.jd-primary")].map(b=>b.textContent):[],
        editedField:editing,scriptAnswers:s.scriptAnswers||[],activity:s.activity||[],audio:el.querySelector(".jl-time")?.textContent,speed:el.querySelector(".jl-transport select")?.value};
    }
    const go=stage=>{const changed=stage!==s.stage;
      const focusExercise=el.querySelector(".jl-body")?.contains(el.ownerDocument.activeElement)||el.ownerDocument.activeElement===el.ownerDocument.body;
      s.stage=stage;s.activity=[...(s.activity||[]),"Stage · "+STAGES[stage]].slice(-40);persist();draw();
      if(focusExercise){
        const next=s.scriptChecked&&stage===3?el.querySelector(".jl-body .jd-primary"):el.querySelector(".jl-field textarea,.jl-body .jd-primary");
        next?.focus({preventScroll:true});
      }
      if(changed && el.getBoundingClientRect().top<0)el.querySelector(".lesson-heading")?.scrollIntoView({block:"start"});
      el.ownerDocument.defaultView.dispatchEvent(new CustomEvent("jery-listening-stage",{detail:s.id}));};
    const refreshStage=e=>{
      const saved=current();
      if(s?.id===e.detail&&saved?.id===s.id&&saved.version>s.version){s=saved;busy=false;draw();}
    };
    const win=el.ownerDocument.defaultView;
    win.addEventListener("jery-listening-stage",refreshStage);
    const observer=new MutationObserver(()=>{if(!el.isConnected){observer.disconnect();win.removeEventListener("jery-listening-stage",refreshStage);}});
    observer.observe(el.ownerDocument,{subtree:true,childList:true});
    const edit=(parent,label,value,onEdit,fieldName=label,number)=>{
      const wrap=parent.createEl("label",{cls:"jl-field"});
      wrap.createSpan({cls:"jl-field-label",text:number?plainQuestion(label):label});
      const field=wrap.createEl("textarea",{attr:{rows:number?"1":"3",lang:"en",
        placeholder:number?"Your answer…":"Your retelling…"}});
      field.value=value||"";
      const focus=()=>{editing={label:fieldName,number,value:field.value};updateChatContext?.();};
      field.onfocus=focus;
      field.oninput=()=>{onEdit(field.value);persist();focus();};
      lessonEnter(field,()=>{
        if(busy)return;
        const fields=[...parent.querySelectorAll(".jl-field textarea")],next=fields[fields.indexOf(field)+1];
        const missing=fields.find(f=>!f.value.trim());
        if(next)next.focus();
        else if(missing)missing.focus();
        else {
          const row=parent.closest(".jl-body").querySelector(".lesson-stage-actions");
          if(row.classList.contains("jl-finish-actions"))row.querySelector("button")?.focus();
          else row.querySelector("button.jd-primary")?.click();
        }
      });
    };
    const start=async(practiceOnly=false)=>{
      if(busy)return;
      const stillSelected=links.beginEntry?.();
      const topic=selected,connected=el.isConnected;
      const currentCard=()=>mounted()&&(!connected||el.isConnected);
      const canEnter=()=>currentCard()&&selected===topic&&!workspace.hasPendingRestore()&&
        stillSelected?.()!==false&&links.canEnter?.()!==false;
      if(!canEnter())return;
      app=practiceOnly?sandbox:realApp;
      slot=slotFor(topic);
      s=current();
      if(s){restoreChat();workspace.enter();return;}
      busy=true;draw();
      let ready=false;
      try {
        const lesson=await loadLesson(topic,requestUrl);
        if(!canEnter())return;
        s=current();
        if(!s){
          s={id:crypto.randomUUID(),practiceOnly,chatKey:"jery-listening-chat-"+id(lesson),version:0,date,lesson,stage:0,task:!practiceOnly&&bound? {id:bound.id,pid:bound.pid,start:bound.start,title:bound.title}:null,
            answers:["","",""],selected:[],retelling:"",rewrite:""};store();
        }
        ready=true;
      } catch(error){
        if(canEnter())throw error;
      } finally {
        busy=false;
        if(currentCard()){
          if(ready&&canEnter())workspace.enter();
          else {app=realApp;slot=slotFor(selected);s=current();draw();}
        }
      }
    };
    const run=async(kind,next)=>{
      if(busy)return;
      const card=el.querySelector(".jl-body"), action=card.querySelector("button.jd-primary");
      const fields=card.querySelectorAll("textarea,.jl-word,.jl-number");
      busy=true;el.querySelectorAll(".lesson-footer button").forEach(b=>b.disabled=true);editing=null;updateChatContext?.();action.disabled=true;action.setText("JERY is checking…");
      for(const f of fields)if(f.tagName==="TEXTAREA")f.readOnly=true;
      const version=s.version,startedId=s.id,thread=conversation(app,s,el.ownerDocument.defaultView);
      try {
        const data={kind,title:s.lesson.title,stage:STAGES[s.stage],questions:s.lesson.questions,script:s.lesson.script,
          answers:[...s.answers],selected:[...s.selected],retelling:s.retelling,...screen()};
        const sentences=s.lesson.script.flatMap(turn=>turn.sentences);
        data.passages=(s.passages||[]).map(n=>({number:n,text:sentences[n-1]}));
        const numbered=list=>list.map((a,i)=>"№"+(i+1)+" · "+a).join("\n");
        const content=kind==="answers"?numbered(s.answers):
          kind==="words"?["From the transcript",numbered(s.scriptAnswers||[]),...data.selected,...data.passages.map(x=>"№"+x.number+" · "+x.text)].join("\n"):s.retelling;
        const turn=s.id+"-"+kind+"-"+version;
        const result=await thread.exchange(kind,content,turn,async history=>review(app.vault,{...data,history,rules:await rules()}),
          r=>[r.feedback,kind==="retelling"?r.revision:""].filter(Boolean).join("\n\n"));
        if(!s||!valid() || version!==s.version)return;
        s[{answers:"checked",words:"gloss",retelling:"review"}[kind]]=result;
        if(kind==="words")s.scriptChecked=true;
        busy=false;go(next);
      } finally {if(busy&&s?.id===startedId){busy=false;draw();}}
    };
    function scriptWithWords(parent){
      parent.createDiv({cls:"jl-script-hint",text:"Click a word, select a phrase or click a sentence number."});
      const box=parent.createDiv({cls:"jl-script"});
      const marks=new Map(), words=[];
      let index=0;
      function refresh(){
        const marked=new Set(s.passages||[]), selected=new Set(s.selected);
        for(const [n,{span,number}] of marks){
          span.classList.toggle("jl-marked",marked.has(n));number.setAttribute("aria-pressed",String(marked.has(n)));
        }
        const tokens=words.map(el=>normalize(el.textContent));
        for(const [i,el] of words.entries()){
          el.setAttribute("aria-pressed",String(selected.has(tokens[i])));
          el.classList.remove("jl-in-phrase");
        }
        for(const phrase of selected){
          const parts=phrase.match(/[\p{L}]+(?:[’'-][\p{L}]+)*/gu)||[];
          if(parts.length<2)continue;
          for(let i=0;i<=tokens.length-parts.length;i++){
            if(parts.every((p,j)=>normalize(p)===tokens[i+j]))
              for(let j=0;j<parts.length;j++)words[i+j].classList.add("jl-in-phrase");
          }
        }
      }
      function changed(){
        s.activity=[...(s.activity||[]),"Marked · "+[...s.selected,...(s.passages||[]).map(n=>"№"+n)].join(", ")].slice(-40);
        delete s.gloss;s.scriptChecked=false;persist();refresh();afterWords?.();updateChatContext?.();
      }
      function toggleWord(w){
        if(busy)return;
        const i=s.selected.indexOf(w);if(i<0)s.selected.push(w);else s.selected.splice(i,1);
        changed();
      }
      for(const turn of s.lesson.script){
        const line=box.createDiv({cls:"jl-turn"});
        line.createDiv({cls:"jl-speaker",text:turn.name});
        const speech=line.createEl("p");
        for(const sentence of turn.sentences){
          const n=++index, span=speech.createSpan({cls:"jl-sentence"});
          for(const token of sentence.split(/([\p{L}]+(?:[’'-][\p{L}]+)*)/u)){
            if(!/^\p{L}/u.test(token)){span.append(token);continue;}
            words.push(span.createSpan({cls:"jl-word",text:token,attr:{role:"button",tabindex:"0"}}));
          }
          const number=span.createEl("sup").createEl("button",{text:String(n),cls:"jl-number",attr:{type:"button","aria-label":"Mark sentence "+n}});
          marks.set(n,{span,number});
          number.onclick=()=>{
            if(dragged||busy)return;
            s.passages??=[];const i=s.passages.indexOf(n);if(i<0)s.passages.push(n);else s.passages.splice(i,1);changed();
          };
          speech.append(" ");
        }
      }
      let dragged=false;
      box.onpointerdown=()=>{dragged=false;};
      box.onpointerup=()=>{
        const sel=box.ownerDocument.getSelection();
        if(!sel || sel.isCollapsed || !box.contains(sel.anchorNode) || !box.contains(sel.focusNode))return;
        const copy=sel.getRangeAt(0).cloneContents();
        for(const skip of copy.querySelectorAll("sup,.jl-speaker"))skip.remove();
        const value=normalize(copy.textContent);
        if(value){dragged=true;toggleWord(value);sel.removeAllRanges();}
      };
      box.onclick=e=>{const word=e.target.closest(".jl-word");if(word&&!dragged)toggleWord(normalize(word.textContent));};
      box.onkeydown=e=>{
        if(e.target.matches(".jl-word")&&["Enter"," "].includes(e.key)){e.preventDefault();toggleWord(normalize(e.target.textContent));}
      };
      refresh();
    }
    let afterWords,updateChatContext,rulePromise;
    const rules=()=>rulePromise??=readRules(app.vault).catch(err=>{rulePromise=null;throw err;});
    async function finish(closeTask) {
      if(!valid())return;
      if(invalidReadingInput(s.rewrite))throw Error("Enter your revised retelling.");
      if(busy)return;
      busy=true;
      const buttons=el.querySelectorAll(".lesson-footer button,.jl-body .jd-button");
      buttons.forEach(button=>button.disabled=true);
      const field=el.querySelector(".jl-field textarea");if(field)field.readOnly=true;
      try {
        if(!s.resultSaved) {
          if(!s.finalFeedback){
            const thread=conversation(app,s,el.ownerDocument.defaultView);
            const register=await app.vault.adapter.read(ERRORS);
            const examples=[...register.matchAll(/^\| Ошибка \|[^\n]*\n\|[-| ]+\|\n((?:\|[^\n]+(?:\n|$))+)/gm)]
              .flatMap(match=>match[1].trimEnd().split("\n").map(line=>line.split("|")[1].trim()));
            const attempts=[...s.answers,...(s.scriptAnswers||[]),s.retelling,s.rewrite];
            const result=await thread.exchange("rewrite",s.rewrite,s.id+"-final-"+s.version,
              async history=>review(app.vault,{kind:"rewrite",title:s.lesson.title,stage:"Revised retelling",
                ...screen(),script:s.lesson.script,answers:s.answers,selected:s.selected,passages:s.passages,
                retelling:s.retelling,revision:s.review.revision,rewrite:s.rewrite,history,attempts,knownErrors:examples,rules:await rules()}),r=>r.feedback);
            if(!valid())throw Error("The draft changed in another window.");
            const seen=new Set();
            s.repeatedErrors=(result.recurrences||[]).filter(({index,quote})=>{
              if(!Number.isInteger(index)||!examples[index]||!quote?.trim()||seen.has(index)||
                 !attempts.some(answer=>answer?.includes(quote)))return false;
              seen.add(index);return true;
            }).map(({index,quote})=>({example:examples[index],quote}));
            s.finalFeedback=result.feedback;persist();
          }
          if(s.practiceOnly){
            clearConversation();s=null;store();returnToMaterials();new Notice("Practice finished.");return;
          }
          await saveResult(app.vault,s,await lessonVocabulary(app,s));
          s.resultSaved=true;persist();
        }
        if(closeTask && s.task)await links.finish(s.task,s.id);
        app.saveLocalStorage("jery-last-listening-review",{date:s.date,title:s.lesson.title,source:s.lesson.source,feedback:s.finalFeedback});clearConversation();s=null;store();new Notice("Listening lesson saved.");
      } finally {busy=false;draw();}
    }
    function returnToMaterials(){app=realApp;slot=slotFor(selected);s=current();workspace.leave();}
    function checkFields(values){
      const field=values.findIndex(invalidReadingInput);
      if(field===-1)return;
      el.querySelectorAll(".jl-body textarea")[field]?.focus();
      throw Error("Enter your answer in field "+(field+1)+". You can write “I don’t remember”.");
    }
    function draw() {
      editing=null;afterWords=null;updateChatContext=null;el.empty();
      const active=workspace.active(s);
      el.toggleClass("jl-session",active);
      if(!active){
        const browser=el.createDiv({cls:"jl-material-browser"});
        const catalog=browser.createEl("section",{cls:"jl-topic-catalog"});
        formatHeading(catalog,"LISTENING",setIcon);
        const choices=catalog.createDiv({cls:"jl-topic-grid",attr:{role:"group","aria-label":"Listening topics"}});
        for(const topic of topics.values()){
          const option=btn(choices,"",()=>{
            selected=topic;slot=slotFor(topic);s=current();draw();workspace.topicChanged();
            el.querySelector(".lesson-intro")?.classList.add("jd-panel-enter");
            const chosen=el.querySelector('.jl-topic[aria-pressed="true"]');
            chosen?.focus({preventScroll:true});
          },"jl-topic");
          option.setAttr("aria-pressed",String(id(topic)===id(selected)));
          option.createEl("strong",{text:topic.title});
          if(topic.teaser)option.createSpan({cls:"jl-topic-teaser",text:topic.teaser});
          const speakers=(topic.speakers||[]).join(" & ");
          option.createEl("small",{text:[topic.level,speakers,app.loadLocalStorage(slotFor(topic))?"In progress":""].filter(Boolean).join(" · ")});
          const arrow=option.createSpan({cls:"jl-topic-arrow",attr:{"aria-hidden":"true"}});
          setIcon(arrow,"chevron-right");
          option.disabled=busy;
        }
        const topic=s?.lesson||selected;
        const controls=lessonIntro(browser,topic.title,topic.description||selected.description||"");
        const heading=el.querySelector(".lesson-intro .lesson-heading");
        heading.parentElement.addClass("jl-topic-brief");
        const facts=heading.createDiv({cls:"jl-topic-facts"});
        facts.createSpan({text:"ELLLO · "+topic.level});
        facts.createSpan({text:topic.questions.length+" listening questions"});
        if(s)facts.createSpan({text:"Last stage: "+STAGES[s.stage]});
        const terms=selected.terms||[];
        if(terms.length){
          const phrases=heading.createDiv({cls:"jl-topic-terms"});
          phrases.createEl("small",{text:"Phrases from the recording"});
          terms.forEach(term=>phrases.createSpan({text:term}));
        }
        if(!s&&tasks.length>1){const picker=controls.createEl("select",{attr:{"aria-label":"Lesson task"}});picker.createEl("option",{text:"No task",value:""});
          for(const t of tasks)picker.createEl("option",{text:t.title,value:t.id});
          picker.value=bound?.id||"";picker.onchange=()=>{bound=tasks.find(t=>t.id===picker.value);};}
        const last=app.loadLocalStorage("jery-last-listening-review");
        if(last&&(last.source?lessonNumber(last.source)===lessonNumber(config.source):last.title===config.title)){
          btn(controls,"Prepare next topic",async()=>{
            if(busy)return;
            busy=true;draw();
            try{
              config=await prepareNextLesson(app,config,requestUrl,review,rules);
              addTopic(config);selected=topics.get(id(config));slot=slotFor(selected);s=current();workspace.topicChanged();
            }finally{busy=false;draw();}
          }).disabled=busy;
        }
        const testDraft=sandbox.loadLocalStorage(slotFor(selected,sandbox));
        practiceMenu(controls,testDraft,()=>start(true),setIcon,btn).disabled=busy;
        btn(controls,busy?"Loading…":s?"Continue lesson":"Start lesson",()=>start(false),"mod-cta lesson-start").disabled=busy;
        if(last?.feedback&&(last.source?lessonNumber(last.source)===lessonNumber(topic.source):last.title===topic.title)){const result=el.createEl("details");result.createEl("summary",{text:"JERY’s summary · "+last.title+" · "+last.date});result.createEl("p",{text:last.feedback});}
        return;
      }
      const header=lessonHeader(el,"Listening");
      if(s.practiceOnly)header.createEl("small",{cls:"jd-muted",text:"Practice · no record"});
      lessonSteps(header,STAGES,s.stage);
      void rules().catch(()=>{});
      const layout=el.createDiv({cls:"jl-workspace"});
      const {panel:exercise,content:card,actions}=lessonPanel(layout);
      lessonSplitter(layout,app);
      const panel=layout.createEl("aside",{cls:"jl-chat"});
      workspace.footer({setIcon,disabled:busy,leave:returnToMaterials,discard:s.resultSaved?null:()=>{
        if(busy)return;
        if(valid()){const test=s.practiceOnly;clearConversation();s=null;store();if(test)return returnToMaterials();}
        else s=current();
        draw();
      }});
      if(![0,2].includes(s.stage))card.createDiv({cls:"jd-muted",text:s.lesson.level+" · "+s.lesson.title});
      if(busy&&s.stage===5){card.createEl("p",{text:"Saving…"});return;}
      const action=(label,handler)=>btn(actions,label,handler,"mod-cta jd-primary");
      const questions=()=>s.lesson.questions.forEach(q=>card.createDiv({cls:"jl-question",text:plainQuestion(q)}));
      switch(s.stage){
      case 0:
        renderPlayer(card,s.lesson,setIcon,app);
        card.createEl("p",{cls:"jl-instruction",text:"Listen once and answer from memory. For dictation, switch to English."});
        s.lesson.questions.forEach((q,i)=>edit(card,q,s.answers[i],v=>s.answers[i]=v,"Answer "+(i+1),i+1));
        action("Check with JERY",()=>{checkFields(s.answers);return run("answers",1);});break;
      case 1:
        for(const [i,q] of s.lesson.questions.entries()){
          const row=card.createDiv({cls:"jl-answer"});row.createEl("strong",{text:plainQuestion(q)});row.createEl("p",{text:s.answers[i]});
        }
        action("Listen with transcript",()=>go(2));break;
      case 2:
        renderPlayer(card,s.lesson,setIcon,app);scriptWithWords(card);action("Continue to reading",()=>go(3));break;
      case 3:{
        const transcript=card.createEl("details",{cls:"jl-transcript"});
        transcript.createEl("summary",{text:"Listening transcript"});
        scriptWithWords(transcript);
        transcript.ontoggle=()=>updateChatContext?.();
        s.scriptAnswers??=[...s.answers];
        s.lesson.questions.forEach((q,i)=>edit(card,q,s.scriptAnswers[i],v=>{
          s.scriptAnswers[i]=v;s.scriptChecked=false;afterWords?.();
        },"Transcript · "+(i+1),i+1));
        if(s.scriptChecked && s.gloss?.words.length){
          const glossary=card.createEl("details",{cls:"jl-checked-words"});
          glossary.open=true;
          const summary=glossary.createEl("summary",{text:"Words and expressions"});
          summary.createSpan({cls:"jl-word-count",text:String(s.gloss.words.length)});
          const list=glossary.createEl("dl");
          for(const {word,meaning} of s.gloss.words){
            const entry=list.createDiv();
            entry.createEl("dt",{text:word,attr:{lang:"en"}});
            entry.createEl("dd",{text:meaning});
          }
        }
        const next=action("",()=>{
          if(s.scriptChecked)return go(4);
          checkFields(s.scriptAnswers);
          return run("words",3);
        });
        afterWords=()=>{
          const glossary=card.querySelector(".jl-checked-words");if(glossary)glossary.hidden=!s.scriptChecked;
          next.textContent=s.scriptChecked?"Continue to retelling":"Check against transcript";
        };afterWords();break;
      }
      case 4:
        questions();edit(card,"Retell the story in three short sentences.",s.retelling,v=>s.retelling=v,"Retelling");
        action("Check retelling with JERY",()=>{if(invalidReadingInput(s.retelling))throw Error("Enter your retelling.");return run("retelling",5);});break;
      case 5: {
        card.createEl("p",{cls:"jl-feedback",text:s.review.feedback});card.createEl("blockquote",{text:s.review.revision});
        if(!s.resultSaved)edit(card,"Write your corrected version.",s.rewrite,v=>{s.rewrite=v;delete s.finalFeedback;},"Revised retelling");
        if(s.task)card.createDiv({cls:"jd-muted",text:s.task.title});
        actions.addClass("jl-finish-actions");
        if(s.task&&!s.practiceOnly)btn(actions,"Save lesson only",()=>finish(false));
        btn(actions,s.practiceOnly?"Finish practice":s.task?"Finish lesson and task":"Finish lesson",()=>finish(Boolean(s.task)),"mod-cta jd-primary");
        for(const button of actions.querySelectorAll("button"))lessonEnter(button,()=>button.click());
        break;
      }
      }
      const primary=actions.querySelector(".jd-primary");
      if(primary&&s.stage<5){
        exercise.tabIndex=-1;
        lessonEnter(exercise,()=>primary.click(),primary);
      }
      updateChatContext=renderChat(panel,{app,session:s,stage:STAGES[s.stage],review,rules,setIcon,screen,begin:true});
    }
    // Restore completed checks from drafts created before reviews shared the chat.
    function restoreChat(){
      const thread=conversation(app,s,el.ownerDocument.defaultView);
      for(const [kind,response,input] of [
        ["answers",s.checked?.feedback,s.answers.map((a,i)=>"№"+(i+1)+" · "+a).join("\n")],
        ["words",s.gloss?.feedback,s.selected.join(", ")],
        ["retelling",s.review?.feedback,s.retelling]]){
        if(response&&!thread.read().messages.some(m=>m.kind===kind)){
          const turn=s.id+"-restored-"+kind;thread.append("user",input||"Review marks",turn,kind);
          thread.append("assistant",response,turn,kind);
        }
      }
    }
    workspace.mount({
      topic:()=>(app===sandbox?"practice:":"")+id(selected),
      select:key=>{
        const test=String(key).startsWith("practice:");
        const target=topics.get(test?String(key).slice(9):String(key));
        const hasTest=test&&target&&sandbox.loadLocalStorage(slotFor(target,sandbox));
        app=hasTest?sandbox:realApp;
        if(target)selected=target;
        slot=slotFor(selected);s=current();
        return !key||Boolean(target)&&(!test||Boolean(hasTest));
      },
      hasDraft:()=>Boolean(s),
      busy:()=>busy
    });
  }
  function otherLesson(app,obj){
    const kind=obj.key.slice(3);
    const key="jery-english-lesson-"+kind,chatKey="jery-english-chat-"+kind;
    const get=()=>app.loadLocalStorage(key);
    const rules=async()=>{
      const context=await readRules(app.vault,kind);
      for(const link of obj.links||[]){
        if(link.path?.startsWith("Learning/English/")&&link.path.endsWith(".md")&&!context[link.path]){
          context[link.path]=await app.vault.adapter.read(link.path);
        }
      }
      return context;
    };
    function session(v){return {...v,chatKey,lesson:{title:obj.title,questions:[]},stage:0,selected:[],answers:[]};}
    function mount(detail,renderDetail){
      detail.addClass("jl-trainer","jv-trainer");
      const workspace=lessonWorkspace(detail,paint);
      function paint(){
        detail.empty();const v=get();
        const [title,description]={
          reading:["Reading","Read a text, explore vocabulary and retell it."],
          speaking:["Speaking","Speaking practice and feedback from JERY."],
          writing:["Writing","Write a text, revise it and prepare a final draft."],
          grammar:["Grammar","Theory, exercises and error review."],
          errors:["Error Review","Review errors from your lessons."]
        }[kind]||[obj.title,"Lesson materials"];
        if(!workspace.active(v&&!v.completed)){
          const controls=lessonIntro(detail,title,description,renderDetail);
          btn(controls,v&&!v.completed?"Continue lesson":v?"Start a new lesson":"Start lesson",()=>{
            const draft=get();
            if(!draft||draft.completed)app.saveLocalStorage(key,{id:crypto.randomUUID()});
            workspace.enter();
          },"mod-cta lesson-start");
          if(v?.completed){
            const last=detail.createEl("details",{cls:"lesson-last-result"});
            last.createEl("summary",{text:"Last lesson summary"});
            last.createEl("p",{text:[v.result?.outcome,v.result?.result,v.result?.resume].filter(Boolean).join(" · ")});
            last.ontoggle=()=>{
              if(last.open&&!last.querySelector(".jl-chat")){
                const chat=last.createDiv({cls:"jl-chat"});
                renderChat(chat,{app,session:session(v),stage:"Lesson summary",review,rules,setIcon,
                  screen:()=>({lessonResult:v.result})});
              }
            };
          }
          return;
        }
        lessonHeader(detail,title);
        const layout=detail.createDiv({cls:"jl-workspace"});
        const body=layout.createDiv({cls:"jl-body"});
        renderDetail(body);
        lessonSplitter(layout,app);
        const panel=layout.createEl("aside",{cls:"jl-chat"});
        workspace.footer({setIcon,discard:()=>{
          const current=get();
          if(current?.id===v.id&&!current.completed){
            if(app.loadLocalStorage(chatKey)?.id===v.id)app.saveLocalStorage(chatKey,null);
            app.saveLocalStorage(key,null);
          }
          paint();
        }});
        let context;
        const getRules=()=>context??=rules().catch(err=>{context=null;throw err;});
        renderChat(panel,{app,session:session(v),stage:obj.title,review,rules:getRules,setIcon,
          screen:()=>({screen:body.innerText,lessonResult:get()?.result}),begin:true});
      }
      workspace.mount({hasDraft:()=>{const draft=get();return Boolean(draft&&!draft.completed);}});
    }
    async function result(outcome,result,resume,token,win){
      let v=get();
      if(!v||v.completed&&v.token!==token)v={id:crypto.randomUUID()};
      v={...v,completed:true,token,result:{outcome,result,resume}};
      app.saveLocalStorage(key,v);
      const active=session(v),thread=conversation(app,active,win),turn=v.id+"-"+token;
      if(thread.read().messages.some(m=>m.turn===turn&&m.role==="assistant"))return;
      const content=["Summary · "+outcome,result,resume?"Continue · "+resume:""].filter(Boolean).join("\n");
      await thread.exchange("result",content,turn,async history=>review(app.vault,{kind:"chat",
        title:obj.title,stage:"Lesson summary",screen:v.result,history,rules:await rules()}),r=>r.feedback);
    }
    return {mount,result};
  }
  return {mount,otherLesson,prepareNext:(app,previous)=>prepareNextLesson(app,previous,requestUrl,review,()=>readRules(app.vault)),loadLesson:config=>loadLesson(config,requestUrl),saveResult};
};

module.exports.checkWithJery=checkWithJery;
module.exports.addWords=addWords;
