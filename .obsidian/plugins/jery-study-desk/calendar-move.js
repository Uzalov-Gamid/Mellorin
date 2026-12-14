// A timed task previews the quarter-hour that will be saved on release.
const DAY=1440, MINUTE=60000, STEP=15;
// Tolerances are measured on screen so each zoom level feels the same.
const SNAP_MARGIN_PX=3, DAY_MARGIN_PX=4, RELEASE_MARGIN_PX=2;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const {wallTime}=require("./calendar-projection");
const overlapReport=require("./calendar-resize-overlap");
const midnight=date=>wallTime(date,"00:00");

const quarter=minute=>STEP*Math.round(minute/STEP);

// Both real ends are magnets. Keep the point originally picked up attached to
// the pointer; only an equal-distance choice depends on which end was nearer.
function snappedStart(original,duration,travel,preferEnd){
  if(Math.abs(travel)<1e-7)return original;
  const raw=original+travel;
  // Keep the start in the chosen day, except when picking up a continuation
  // from the previous day. The end may still cross midnight.
  const low=original<0?-Infinity:0;
  const byStart=clamp(quarter(raw),low,DAY-STEP);
  // Last end-aligned start strictly before the next day's first instant.
  const lastEnd=STEP*(Math.ceil((DAY+duration)/STEP)-1);
  const byEnd=clamp(quarter(raw+duration)-duration,low,lastEnd-duration);
  const difference=Math.abs(byStart-raw)-Math.abs(byEnd-raw);
  if(Math.abs(difference)<1e-7)return preferEnd?byEnd:byStart;
  return difference<0?byStart:byEnd;
}

function heldStart(raw,candidate,shown,scale,releasing,atPickup){
  if(!shown || shown.start===candidate)return candidate;
  const distance=candidate-shown.start;
  // A short, irregular duration can put the two possible placements a minute
  // (or seconds) apart. Even the closest placement must remain reachable.
  const limit=Math.abs(distance)*scale/3;
  if(releasing && Math.abs(raw-shown.raw)*scale<=Math.min(RELEASE_MARGIN_PX,limit))return shown.start;
  if(atPickup)return candidate;
  const pastMidpoint=(raw-(shown.start+candidate)/2)*Math.sign(distance)*scale;
  return pastMidpoint>=Math.min(SNAP_MARGIN_PX,limit)?candidate:shown.start;
}

function blockMoveTarget(block,sourceDate,targetDate,distance){
  const days=(Date.parse(targetDate)-Date.parse(sourceDate))/(DAY*MINUTE);
  const low=-block.start,high=DAY-block.end;
  const steps=clamp(Math.round(distance/STEP),Math.ceil(low/STEP),Math.floor(high/STEP));
  return {days,minutes:steps*STEP||0,drawMinutes:clamp(distance,low,high)};
}

