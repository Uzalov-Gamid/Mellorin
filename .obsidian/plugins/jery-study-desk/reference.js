const defaultGroups = [
  ["Study", "DevOps", "terminal", "Linux · networks · containers"],
  ["Study", "School 21", "layers", "Projects · SQL · practice maps"],
  ["Study", "English", "languages", "English · vocabulary and lessons"],
  ["Study", "Arabic", "book-open", "Arabic · Tajweed · lesson payments"],
  ["Study", "College", "graduation-cap", "College · grades and retakes"],
  ["Study", "C", "code", "Systems programming"],
  ["Personal", "Profile & Goals", "compass", "Profile · goals · personal notes"],
  ["Personal", "Finance", "wallet", "Money · subscriptions"],
  ["Personal", "Sport", "activity", "Gym · measurements · nutrition"],
  ["Personal", "Career", "briefcase", "Résumé and career"],
  ["Workspace", "JERY", "bot", "Rules · processes · instructions"],
  ["Workspace", "Templates", "copy", "Note templates"],
  ["Workspace", "Dashboard", "layout-dashboard", "Pages · data · scripts"],
  ["Workspace", "Obsidian", "settings", "Settings · plugins · appearance"],
  ["Workspace", "Other Files", "folder", "Other vault files"],
];
const fileTypes = new Map([
  ["Конспекты","Study notes"], ["Заметки и реестры","Notes and registers"],
  ["Правила и процессы","Rules and processes"], ["Материалы и вложения","Materials and attachments"],
  ["Шаблоны","Templates"], ["Служебные файлы","System files"]
]);
const dataOnly = new Set(["JERY/dashboard-week.md", "JERY/dashboard/study-data.json"]);
const normalize = value => String(value ?? "").normalize("NFC").toLowerCase().replace(/ё/g, "е");
const cleanLabel = value => String(value).replace(/\p{RGI_Emoji}/gv, "").replace(/ {2,}/g, " ").trim();
const collate = new Intl.Collator("ru", {numeric:true});
function folderGroup(parts, section, registry, iconIds) {
  const id = parts.join("/") + "/";
  if (!registry.has(id)) {
    const folder = parts[parts.length-1];
    const name = cleanLabel(folder.replace(/[-_]+/g, " ")) || "Folder";
    const label = name[0].toLocaleUpperCase() + name.slice(1);
    const slug = normalize(name).replace(/ +/g, "-");
    const fallback = {Study:"book-open", Personal:"notebook", Workspace:"folder"};
    const icon = iconIds.has(slug) ? slug : fallback[section];
    registry.set(id, [section, label, icon, folder]);
  }
  return id;
}
function classify(p, configDir, registry, iconIds) {
  if (p.startsWith(configDir + "/")) return "Obsidian";
  if (p.startsWith("Learning/DevOps/school21/")) return "School 21";
  const parts = p.split("/");
  const [folder, subject] = parts;
  if (folder === "Learning") {
    if (parts.length < 3) return folderGroup([folder], "Study", registry, iconIds);
    if (registry.get(subject)?.[0] === "Study") return subject;
    return folderGroup(parts.slice(0,2), "Study", registry, iconIds);
  }
  if (folder === "Me") {
    if (parts.length > 2) return folderGroup(parts.slice(0,2), "Personal", registry, iconIds);
    return subject === "subscriptions.md" ? "Finance" : "Profile & Goals";
  }
  if (folder === "dashboard.md" || /^JERY\/(dashboard(?:\/|-)|refresh-dashboard)/.test(p)) return "Dashboard";
  if (folder === "AGENTS.md" || folder === "JERY") return "JERY";
  if (["Career","Sport","Templates"].includes(folder)) return folder;
  return parts.length > 1 ? folderGroup([folder], "Workspace", registry, iconIds) : "Other Files";
}
function kind(p, configDir) {
  if (p.startsWith(configDir + "/") || dataOnly.has(p) || /\.(py|json|command)$/.test(p)) return "System files";
  if (p.startsWith("Templates/")) return "Templates";
  if (!p.endsWith(".md")) return "Materials and attachments";
  if (/\/Learning\//.test("/"+p) && /\/(?:notes\/|stage-|lab-|topic-|extra-|chunks-|\d{4}-\d\d-\d\d-)/.test(p)) return "Study notes";
  if (/\/(?:AGENTS|README|process|plan|map|roadmap)\.md$/.test("/"+p) || p.startsWith("JERY/")) return "Rules and processes";
  return "Notes and registers";
}

module.exports = ({MarkdownRenderChild, Modal, setIcon, getIconIds, Notice}) => class Archive extends MarkdownRenderChild {
  constructor(el, app, routes) { super(el); this.app=app; this.routes=routes; this.bodies=new Map(); this.revision=0; }
  onload() {
    const root=this.containerEl;
    root.addClass("jr-archive");
    const toolbar=root.createDiv({cls:"jr-toolbar"});
    const search=toolbar.createDiv({cls:"jr-search"});
    setIcon(search.createSpan(),"search");
    this.input=search.createEl("input",{attr:{type:"search", placeholder:"Find a file in MainStorage…", "aria-label":"Search files"}});
    this.type=toolbar.createEl("select",{attr:{"aria-label":"File type"}});
    this.type.createEl("option",{text:"All types",value:""});
    for (const value of fileTypes.values())
      this.type.createEl("option",{text:value,value});
    this.result=toolbar.createEl("small",{attr:{"aria-live":"polite"}});
    this.board=root.createDiv(); this.selection=""; this.files=[];
    this.groups=new Map();
    this.iconIds=new Set(getIconIds().map(id=>id.replace(/^lucide-/,"")));
    this.route=this.routes?.bind(this,
      ()=>({group:this.selection,query:this.input.value,type:this.type.value}),
      state=>{
        this.selection=this.files.some(f=>f.group===state.group)?state.group:"";
        this.input.value=typeof state.query==="string"?state.query:"";
        const type=fileTypes.get(state.type)||state.type;
        this.type.value=Array.from(this.type.options).some(o=>o.value===type)?type:"";
        return this.draw();
      });
    const filter=()=>{this.draw();this.route?.replace();};
    this.registerDomEvent(this.input,"input",filter);
    this.registerDomEvent(this.type,"change",filter);
    const vault=this.app.vault;
    let timer;
    const changed=(file,oldPath)=>{
      this.bodies.delete(file.path); if(oldPath)this.bodies.delete(oldPath);
      clearTimeout(timer); timer=setTimeout(()=>this.loadFiles(),150);
    };
    for(const event of ["create","delete","rename","modify"]) this.registerEvent(vault.on(event,changed));
    this.registerEvent(this.app.metadataCache.on("changed",file=>changed(file)));
    this.registerEvent(vault.on("raw",path=>{
      if(path.startsWith(vault.configDir+"/"))changed({path});
    }));
    this.register(()=>{this.closed=true; this.revision++; clearTimeout(timer);});
    this.loadFiles();
  }
  async loadFiles(){
    const generation=this.generation=(this.generation||0)+1;
    const vault=this.app.vault;
    const hidden=[];
    const walk=async dir=>{
      const children=await vault.adapter.list(dir);
      hidden.push(...children.files.filter(p=>!p.split("/").pop().startsWith(".")));
      await Promise.all(children.folders.filter(p=>!p.split("/").pop().startsWith(".")).map(walk));
    };
    try{await walk(vault.configDir);}catch{if(!this.closed)new Notice("Some Obsidian settings are unavailable.");}
    if(this.closed||generation!==this.generation)return;
    this.groups=new Map(defaultGroups.map(group=>[group[1],group]));
    const visible=vault.getFiles();
    this.files=[...visible.map(f=>this.describe(f.path,f)),...hidden.map(p=>this.describe(p,null))];
    if(this.selection && !this.files.some(f=>f.group===this.selection))this.selection="";
    this.files.sort((a,b)=>collate.compare(a.title,b.title)||collate.compare(a.path,b.path));
    await this.draw();
    if(this.closed||generation!==this.generation)return;
    if(this.routeReady)this.route?.replace();
    else{this.routeReady=true;this.route?.ready();}
  }
  selectGroup(group){
    if(this.selection===group)return;
    this.selection=group;this.draw(true);this.route?.changed();
  }
  describe(path,file){
    const group=classify(path,this.app.vault.configDir,this.groups,this.iconIds), type=kind(path,this.app.vault.configDir);
    const name=path.split("/").pop();
    const cache=file && !dataOnly.has(path) ? this.app.metadataCache.getFileCache(file) : null;
    const fm=cache?.frontmatter;
    const title=cleanLabel(fm?.title||cache?.headings?.find(h=>h.level===1)?.heading||fm?.topic||name)||cleanLabel(name)||"File";
    const labels=this.groups.get(group);
    return {path,file,title,group,type,key:normalize([title,path,type,...labels,fm?.aliases||""].join(" "))};
  }
  async draw(entered=false){
    const rev=++this.revision;
    const terms=normalize(this.input.value.trim()).split(/\s+/).filter(Boolean);
    let rows=this.files.filter(r=>(!this.selection||r.group===this.selection)&&(!this.type.value||r.type===this.type.value));
    if(terms.length){
      rows=(await Promise.all(rows.map(async r=>{
        if(terms.every(t=>r.key.includes(t)))return r;
        if(r.file?.extension!=="md"||dataOnly.has(r.path))return;
        if(!this.bodies.has(r.path))this.bodies.set(r.path,this.app.vault.cachedRead(r.file).then(normalize).catch(()=>""));
        const body=await this.bodies.get(r.path);
        if(terms.every(t=>r.key.includes(t)||body.includes(t)))return r;
      }))).filter(Boolean);
    }
    if(this.closed||rev!==this.revision)return;
    const board=this.board; board.empty(); this.result.textContent="Files · "+rows.length;
    if(this.selection){
      const back=board.createEl("button",{cls:"jd-button jr-back",text:"‹ All sections"});
      back.onclick=()=>this.selectGroup("");
    }
    if(!rows.length){board.createEl("p",{text:"No files match your search."});return;}
    for(const section of ["Study","Personal","Workspace"]){
      const visible=[...this.groups].filter(([id,[s]])=>s===section && rows.some(r=>r.group===id));
      if(!visible.length)continue;
      board.createEl("h3",{text:section,cls:entered&&!this.selection?"jr-section jd-panel-enter":"jr-section"});
      const grid=board.createDiv({cls:"jr-grid"});
      for(const [id,[,group,icon]] of visible){
        const files=rows.filter(r=>r.group===id);
        const card=grid.createEl("section",{cls:"jr-card",attr:{"data-section":section,"data-group":group}});
        if(entered&&this.selection)card.addClass("jd-panel-enter");
        const head=card.createEl("button",{cls:"jr-head",attr:{type:"button","aria-label":"All files · "+group}});
        setIcon(head.createSpan(),icon); head.createEl("strong",{text:group}); head.createEl("small",{text:String(files.length)});
        head.onclick=()=>this.selectGroup(id);
        const list=card.createDiv({cls:"jr-files"});
        for(const r of this.selection||terms.length||this.type.value?files:files.slice(0,3)){
          const b=list.createEl("button",{cls:"jr-file",attr:{type:"button","aria-label":r.title+" · "+r.path}});
          b.createSpan({text:r.title}); b.createEl("small",{text:r.path.split(".").pop().toUpperCase().slice(0,8)});
          b.onclick=e=>this.open(r,e.metaKey||e.ctrlKey).catch(()=>new Notice("Could not open the file."));
        }
        if(!this.selection&&!terms.length&&!this.type.value&&files.length>3){
          const more=card.createEl("button",{cls:"jr-more",text:"More "+(files.length-3)+" →"});
          more.onclick=head.onclick;
        }
      }
    }
  }
  async open(r,newTab){
    const app=this.app;
    if(r.file && !dataOnly.has(r.path) && app.viewRegistry.getTypeByExtension(r.file.extension)){
      await app.workspace.getLeaf(newTab?"tab":false).openFile(r.file); return;
    }
    const modal=new Modal(app);
    modal.titleEl.setText(r.title);
    modal.contentEl.createEl("p",{text:r.path,cls:"jr-path"});
    if(r.file && !dataOnly.has(r.path) && ["py","json","command","js","css"].includes(r.file.extension)){
      modal.contentEl.createEl("pre",{cls:"jr-code",text:await app.vault.cachedRead(r.file)});
    }
    const show=modal.contentEl.createEl("button",{cls:"jd-button",text:"Show in Finder"});
    show.onclick=()=>require("electron").shell.showItemInFolder(require("path").join(app.vault.adapter.getBasePath(),r.path));
    modal.open();
  }
};
