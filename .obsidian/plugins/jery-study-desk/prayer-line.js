const fs=require("fs").promises;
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
