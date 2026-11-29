// Keep dashboard destinations in the same per-tab history as ordinary Obsidian files.
module.exports=function dashboardRoutes(plugin,keyboard){
  const workspace=plugin.app.workspace,slots=new Map(),windows=new Map();
  const field="jeryDashboardRoute";

  function attach(leaf){
    if(slots.has(leaf))return slots.get(leaf);
    if(!leaf.history?.pushState||!leaf.getHistoryState)return null;
    const slot={leaf,bindings:new Set(),pending:null,muted:0};
    slots.set(leaf,slot);
    const get=leaf.getHistoryState,set=leaf.setViewState;
    const ownGet=Object.hasOwn(leaf,"getHistoryState"),ownSet=Object.hasOwn(leaf,"setViewState");
    function activeBinding(){
      return [...slot.bindings].find(b=>b.ready&&b.path===leaf.view.file?.path&&b.root.isConnected&&b.root.getClientRects().length);
    }
    function capture(){
      const entry=get.call(leaf),binding=activeBinding();
      if(binding?.last)entry.state={...entry.state,state:{...entry.state.state,[field]:binding.last}};
      return entry;
    }
    function apply(){
      const binding=activeBinding(),target=slot.pending;
      if(!binding||target?.path!==binding.path)return;
      slot.pending=null;slot.muted++;
      try{binding.restore(target.route);binding.last=binding.read();}
      finally{slot.muted--;}
    }
    async function navigate(state,...args){
      if(leaf.working)return set.call(this,state,...args);
      const target=state.state?.[field];
      slot.pending=target?{path:state.state.file,route:target}:null;
      const result=await set.call(this,state,...args);
      apply();
      return result;
    }
    leaf.getHistoryState=capture;leaf.setViewState=navigate;
    slot.apply=apply;
    slot.cleanup=()=>{
      if(leaf.getHistoryState===capture){if(ownGet)leaf.getHistoryState=get;else delete leaf.getHistoryState;}
      if(leaf.setViewState===navigate){if(ownSet)leaf.setViewState=set;else delete leaf.setViewState;}
    };
    return slot;
  }

  function keydown(event){
    const mod=process.platform==="darwin"?event.metaKey&&!event.ctrlKey:event.ctrlKey&&!event.metaKey;
    if(!mod||event.shiftKey||event.altKey||event.isComposing||event.defaultPrevented)return;
    const code=event.code;
    const dir=code==="BracketLeft"?-1:code==="BracketRight"?1:0;
    if(!dir||event.target?.closest?.(".modal-container,[role=dialog]"))return;
    const leaf=workspace.activeLeaf,history=leaf?.history;
    if(!history||leaf.view.containerEl.ownerDocument!==event.currentTarget.document)return;
    event.preventDefault();event.stopImmediatePropagation();
    if(!event.repeat&&!leaf.working)void history.go(dir);
  }
  function connectWindows(){
    const live=new Set();
    workspace.iterateAllLeaves(leaf=>{
      live.add(leaf);attach(leaf);
      const win=leaf.view.containerEl.ownerDocument.defaultView;
      if(!windows.has(win)){
        win.addEventListener("keydown",keydown,true);
        win.document.addEventListener("keydown",keyboard);
        windows.set(win,true);
      }
    });
    for(const [leaf,slot] of slots)if(!live.has(leaf)){slot.cleanup();slots.delete(leaf);}
    for(const win of windows.keys())if(win.closed)windows.delete(win);
  }
  workspace.onLayoutReady(connectWindows);
  plugin.registerEvent(workspace.on("layout-change",connectWindows));
  plugin.register(()=>{
    for(const win of windows.keys()){
      win.removeEventListener("keydown",keydown,true);
      win.document.removeEventListener("keydown",keyboard);
    }
    for(const slot of slots.values())slot.cleanup();
    slots.clear();windows.clear();
  });
  function bind(component,read,restore){
    const root=component.containerEl;
    let slot;
    const binding={root,read,restore,last:null,ready:false};
    function update(push){
      if(!slot){
        workspace.iterateAllLeaves(leaf=>{if(leaf.view.containerEl.contains(root))slot=attach(leaf);});
        if(!slot)return;
        slot.bindings.add(binding);
        binding.path=slot.leaf.view.file?.path;
      }
      const route=read();
      if(!route)return;
      const last=binding.last;
      if(push&&binding.ready&&!slot.muted&&!slot.pending&&last&&root.getClientRects().length&&binding.path===slot.leaf.view.file?.path&&JSON.stringify(last)!==JSON.stringify(route)){
        const entry=slot.leaf.getHistoryState();
        entry.state={...entry.state,state:{...entry.state.state,[field]:last}};
        slot.leaf.history.pushState(entry);
      }
      binding.last=route;binding.ready=true;
      slot.apply();
    }
    component.register(()=>slot?.bindings.delete(binding));
    return {ready:()=>update(false),replace:()=>update(false),changed:()=>update(true)};
  }
  return {bind,group(leaf,action,push){
    const slot=attach(leaf);
    if(!slot)return action();
    const entry=leaf.getHistoryState();
    slot.muted++;
    try{return action();}
    finally{
      slot.muted--;
      if(push&&JSON.stringify(entry.state)!==JSON.stringify(leaf.getHistoryState().state))leaf.history.pushState(entry);
    }
  }};
};
