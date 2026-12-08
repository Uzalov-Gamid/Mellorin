// Shared by all seven English lesson views.
function lessonHeader(root,title){
  const header=root.createDiv({cls:"lesson-heading"});
  header.createEl("h3",{text:title});
  return header;
}

function lessonIntro(root,title,description,preview){
  const row=root.createDiv({cls:"lesson-intro"});
  const info=lessonHeader(row,title);
  if(preview){
    const details=info.createEl("details",{cls:"lesson-preview"});
    details.createEl("summary",{text:description});
    preview(details.createDiv({cls:"lesson-material"}));
  }else info.createEl("p",{text:description});
  return row.createDiv({cls:"lesson-actions"});
}

function lessonPanel(layout,extraClass=""){
  const panel=layout.createDiv({cls:("jl-body "+extraClass).trim()});
  const content=panel.createDiv({cls:"lesson-stage-content"});
  const actions=panel.createDiv({cls:"lesson-stage-actions"});
  return {panel,content,actions};
}

function lessonSteps(root,labels,current){
  const progress=root.createDiv({cls:"lesson-progress"});
  progress.createSpan({cls:"lesson-stage-label",text:labels[current]});
  const track=progress.createDiv({cls:"lesson-segments",attr:{role:"list","aria-label":"Lesson stages"}});
  labels.forEach((name,i)=>{
    const segment=track.createSpan({attr:{role:"listitem","aria-label":(i+1)+" of "+labels.length+" · "+name}});
    if(i<current)segment.addClass("is-done");
    if(i===current)segment.setAttr("aria-current","step");
  });
}

// Store a percentage so the same preference fits another window or screen.
function lessonSplitter(layout,app){
  const key="jery-english-chat-width";
  const min=20,max=56;
  const splitter=layout.createDiv({cls:"jl-splitter",attr:{role:"separator",tabindex:"0",
    "aria-orientation":"vertical","aria-label":"JERY chat width","aria-valuemin":String(min),"aria-valuemax":String(max)}});
  let width=Number(app.loadLocalStorage(key))||31;
  function apply(value){
    width=Math.round(Math.min(max,Math.max(min,value)));
    layout.style.setProperty("--jl-chat-width",width+"%");
    splitter.setAttr("aria-valuenow",String(width));
    splitter.setAttr("aria-valuetext",width+"% for chat");
  }
  apply(width);
  splitter.onkeydown=e=>{
    const change={ArrowLeft:width+2,ArrowRight:width-2,Home:min,End:max}[e.key];
    if(change===undefined)return;
    e.preventDefault();e.stopPropagation();apply(change);app.saveLocalStorage(key,width);
  };
  let drag;
  splitter.onpointerdown=e=>{
    if(drag||!e.isPrimary||e.button!==0)return;
    const bounds=layout.getBoundingClientRect();
    if(!bounds.width)return;
    splitter.setPointerCapture(e.pointerId);splitter.focus({preventScroll:true});e.preventDefault();
    layout.dataset.resizing="true";
    drag={id:e.pointerId,x:e.clientX,initial:width,span:bounds.width};
  };
  splitter.onpointermove=e=>{
    if(drag?.id===e.pointerId)apply(drag.initial+100*(drag.x-e.clientX)/drag.span);
  };
  function finish(e){
    if(drag?.id!==e.pointerId)return;
    if(e.type==="pointerup")app.saveLocalStorage(key,width);
    else apply(drag.initial);
    drag=null;delete layout.dataset.resizing;
  }
  splitter.onpointerup=splitter.onpointercancel=splitter.onlostpointercapture=finish;
}

const workspaceListeners=new WeakMap();

