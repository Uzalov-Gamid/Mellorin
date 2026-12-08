const fs=require("fs").promises;
const {freeIntervals}=require("./calendar-projection");
const file=require("./vault-settings").localPath("prayerCache","JERY/macos/mihrab/today.json");
const labels={"Фаджр":"Fajr","Зухр":"Dhuhr","Аср":"Asr","Магриб":"Maghrib","Иша":"Isha"};
const names=Object.keys(labels);
async function readSchedule(today){
  let saved;
  try{saved=JSON.parse(await fs.readFile(file,"utf8"));}catch{}
  const current=saved?.date===today;
  const valid=current&&names.every(n=>/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(saved.times?.[n]));
  return {times:valid?saved.times:null,date:saved?.date,attempt:saved?.attempt,history:saved?.history||(saved?.attempt?[{at:saved.attempt,ok:!!saved.times}]:[])};
}
// The day has already been projected with local edits and manual calendar blocks.
function firstFreeWindow(column,minute){
  if(!column||column.pending||column.historyPreview||column.forecast||
     !Array.isArray(column.entries)||!Array.isArray(column.zones))return {status:"incomplete"};
  const [window]=freeIntervals(column,minute);
  return window?{status:"available",start:window[0],end:window[1]}:{status:"busy"};
}

function paintCalendarPrayers(parts,column,schedule,formatTime,formatDuration){
  const key=schedule?.date===column.date&&schedule.marks.length?schedule.key:null;
  parts.prayerDay=column;
  if(parts.prayerKey===key){
    parts.updatePrayer?.();
    return;
  }
  parts.prayerKey=key;
  parts.prayerHost?.remove();
  parts.prayerHost=null;
  parts.updatePrayer=null;
  if(!key)return;
  const host=parts.prayerHost=parts.lane.createDiv({cls:"wc-prayer-marks"});
  // Inside the popover, pointer gestures must never create or select tasks in the lane.
  for(const type of ["pointerdown","click","dblclick"])host.addEventListener(type,event=>event.stopPropagation());
  for(const {name,time,minute} of schedule.marks){
    const label=name+" "+time;
    const mark=host.createEl("button",{cls:"wc-prayer-mark",attr:{type:"button","aria-label":label}});
    mark.style.top=minute/1440*100+"%";
    mark.createSpan({cls:"wc-prayer-label",text:label,attr:{"aria-hidden":"true"}});
    const detail=host.createDiv({cls:"wc-prayer-detail",attr:{popover:"auto",role:"group","aria-label":label}});
    detail.createEl("strong",{text:label});
    const caption=detail.createDiv({cls:"wc-prayer-caption"}),value=detail.createDiv({cls:"wc-prayer-window"});
    function update(){
      const result=firstFreeWindow(parts.prayerDay,minute);
      const available=result.status==="available";
      caption.textContent=available?"First free window":result.status==="busy"?"No free time before midnight":"Schedule incomplete";
      value.hidden=!available;
      value.textContent=available?formatTime(result.start)+"–"+formatTime(result.end)+" · "+formatDuration(result.end-result.start):"";
    }
    mark.popoverTargetElement=detail;
    detail.onbeforetoggle=event=>{
      const open=event.newState==="open";
      mark.setAttribute("aria-expanded",String(open));
      if(open){parts.updatePrayer=update;update();}
      else if(parts.updatePrayer===update)parts.updatePrayer=null;
    };
  }
}

module.exports=({MarkdownRenderChild,day,workspace})=>class PrayerLine extends MarkdownRenderChild{
  onload(){
    this.line=this.containerEl.querySelector(".ov-prayers");
    this.bar=this.containerEl.querySelector(".ov-timeline");
    this.registerEvent(workspace.on("jery:prayer-checked",()=>this.draw()));
    this.registerInterval(window.setInterval(()=>this.draw(),30000));
    this.registerDomEvent(window,"focus",()=>this.draw());this.draw();
  }
  async draw(){
    const today=day(Date.now());
    const {times}=await readSchedule(today);
    const valid=!!times;
    const signature=today+names.map(n=>valid?times[n]:"—").join();
    if(signature===this.signature)return;
    this.signature=signature;this.line.empty();
    this.bar.querySelectorAll(".ov-prayer-dot").forEach(el=>el.remove());
    for(const name of names){
      const time=valid?times[name]:"—";
      this.line.createSpan({text:labels[name]+" "+time});
      if(valid&&this.bar.dataset.day===today){
        const [h,m]=time.split(":").map(Number);
        const dot=this.bar.createSpan({cls:"ov-prayer-dot",attr:{"aria-hidden":"true"}});
        dot.style.left=(60*h+m)/14.4+"%";
      }
    }
  }
};
module.exports.readSchedule=readSchedule;
module.exports.labels=labels;
module.exports.firstFreeWindow=firstFreeWindow;
module.exports.paintCalendarPrayers=paintCalendarPrayers;
