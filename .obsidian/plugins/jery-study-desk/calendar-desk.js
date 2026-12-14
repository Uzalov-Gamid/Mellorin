const {instant}=require("./calendar-projection");
const JOURNAL="JERY/dashboard/calendar-journal.json";
const MEALS=["Завтрак","Обед","Ужин"];
const mealLabels={"Завтрак":"Breakfast","Обед":"Lunch","Ужин":"Dinner"};
const TRACKS=[["DevOps","DevOps notes"],["Sport","Workouts"],["English","English"],["Islam","Tajweed"]];

module.exports=({btn,day,clock,stamp,weekTime,shiftDate,Notice,Modal,setIcon,taskRow,calorieTarget})=>class CalendarDesk {
  constructor(calendar,root){
    this.calendar=calendar;this.root=root;this.app=calendar.app;
    this.date=day(Date.now());this.journal={days:{},durations:{}};
    // Scrolling the time grid should not fetch a second, off-screen week for the sleep widget.
    const observer=new root.ownerDocument.defaultView.IntersectionObserver(([entry])=>{
      this.deskVisible=entry.isIntersecting;
      if(this.deskVisible&&this.sleepDeferred&&!calendar.expanded)this.render();
    });
    observer.observe(root);calendar.register(()=>observer.disconnect());
  }
  async read(){
    const file=this.app.vault.getAbstractFileByPath(JOURNAL);
    this.journal=JSON.parse(await this.app.vault.read(file));
  }
  async store(change){
    const file=this.app.vault.getAbstractFileByPath(JOURNAL);
    await this.app.vault.process(file,text=>{
      const journal=JSON.parse(text);change(journal);return JSON.stringify(journal,null,2)+"\n";
    });
    await this.read();this.render();
  }
  short(date){return stamp(date+"T12:00:00Z",{day:"2-digit",month:"2-digit"});}
  duration(t){return t.minutes||this.journal.durations[t.pid+"/"+t.title.trim().toLowerCase()]||0;}
  timeText(n){return n===60?"1 hr":n+" min";}
  card(parent,title,icon,cls){
    const box=parent.createEl("section",{cls:"cw-card "+cls});
    const h=box.createEl("h3");setIcon(h.createSpan(),icon);h.createSpan({text:title});return box;
  }
  openTask(t){return this.calendar.plugin.openDestination(this.app.workspace.activeLeaf,"jeryTask",t.id,"",false,t);}
  selectDate(date){
    this.date=date;
  }
  go(date){
    if(this.calendar.range.mode==="week"){
      this.calendar.showDate(date);
      return;
    }
    const previous=this.date;
    this.selectDate(date);
    const c=this.calendar;
    if(!c.week.days.slice(0,c.visibleDays).some(d=>d.date===date)){
      c.showDate(date);
    }else{
      this.render();
      if(previous!==date)c.route?.changed();
    }
  }
  fromGrid(date,minutes){
    if(date!==day(Date.now()))return;
    const w=this.available().find(w=>w.from<=minutes&&minutes<w.end);
    if(!w)return;
    const changed=this.date!==date;
    this.selectDate(date);this.choice=null;this.windowStart=w.start;
    this.calendar.setExpanded(false);this.render();
    if(changed)this.calendar.route?.changed();
    this.root.scrollIntoView({block:"start"});
  }
  // Derive the planner from the same projected day as the grid. A local
  // booking consumes a window immediately, including time inside a focus block.
  plannerView(){
    const c=this.calendar,model=c.localModel,today=day(Date.now()),base=this.planData;
    if(base?.date!==today)return null;
    const entries=c.plugin.calendarOutbox?.previewEntries(model?.week?.updated)||[];
    if(!entries.length&&base.windows&&!c.manualBlocks(model?.week).some(v=>v.date===today))return base;
    let source=c.week,tasks=c.tasks;
    if((!source?.days.some(d=>d.date===today)||!c.rawWeek)&&model?.week?.days.some(d=>d.date===today)){
      const view=c.plugin.calendarProjection.projectCalendar(model.week,model.tasks,entries);
      source=c.withCalendarBlocks(view.week,view.tasks);tasks=view.tasks;
    }
    const date=source?.days.find(d=>d.date===today);
    if(!date||date.pending)return {...base,windows:[],entries:[],candidates:{}};
    const candidates={...base.candidates};
    for(const change of entries){
      for(const id of [change.req.id,change.remoteId])if(id&&!tasks[id])delete candidates[id];
    }
    const children=new Set(Object.values(tasks).filter(t=>t.status===0&&t.parent).map(t=>t.parent));
    for(const t of Object.values(tasks)){
      const prior=candidates[t.id];
      if(!t.localStatus&&base.windows)continue;
      const dated=!!(t.start||t.end);
      if(t.status!==0||dated&&!t.allDay){delete candidates[t.id];continue;}
      if(!dated&&!prior?.step&&(children.has(t.id)||!/Tech|Personal|English|Reading/i.test(t.project||"")||
          !/^(прочитать|найти|подготовить|повторить|разобрать|составить|написать|изучить|обсудить|read|find|prepare|review|study|learn|write|discuss|practice)(?:\s|$)/i.test(t.title))){
        delete candidates[t.id];continue;
      }
      const name=t.title.trim().toLowerCase();
      const minutes=prior?.minutes||(["позаниматься sql","learn sql","прочитать текст и пересказать его","read a text and retell it"].includes(name)?60:
        ["повторить английские слова с jery","learn words with jery"].includes(name)?15:0);
      candidates[t.id]={...prior,id:t.id,pid:t.pid,title:t.title,project:t.project,priority:t.priority||0,
        dated,minutes,reminder:/^(?:собрать сумку|pack a bag)/.test(name),series:!!(t.repeatFlag||t.recurrence?.repeatFlag)};
    }
    const timed=date.entries.filter(e=>!e.allDay&&e.end>e.start);
    const major=timed.filter(e=>e.end-e.start>=45&&!/Routine|College/.test(tasks[e.id]?.project||""));
    const windows=date.gaps.map(([start,end])=>({start:Math.ceil(start),end:Math.floor(end),
      before:Math.max(0,...major.filter(e=>e.end<=start&&e.end>start-15).map(e=>Math.ceil(e.end+15-start))),
      after:major.some(e=>e.start===end&&!/^(урок таджвида|tajweed lesson)/i.test(tasks[e.id]?.title||""))?15:0}));
    for(const focus of timed.filter(e=>{
      const t=tasks[e.id];
      return t?.status===0&&/Tech/i.test(t.project||"")&&/^(заняться devops|learn devops)$/i.test(t.title.trim());
    })){
      let left=Math.max(480,Math.ceil(focus.start));
      const busy=[...timed.filter(e=>e!==focus),...(date.zones||[])].sort((a,b)=>a.start-b.start);
      const add=end=>{if(left<end)windows.push({start:left,end,focus:focus.id,before:0,after:0});};
      for(const item of busy){
        if(item.end<=left||item.start>=focus.end)continue;
        add(Math.floor(item.start));left=Math.max(left,Math.ceil(item.end));
      }
      add(Math.floor(focus.end));
    }
    windows.sort((a,b)=>a.start-b.start||a.end-b.end);
    return {date:today,entries:date.entries.filter(e=>e.allDay),windows,candidates,tasks};
  }
  available(view=this.planView||this.planData){
    if(view?.date!==day(Date.now()))return [];
    const current=new Date(),now=clock(current).split(":").map(Number);
    const earliest=now[0]*60+now[1]+1;
    return view.windows.map(w=>({...w,from:Math.max(w.start,earliest)})).filter(w=>w.from<w.end);
  }
  updateClock(){
    if(!this.planData)return;
    if(this.planData.date!==day(Date.now())){
      this.windowStart=null;this.choice=null;this.render();return;
    }
    const first=this.available()[0];
    if(this.firstAvailable!==first?.from)this.render();
  }
  fit(t,w){
    const n=this.duration(t)||(!t.dated&&w&&w.end-w.from>=15?(w.end-w.from>=30?30:15):0);
    if(!n||!w||(w.focus&&!t.step))return null;
    const start=Math.max(w.from,w.start+(n>=45?w.before:0));
    return start+n<=w.end-(n>=45?w.after:0)?{start,end:start+n,n}:null;
  }
  highlight(scroll=false){
    const c=this.calendar;
    c.panel.querySelectorAll(".cw-preview").forEach(e=>e.remove());
    const days=c.week.days,idx=days.findIndex(d=>d.date===day(Date.now())),lane=c.panel.querySelectorAll(".wc-day")[idx];
    c.panel.querySelectorAll(".wc-date").forEach((el,i)=>el.classList.toggle("cw-selected",days[i]?.date===this.date));
    const w=this.selectedWindow;if(!lane||!w)return;
    const slot=this.choice&&this.fit(this.choice,w);
    const start=slot?.start??w.from,end=slot?.end??w.end;
    const marker=lane.createDiv({cls:"cw-preview"+(slot?" cw-task-preview":"")});
    marker.style.top=start/1440*100+"%";marker.style.height=(end-start)/1440*100+"%";
    if(slot)marker.createSpan({text:this.choice.title+" · "+weekTime(start)+"–"+weekTime(end)});
    if(scroll){const vp=c.panel.querySelector(".wc-scroll");vp.scrollTop=Math.max(0,start/60*c.hour-20);}
  }
  refreshPlanner(){
    if(!this.planBody?.isConnected)return;
    const old=this.planBody.querySelector(".cw-options"),key=old?.dataset.window,scroll=old?.scrollLeft||0;
    this.planBody.empty();this.showPlanner(this.planBody);
    const rail=this.planBody.querySelector(".cw-options");
    if(rail&&rail.dataset.window===key)rail.scrollLeft=scroll;
    this.highlight();
  }
  render(){
    const c=this.calendar;if(!c.week||!this.root.isConnected)return;
    const d=c.week.days.find(d=>d.date===this.date)||c.week.days[0];
    const oldRail=this.root.querySelector(".cw-options");
    const oldWindow=oldRail?.dataset.window,oldOffset=oldRail?.scrollLeft||0;
    this.selectDate(d.date);this.root.empty();
    const top=this.root.createDiv({cls:"cw-bar"});
    top.createEl("h2",{text:"Daily Activity"});
    const grid=this.root.createDiv({cls:"cw-grid"});
    this.planBody=this.card(grid,"Task Planner","calendar-clock","cw-plan").createDiv({cls:"cw-plan-body"});
    this.showPlanner(this.planBody);
    const rail=grid.querySelector(".cw-options");
    if(rail&&rail.dataset.window===oldWindow)rail.scrollLeft=oldOffset;
    this.sleep(this.card(grid,"Sleep Schedule","moon","cw-sleep"));
    this.food(this.card(grid,"Nutrition","utensils","cw-food"));
    this.activity(this.card(grid,"Activity Map","activity","cw-activity"));
    this.highlight();
  }
  showPlanner(box){
    const model=this.calendar.localModel,today=day(Date.now()),key=today+"/"+(model?.updated||this.calendar.week.updated);
    if(this.planKey!==key){
      this.planKey=key;this.planData=null;this.planError=null;this.selectedWindow=null;this.choice=null;
      const stored=model?.week.days.find(d=>d.date===today);
      if(stored&&model.planner?.windows[today]){
        this.planData={date:today,entries:stored.entries.filter(e=>e.allDay),windows:model.planner.windows[today],candidates:model.planner.candidates};
      }else{
        this.planData={date:today,candidates:model?.planner?.candidates||{}};
      }
    }
    this.planView=this.plannerView();
    if(this.planError)box.createEl("small",{text:this.planError});
    else if(this.planView)this.planner(box,this.planView);
    else box.createEl("small",{text:"Loading calendar…"});
  }
  planner(box,d){
    const plan=d.candidates,windows=this.available();
    this.firstAvailable=windows[0]?.from;
    const w=windows.find(x=>x.start===this.windowStart)||windows[0];
    const ids=new Set(d.entries.map(e=>e.id));
    const today=[...ids].map(id=>plan[id]).filter(Boolean).sort((a,b)=>b.priority-a.priority);
    const undated=Object.values(plan).filter(t=>!t.dated&&!t.reminder);
    const firstStep=undated.filter(t=>t.step).sort((a,b)=>a.step-b.step)[0];
    const study=t=>/Tech|English|Reading/.test(t.project||"");
    const backlog=[...(firstStep?[firstStep]:[]),...undated.filter(t=>!t.step).sort((a,b)=>
      b.priority-a.priority||Number(study(b))-Number(study(a))||a.title.localeCompare(b.title,"ru"))];
    const controls=box.createDiv({cls:"cw-controls"});
    const gapSelect=controls.createEl("select",{attr:{"aria-label":"Free time"}});
    for(const slot of windows)gapSelect.createEl("option",{text:weekTime(slot.from)+"–"+weekTime(slot.end)+(slot.focus?" · DevOps":""),attr:{value:String(slot.start)}});
    if(w)gapSelect.value=String(w.start);else {gapSelect.createEl("option",{text:"No free time left today"});gapSelect.disabled=true;}
    gapSelect.onchange=()=>{this.windowStart=Number(gapSelect.value);this.choice=null;this.render();this.highlight(true);};
    this.selectedWindow=w;
    if(w)box.createEl("small",{text:this.timeText(w.end-w.from)+" available"+(w.before||w.after?" · includes a break between longer tasks":"")});
    const rows=[...today,...backlog.filter(t=>!ids.has(t.id))].filter(t=>!t.reminder&&this.fit(t,w));
    if(rows.length)box.createEl("p",{cls:"cw-label",text:"Fits this slot · "+rows.length});
    const candidates=box.createDiv({cls:"cw-options",attr:{"aria-label":"Tasks for this slot",role:"group"}});
    candidates.dataset.window=d.date+"/"+(w?.start??"");
    for(const t of rows){
      const length=this.duration(t),slot=this.fit(t,w);
      const row=btn(candidates,"",()=>{
        this.choice=t;this.render();this.highlight(true);
        this.root.querySelector(".cw-booking")?.classList.add("jd-panel-enter");
        this.root.querySelector('.cw-option[aria-pressed="true"]')?.focus({preventScroll:true});
      },"cw-option");
      row.dataset.taskId=t.id;row.setAttr("aria-pressed",String(this.choice?.id===t.id));
      const meta=length?this.timeText(length):"First session · "+this.timeText(slot.n);
      const actual=d.tasks?.[t.id]||this.calendar.tasks[t.id]||{...t,listColor:this.calendar.week.colors?.[t.pid],schedule:t.dated?this.short(d.date)+" · All day":"No date"};
      const at=d.entries.find(e=>e.id===t.id)?.at;
      taskRow(row,actual,t.title,at,meta+(t.step?" · DO6 roadmap":""));
    }
    if(this.choice&&!rows.some(t=>t.id===this.choice.id))this.choice=null;
    const selected=this.choice,slot=selected&&this.fit(selected,w);
    if(selected){
      const detail=box.createDiv({cls:"cw-booking"});
      if(slot){
        detail.createEl("strong",{text:weekTime(slot.start)+"–"+weekTime(slot.end)});
        detail.createEl("small",{text:"Time left: "+this.timeText(w.end-slot.end)});
        btn(detail,"Schedule here",async()=>{
          const latest=this.plannerView(),candidate=latest?.candidates[selected.id];
          const gap=this.available(latest).find(g=>g.start===w.start&&g.focus===w.focus);
          const next=candidate&&this.fit(candidate,gap);
          if(!next||next.start!==slot.start||next.end!==slot.end||
            (candidate.dated&&!latest.entries.some(e=>e.id===candidate.id))){
            this.choice=null;this.render();new Notice("This slot changed. Choose a new time.");return;
          }
          const calendar=this.calendar,task=latest.tasks?.[selected.id]||calendar.tasks[selected.id]||calendar.localModel?.tasks[selected.id];
          if(!task){new Notice("This task is no longer in the local calendar.");return;}
          const start=instant(Date.parse(d.date+"T00:00:00Z")+slot.start*60000);
          if(candidate.series||task.repeatFlag||task.recurrence?.repeatFlag){
            const entry=latest.entries.find(e=>e.id===selected.id);
            if(!entry){new Notice("There is no occurrence of this series today.");return;}
            if(!await calendar.editSeries(task,entry,{start:new Date(start).toISOString(),
              end:new Date(start+slot.n*60000).toISOString(),allDay:false}))return;
          }else{
            const original=calendar.plugin.calendarTaskForm(task);
            await calendar.enqueueEdit("update",{id:task.id,pid:task.pid,base:original.base,version:original.version,
              title:task.title,body:original.body||"",priority:task.priority||0,allDay:false,series:false,
              start:new Date(start).toISOString(),end:new Date(start+slot.n*60000).toISOString(),reminders:["TRIGGER:PT0S"]});
          }
          this.choice=null;this.render();
        },"mod-cta");
      }else detail.createEl("small",{text:"This task needs a longer slot."});
      btn(detail,"Deselect",()=>{
        this.choice=null;this.render();
        this.root.querySelector(`.cw-option[data-task-id="${CSS.escape(selected.id)}"]`)?.focus({preventScroll:true});
      });
      if(!selected.minutes)btn(detail,"Duration",()=>this.estimate(selected));
      btn(detail,"Task details",()=>this.openTask(this.calendar.tasks[selected.id]||{...selected,schedule:"No date",occurrences:{}}));
    }
    if(!rows.length&&w)box.createEl("small",{text:"No tasks fit this slot yet."});
  }
  estimate(t){
    const m=new Modal(this.app);m.open();const el=m.contentEl;
    el.addClass("wc-duration-form");
    el.createEl("h3",{text:t.title});const field=el.createEl("label",{text:"Duration, min "});
    const input=field.createEl("select");
    for(const [minutes,label] of [[15,"15 min"],[30,"30 min"],[60,"1 hr"],[90,"1 hr 30 min"],[120,"2 hr"],["custom","Custom, at least one hour"]]){
      input.createEl("option",{text:label,attr:{value:String(minutes)}});
    }
    const custom=field.createEl("input",{attr:{type:"number",min:"60",max:"1440",step:"15","aria-label":"Duration in minutes"}});
    const current=this.duration(t)||30;
    input.value=[15,30,60,90,120].includes(current)?String(current):"custom";
    custom.value=String(Math.max(60,Math.round(current/15)*15));
    const update=()=>{custom.hidden=input.value!=="custom";custom.required=!custom.hidden;};
    input.onchange=update;update();input.focus();
    btn(el,"Remember",async()=>{
      if(!custom.hidden&&!custom.reportValidity())return;
      const n=custom.hidden?Number(input.value):custom.valueAsNumber;
      await this.store(j=>{j.durations[t.pid+"/"+t.title.trim().toLowerCase()]=n;});
      this.choice=this.fit(t,this.selectedWindow)?t:null;
      if(!this.choice)new Notice("Choose a different slot for this duration.");
      m.close();this.render();
    });
  }
  sleep(box){
    if(this.sleepAnchor!==this.date){this.sleepAnchor=this.date;this.sleepDate=this.date;}
    const date=this.sleepDate, weekday=new Date(date+"T12:00:00Z").getUTCDay();
    const first=shiftDate(date,-((weekday+6)%7)),last=shiftDate(first,6),c=this.calendar;
    const nav=box.createDiv({cls:"cw-week-nav"});
    const previous=btn(nav,"‹",()=>{this.sleepDate=shiftDate(date,-7);this.render();});previous.setAttr("aria-label","Previous week of sleep");
    nav.createEl("strong",{text:this.short(first)+" — "+this.short(last)});
    const next=btn(nav,"›",()=>{this.sleepDate=shiftDate(date,7);this.render();});next.setAttr("aria-label","Next week of sleep");
    const target=this.calendar.plugin.settings.plugin?.sleepTarget;
    if (target?.bed && target?.wake) box.createEl("small",{text:"Goal · bedtime "+target.bed+" · wake up "+target.wake});
    const today=day(Date.now()), historical=last<today;
    const key=first+"/"+(historical?today:(c.localModel?.updated||c.week.updated));
    const cache=c.plugin.sleepCache||=new Map();
    this.sleepDeferred=historical && !cache.has(key) && (!this.deskVisible || c.expanded);
    if(this.sleepDeferred)return;
    if(this.sleepKey!==key){
      this.sleepKey=key;this.sleepData=null;this.sleepError=null;
      if(c.localModel?.sleepWeek?.monday===first)cache.set(key,Promise.resolve(c.localModel.sleepWeek));
      if(!cache.has(key)){
        if(cache.size>=10)cache.delete(cache.keys().next().value);
        const local=c.localModel?.calendarSchema&&first>day(Date.now());
        if(!local && c.plugin.calendarSyncMode && c.plugin.calendarSyncMode!=="immediate" && !c.plugin.syncingCalendar){
          this.sleepKey=null;
          btn(box,"Sync to load sleep data",()=>c.plugin.syncCalendar());
          return;
        }
        cache.set(key,c.plugin.command([local?"snapshot-sleep":"sleep-week",first]).catch(err=>{cache.delete(key);throw err;}));
      }
      cache.get(key).then(data=>{if(this.sleepKey===key){this.sleepData=data;this.render();}})
        .catch(err=>{if(this.sleepKey===key){this.sleepError=err.message;this.render();}});
    }
    if(!this.sleepData){
      box.createEl("small",{text:this.sleepError||"Loading sleep data…"});
      if(this.sleepError)btn(box,"Retry",()=>{this.sleepKey=null;this.render();});
      return;
    }
    const rows=this.sleepData.days,selected=rows.find(r=>r.date===date);
    const duration=m=>[m>=60?Math.floor(m/60)+" hr":"",m%60?m%60+" min":""].filter(Boolean).join(" ")||"0 min";
    const strip=box.createDiv({cls:"cw-sleep-week"});
    for(const r of rows){
      const b=btn(strip,"",()=>{this.sleepDate=r.date;this.render();},"cw-sleep-day");
      b.setAttr("aria-pressed",String(r.date===date));
      b.createEl("small",{text:stamp(r.date+"T12:00:00Z",{weekday:"short"})+" "+r.date.slice(-2)});
      const bar=b.createDiv({cls:"cw-sleep-bar"}),v=r.done.total;
      bar.createSpan().style.width=Math.min(100,v/480*100)+"%";
      b.createSpan({text:v?duration(v):r.plan.total?"Plan":"—"});
    }
    if(!selected)return;
    const done=selected.done,plan=selected.plan,log=done.total?done:plan;
    box.createEl("strong",{text:this.short(date)+(done.total?" · recorded in TickTick":plan.total?" · scheduled":" · no entry")});
    if(log.total){
      const metrics=box.createDiv({cls:"cw-sleep-metrics"});
      for(const [name,val] of [["Bedtime",log.bed],["Wake-up time",log.wake],["Total",duration(log.total)]]){
        const pair=metrics.createDiv();pair.createEl("small",{text:name});pair.createEl("strong",{text:val||"—"});
      }
      if(log.spans.length>1)box.createEl("small",{text:log.spans.map(([a,b])=>clock(a)+"–"+clock(b)).join(" · ")});
    }
    const recorded=rows.filter(r=>r.done.total),sum=recorded.reduce((n,r)=>n+r.done.total,0);
    if(recorded.length){
      box.createEl("small",{text:"Weekly total: "+duration(sum)+" · average "+duration(Math.round(sum/recorded.length))+" per recorded day · "+recorded.length+" of 7"});
      const nights=recorded.filter(r=>r.done.bed&&r.done.wake);
      if(nights.length){
        const average=field=>{
          const minutes=nights.map(r=>{const [h,m]=r.done[field].split(":").map(Number);return (h>=18?h-24:h)*60+m;});
          return weekTime((Math.round(minutes.reduce((a,b)=>a+b,0)/minutes.length)+1440)%1440);
        };
        box.createEl("small",{text:"Average bedtime: "+average("bed")+" · wake-up time: "+average("wake")});
      }
    }
  }
  food(box){
    const meals=this.journal.days[this.date]?.meals||{};
    if(this.date!==day(Date.now()))box.createEl("small",{text:this.short(this.date)});
    const list=box.createDiv({cls:"cw-meals"});
    for(const name of MEALS){const value=meals[name],logged=name in meals;
      const b=btn(list,"",()=>this.editMeal(name),"cw-meal");b.disabled=this.date>day(Date.now());
      const caption=b.createSpan({cls:"cw-meal-name"});setIcon(caption.createSpan(),{"Завтрак":"sunrise","Обед":"sun","Ужин":"sunset"}[name]);caption.createSpan({text:mealLabels[name]});b.createEl("small",{text:logged?(value==null?"Recorded":value+" kcal"):"—"});b.classList.toggle("cw-logged",logged);}
    const values=Object.values(meals),counted=values.filter(Number.isFinite);
    const total=counted.reduce((sum,n)=>sum+n,0),unknown=values.length-counted.length;
    const configPath="Sport/nutrition.md";
    const profile=this.app.metadataCache.getCache(configPath)?.frontmatter;
    const target=calorieTarget(profile,this.date);
    const summary=box.createDiv({cls:"cw-nutrition"});
    const head=summary.createDiv({cls:"cw-nutrition-head"});
    head.createEl("strong",{text:target?"Weight gain target · ≈ "+target.toLocaleString("en-GB")+" kcal":"Daily calories"});
    btn(head,"Estimate",()=>this.app.workspace.openLinkText(configPath,""));
    if(target){
      const bar=summary.createEl("progress",{attr:{max:String(target),value:String(Math.min(total,target)),"aria-label":"Logged daily calories"}});
      bar.setAttr("aria-valuetext","Logged: "+total+" kcal, target "+target+" kcal");
    }
    const recorded=counted.length?"Logged: "+total.toLocaleString("en-GB")+" kcal":"No calories logged yet";
    summary.createEl("small",{text:recorded+(unknown?" · missing calorie counts: "+unknown:"")});
  }
  editMeal(name){
    const date=this.date,meals=this.journal.days[date]?.meals||{};
    const m=new Modal(this.app);m.open();m.modalEl.addClass("cw-meal-dialog");
    m.setTitle(mealLabels[name]+" · "+this.short(date));
    const form=m.contentEl.createEl("form",{cls:"cw-meal-form"});
    const label=form.createEl("label");label.createSpan({text:"Calories"});
    const field=label.createDiv({cls:"cw-calorie-field"});
    const input=field.createEl("input",{attr:{type:"number",min:"0",step:"1",placeholder:"Optional",inputmode:"numeric"}});
    field.createSpan({text:"kcal"});input.value=meals[name]??"";
    const actions=form.createDiv({cls:"cw-meal-actions"});
    if(name in meals)btn(actions,"Uncheck",async()=>{
      await this.store(j=>{if(j.days[date]?.meals)delete j.days[date].meals[name];});m.close();
    });
    const save=actions.createEl("button",{cls:"jd-button mod-cta",text:"Done",attr:{type:"submit"}});
    form.onsubmit=async e=>{
      e.preventDefault();if(save.disabled||!form.reportValidity())return;
      save.disabled=true;
      try{await this.store(j=>{const r=j.days[date]||={};r.meals||={};r.meals[name]=input.value===""?null:input.valueAsNumber;});m.close();}
      catch(err){new Notice(err.message);save.disabled=false;}
    };
    input.focus();
  }
  activity(box){
    const activity=this.calendar.activity;
    if(!activity){box.createEl("small",{text:"Refresh the dashboard to see study history."});return;}
    const end=activity.end;
    const [year,month]=end.split("-").map(Number);
    const firstMonth=new Date(Date.UTC(year,month-12,1)).toISOString().slice(0,10);
    const coverage=activity.start||shiftDate(end,-29);
    const start=coverage>firstMonth?coverage:firstMonth;
    const filter=this.activityFilter||"all",byDate=new Map();
    for(const [key,label] of TRACKS){
      if(filter!=="all"&&filter!==key)continue;
      for(const record of activity.rows[key]||[]){
        if(record.date<start||record.date>end)continue;
        if(!byDate.has(record.date))byDate.set(record.date,[]);
        byDate.get(record.date).push({record,label});
      }
    }
    const header=box.createDiv({cls:"cw-map-head"});
    header.append(box.querySelector("h3"));
    const select=header.createEl("select",{attr:{"aria-label":"Study area"}});
    for(const [key,label] of [["all","All areas"],...TRACKS])select.createEl("option",{text:label,attr:{value:key}});
    select.value=filter;select.onchange=()=>{this.activityFilter=select.value;this.activityDate=null;this.render();};
    const summary=box.createDiv({cls:"cw-map-summary"});
    summary.createEl("strong",{text:"Study days · "+byDate.size});
    summary.createEl("small",{text:this.short(start)+"/"+start.slice(0,4)+" — "+this.short(end)+"/"+end.slice(0,4)});
    const scroll=box.createDiv({cls:"cw-map-scroll"});
    const grid=scroll.createDiv({cls:"cw-map"});
    const tracks=["1.55rem"];
    const place=(cell,col,row)=>{cell.style.gridColumn=String(col);cell.style.gridRow=String(row);};
    ["Mon","Wed","Fri","Sun"].forEach((name,i)=>place(grid.createEl("small",{cls:"cw-map-day",text:name}),1,1+2*i));
    let col=2;
    for(let date=start.slice(0,7)+"-01";date<=end;){
      const [y,m]=date.split("-").map(Number);
      const offset=(new Date(Date.UTC(y,m-1,1)).getUTCDay()+6)%7;
      const days=new Date(Date.UTC(y,m,0)).getUTCDate();
      const weeks=Math.ceil((offset+days)/7);
      if(col>2){tracks.push("var(--cw-month-gap)");col++;}
      tracks.push("repeat("+weeks+",minmax(var(--cw-cell-min),1fr))");
      const caption=grid.createEl("small",{cls:"cw-map-month",text:stamp(date+"T12:00:00Z",{month:"short"}).replace(".","")});
      caption.style.gridColumn=col+" / span "+weeks;caption.style.gridRow="8";
      for(let n=0;n<days;n++){
        const iso=date.slice(0,8)+String(n+1).padStart(2,"0");
        const records=byDate.get(iso)||[],index=offset+n;
        const cell=records.length?grid.createEl("button",{attr:{type:"button","aria-label":this.short(iso)+" · entries: "+records.length,"aria-pressed":String(this.activityDate===iso)}}):grid.createSpan();
        cell.addClass("cw-map-cell");cell.dataset.date=iso;
        cell.dataset.level=iso<start||iso>end?"outside":String(Math.min(4,records.length));
        place(cell,col+Math.floor(index/7),1+index%7);
        if(records.length)cell.onclick=()=>{this.activityDate=iso;this.render();};
      }
      col+=weeks;date=new Date(Date.UTC(y,m,1)).toISOString().slice(0,10);
    }
    grid.style.gridTemplateColumns=tracks.join(" ");
    const oldOffset=this.mapOffset;
    scroll.scrollLeft=oldOffset??scroll.scrollWidth;
    scroll.onscroll=()=>{this.mapOffset=scroll.scrollLeft;};
    const footer=box.createDiv({cls:"cw-map-footer"});
    btn(footer,"DevOps stages and practice",()=>this.app.workspace.openLinkText("Learning/DevOps/devops-progress.base",""));
    const legend=footer.createDiv({cls:"cw-map-legend",attr:{"aria-label":"Number of entries per day, from zero to four or more"}});
    legend.createEl("small",{text:"0"});
    for(let i=0;i<=4;i++)legend.createSpan({cls:"cw-map-cell"}).dataset.level=String(i);
    legend.createEl("small",{text:"4+ entries"});
    const selected=byDate.get(this.activityDate);
    if(selected){
      const details=box.createDiv({cls:"cw-links"});
      details.createEl("strong",{text:this.short(this.activityDate)});
      for(const {record:r,label} of selected){
        const b=btn(details,r.title,()=>r.path?this.app.workspace.openLinkText(r.path,""):this.openTask(r));
        b.setAttr("aria-label",label+" · "+r.title);
      }
    }
  }
};
