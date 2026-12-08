const {isNote}=require("./calendar-bulk-extra");
const MODEL="JERY/dashboard/study-data.json";

function searchText(text) {
  return String(text??"").normalize("NFC").toLocaleLowerCase("ru").replaceAll("ё", "е").trim();
}

function taskLink(vault,id,at="") {
  if(typeof id!=="string"||!id||id.startsWith("local-"))return null;
  const url=new URL("obsidian://jery-dashboard");
  url.search=new URLSearchParams({vault,jeryTask:id,at:at??""}).toString();
  return url.href;
}

module.exports=({MarkdownRenderChild,Modal,btn,day,setIcon,taskSchedule,projectName,projectOrder=[],routineId})=>{
  function dot(parent,color){
    const mark=parent.createSpan({cls:"tb-dot",attr:{"aria-hidden":"true"}});
    if(color)mark.style.backgroundColor=color;
  }
  function projectLabel(parent,name,color){
    const label=parent.createSpan({cls:"tb-project-label"});
    dot(label,color);label.createSpan({text:projectName(name)});
  }
  function detail(el,task,at,plugin,leaf,color,close=()=>{}){
    el.empty();
    el.style.setProperty("--tb-card-accent",color || "var(--interactive-accent)");
    const note=isNote(task),header=el.createDiv({cls:"tb-detail-head"});
    setIcon(header.createSpan({attr:{"aria-hidden":"true"}}),note?"sticky-note":"list-checks");
    projectLabel(header.createEl("small"),task.project||(note?"Note":"Task"),color);
    el.createEl("h3",{text:task.title});
    const meta=note?[taskSchedule(task,at),"Note"]:[taskSchedule(task,at),task.priorityLabel,({0:"Open",2:"Completed","-1":"Cancelled"})[task.status]];
    el.createDiv({cls:"tb-detail-meta",text:meta.filter(Boolean).join(" · ")});
    plugin.renderTaskDescription(el,task.body,"tb-description");
    if(task.items?.length){
      const section=el.createEl("section");
      section.createEl("h4",{text:"Checklist · "+task.items.filter(i=>i.done).length+" / "+task.items.length});
      for(const item of task.items){
        const row=section.createDiv({cls:"tb-check"});setIcon(row.createSpan(),item.done?"square-check":"square");row.createSpan({text:item.title});
      }
    }
    const actions=el.createDiv({cls:"jd-links"});
    const related=task.card||task.related;
    if(related)btn(actions,"Study and projects",()=>{close();return plugin.openDestination(leaf,"jeryCard",related);});
    const url="https://ticktick.com/webapp/#p/"+encodeURIComponent(task.pid)+"/tasks/"+encodeURIComponent(task.id);
    btn(actions,"Open in TickTick",()=>require("electron").shell.openExternal(url));
  }
  function openCard(plugin,leaf,task,at,color){
    const m=new Modal(plugin.app);m.open();m.containerEl.addClass("tb-card-dialog");
    if(color&&CSS.supports("color",color))m.modalEl.style.setProperty("--tb-card-accent",color);
    m.modalEl.setAttr("aria-label",task.title);m.contentEl.addClass("tb-detail");detail(m.contentEl,task,at,plugin,leaf,color,()=>m.close());
  }
  class Browser extends MarkdownRenderChild {
    constructor(el,plugin){super(el);this.plugin=plugin;this.app=plugin.app;this.key="jery-task-list/"+this.app.vault.getName();
      this.list=localStorage.getItem(this.key)||"all";this.query="";this.revision=0;}
    onload(){
      this.route=this.plugin.routes?.bind(this,
        ()=>({list:this.list,task:this.selected||"",query:this.query}),
        state=>{
          this.list=this.nav.some(n=>n.id===state.list)?state.list:"all";
          localStorage.setItem(this.key,this.list);
          this.selected=state.task||null;
          this.query=typeof state.query==="string"?state.query:"";
          this.search.value=this.query;
          this.showList();
        });
      const update=file=>{if(file.path===MODEL)this.loadModel();};
      for(const event of ["create","modify"])this.registerEvent(this.app.vault.on(event,update));
      this.register(()=>this.revision++);this.loadModel();
    }
    async loadModel(){
      const rev=++this.revision;
      try{const model=await this.plugin.readModel();if(rev!==this.revision)return;this.model=model;this.render();}
      catch{if(rev===this.revision)this.containerEl.setText("Task snapshot unavailable.");}
    }
    render(){
      const root=this.containerEl;root.empty();root.addClass("tb-browser");
      const layout=root.createDiv({cls:"tb-layout"}),nav=layout.createEl("nav",{cls:"tb-nav",attr:{"aria-label":"Task lists"}});
      const center=layout.createEl("section",{cls:"tb-center"});
      const toolbar=center.createDiv({cls:"tb-toolbar"});
      this.heading=toolbar.createEl("h3");
      const search=this.search=toolbar.createEl("input",{cls:"tb-search",attr:{type:"search","aria-label":"Search this list",placeholder:"Search within list"}});search.value=this.query;
      this.feed=center.createDiv({cls:"tb-feed"});this.pane=layout.createEl("aside",{cls:"tb-detail",attr:{"aria-label":"Selected task"}});
      const today=day(Date.now()),week=this.model.week;
      const dates=new Map();
      for(const d of (week.days||[]).filter(d=>d.date>=today))for(const entry of d.entries){
        if(!dates.has(entry.id))dates.set(entry.id,{date:d.date,at:entry.at});
      }
      this.tasks=Object.values(this.model.tasks).filter(t=>t.status===0).map(t=>{
        const next=dates.get(t.id);return {t,date:next?.date||(t.start?day(t.start):""),at:next?.at||""};
      }).sort((a,b)=>(a.date||"9999").localeCompare(b.date||"9999")||(Number(a.at)||0)-(Number(b.at)||0)||b.t.priority-a.t.priority||a.t.title.localeCompare(b.t.title,"ru"));
      const projects={...week.projects};for(const {t} of this.tasks)projects[t.pid]??=t.project;
      const extra=Object.keys(projects).filter(id=>!projectOrder.includes(id)&&id!==routineId);
      const ordered=[...projectOrder,...extra,routineId].filter(id=>id in projects);
      const choices=[["all","All Tasks"],["today","Today"],["undated","No Date"],...ordered.map(id=>[id,projectName(projects[id])])];
      if(!choices.some(([id])=>id===this.list))this.list="all";
      this.nav=[];
      for(const [id,label] of choices){
        const rows=this.tasks.filter(r=>id==="all"||(id==="today"?r.date===today:id==="undated"?!r.date:r.t.pid===id));
        const b=btn(nav,"",()=>{
          const changed=this.list!==id;
          this.list=id;localStorage.setItem(this.key,id);this.selected=null;this.query="";search.value="";
          this.showList();
          if(changed){
            this.heading.firstElementChild?.classList.add("jd-panel-enter");
            this.route?.changed();
          }else this.route?.replace();
        },"tb-list");
        dot(b,week.colors?.[id]);
        b.createSpan({text:label});b.createEl("small",{text:String(rows.length)});
        this.nav.push({id,label,rows,b});
      }
      search.oninput=()=>{this.query=search.value;this.showList();this.route?.replace();};
      this.showList();
      if(this.routeReady)this.route?.replace();
      else{this.routeReady=true;this.route?.ready();}
    }
    showList(){
      const selected=this.nav.find(n=>n.id===this.list);
      for(const {b,id} of this.nav)b.setAttr("aria-pressed",String(this.list===id));
      this.heading.empty();
      if(this.list in this.model.week.projects)projectLabel(this.heading,selected.label,this.model.week.colors?.[this.list]);
      else this.heading.createSpan({text:selected.label});
      this.feed.empty();
      const q=searchText(this.query);
      const rows=selected.rows.filter(({t})=>!q||searchText(t.title).includes(q));
      let prev=null,items;const today=day(Date.now());
      for(const {t,date,at} of rows){
        if(date!==prev){
          const group=this.feed.createEl("section",{cls:"tb-day"});
          if(this.list!=="today"&&this.list!=="undated")group.createEl("h4",{text:!date?"No Date":date===today?"Today":new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(date))});
          items=group.createDiv({cls:"tb-entries"});prev=date;
        }
        const b=btn(items,"",()=>{
          const changed=this.selected!==t.id;
          this.pick(t,at);
          if(changed){
            this.pane.querySelector("h3")?.classList.add("jd-panel-enter");
            this.route?.changed();
          }
          if(getComputedStyle(this.pane).display==="none")openCard(this.plugin,this.app.workspace.activeLeaf,t,at,this.model.week.colors?.[t.pid]);
        },"tb-entry");
        if(this.model.week.colors?.[t.pid])b.style.setProperty("--task-border",this.model.week.colors[t.pid]);
        b.dataset.task=t.id;b.createSpan({cls:"tb-name",text:t.title});
        const showProject=this.list!==t.pid&&t.project;
        const info=[date?(taskSchedule(t,at)||"").split(" · ").slice(1).join(" · "):"",t.priorityLabel];
        if(t.items?.length)info.push("Steps "+t.items.filter(i=>i.done).length+"/"+t.items.length);
        const suffix=info.filter(Boolean).join(" · ");
        if(showProject||suffix){
          const meta=b.createEl("small");
          if(showProject)projectLabel(meta,t.project,this.model.week.colors?.[t.pid]);
          if(suffix)meta.appendText((showProject?" · ":"")+suffix);
        }
      }
      const current=rows.find(r=>r.t.id===this.selected)||rows[0];
      if(current)this.pick(current.t,current.at);
      else{this.selected=null;this.pane.empty();this.feed.createEl("p",{text:q?"No matches":"No open tasks in this list yet."});}
    }
    pick(task,at){
      this.selected=task.id;
      for(const b of this.feed.querySelectorAll(".tb-entry"))b.setAttr("aria-pressed",String(b.dataset.task===task.id));
      detail(this.pane,task,at,this.plugin,this.app.workspace.activeLeaf,this.model.week.colors?.[task.pid]);
    }
  }
  return {Browser,openCard,detail,taskLink};
};
module.exports.searchText=searchText;
module.exports.taskLink=taskLink;
