// A calendar occurrence may have several segments (for example across midnight).
const keyOf=item=>item.id+"/"+item.at;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const rect=(x1,y1,x2,y2)=>({left:Math.min(x1,x2),right:Math.max(x1,x2),
  top:Math.min(y1,y2),bottom:Math.max(y1,y2)});
function clipped(a,b){
  const bounds={left:Math.max(a.left,b.left),right:Math.min(a.right,b.right),
    top:Math.max(a.top,b.top),bottom:Math.min(a.bottom,b.bottom)};
  return bounds.right>bounds.left&&bounds.bottom>bounds.top ? bounds : null;
}

function bindMarquee(root,{signal,resolveItem,onChange,onStart,onEnd,selected=[]}){
  const doc=root.ownerDocument,win=doc.defaultView;
  const viewport=root.matches(".wc-scroll")?root:root.querySelector(".wc-scroll");
  const opts={capture:true,signal};
  const keep=".wc-bulk-toolbar,.wc-bulk-menu,.modal-container,.menu,.suggestion-container";
  let selection=new Map(selected.map(item=>[keyOf(item),item]));
  let gesture=null,consumeClick=false,selectedPress=false;
  const getSelection=()=>Array.from(selection.values());

  function buttons(){
    return Array.from(viewport.querySelectorAll("button.wc-event"),button=>{
      const item=resolveItem(button);
      return {button,item,key:item&&keyOf(item)};
    }).filter(row=>row.item);
  }
  function highlight(rows,keys){
    for(const {button,key} of rows){
      const active=keys.has(key);
      if(button.classList.contains("wc-marquee-selected")===active)continue;
      button.classList.toggle("wc-marquee-selected",active);
      if(active)button.setAttribute("aria-pressed","true");
      else button.removeAttribute("aria-pressed");
    }
  }
  function commit(next,rows){
    const changed=selection.size!==next.size||Array.from(next.keys()).some(key=>!selection.has(key));
    selection=next;
    highlight(rows,selection);
    if(changed)onChange?.(getSelection());
  }
  function setSelection(items){commit(new Map(items.map(item=>[keyOf(item),item])),buttons());}
  function clear(){setSelection([]);}
  function refresh(){
    if(gesture)return;
    const rows=buttons();
    commit(new Map(rows.filter(row=>selection.has(row.key)&&!row.button.closest("[hidden]"))
      .map(row=>[row.key,row.item])),rows);
  }

  function paint(g,scroll=false){
    const view=clipped(viewport.getBoundingClientRect(),{left:0,right:win.innerWidth,top:0,bottom:win.innerHeight});
    if(!view)return;
    const head=viewport.querySelector(".wc-head");
    const boundary=clamp(head?.getBoundingClientRect().bottom??view.top,view.top,view.bottom);
    const x=clamp(g.x,view.left,view.right),y=clamp(g.y,view.top,view.bottom);
    let scrolling=false;
    if(scroll&&g.x>=view.left&&g.x<=view.right&&y>=boundary&&view.bottom-boundary>64){
      const edge=26;
      const speed=y>view.bottom-edge?(y-view.bottom+edge)/edge:
        y<boundary+edge?(y-boundary-edge)/edge:0;
      if(speed){
        const old=viewport.scrollTop;
        viewport.scrollTop+=Math.sign(speed)*Math.ceil(Math.abs(speed)*9);
        scrolling=old!==viewport.scrollTop;
      }
    }
    const origin=g.cell.getBoundingClientRect(),ox=origin.left+g.dx,oy=origin.top+g.dy;
    // A timed origin scrolls with its lane. The all-day header stays pinned.
    const inHeader=y<boundary;
    const timed=!(g.allDay&&inHeader)&&rect(ox,g.allDay?boundary:oy,x,inHeader?boundary:y);
    const header=(g.allDay||inHeader)&&rect(ox,g.allDay?oy:boundary,x,inHeader?y:boundary);
    const box=rect(clamp(ox,view.left,view.right),clamp(oy,g.allDay?view.top:boundary,view.bottom),x,y);
    Object.assign(g.box.style,{left:box.left+"px",top:box.top+"px",
      width:Math.max(1,box.right-box.left)+"px",height:Math.max(1,box.bottom-box.top)+"px"});

    const next=g.additive?new Map(selection):new Map();
    for(const row of g.rows){
      const bounds=row.button.getBoundingClientRect();
      if(!bounds.height||!bounds.width)continue;
      const all=row.button.closest(".wc-all"),area=all?header:timed;
      if(!area)continue;
      // All-day lists scroll inside their individual cells.
      const visible=all?clipped(bounds,all.getBoundingClientRect()):bounds;
      if(visible&&visible.left<area.right&&visible.right>area.left&&visible.top<area.bottom&&visible.bottom>area.top)
        next.set(row.key,row.item);
    }
    highlight(g.rows,next);
    g.preview=next;
    if(scrolling)draw(g);
  }
  function draw(g){
    if(g.frame||!g.dragged)return;
    g.frame=win.requestAnimationFrame(()=>{g.frame=0;if(gesture===g)paint(g,true);});
  }
  function track(g,event){
    g.x=event.clientX;g.y=event.clientY;
    if(!g.dragged&&Math.hypot(g.x-g.startX,g.y-g.startY)>=4){
      g.dragged=true;
      (doc.fullscreenElement&&doc.fullscreenElement!==doc.documentElement?doc.fullscreenElement:doc.body).append(g.box);
    }
  }
  function finish(g,accept){
    if(g!==gesture)return;
    if(accept&&g.dragged)paint(g);
    gesture=null;
    g.listeners.abort();
    win.cancelAnimationFrame(g.frame);
    if(viewport.hasPointerCapture(g.id))viewport.releasePointerCapture(g.id);
    g.box.remove();viewport.classList.remove("wc-marquee-active");
    if(accept){
      let next=g.preview;
      if(!g.dragged){
        next=new Map(selection);
        if(g.item){
          const key=keyOf(g.item);
          if(next.has(key))next.delete(key);else next.set(key,g.item);
        }else next.clear();
      }
      commit(next,g.rows);
    }else highlight(g.rows,selection);
    consumeClick=true;
    onEnd?.();
  }

  doc.addEventListener("pointerdown",e=>{
    if(gesture||e.button!==0||!e.isPrimary||e.target.closest?.(keep))return;
    consumeClick=false;
    // Keep the selection until a press on a member becomes a click or a group drag.
    selectedPress=!e.metaKey&&selection.size>1&&viewport.contains(e.target)&&
      !!e.target.closest(".wc-event.wc-marquee-selected")&&!e.target.closest(".wc-task-edge");
    if(selection.size&&!selectedPress&&!(e.metaKey&&viewport.contains(e.target)))clear();
  },opts);
  viewport.addEventListener("pointerdown",e=>{
    const cell=e.target.closest?.(".wc-day,.wc-all");
    if(!cell||!viewport.contains(cell)||gesture||!e.isPrimary||e.button!==0||!e.metaKey||e.altKey||e.ctrlKey||e.pointerType==="touch")return;
    e.preventDefault();e.stopImmediatePropagation();
    const box=doc.createElement("div");box.className="wc-marquee-box";box.setAttribute("aria-hidden","true");
    const origin=cell.getBoundingClientRect(),listeners=new win.AbortController();
    const button=e.target.closest("button.wc-event");
    const g=gesture={id:e.pointerId,allDay:cell.matches(".wc-all"),cell,item:button&&resolveItem(button),rows:buttons(),
      dx:e.clientX-origin.left,dy:e.clientY-origin.top,startX:e.clientX,startY:e.clientY,x:e.clientX,y:e.clientY,
      box,frame:0,dragged:false,additive:e.shiftKey,listeners,preview:new Map()};
    onStart?.();
    if(gesture!==g)return;
    viewport.classList.add("wc-marquee-active");
    const local={signal:listeners.signal,capture:true};
    try{viewport.setPointerCapture(g.id);}catch{}
    doc.addEventListener("pointermove",ev=>{
      if(ev.pointerId!==g.id)return;
      ev.preventDefault();track(g,ev);draw(g);
    },local);
    doc.addEventListener("pointerup",ev=>{
      if(ev.pointerId===g.id){ev.preventDefault();track(g,ev);finish(g,true);}
    },local);
    doc.addEventListener("pointercancel",ev=>{if(ev.pointerId===g.id)finish(g,false);},local);
    viewport.addEventListener("lostpointercapture",ev=>{if(ev.pointerId===g.id)finish(g,false);},local);
    doc.addEventListener("scroll",()=>draw(g),{...local,passive:true});
    doc.addEventListener("fullscreenchange",()=>finish(g,false),local);
    win.addEventListener("blur",ev=>{if(ev.target===win)finish(g,false);},local);
  },opts);
  viewport.addEventListener("click",e=>{
    if(consumeClick&&e.detail!==0){consumeClick=false;e.preventDefault();e.stopImmediatePropagation();return;}
    if(selectedPress&&e.detail!==0){selectedPress=false;clear();}
  },opts);
  win.addEventListener("keydown",e=>{
    if(e.key!=="Escape"||viewport.classList.contains("wc-group-press")||(!gesture&&!selection.size)||!viewport.getClientRects().length||doc.querySelector(".modal-container,.menu,.wc-bulk-menu:not([hidden])"))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(gesture)finish(gesture,false);else clear();
  },opts);
  signal.addEventListener("abort",()=>{
    if(gesture)finish(gesture,false);
    highlight(buttons(),new Map());
  },{once:true});
  if(selected.length)highlight(buttons(),selection);
  return {clear,refresh,getSelection,setSelection};
}
module.exports={bindMarquee};
