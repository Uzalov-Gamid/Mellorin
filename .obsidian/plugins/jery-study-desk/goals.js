const SOURCE="JERY/dashboard/views/goals.md";
const GOAL_MAP="Me/goals-and-wishes.md";
const MODEL="JERY/dashboard/study-data.json";
const SURAHS="Learning/Arabic/surahs.md";
const FOOD="JERY/dashboard/calendar-journal.json";
const WEIGHT="Sport/metrics.md";
const VOCAB="Learning/English/vocabulary/mywords-list.md";
const NUTRITION="Sport/nutrition.md";
const formatDate=(date,opts)=>new Intl.DateTimeFormat("en-US",{timeZone:"UTC",...opts}).format(new Date(date+"T12:00:00Z"));
const daysBetween=(start,end)=>(Date.parse(end)-Date.parse(start))/86400000;
const short=date=>date.slice(8,10)+"."+date.slice(5,7);
const recent=(a,b)=>b.date.localeCompare(a.date);
const watch=path=>[MODEL,FOOD,NUTRITION,WEIGHT,SOURCE,VOCAB,GOAL_MAP].includes(path)||path.startsWith("Learning/");

module.exports=({MarkdownRenderChild,MarkdownRenderer,Modal,btn,day,setIcon,calorieTarget})=>class Goals extends MarkdownRenderChild {
  constructor(el,plugin){super(el);this.plugin=plugin;this.app=plugin.app;this.version=0;}
  onload(){
    const update=(file,old)=>{if(!watch(file.path)&&!(typeof old==="string"&&watch(old)))return;
      clearTimeout(this.timer);this.timer=setTimeout(()=>this.render(),120);};
    this.registerEvent(this.app.metadataCache.on("changed",update));
    for(const name of ["modify","create","delete","rename"])this.registerEvent(this.app.vault.on(name,update));
    this.register(()=>{clearTimeout(this.timer);this.version++;});
    let displayedDay=day(Date.now());
    const rollover=()=>{
      const today=day(Date.now());
      if(today!==displayedDay){displayedDay=today;this.render();}
      clearTimeout(this.midnightTimer);
      const midnight=require("./calendar-projection").instant(Date.parse(today+"T00:00:00Z")+86400000);
      this.midnightTimer=setTimeout(rollover,Math.max(1,midnight-Date.now()+50));
    };
    rollover();this.registerDomEvent(window,"focus",rollover);
    this.register(()=>clearTimeout(this.midnightTimer));
    this.render();
  }
  open(path){return this.app.workspace.openLinkText(path,SOURCE);}
  history(parent,label,records){
    if(!records.length)return;
    btn(parent,label,()=>{
      const m=new Modal(this.app);m.open();m.setTitle(label);
      const list=m.contentEl.createDiv({cls:"gt-history"});
      for(const r of [...records].sort(recent)){
        const row=list.createDiv();row.createEl("small",{text:short(r.date)});
        btn(row,r.title,async()=>{m.close();
          if(r.path)await this.open(r.path);
          else await this.plugin.openDestination(this.app.workspace.activeLeaf,"jeryTask",r.id,"",false,r);
        });
      }
    });
  }
  group(parent,label){
    parent.createEl("h3",{cls:"gt-category",text:label});
    return parent.createDiv({cls:"gt-grid"});
  }
  branch(grid,title,aim,tone,icon){
    const node=grid.createEl("section",{cls:"gt-branch gt-"+tone});
    const h=node.createEl("h3");setIcon(h.createSpan(),icon);h.createSpan({text:title});
    if(aim)node.createEl("p",{text:aim,cls:"gt-aim"});
    return {facts:node.createDiv({cls:"gt-facts"}),body:node.createDiv({cls:"gt-body"}),actions:node.createDiv({cls:"gt-actions"})};
  }
  fact(parent,value,label){
    const item=parent.createDiv();item.createEl("strong",{text:String(value)});item.createEl("small",{text:label});
  }
  studyLink(parent,label,key){btn(parent,label,()=>this.plugin.openDestination(this.app.workspace.activeLeaf,"jeryCard",key));}
  meter(parent,label,value,max){
    const row=parent.createDiv({cls:"gt-meter"});
    row.createEl("small",{text:label});
    if(!max){row.createDiv({cls:"gt-meter-empty",attr:{"aria-hidden":"true"}});return;}
    row.createEl("progress",{attr:{value:String(Math.min(max,Math.max(0,value))),max:String(max),"aria-label":label}});
  }
  surahs(text){
    return [...text.matchAll(/^- \[([ xX])\][ \t]+([^\r\n]+)$/gm)].map(m=>({name:m[2].trim(),known:m[1]!==" "}));
  }
  async editSurahs(){
    const file=this.app.vault.getAbstractFileByPath(SURAHS);
    const modal=new Modal(this.app);modal.open();modal.setTitle("Memorized surahs");
    const form=modal.contentEl.createEl("form",{cls:"gt-surah-form"});
    const name=form.createEl("input",{attr:{type:"text",placeholder:"Surah name","aria-label":"Surah name",required:"",maxlength:"120"}});
    const add=form.createEl("button",{cls:"jd-button",text:"Add",attr:{type:"submit"}});
    const status=modal.contentEl.createEl("small",{attr:{role:"status"}});
    const list=modal.contentEl.createDiv({cls:"gt-surah-list"});
    const paint=async()=>{
      const rows=this.surahs(await this.app.vault.read(file));
      list.empty();
      for(const r of rows){
        const label=list.createEl("label"),check=label.createEl("input",{attr:{type:"checkbox"}});
        check.checked=r.known;label.createSpan({text:r.name});
        check.onchange=async()=>{
          const done=check.checked;check.disabled=true;
          try{
            await this.app.vault.process(file,raw=>raw.replace(/^- \[[ xX]\]([ \t]+)([^\r\n]+)$/gm,
              (line,gap,title)=>title.trim()===r.name?"- ["+(done?"x":" ")+"]"+gap+title:line));
          }catch(err){check.checked=!done;status.setText(err.message);}
          finally{check.disabled=false;}
        };
      }
    };
    form.onsubmit=async e=>{
      e.preventDefault();const title=name.value.trim();if(!title||add.disabled)return;
      add.disabled=true;
      try{
        await this.app.vault.process(file,raw=>{
          if(this.surahs(raw).some(r=>r.name.toLowerCase()===title.toLowerCase()))throw Error("This surah is already on the list.");
          return raw.trimEnd()+"\n"+(this.surahs(raw).length?"":"\n")+"- [ ] "+title+"\n";
        });
        name.value="";status.setText("");await paint();name.focus();
      }catch(err){status.setText(err.message);}
      finally{add.disabled=false;}
    };
    await paint();name.focus();
  }
  cycle(parent,today,cycle){
    if (!cycle || !(cycle.start < cycle.end)) return;
    const remaining=Math.max(0,daysBetween(today,cycle.end)),total=daysBetween(cycle.start,cycle.end);
    const passed=Math.min(total,Math.max(0,total-remaining));
    const block=parent.createDiv({cls:"gt-cycle"}),heading=block.createDiv({cls:"gt-cycle-heading"});
    setIcon(heading.createSpan(),"calendar-days");
    const unit=remaining===1?"day":"days";
    heading.createEl("strong",{text:remaining+" "+unit});
    heading.createSpan({text:"until "+formatDate(cycle.end,{year:"numeric",month:"long",day:"numeric"})});
    this.meter(block,"Elapsed: "+Math.round(100*passed/total)+"% of the cycle",passed,total);
  }
  async render(){
    const version=++this.version,root=this.containerEl;
    const read=path=>this.app.vault.adapter.read(path);
    let model,vocab,weights,food,goalMap,surahsText;
    try{[model,vocab,weights,food,goalMap,surahsText]=await Promise.all([this.plugin.readModel(),read(VOCAB),read(WEIGHT),read(FOOD).then(JSON.parse),read(GOAL_MAP),read(SURAHS)]);}
    catch(err){if(version===this.version){root.empty();root.createEl("p",{text:"Could not load goals. "+err.message});}return;}
    if(version!==this.version)return;
    const today=day(Date.now()),cache=this.app.metadataCache,files=this.app.vault.getMarkdownFiles();
    const meta=path=>cache.getCache(path)?.frontmatter||{};
    const targets=meta(GOAL_MAP);
    const {cycle,aims={},goalAppearance={}}=this.plugin.settings.plugin || {};
    const inCycle=r=>(!cycle?.start || r.date>=cycle.start) && r.date<=today;
    const track=key=>(model.activity?.rows[key]||[]).filter(inCycle).sort(recent);
    const records=key=>(model.goalHistory?.[key]||[]).filter(inCycle).sort(recent);
    const sections=model.sections,logs={};
    for(const f of files){
      if(!f.path.startsWith("Learning/"))continue;
      const info=meta(f.path);
      if(!info.study_key||!info.recorded)continue;
      const x={date:day(info.recorded),title:info.topic||f.basename,path:f.path,verified:info.sql_verified===true};
      if(inCycle(x))(logs[info.study_key]||=[]).push(x);
    }
    const written=(group,prefix)=>{
      const sessions=(model.recentSessions||[]).filter(r=>r.group===group).map(r=>({date:r.recorded.slice(0,10),title:r.topic,path:r.path}));
      return [...sessions.filter(inCycle),...Object.entries(logs).filter(([key])=>key.startsWith(prefix)).flatMap(([,items])=>items)].sort(recent);
    };
    root.empty();const tree=root.createDiv({cls:"gt-tree"});
    const top=tree.createDiv({cls:"gt-root"});
    if (cycle && cycle.start < cycle.end) {
      const range=[cycle.start,cycle.end].map(date=>formatDate(date,{month:"long",year:"numeric"})).join(" – ");
      top.createEl("small",{text:range});
      this.cycle(top,today,cycle);
    }
    const trunk=tree.createDiv({cls:"gt-trunk"});
    const grid=this.group(trunk,"Long-Term Goals");
    const ar=this.branch(grid,"Arabic",aims["Arabic"],"mint","book-open");
    const arabic=sections["Арабский"][0],lessons=track("Islam"),hw=records("homework");
    this.fact(ar.facts,arabic.used,"lessons recorded");this.fact(ar.facts,hw.length,"homework completed");
    this.meter(ar.body,"Until the next payment: "+Math.max(0,arabic.paid-arabic.used)+" of "+arabic.paid+" lessons",arabic.paid-arabic.used,arabic.paid);
    if(arabic.body)ar.body.createEl("p",{text:"Current work · "+arabic.body});
    const arabicLogs=written("Арабский","ar-");
    this.history(ar.actions,"Lesson dates",lessons);this.history(ar.actions,"Independent study",[...hw,...arabicLogs]);this.studyLink(ar.actions,"Reading and Tajweed",arabic.key);

    const dev=this.branch(grid,"DevOps",aims["DevOps"],"sky","terminal");
    const stages=files.filter(f=>/^Learning\/DevOps\/[^/]+\/stage-[^/]+\.md$/.test(f.path));
    this.fact(dev.facts,stages.filter(f=>meta(f.path).practice==="done").length,"stages with practice");
    this.fact(dev.facts,stages.filter(f=>meta(f.path).practice==="pending").length,"awaiting practice");
    const sql=sections.SQL||[],verified=sql.filter(o=>o.initial||logs[o.key]?.some(r=>r.verified));
    if(sql.length)this.meter(dev.body,"SQLB1 · exercises verified: "+verified.length+" of "+sql.length,verified.length,sql.length);
    const practice=[...written("DevOps","do"),...written("SQL","sql")].sort(recent),step=sections.DevOps.find(s=>s.tick?.status===0);
    if(practice[0])dev.body.createEl("p",{text:"Latest review · "+practice[0].title});
    this.history(dev.actions,"Practice history",practice);
    if(step)this.studyLink(dev.actions,"DO6 roadmap",step.key);
    btn(dev.actions,"Stages and practice",()=>this.open("Learning/DevOps/devops-progress.base"));

    const en=this.branch(grid,"English",aims["English"],"lilac","languages");
    const words=[...vocab.matchAll(/\|\s*(learning|focus|known)\s*\|\s*$/gm)].map(m=>m[1]);
    const enNotes=written("Английский","en-"),marked=records("englishLessons");
    this.fact(en.facts,marked.length,"lessons recorded in TickTick");const known=words.filter(w=>w==="known").length;
    this.meter(en.body,"Words and phrases learned · "+known+" of "+targets.english_word_target,known,targets.english_word_target);
    en.body.createEl("p",{text:"In progress · "+words.filter(w=>w==="learning").length+" learning · "+words.filter(w=>w==="focus").length+" to review"});
    this.history(en.actions,"Recorded lessons",marked);this.history(en.actions,"Lesson notes",enNotes);this.studyLink(en.actions,"Vocabulary practice","en-vocabulary");

    const faith=this.branch(grid,"Islam",aims["Islam"],"sand","moon-star");
    const prayers=records("worship");
    this.fact(faith.facts,prayers.length,"prayers recorded");this.fact(faith.facts,new Set(prayers.map(r=>r.date)).size,"days recorded");
    const surahs=this.surahs(surahsText),memorized=surahs.filter(r=>r.known).length;
    this.meter(faith.body,surahs.length?"Memorized surahs · "+memorized+" of "+surahs.length:"Memorized surahs · choose your first surah",memorized,surahs.length);
    btn(faith.actions,"My surahs",()=>this.editSurahs());
    if(prayers[0])faith.body.createEl("p",{text:"Latest record · "+short(prayers[0].date)});
    this.history(faith.actions,"TickTick records",prayers);
    btn(faith.actions,"Progress map",()=>this.open("Me/goals-and-wishes"));

    const gym=this.branch(grid,"Training & Weight Gain",aims["Training & Weight Gain"],"rose","dumbbell");
    const profile=meta(NUTRITION),workouts=track("Sport"),calories=Object.values(food.days?.[today]?.meals||{}).filter(Number.isFinite);
    const entries=[...weights.matchAll(/^- Вес тела:[ \t]*(\d+(?:[.,]\d+)?)/gm)].map(m=>Number(m[1].replace(",",".")));
    const weight=entries.at(-1)??profile.weight_kg;
    this.fact(gym.facts,weight?weight+" kg":"—","latest weight");this.fact(gym.facts,workouts.length,"workouts this cycle");
    const base=targets.weight_scale_start_kg,goal=targets.weight_target_kg;
    if(Number.isFinite(weight)&&goal>base){
      const left=Math.max(0,goal-weight).toLocaleString("en-GB",{maximumFractionDigits:2});
      this.meter(gym.body,base+" → "+goal+" kg · "+(weight>=goal?"goal reached":"remaining: "+left+" kg"),weight-base,goal-base);
    }
    if(entries.length>1)gym.body.createEl("p",{text:"Change since last measurement · "+(entries.at(-1)-entries[0]).toLocaleString("en-GB",{signDisplay:"always",maximumFractionDigits:1})+" kg"});
    const total=calories.reduce((s,n)=>s+n,0),target=calorieTarget(profile,today);
    gym.body.createEl("p",{text:(calories.length?"Logged today: "+total+" kcal":"No calories logged today")+(target?" · target "+target.toLocaleString("en-GB")+" kcal":"")});
    this.history(gym.actions,"Workouts",workouts);btn(gym.actions,"Measurements",()=>this.open(WEIGHT));btn(gym.actions,"Nutrition",()=>this.open("JERY/dashboard/views/calendar"));

    const outline=goalMap.split(/^## Небольшие цели[ \t]*$/m)[1]?.split(/^## /m)[0]?.trim();
    if(!outline)return;
    const source=root.ownerDocument.createElement("div");
    await MarkdownRenderer.render(this.app,outline,source,GOAL_MAP,this);
    if(version!==this.version)return;
    const smallGrid=this.group(trunk,"Personal Goals");
    const appearances=new Map(Object.entries(goalAppearance));
    for(const item of source.querySelectorAll(":scope > ul > li")){
      const details=item.querySelector(":scope > ul");
      details?.remove();
      const title=item.textContent.trim();
      const [tone,icon,heading=title]=appearances.get(title)||["mint","target"];
      const card=this.branch(smallGrid,heading,null,tone,icon);
      for(const line of details?.children||[]){
        const links=[...line.querySelectorAll('a[href^="obsidian://jery-dashboard?"]')];
        const onlyAction=links.length===1&&line.textContent.trim()===links[0].textContent.trim();
        for(const link of links){
          const id=new URL(link.href).searchParams.get("jeryTask");
          if(!id)continue;
          const action=btn(card.actions,link.textContent,()=>this.plugin.openDestination(this.app.workspace.activeLeaf,"jeryTask",id));
          if(!onlyAction)link.replaceWith(action);
        }
        if(!onlyAction){
          const paragraph=card.body.createEl("p");
          paragraph.append(...line.childNodes);
        }
      }
    }
  }
};