function bindMoves(viewport,{signal,items,begin,finish,drop,formatTime,defaultMinutes,hold,release,getSelection,groupItem,dropGroup,dropBlock}){
  const doc=viewport.ownerDocument,win=doc.defaultView;
  let drag=null,pendingDrop=null,blockClick=false;

  // Button hit-testing is only for picking up the task. On drop, a nested host
  // block, another task or the handle below the sticky header is still a valid day.
  function measure(g){
    const days=Array.from(viewport.querySelectorAll(".wc-day[data-date]:not([hidden])"));
    const cells=viewport.querySelectorAll(".wc-all[data-date]:not([hidden])");
    const columns=days.map((lane,i)=>{
      const {left,right}=lane.getBoundingClientRect();
      return {lane,all:cells[i],left,right,base:midnight(lane.dataset.date)};
    });
    const body=days[0]?.getBoundingClientRect();
    const head=viewport.querySelector(".wc-head");
    if(!body?.height||!head)return null;
    return {columns,viewport:viewport.getBoundingClientRect(),head:head.getBoundingClientRect(),
      bodyTop:body.top+viewport.scrollTop,dayHeight:body.height,scrollLeft:viewport.scrollLeft,
      maxScroll:Math.max(0,viewport.scrollHeight-viewport.clientHeight)};
  }

  function geometry(g){
    // ScrollTop is already accounted for when mapping the pointer to minutes.
    // Horizontal scrolling moves the measured column boundaries in client space.
    if(!g.geometry || g.geometry.scrollLeft!==viewport.scrollLeft)g.geometry=measure(g);
    return g.geometry;
  }

  function groupMembers(g){
    const entries=new Map(g.group.map(entry=>[entry.id+"/"+entry.at,entry]));
    const members=new Map();
    for(const button of viewport.querySelectorAll(".wc-event.wc-marquee-selected")){
      const item=items.get(button)||groupItem?.(button);
      const key=item&&item.entry.id+"/"+item.entry.at;
      if(!entries.has(key)||members.has(key)||button.closest("[hidden]"))continue;
      const cell=button.closest(".wc-all,.wc-day");
      const bounds=button.getBoundingClientRect(),cellRect=cell.getBoundingClientRect();
      if(!cellRect.width||!bounds.height)continue;
      const {entry,record}=item;
      const duration=entry.occurrenceMinutes??(Date.parse(record.end||record.start)-Date.parse(record.start||record.end))/MINUTE;
      members.set(key,{entry,title:record.title,at:Number(entry.at)*1000,duration:Math.max(0,duration)||0,
        color:button.style.getPropertyValue("--wc-color"),left:(bounds.left-cellRect.left)/cellRect.width,
        width:bounds.width/cellRect.width,height:bounds.height,rowTop:bounds.top-cellRect.top+cell.scrollTop,nodes:[]});
    }
    return [...members.values()];
  }

  function paintGroup(g,target){
    for(const m of g.members){
      let count=0;
      if(target){
        const shift=target.days*DAY+(m.entry.allDay?0:target.drawMinutes);
        const start=m.at+shift*MINUTE,end=start+m.duration*MINUTE;
        const committed=m.at+(target.days*DAY+(m.entry.allDay?0:target.minutes))*MINUTE;
        // At most one ghost per visible segment, including tasks spanning midnight.
        for(const column of g.geometry.columns){
          const stop=column.base+DAY*MINUTE;
          if(start>=stop||end<column.base||end===column.base&&start<column.base)continue;
          const cell=m.entry.allDay?column.all:column.lane;
          if(!cell)continue;
          let node=m.nodes[count++];
          if(!node){
            node=g.preview.cloneNode(false);node.classList.add("wc-group-preview");
            node.style.setProperty("--wc-color",m.color||"var(--text-accent)");
            node.style.left=m.left*100+"%";node.style.width=m.width*100+"%";
            node.style.right="auto";node.style.bottom="auto";node.style.top="0";
            node.append(doc.createElement("span"));m.nodes.push(node);
          }
          const scale=g.geometry.dayHeight/DAY;
          const top=m.entry.allDay?m.rowTop:Math.max(0,(start-column.base)/MINUTE)*scale;
          const height=m.entry.allDay?m.height:Math.max(6,(Math.min(end,stop)-Math.max(start,column.base))/MINUTE*scale);
          node.style.transform="translate3d(0,"+top+"px,0)";node.style.height=height+"px";
          if(node.committedTime!==committed){
            node.firstChild.textContent=m.entry.allDay?m.title:
              formatTime(committed)+(m.duration?"–"+formatTime(committed+m.duration*MINUTE):"")+" · "+m.title;
            node.committedTime=committed;
          }
          if(node.parentElement!==cell)cell.append(node);
        }
      }
      for(let i=count;i<m.nodes.length;i++)if(m.nodes[i].parentElement)m.nodes[i].remove();
    }
  }

  function targetAt(g,releasing=false){
    const m=geometry(g);
    if(!m||g.y<m.viewport.top||g.y>=m.viewport.bottom||g.x<m.viewport.left||g.x>=m.viewport.right)return null;
    // A vertical resize stays in its day even if the pointer drifts sideways.
    let column=g.resizeEdge ? m.columns.find(c=>c.lane===g.cell) : m.columns.find(c=>g.x>=c.left&&g.x<c.right);
    if(!column)return null;
    const allDay=g.y<m.head.bottom;
    if(g.timedMove && !allDay){
      const previous=m.columns.find(c=>c.lane===(g.shown?.cell||g.cell));
      if(previous && previous!==column){
        const margin=Math.min(DAY_MARGIN_PX,(column.right-column.left)/4);
        const x=releasing && g.shown && Math.abs(g.x-g.shown.x)<=Math.min(RELEASE_MARGIN_PX,margin/2)?g.shown.x:g.x;
        if(x>=previous.left-margin && x<previous.right+margin)column=previous;
      }
    }
    if((g.resizeEdge||g.block)&&allDay)return null;
    const cell=allDay?column.all:column.lane;
    if(!cell)return null;
    const minute=clamp((g.y-m.bodyTop+viewport.scrollTop)*DAY/m.dayHeight,0,DAY);
    if(g.block){
      const shift=blockMoveTarget(g.block,g.cell.dataset.date,column.lane.dataset.date,minute-g.origin);
      const dayDelta=(column.base-g.base)/MINUTE;
      return {cell,base:column.base,allDay:false,minutes:g.duration,delta:dayDelta+shift.minutes,
        drawDelta:dayDelta+shift.drawMinutes,blockShift:shift};
    }
    if(g.group){
      const days=(column.base-g.base)/(DAY*MINUTE);
      // Header cells have a day but no time. All-day members always keep their type.
      const drawMinutes=allDay||g.allDay?0:minute-g.origin;
      return {days,minutes:Math.round(drawMinutes/STEP)*STEP||0,drawMinutes};
    }
    if(g.resizeEdge){
      const startEdge=g.resizeEdge==="start";
      const offset=(g.at-column.base)/MINUTE+(startEdge?0:g.duration);
      const minimum=Math.min(STEP,g.duration);
      const low=startEdge ? -offset : Math.max(-offset,minimum-g.duration);
      const high=startEdge ? Math.min(DAY-offset,g.duration-minimum) : DAY-offset;
      const distance=minute-g.origin;
      const shift=Math.abs(distance)<1e-7?0:clamp(quarter(offset+distance)-offset,low,high);
      return {cell,base:column.base,allDay:false,edge:g.resizeEdge,delta:startEdge?shift:0,
        minutes:g.duration+(startEdge?-shift:shift),drawDelta:startEdge?shift:0};
    }
    const dayDelta=(column.base-g.base)/MINUTE;
    let delta,drawDelta,minutes=g.duration;
    if(allDay===g.allDay){
      delta=dayDelta;
      if(!allDay){
        const original=(g.at-g.base)/MINUTE,travel=minute-g.origin,raw=original+travel;
        const scale=m.dayHeight/DAY;
        const drift=Math.abs(travel)*scale;
        const horizontal=!g.leftOriginalTime && Math.abs(g.x-g.startX)>=5 && drift<=SNAP_MARGIN_PX;
        // An off-grid timestamp is a valid return destination after a detour.
        // Leave room to intentionally move onto the nearest real grid line.
        const pickupGap=Math.min(Math.abs(quarter(original)-original),
          Math.abs(quarter(original+g.duration)-original-g.duration));
        const atPickup=g.leftOriginalTime && drift<=Math.min(RELEASE_MARGIN_PX,pickupGap*scale/3);
        const candidate=horizontal||atPickup?original:snappedStart(original,g.duration,travel,g.preferEnd);
        const start=heldStart(raw,candidate,g.shown,scale,releasing,atPickup);
        delta+=start-original;
        if(!releasing){
          g.shown={raw,start,cell,x:g.x};
          if(start!==original)g.leftOriginalTime=true;
        }
      }
      drawDelta=delta;
    }else{
      const targetMinute=allDay?0:Math.min(DAY-STEP,Math.round(minute/STEP)*STEP);
      delta=(column.base-g.at)/MINUTE+targetMinute;
      drawDelta=delta;
      minutes=allDay?Math.floor(g.duration/DAY)*DAY:g.duration||g.estimate;
    }
    return {cell,base:column.base,allDay,minutes,delta,drawDelta};
  }

  function paint(g,target=targetAt(g)){
    if(g.group){paintGroup(g,target);return;}
    if(!target){g.shown=null;g.preview.remove();g.overlaps?.clear();return;}
    const {cell,base,delta,drawDelta,allDay,minutes}=target;
    if(allDay)g.shown=null;
    if(g.footprint && g.lastAllDay!==allDay){
      g.preview.style.left=allDay?"":g.footprint.left+"%";
      g.preview.style.width=allDay?"":g.footprint.width+"%";
      g.preview.style.right=allDay?"":"auto";
    }
    if(!allDay){
      const raw=(g.at-base)/MINUTE+drawDelta;
      const top=clamp(raw,0,DAY),bottom=clamp(raw+(target.drawMinutes??minutes),top,DAY);
      const scale=g.geometry.dayHeight/DAY;
      g.preview.style.top="0";
      g.preview.style.transform="translate3d(0,"+(top*scale)+"px,0)";
      g.preview.style.height=(bottom>top?Math.max(1,(bottom-top)*scale):6)+"px";
    }else if(g.preview.style.top){
      g.preview.style.top="";g.preview.style.transform="";g.preview.style.height="";
    }
    if(delta!==g.lastDelta||allDay!==g.lastAllDay||minutes!==g.lastMinutes){
      const start=g.at+delta*MINUTE;
      g.label.textContent=allDay?g.title:
        formatTime(start)+(minutes>0?"–"+formatTime(start+minutes*MINUTE):"")+" · "+g.title;
      g.lastDelta=delta;g.lastAllDay=allDay;g.lastMinutes=minutes;
    }
    if(g.preview.parentElement!==cell)cell.append(g.preview);
    g.overlaps?.show(minutes-g.duration,g.x,g.y,g.geometry.viewport);
  }

  function draw(){
    const g=drag;
    if(!g?.active||g.frame)return;
    g.frame=win.requestAnimationFrame(time=>{
      g.frame=0;
      const m=geometry(g);
      if(!m)return;
      const elapsed=clamp(time-(g.lastFrame||time-16),4,32);g.lastFrame=time;
      const inside=g.moved&&g.x>=m.viewport.left&&g.x<m.viewport.right&&g.y>=m.head.bottom&&g.y<m.viewport.bottom;
      const speed=!inside?0:g.y<m.head.bottom+26?-clamp((m.head.bottom+26-g.y)/26,0,1):
        g.y>m.viewport.bottom-26?clamp((g.y-m.viewport.bottom+26)/26,0,1):0;
      const direction=Math.sign(speed);
      if(direction!==g.edge){
        g.edge=direction;g.edgeSince=time;
        win.clearTimeout(g.edgeTimer);
        if(direction)g.edgeTimer=win.setTimeout(draw,190);
      }
      // Crossing the separator from "all day" must not scroll the grid under the pointer.
      if(direction&&time-g.edgeSince>=180){
        const ramp=clamp((time-g.edgeSince-150)/220,.15,1);
        const old=viewport.scrollTop,next=clamp(old+speed*ramp*elapsed*.65,0,m.maxScroll);
        if(Math.abs(next-old)>.5){viewport.scrollTop=next;draw();}
      }
      paint(g);
    });
  }

  function removePreview(g){
    viewport.classList.remove("wc-moving","wc-resizing","wc-task-snapping");
    g.button.classList.remove("wc-move-source");g.preview.remove();
  }
  function settleDrop(){
    if(!pendingDrop)return;
    const g=pendingDrop;pendingDrop=null;
    removePreview(g);release?.();
  }
  function stop(){
    const g=drag;if(!g)return;
    drag=null;
    if(g.active)blockClick=true;
    win.clearTimeout(g.holdTimer);win.clearTimeout(g.edgeTimer);win.cancelAnimationFrame(g.frame);
    g.listeners.abort();g.observer?.disconnect();
    if(g.button.hasPointerCapture(g.id))g.button.releasePointerCapture(g.id);
    viewport.classList.remove("wc-group-press","wc-group-moving");
    if(g.members)paintGroup(g,null);
    g.overlaps?.clear();
    if(g!==pendingDrop)removePreview(g);
    if(g.active)finish();
    // Native click/tap and the synchronous drop handler need the original target.
    if(release&&g!==pendingDrop)win.setTimeout(release,0);
  }

  function activate(g){
    if(drag!==g||g.active)return;
    g.active=true;begin();
    if(drag!==g)return;
    if(g.group){
      g.members=groupMembers(g);
      viewport.classList.add("wc-group-moving");
    }
    viewport.classList.add("wc-moving");g.button.classList.add("wc-move-source");
    if(!g.group && !g.block)viewport.classList.add("wc-task-snapping");
    try{g.button.setPointerCapture(g.id);}catch{}
    if(g.resizeEdge){
      viewport.classList.add("wc-resizing");
      g.overlaps=overlapReport.mount(g.cell,g.button,g.entry,g.resizeEdge);
      const bounds=g.button.getBoundingClientRect(),lane=g.cell.getBoundingClientRect();
      g.preview.style.left=(bounds.left-lane.left)+"px";
      g.preview.style.width=bounds.width+"px";
    }
    g.geometry=measure(g);
    g.observer=new win.ResizeObserver(()=>{g.geometry=null;draw();});
    g.observer.observe(viewport);g.observer.observe(g.cell);
    paint(g);
  }

  const opts={signal,capture:true};
  viewport.addEventListener("click",e=>{
    if(blockClick&&e.detail!==0){blockClick=false;e.preventDefault();e.stopImmediatePropagation();}
  },opts);
  viewport.addEventListener("contextmenu",e=>{
    if(drag?.touch){e.preventDefault();e.stopImmediatePropagation();}
  },opts);
  viewport.addEventListener("pointerdown",e=>{
    if(drag||pendingDrop)return;
    blockClick=false;
    const button=e.target.closest(".wc-event,.wc-zone");
    if(!button||!e.isPrimary||e.button!==0||e.ctrlKey||e.metaKey||e.altKey)return;
    const picked=dropGroup&&button.classList.contains("wc-marquee-selected")&&!e.target.closest(".wc-task-edge") ? getSelection?.() : null;
    const group=picked?.length>1?picked:null;
    const item=items.get(button)||(group&&groupItem?.(button));
    if(!item)return;
    const {record,entry,block}=item,cell=button.closest(".wc-all[data-date],.wc-day[data-date]");
    if(!cell)return;
    const base=midnight(cell.dataset.date),allDay=!!entry?.allDay;
    const at=block?base+block.start*MINUTE:Number(entry.at)*1000;
    const duration=block?block.end-block.start:
      entry.occurrenceMinutes??(Date.parse(record.end||record.start)-Date.parse(record.start||record.end))/MINUTE;
    if(!Number.isFinite(at)||!Number.isFinite(duration)||duration<0)return;
    const rect=cell.getBoundingClientRect();
    const origin=allDay?0:(e.clientY-rect.top)*DAY/rect.height;
    const listeners=new win.AbortController(),local={signal:listeners.signal,capture:true};
    const preview=doc.createElement("div");preview.className="wc-range-preview wc-move-preview";
    preview.setAttribute("aria-hidden","true");
    const color=button.style.getPropertyValue(block?"--wc-zone-color":"--wc-color");if(color)preview.style.setProperty("--wc-color",color);
    const label=doc.createElement("span");preview.append(label);
    const resizeEdge=allDay?null:e.target.closest(".wc-task-edge")?.dataset.edge;
    const bounds=button.getBoundingClientRect?.();
    const preferEnd=bounds?.height>0?e.clientY>bounds.top+bounds.height/2:origin>(at-base)/MINUTE+duration/2;
    const timedMove=!allDay && !group && !block && !resizeEdge;
    // The preview is a direct child of the day even when the source is deeply
    // nested. Percentages preserve its lane when the destination day is narrower.
    const inset=cell.clientLeft||0,innerWidth=rect.width-inset;
    const footprint=timedMove && bounds?.width>0 && innerWidth>0?
      {left:100*(bounds.left-rect.left-inset)/innerWidth,width:100*bounds.width/innerWidth}:null;
    const g=drag={button,entry,title:block?block.label:record.title,block,cell,allDay,at,base,duration,origin,preferEnd,resizeEdge,group,timedMove,footprint,
      estimate:record&&defaultMinutes?.(record)||30,id:e.pointerId,
      x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,touch:e.pointerType==="touch",active:false,
      holdTimer:0,edge:0,edgeTimer:0,frame:0,moved:false,listeners,preview,label};
    if(group)viewport.classList.add("wc-group-press");
    hold?.();
    if(g.touch&&!g.resizeEdge)g.holdTimer=win.setTimeout(()=>activate(g),400);
    doc.addEventListener("pointerdown",ev=>{if(ev.pointerId!==g.id)stop();},local);
    doc.addEventListener("touchmove",ev=>{
      if(ev.touches.length!==1){stop();return;}
      if(g.active)ev.preventDefault();
    },{...local,passive:false});
    doc.addEventListener("pointermove",ev=>{
      if(ev.pointerId!==g.id)return;
      g.x=ev.clientX;g.y=ev.clientY;
      if(!g.active){
        if(Math.hypot(g.x-g.startX,g.y-g.startY)<5)return;
        if(g.touch&&!g.resizeEdge){stop();return;}
        activate(g);
      }
      g.moved=true;ev.preventDefault();draw();
    },local);
    doc.addEventListener("pointerup",async ev=>{
      if(ev.pointerId!==g.id)return;
      g.x=ev.clientX;g.y=ev.clientY;
      // Platforms can coalesce a quick move and release without a pointermove.
      if(!g.active&&(!g.touch||g.resizeEdge)&&Math.hypot(g.x-g.startX,g.y-g.startY)>=5)activate(g);
      const target=g.active&&targetAt(g,true);
      const movingTask=target&&!g.block&&!g.group&&(target.delta||target.allDay!==allDay||target.minutes!==duration);
      if(movingTask&&(record.recurrence?.repeatFlag||record.repeatFlag)){
        // Keep the intended slot visible until the user chooses the recurrence scope.
        pendingDrop=g;paint(g,{...target,drawDelta:target.delta,drawMinutes:target.minutes});
      }
      stop();
      if(!target)return;
      if(g.block){
        const {days,minutes}=target.blockShift;
        if(days||minutes)dropBlock(block,cell.dataset.date,{days,minutes});
      }else if(g.group){
        if(target.days||target.minutes)dropGroup(g.group,{days:target.days,minutes:target.minutes});
      }else if(movingTask){
        try{await drop(record,target,entry);}
        finally{if(pendingDrop===g)settleDrop();}
      }
    },local);
    doc.addEventListener("fullscreenchange",stop,local);
    doc.addEventListener("pointercancel",ev=>{if(ev.pointerId===g.id)stop();},local);
    button.addEventListener("lostpointercapture",ev=>{if(ev.target===button&&ev.pointerId===g.id)stop();},local);
    win.addEventListener("blur",e=>{if(e.target===win)stop();},{signal:listeners.signal});
    win.addEventListener("keydown",ev=>{
      if(ev.key==="Escape"){ev.preventDefault();ev.stopImmediatePropagation();stop();}
    },local);
    doc.addEventListener("scroll",ev=>{
      if(ev.target!==viewport)g.geometry=null;
      draw();
    },{...local,passive:true});
  },opts);
  signal.addEventListener("abort",()=>{stop();settleDrop();},{once:true});
}
module.exports={bindMoves,blockMoveTarget};
