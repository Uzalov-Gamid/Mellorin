// Keyboard navigation stays inside the active MainStorage surface.
const surfaces=".markdown-preview-view.jery-dashboard,.jd-task-page,.wc-expanded";
const livePane=".markdown-source-view.jery-dashboard.is-live-preview";
const floating=".lesson-discard-popover,.wc-task-popover,.wc-bulk-menu,.dash-notifications:popover-open";
const controls="button,a[href],summary,input:not([type=hidden]),textarea,select,[tabindex]";
const fields="textarea,select,[contenteditable]:not([contenteditable=false]),input:not([type=checkbox],[type=radio],[type=button],[type=submit])";
const typing="input:is([type=text],[type=search],[type=email],[type=url],[type=number],:not([type])),textarea,[contenteditable=true]";
const guide=[
  ["h / j / k / l","Move left, down, up or right between controls."],
  ["Enter / Space","Activate the focused control."],
  ["Tab / Shift+Tab","Move to the next or previous control."],
  ["i","Focus a field to start typing."],
  ["/","Focus the search field on this page."],
  ["Esc","Leave the text field, or dismiss an open dialog."],
  ["g / G","Jump to the first or last control."],
  ["?","Show these shortcuts."],
];
// The same physical keys remain available when macOS uses a Cyrillic layout.
function navigationKey(event){
  if(!/^[а-яё]$/i.test(event.key))return event.key;
  const code={KeyH:"h",KeyJ:"j",KeyK:"k",KeyL:"l",KeyI:"i",KeyR:"r",KeyG:"g"}[event.code];
  return code?(event.shiftKey?code.toUpperCase():code):event.key;
}
function nearestControl(items,current,key){
  if(!items.length)return null;
  if(key==="g"||key==="G")return key==="g"?items[0]:items.at(-1);
  if(!current)return items[0];
  const horizontal=key==="h"||key==="l",sign=key==="l"||key==="j"?1:-1;
  const origin=current.getBoundingClientRect();
  const axes=rect=>horizontal?[rect.left,rect.right,rect.top,rect.bottom]:[rect.top,rect.bottom,rect.left,rect.right];
  const [start,end,crossStart,crossEnd]=axes(origin);
  let nearest=null,lowest=Infinity;
  for(const item of items){
    if(item===current)continue;
    const [first,last,low,high]=axes(item.getBoundingClientRect());
    const along=sign*((first+last-start-end)/2);
    if(along<1)continue;
    const across=Math.max(0,crossStart-high,low-crossEnd);
    const offset=Math.abs((low+high-crossStart-crossEnd)/2);
    // Prefer a neighbouring row or column over a distant diagonal.
    const score=Math.hypot(along,across*3)+offset*.35;
    if(score<lowest){nearest=item;lowest=score;}
  }
  return nearest;
}
function visible(el){
  // Closed details can still report rectangles for their last rendered contents.
  for(let group=el.closest("details:not([open])");group;group=group.parentElement?.closest("details:not([open])")){
    if(!group.querySelector(":scope > summary")?.contains(el))return false;
  }
  return el.getClientRects().length>0&&!el.closest('[hidden],[inert],[aria-hidden="true"]')&&
    el.ownerDocument.defaultView.getComputedStyle(el).visibility==="visible";
}
function surfaceFor(event,workspace){
  const doc=event.target.ownerDocument;
  if(!doc)return null;
  const modals=[...doc.querySelectorAll(".modal-container")].filter(visible);
  if(modals.length){
    const modal=modals.at(-1);
    if(!modal.matches(".jd-modal-layer,.tb-card-dialog")&&!modal.querySelector(".jd-button,.wc-series-dialog,.wc-sync-dialog,.cw-meal-form,.wc-block-form,.gt-history,.gt-surah-form,.jr-path,.jd-shortcuts"))return null;
    return modal;
  }
  const popup=event.target.closest?.(floating);
  if(popup)return popup;
  const pane=event.target.closest?.(surfaces);
  if(pane)return pane.querySelector(".english-in-session")||pane;
  const embedded=event.target.closest?.(".cm-embed-block")?.closest(livePane);
  if(embedded)return embedded.querySelector(".english-in-session")||embedded;
  if(event.target!==doc.body&&event.target!==doc.documentElement)return null;
  const leaf=workspace.activeLeaf?.view.containerEl;
  if(leaf?.ownerDocument!==doc)return null;
  const foreground=[...doc.querySelectorAll(floating+",.wc-expanded")].filter(visible).at(-1);
  if(foreground)return foreground;
  const active=[...leaf.querySelectorAll(surfaces+","+livePane)].find(visible);
  return active?.querySelector(".english-in-session")||active;
}
function dashboardKeyboard(plugin,Modal){
  const anchors=new WeakMap();
  const help=()=>{
    const modal=new Modal(plugin.app);modal.open();modal.setTitle("Keyboard shortcuts");
    const list=modal.contentEl.createEl("dl",{cls:"jd-shortcuts"});
    for(const [keys,action] of guide){
      list.createEl("dt").createEl("kbd",{text:keys});
      list.createEl("dd",{text:action});
    }
  };
  plugin.addCommand({id:"keyboard-shortcuts",name:"Show keyboard shortcuts",callback:help});
  return function keydown(event){
    if(event.defaultPrevented||event.isComposing||event.ctrlKey||event.metaKey||event.altKey)return;
    const key=navigationKey(event);
    if(!["h","j","k","l","g","G","i","/","?","Escape"].includes(key))return;
    const target=event.target;
    if(!target.closest)return;
    const control=target.closest("input,textarea,select,[contenteditable]");
    const field=control?.matches(fields)&&!control.matches(".cm-content")?control:null;
    if(field&&key!=="Escape"||!field&&key==="Escape")return;
    const root=surfaceFor(event,plugin.app.workspace);
    if(!root)return;
    if(field){
      // Keep the native Escape behavior in open dialogs and native selectors.
      if(root.matches(".modal-container,"+floating)||field.matches("select,input[type=date],input[type=time]")||field.matches("input[type=search]")&&field.value)return;
      anchors.set(root,field);
      if(!root.hasAttribute("tabindex"))root.tabIndex=-1;
      root.focus({preventScroll:true});
    }else if(key==="?"){
      if(event.repeat||root.querySelector(".jd-shortcuts"))return;
      help();
    }else{
      const available=[...root.querySelectorAll(controls)].filter(el=>el.tabIndex>=0&&!el.matches(":disabled,[aria-disabled=true]")&&
        (!root.matches(livePane)||el.closest(".cm-embed-block"))&&visible(el));
      let next;
      if(key==="/")next=available.find(el=>el.matches('input[type="search"],[role="searchbox"]'));
      else if(key==="i"){
        const inputs=available.filter(el=>el.matches(typing)&&!el.readOnly);
        next=inputs.find(el=>el.closest(".jl-field,.jv-answer"))||inputs[0];
      }
      else{
        const last=anchors.get(root);
        const current=available.includes(target)?target:target===root&&last?.isConnected?last:null;
        next=nearestControl(available,current,key);
      }
      if(!next)return;
      next.focus();
    }
    event.preventDefault();
    event.stopPropagation();
  };
}
module.exports={dashboardKeyboard,nearestControl,navigationKey};
