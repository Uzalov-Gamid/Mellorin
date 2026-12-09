// Pointer selection is local to one day. A draft owns its highlight until it closes.
const DAY=1440, STEP=15;
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const boundary=m=>clamp(Math.round(m/STEP)*STEP,0,DAY);
const slot=m=>clamp(Math.floor(m/STEP)*STEP,0,DAY-STEP);

function bindLane(lane,{date,signal,formatTime,open,plan,cancelPlan,hold,release}){
  if(signal.aborted)return;
  const doc=lane.ownerDocument, win=doc.defaultView, viewport=lane.closest(".wc-scroll");
  let gesture=null,preview=null,label=null,blockClickUntil=0,paintedStart,paintedEnd;
  const minuteAt=y=>{
    const rect=lane.getBoundingClientRect();
    return clamp((y-rect.top)*DAY/rect.height,0,DAY);
  };
  const blank=target=>!target.closest("button,a,input,select,textarea,.wc-zone,.wc-host,[role=button]");
  function clearPreview(){
    preview?.remove();preview=null;label=null;paintedStart=paintedEnd=undefined;
  }
  function paint(start,end){
    if(preview&&start===paintedStart&&end===paintedEnd)return;
    paintedStart=start;paintedEnd=end;
    if(!preview){
      preview=doc.createElement("div");preview.className="wc-range-preview";
      label=doc.createElement("span");preview.append(label);lane.append(preview);
    }
    const text=formatTime(start)+"–"+formatTime(end);
    if(label.textContent!==text)label.textContent=text;
    preview.style.top=(start/DAY*100)+"%";
    preview.style.height=((end-start)/DAY*100)+"%";
  }
  function range(g){
    const a=boundary(g.origin), b=boundary(minuteAt(g.y));
    const start=a===b?slot(g.origin):Math.min(a,b);
    return [start,a===b?start+STEP:Math.max(a,b)];
  }
  function endGesture(keep=false){
    const g=gesture;
    if(!g)return;
    gesture=null;
    win.clearTimeout(g.timer);win.cancelAnimationFrame(g.frame);g.listeners.abort();
    g.resize?.disconnect();
    if(lane.hasPointerCapture?.(g.id))lane.releasePointerCapture(g.id);
    if(!keep)clearPreview();
    if(release)win.setTimeout(release,0);
  }
  function cancel(){
    if(gesture?.active)blockClickUntil=Date.now()+650;
    endGesture();
  }
  function beginDraft(start,end){
    paint(start,end);
    const owned=preview;
    const onClose=()=>{if(owned===preview)clearPreview();else owned.remove();};
    try{open({anchor:owned,date:lane.dataset.date||date,start,end,onClose});}
    catch(error){onClose();throw error;}
  }
  function scrollEdge(){
    const g=gesture;
    if(!g?.active||g.frame||!viewport||!g.moved)return;
    const rect=viewport.getBoundingClientRect();
    const top=Math.max(rect.top,viewport.querySelector(".wc-head")?.getBoundingClientRect().bottom??rect.top);
    const zone=32;
    const delta=g.y<top+zone?-clamp((top+zone-g.y)/2,0,14):
      g.y>rect.bottom-zone?clamp((g.y-rect.bottom+zone)/2,0,14):0;
    if(!delta||delta<0&&viewport.scrollTop<=0||delta>0&&viewport.scrollTop>=viewport.scrollHeight-viewport.clientHeight-1)return;
    g.frame=win.requestAnimationFrame(()=>{
      if(gesture!==g)return;
      g.frame=0;viewport.scrollTop+=delta;paint(...range(g));scrollEdge();
    });
  }
  function activate(g){
    if(gesture!==g||g.active)return;
    g.active=true;cancelPlan();
    try{lane.setPointerCapture(g.id);}catch{/* Pointer events can be synthetic or already cancelled. */}
    paint(...range(g));
    g.resize=new win.ResizeObserver(()=>{if(gesture===g)paint(...range(g));});
    g.resize.observe(lane);
  }
  lane.addEventListener("pointerdown",event=>{
    if(gesture||!event.isPrimary||event.button!==0||event.ctrlKey||event.metaKey||event.altKey||!blank(event.target))return;
    blockClickUntil=0;cancelPlan();clearPreview();
    const touch=event.pointerType==="touch";
    const listeners=new win.AbortController();
    const g=gesture={id:event.pointerId,origin:minuteAt(event.clientY),x:event.clientX,y:event.clientY,
      firstY:event.clientY,active:false,moved:false,listeners,timer:0,frame:0};
    const opts={signal:listeners.signal,capture:true};
    hold?.();
    if(touch)g.timer=win.setTimeout(()=>activate(g),400);
    doc.addEventListener("pointerdown",e=>{if(e.pointerId!==g.id)cancel();},opts);
    doc.addEventListener("pointermove",e=>{
      if(e.pointerId!==g.id)return;
      g.y=e.clientY;
      const dx=Math.abs(e.clientX-g.x),dy=Math.abs(g.y-g.firstY);
      if(!g.active){
        if(touch){if(Math.max(dx,dy)>7)endGesture();return;}
        if(dy<5)return;
        activate(g);
      }
      g.moved=true;e.preventDefault();paint(...range(g));scrollEdge();
    },opts);
    doc.addEventListener("touchmove",e=>{
      if(e.touches.length!==1){cancel();return;}
      if(g.active)e.preventDefault();
    },{...opts,passive:false});
    doc.addEventListener("pointerup",e=>{
      if(e.pointerId!==g.id)return;
      g.y=e.clientY;
      if(!g.active&&!touch&&Math.abs(g.y-g.firstY)>=5)activate(g);
      if(!g.active){endGesture();return;}
      const [start,end]=range(g);
      blockClickUntil=Date.now()+650;
      e.preventDefault();endGesture(true);beginDraft(start,end);
    },opts);
    doc.addEventListener("fullscreenchange",cancel,opts);
    doc.addEventListener("pointercancel",e=>{if(e.pointerId===g.id)cancel();},opts);
    lane.addEventListener("lostpointercapture",e=>{if(e.pointerId===g.id)cancel();},opts);
    win.addEventListener("blur",e=>{if(e.target===win)cancel();},{signal:listeners.signal});
    win.addEventListener("keydown",e=>{
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();cancel();}
    },opts);
    viewport?.addEventListener("scroll",()=>{if(g.active)paint(...range(g));},{...opts,passive:true});
  },{signal});
  lane.addEventListener("contextmenu",e=>{if(gesture?.active)e.preventDefault();},{signal});
  lane.addEventListener("click",e=>{
    if(!blank(e.target))return;
    if(Date.now()<blockClickUntil){e.preventDefault();e.stopPropagation();return;}
    plan(clamp(Math.floor(minuteAt(e.clientY)),0,DAY-1));
  },{signal,capture:true});
  lane.addEventListener("dblclick",e=>{
    if(!blank(e.target)||Date.now()<blockClickUntil)return;
    e.preventDefault();cancelPlan();clearPreview();
    const start=slot(minuteAt(e.clientY));beginDraft(start,Math.min(DAY,start+30));
  },{signal});
  signal.addEventListener("abort",()=>{endGesture();clearPreview();cancelPlan();},{once:true});
}
module.exports={bindLane};
