// Preserve the browser's editable date/time segments and form validation. The
// adjacent button opens a calendar-themed chooser anchored to the same field.
function attach(input, label, setIcon) {
  const doc=input.ownerDocument, win=doc.defaultView;
  const wrapper=doc.createElement("span");
  wrapper.className="wc-field-control";
  input.before(wrapper);
  wrapper.append(input);
  const trigger=wrapper.createEl("button",{cls:"wc-field-open",attr:{
    type:"button","aria-label":"Choose "+label,"aria-haspopup":"dialog"
  }});
  setIcon(trigger,input.type==="date"?"calendar-days":"clock");
  const popup=wrapper.createDiv({cls:"wc-field-picker",attr:{popover:"auto",role:"dialog","aria-label":label}});
  trigger.popoverTargetElement=popup;
  input.addEventListener("keydown",e=>{
    if((e.altKey&&e.key==="ArrowDown")||e.key==="F4"||e.key===" "){
      e.preventDefault();e.stopPropagation();
      if(!input.disabled&&!input.readOnly)trigger.click();
    }
  });
  function choose(value) {
    popup.hidePopover();
    input.value=value;
    input.focus({preventScroll:true});
    for(const name of ["input","change"])input.dispatchEvent(new win.Event(name,{bubbles:true}));
  }
  function button(parent,text,label,action) {
    const element=parent.createEl("button",{text,attr:{type:"button","aria-label":label}});
    element.onclick=e=>{e.preventDefault();action();};
    return element;
  }
  function datePicker(){
    const today=new Date();
    const localDate=today.getFullYear()+"-"+String(today.getMonth()+1).padStart(2,"0")+"-"+String(today.getDate()).padStart(2,"0");
    let active=new Date((input.value||localDate)+"T12:00:00Z");
    const iso=d=>d.toISOString().slice(0,10);
    const heading=new Intl.DateTimeFormat("en-GB",{month:"long",year:"numeric",timeZone:"UTC"});
    function render(focus){
      popup.empty();
      const strip=popup.createDiv({cls:"wc-field-month"});
      const month=new Date(active);month.setUTCDate(1);
      const shift=delta=>{
        active=new Date(month);active.setUTCMonth(active.getUTCMonth()+delta);
        render(delta<0?"previous":"next");
      };
      const previous=button(strip,"‹","Previous month",()=>shift(-1));
      strip.createEl("strong",{text:heading.format(month)});
      const next=button(strip,"›","Next month",()=>shift(1));
      const grid=popup.createDiv({cls:"wc-field-days",attr:{role:"group","aria-label":"Days"}});
      for(const day of ["Mo","Tu","We","Th","Fr","Sa","Su"])grid.createSpan({text:day,attr:{"aria-hidden":"true"}});
      const cursor=new Date(month);
      let activeButton;
      while(cursor.getUTCMonth()===month.getUTCMonth()){
        const date=iso(cursor);
        const b=button(grid,String(cursor.getUTCDate()),date,()=>choose(date));
        if(cursor.getUTCDate()===1)b.style.gridColumnStart=String((cursor.getUTCDay()+6)%7+1);
        b.disabled=!!((input.min&&date<input.min)||(input.max&&date>input.max));
        b.setAttribute("aria-pressed",String(date===input.value));
        b.tabIndex=date===iso(active)?0:-1;
        if(!b.tabIndex)activeButton=b;
        b.onkeydown=e=>{
          const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key];
          if(!delta)return;
          e.preventDefault();e.stopPropagation();
          const candidate=new Date(date+"T12:00:00Z");
          candidate.setUTCDate(candidate.getUTCDate()+delta);
          if(input.min&&iso(candidate)<input.min||input.max&&iso(candidate)>input.max)return;
          active=candidate;render("day");
        };
        cursor.setUTCDate(cursor.getUTCDate()+1);
      }
      const target=focus==="previous"?previous:focus==="next"?next:activeButton;
      if(focus)target?.focus({preventScroll:true});
      else if(activeButton)activeButton.autofocus=true;
    }
    render();
  }
  function timePicker(){
    const [hour,minute]=(input.value||"09:00").split(":").map(Number);
    const row=popup.createDiv({cls:"wc-field-clock"});
    const unit=(name,limit,step,selected)=>{
      const select=row.createEl("select",{attr:{"aria-label":name}});
      const values=new Set([selected]);
      for(let n=0;n<limit;n+=step)values.add(n);
      for(const n of [...values].sort((a,b)=>a-b)){
        const value=String(n).padStart(2,"0");
        select.createEl("option",{text:value,attr:{value}});
      }
      select.value=String(selected).padStart(2,"0");return select;
    };
    const seconds=Number(input.step);
    const minutes=seconds>=60&&3600%seconds===0?seconds/60:1;
    const h=unit("Hours",24,1,hour);
    row.createSpan({text:":",attr:{"aria-hidden":"true"}});
    const m=unit("Minutes",60,minutes,minute);
    h.autofocus=true;
    button(row,"Set","Set time",()=>choose(h.value+":"+m.value));
  }
  popup.addEventListener("beforetoggle",e=>{
    if(e.newState!=="open")return;
    if(input.disabled||input.readOnly){e.preventDefault();return;}
    popup.empty();
    if(input.type==="date")datePicker();else timePicker();
  });
  return trigger;
}

module.exports={attach};
