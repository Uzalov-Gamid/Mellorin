const test = require("node:test");
const assert = require("node:assert/strict");
const {interval} = require("../calendar-list-timeline");
const day = time => new Date(time + 3*3600000).toISOString().slice(0, 10);
const number = date => Date.parse(date + "T00:00:00Z")/86400000;

test("timeline keeps a midnight end on the preceding local day", () => {
  const result = interval({start:"2027-01-02T18:00:00Z",end:"2027-01-02T21:00:00Z"},null,day);
  assert.deepEqual(result,{first:number("2027-01-02"),last:number("2027-01-02")});
});

test("timeline places the selected occurrence and keeps undated notes separate", () => {
  const task = {start:"2026-01-02T08:00:00Z",end:"2026-01-02T09:00:00Z"};
  const at = Date.parse("2027-02-01T20:50:00Z")/1000;
  assert.deepEqual(interval(task,{at,occurrenceMinutes:30},day),{first:number("2027-02-01"),last:number("2027-02-02")});
  assert.equal(interval({kind:"NOTE"},null,day),null);
});

test("timeline restores its browsing window and opens the exact selected task from its bar or name",()=>{
  const {render}=require("../calendar-list-timeline");
  function node(){
    return {children:[],dataset:{},style:{},attrs:{},scrollLeft:0,isConnected:true,
      createEl(tag,options={}){
        const child=Object.assign(node(),{tag,...options,attrs:{...options.attr}});
        this.children.push(child);return child;
      },
      createDiv(options){return this.createEl("div",options);},
      createSpan(options){return this.createEl("span",options);},
      setText(value){this.text=value;},setAttribute(key,value){this.attrs[key]=value;},empty(){this.children=[];}};
  }
  const picked={record:{id:"old",title:"Old task",start:"2020-06-03"},entry:{at:Date.parse("2020-07-14")/1000}};
  const undated={record:{id:"note",title:"Notes"},entry:null};
  const position={},controls=new Map(),opened=[];
  function draw(){
    const feed=node();
    render(feed,{rows:[picked,undated],day,selected:()=>"old",position,
      focusKey:(el,key)=>controls.set(key,el),open:(...args)=>opened.push(args)});
    return feed.children[0].children.find(el=>el.cls==="wc-timeline-scroll");
  }
  const scroll=draw();
  assert.equal(position.start,number("2020-07-12"));
  assert.equal(controls.get("bar/old").attrs["aria-pressed"],"true");
  assert.equal(controls.get("open/note").attrs["aria-pressed"],"false");
  controls.get("bar/old").onclick();controls.get("open/old").onclick();
  for(const [record,entry,button] of opened){
    assert.equal(record,picked.record);assert.equal(entry,picked.entry);assert.equal(button.dataset.task,"old");
  }
  scroll.scrollLeft=150;scroll.onscroll();
  controls.get("timeline/Next two weeks").onclick();
  const next=draw();assert.equal(position.start,number("2020-07-26"));assert.equal(next.scrollLeft,150);
});