// The draft is stored separately. Entering a format always starts at its materials.
function lessonWorkspace(root,render){
  let entered=false,locationOptions,lastLocation,pendingRestore;
  const location=()=>({lesson:entered,topic:locationOptions?.topic?.()??null});
  function notify(replace=false){
    if(!locationOptions||pendingRestore)return;
    const current=location();
    if(!replace&&lastLocation?.lesson===current.lesson&&lastLocation?.topic===current.topic)return;
    lastLocation=current;
    root.dispatchEvent(new root.ownerDocument.defaultView.CustomEvent("jery-english-location",{
      bubbles:true,detail:replace?{...current,replace:true}:current
    }));
  }
  function restore(target,initial=false){
    if(target&&locationOptions.busy?.()){
      pendingRestore=target;
      return location();
    }
    pendingRestore=null;
    const before=location();
    if(target){
      const available=locationOptions.select?.(target.topic);
      entered=Boolean(target.lesson&&available!==false&&locationOptions.hasDraft());
    }
    if(!entered&&before.lesson)locationOptions.onLeave?.();
    render();
    const actual=location();
    lastLocation=actual;
    if(initial||target&&(Boolean(target.lesson)!==actual.lesson||String(target.topic??"")!==String(actual.topic??"")))notify(true);
    return actual;
  }
  function move(active){
    entered=active;
    render();
    notify();
    root.querySelector(".jl-workspace,.jv-prompt,.lesson-intro,.lesson-heading")?.classList.add("jd-panel-enter");
    // The English overview positions its pane when the location event is delivered.
    if(active&&!root.closest(".jd-english-layout")){
      root.closest(".markdown-preview-view")?.scrollTo({top:0,behavior:"instant"});
    }
    if(!root.contains(root.ownerDocument.activeElement)){
      const target=active?root.querySelector(".lesson-heading h3"):root.querySelector(".lesson-start");
      if(target){if(active)target.tabIndex=-1;target.focus({preventScroll:true});}
    }
  }
  return {
    mount(options){
      locationOptions=options;
      root.jdRestoreEnglishLocation=target=>restore(target);
      const target=root.jdPendingEnglishLocation;
      delete root.jdPendingEnglishLocation;
      restore(target,true);
    },
    hasPendingRestore:()=>Boolean(pendingRestore),
    topicChanged:()=>notify(),
    footer({setIcon,leave,discard,disabled=false}){
      const footer=root.createEl("footer",{cls:"lesson-footer"});
      const back=footer.createEl("button",{cls:"jd-button lesson-back",attr:{type:"button"}});
      setIcon?.(back.createSpan({attr:{"aria-hidden":"true"}}),"arrow-left");
      back.createSpan({text:"Back to materials"});back.disabled=disabled;
      back.onclick=leave||(()=>move(false));
      const exit=footer.createDiv({cls:"lesson-exit"});
      let trigger,popup;
      function close(focus){
        popup?.remove();popup=null;
        trigger?.setAttr("aria-expanded","false");
        if(focus)trigger?.focus({preventScroll:true});
      }
      if(discard){
        trigger=exit.createEl("button",{cls:"jd-button lesson-discard",attr:{type:"button","aria-label":"Delete lesson draft","aria-expanded":"false","aria-haspopup":"dialog"}});
        if(setIcon)setIcon(trigger,"x");else trigger.textContent="×";
        trigger.disabled=disabled;
        trigger.onclick=()=>{
          if(popup){close(true);return;}
          popup=exit.createDiv({cls:"lesson-discard-popover",attr:{role:"dialog","aria-label":"Delete this lesson draft?"}});
          popup.createEl("strong",{text:"Delete this lesson draft?"});
          popup.createEl("p",{text:"This attempt’s answers will be deleted."});
          const actions=popup.createDiv({cls:"lesson-discard-actions"});
          const keep=actions.createEl("button",{text:"Cancel",cls:"jd-button",attr:{type:"button"}});
          keep.onclick=()=>close(true);
          const remove=actions.createEl("button",{text:"Delete draft",cls:"jd-button lesson-discard-confirm",attr:{type:"button"}});
          remove.onclick=()=>{close(false);discard();};
          trigger.setAttr("aria-expanded","true");keep.focus({preventScroll:true});
        };
      }
      const controller=new root.ownerDocument.defaultView.AbortController();
      workspaceListeners.set(root,controller);
      const options={signal:controller.signal,capture:true};
      root.addEventListener("pointerdown",e=>{if(popup&&!exit.contains(e.target))close(false);},options);
      root.addEventListener("keydown",e=>{
        if(e.key!=="Escape"||e.defaultPrevented||e.isComposing)return;
        if(popup)close(true);
        else if(!back.disabled&&!e.target.closest("input,textarea,select,[contenteditable=true]"))back.click();
        else return;
        e.preventDefault();e.stopPropagation();
      },options);
      return back;
    },
    active(draft){
      workspaceListeners.get(root)?.abort();
      workspaceListeners.delete(root);
      if(!draft&&entered){entered=false;notify(true);}
      if(pendingRestore&&!locationOptions.busy?.()){
        const target=pendingRestore;
        queueMicrotask(()=>{if(target===pendingRestore)restore(target,true);});
      }
      root.toggleClass("english-in-session",entered);
      return entered;
    },
    enter:()=>move(true),
    leave:()=>move(false)
  };
}

// Keep native keyboard behavior for links, the player, and other focused controls.
function lessonEnter(area,action,primary=area){
  area.addEventListener("keydown",event=>{
    if(event.defaultPrevented||event.key!=="Enter"||event.isComposing||event.keyCode===229||
       event.shiftKey||event.ctrlKey||event.altKey||event.metaKey)return;
    const control=event.target.closest("button,a,input,select,textarea,summary,[role=button],[contenteditable=true]");
    if(control && control!==primary)return;
    event.preventDefault();
    event.stopPropagation();
    if(!event.repeat)action();
  });
}

module.exports={lessonPanel,lessonHeader,lessonIntro,lessonSteps,lessonEnter,lessonWorkspace,lessonSplitter};
