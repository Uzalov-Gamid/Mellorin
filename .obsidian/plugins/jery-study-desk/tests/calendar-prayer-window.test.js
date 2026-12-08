const test=require("node:test");
const assert=require("node:assert/strict");
const {project}=require("../calendar-blocks");
const {freeIntervals}=require("../calendar-projection");
const {firstFreeWindow,paintCalendarPrayers}=require("../prayer-line");

const day={date:"2034-05-01",entries:[],zones:[],gaps:[]};
const busy=(start,end,fields={})=>({start,end,...fields});
const windowAt=(start,end)=>({status:"available",start,end});

test("prayers use the first gap from the confirmed minute, including mornings before the planner starts",()=>{
  const column={...day,entries:[busy(406,470),busy(0,1440,{allDay:true}),busy(385,385)],
    gaps:[[990,1440]]};
  assert.deepEqual(firstFreeWindow(column,385),windowAt(385,406));
  assert.deepEqual(firstFreeWindow(column,406),windowAt(470,1440));
  assert.deepEqual(firstFreeWindow(column,470),windowAt(470,1440));
  assert.deepEqual(firstFreeWindow(column,1439),windowAt(1439,1440));
});

test("blocks, travel, lessons and simultaneous tasks count as a union after projection",()=>{
  const column={...day,entries:[busy(645,685,{id:"lesson"}),busy(775,815,{id:"parallel"}),busy(590,625,{id:"commute"})],
    zones:[busy(625,780,{label:"College",members:[["lesson",0]]})]};
  const [projected]=project({days:[column]},[
    {date:day.date,id:"study",label:"Study",start:805,end:850},
    {date:day.date,id:"nested",label:"Reading",start:815,end:835}
  ]).days;
  assert.deepEqual(firstFreeWindow(projected,608),windowAt(850,1440));
  assert.deepEqual(firstFreeWindow(projected,730),windowAt(850,1440));
  assert.deepEqual(freeIntervals(projected,588),[[588,590],[850,1440]]);
});

test("busy through midnight, cross-day boundaries and partial minutes cannot advertise nonexistent time",()=>{
  const column={...day,entries:[busy(-125,402.5),busy(406.8,795),busy(795,1500)]};
  assert.deepEqual(firstFreeWindow(column,375),windowAt(403,406));
  assert.deepEqual(firstFreeWindow(column,406),{status:"busy"});
  assert.deepEqual(firstFreeWindow(column,1439),{status:"busy"});
  assert.deepEqual(firstFreeWindow({...day,zones:[busy(1440,1600)]},1437),windowAt(1437,1440));
});

test("a missing day, partial history, pending range or unverified forecast never claims free time",()=>{
  for(const column of [undefined,{}, {...day,entries:null}, {...day,zones:null},
    ...["pending","historyPreview","forecast"].map(flag=>({...day,[flag]:true}))]){
    assert.deepEqual(firstFreeWindow(column,720),{status:"incomplete"});
  }
});

class Element {
  constructor({cls,text,attr={}}={}){
    this.cls=cls;this.textContent=text;this.attr=attr;this.style={};this.children=[];
  }
  createEl(tag,opts){const child=new Element(opts);child.parent=this;this.children.push(child);return child;}
  createSpan(opts){return this.createEl("span",opts);}
  createDiv(opts){return this.createEl("div",opts);}
  setAttribute(name,value){this.attr[name]=value;}
  addEventListener(){}
  remove(){this.parent.children=this.parent.children.filter(child=>child!==this);}
}

test("only the confirmed date gets a dot, and an open detail updates in place with calendar edits",()=>{
  const schedule={date:day.date,key:"confirmed",marks:[{name:"Dhuhr",time:"12:00",minute:720}]};
  const parts={lane:new Element()};
  const paint=(column,times=schedule)=>paintCalendarPrayers(parts,column,times,String,n=>n+" min");
  paint({...day,date:"2034-05-02"});
  assert.equal(parts.lane.children.length,0);
  paint(day);
  const mark=parts.prayerHost.children[0],detail=mark.popoverTargetElement;
  detail.onbeforetoggle({newState:"open"});
  const [title,caption,value]=detail.children;
  assert.equal(title.textContent,"Dhuhr 12:00");
  assert.equal(value.textContent,"720–1440 · 720 min");
  paint({...day,entries:[busy(718,810),busy(860,1440)]});
  assert.equal(parts.prayerHost.children[0],mark);
  assert.equal(mark.attr["aria-expanded"],"true");
  assert.equal(value.textContent,"810–860 · 50 min");
  paint({...day,historyPreview:true});
  assert.equal(caption.textContent,"Schedule incomplete");
  assert.equal(value.hidden,true);
  paint({...day,entries:[busy(0,1440)]});
  assert.equal(caption.textContent,"No free time before midnight");
  assert.equal(value.textContent,"");
  detail.onbeforetoggle({newState:"closed"});
  assert.equal(mark.attr["aria-expanded"],"false");
  assert.equal(parts.updatePrayer,null);
  paint(day,{...schedule,key:"unconfirmed",marks:[]});
  assert.equal(parts.lane.children.length,0);
});
