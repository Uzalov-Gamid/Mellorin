const test = require("node:test");
const assert = require("node:assert/strict");
const {projectCalendar,wallTime} = require("../calendar-projection");
const blocks = require("../calendar-blocks");

const firstDay="2030-05-04", secondDay="2030-05-05";
const minute=(day,value)=>wallTime(day,"00:00")+value*60000;
const stamp=(day,value)=>new Date(minute(day,value)).toISOString();
const projects={college:"College",routine:"Routine",work:"Tech"};

function task(id,pid,title,day,start,end){
  return {id,pid,project:projects[pid],title,status:0,priority:0,allDay:false,
    start:stamp(day,start),end:stamp(day,end)};
}

function event(record,day){
  const midnight=minute(day,0);
  return {id:record.id,at:String(Date.parse(record.start)/1000),allDay:false,
    start:(Date.parse(record.start)-midnight)/60000,end:(Date.parse(record.end)-midnight)/60000};
}

function day(date,records,zones=[]){
  return {date,entries:records.map(row=>event(row,date)),zones,gaps:[]};
}

function fixture(){
  const c=task("c","college","Step 1. C #1",firstDay,1170,1215);
  const work=task("work","work","Independent work",firstDay,1170,1180);
  const outgoing=task("out","routine","Driveway",firstDay,1260,1320);
  const week={updated:stamp(firstDay,1140),projects,colors:{},days:[
    day(firstDay,[work,c,outgoing],[{label:"College",pid:"college",start:1170,end:1260,
      members:[[c.id,event(c,firstDay).at]]}]),day(secondDay,[])]};
  return {c,week,tasks:{c,work,out:outgoing}};
}

function calendarView(week,tasks,edits,frames=[]){
  const result=projectCalendar(week,tasks,edits);
  return {...result,week:blocks.project(result.week,frames,result.tasks)};
}

function localTimeChange(c,date,start,end){
  return {op:"update",status:"pending",req:{id:c.id,pid:c.pid,baseTask:c,
    start:stamp(date,start),end:stamp(date,end),allDay:false}};
}

function assertCollege(day,start,end,record){
  const college=day.zones.filter(zone=>zone.pid==="college" && !zone.blockId);
  assert.equal(college.length,1);
  assert.deepEqual([college[0].start,college[0].end],[start,end]);
  assert.deepEqual(college[0].members,[[record.id,event(record,day.date).at]]);
  const actual=day.entries.find(e=>e.id===record.id);
  assert.deepEqual([actual.start,actual.end],[start,end]);
}

test("shortening and moving a local College task frees the empty hour before the return commute",()=>{
  const {c,week,tasks}=fixture();
  const edit=localTimeChange(c,firstDay,1185,1200);
  const view=calendarView(week,tasks,[edit]);
  const today=view.week.days[0];
  assertCollege(today,1185,1200,view.tasks.c);
  assert.ok(today.gaps.some(([from,to])=>from<=1200 && to>=1260));
  assert.equal(week.days[0].zones[0].end,1260,"reading a new projection must leave the saved snapshot intact");
});

test("checking off the shortened task preserves its actual time in the College history",()=>{
  const {c,week,tasks}=fixture();
  const resize=localTimeChange(c,firstDay,1185,1200);
  const complete={op:"metadata",status:"pending",req:{id:c.id,pid:c.pid,
    before:{status:0,title:c.title},action:{type:"complete",at:minute(firstDay,1185)/1000}}};
  const view=calendarView(week,tasks,[resize,complete]);
  assert.equal(view.tasks.c.status,2);
  assertCollege(view.week.days[0],1185,1200,view.tasks.c);
  assert.ok(view.week.days[0].entries.find(e=>e.id===c.id).completed);
});

test("a local move between days clears the old College block and uses only the new day's lesson times",()=>{
  const {c,week,tasks}=fixture();
  const trip=task("ride","routine","Commute",secondDay,1260,1290);
  tasks.ride=trip;
  week.days[1]=day(secondDay,[trip]);
  const view=calendarView(week,tasks,[localTimeChange(c,secondDay,1185,1200)]);
  assert.ok(!view.week.days[0].zones.some(zone=>zone.pid==="college"));
  assertCollege(view.week.days[1],1185,1200,view.tasks.c);
});

test("reopening an older snapshot frees the hour before the commute, including when another day has a pending edit",()=>{
  for(const otherDayEdited of [false,true]){
    const {c,week,tasks}=fixture();
    const recorded=task("c","college",c.title,firstDay,1185,1200);
    const independent=task("next","work","Tomorrow",secondDay,600,630);
    Object.assign(tasks,{c:recorded,next:independent});
    const member=event(recorded,firstDay);
    const oldCollege={label:"College",pid:"college",start:1185,end:1260,members:[["c",member.at]]};
    const unrelated={label:"Workshop",pid:"work",start:1020,end:1060,members:[]};
    week.days[0]=day(firstDay,[tasks.work,recorded,tasks.out],[unrelated,oldCollege]);
    week.days[0].gaps=[[1140,1170],[1180,1185],[1320,1440]];
    week.days[1]=day(secondDay,[independent]);
    const manual={id:"meeting",label:"Personal",pid:"work",date:firstDay,start:1140,end:1155,listOnly:true};
    const edits=otherDayEdited?[localTimeChange(independent,secondDay,645,660)]:[];
    const view=calendarView(week,tasks,edits,[manual]);
    assertCollege(view.week.days[0],1185,1200,recorded);
    assert.ok(view.week.days[0].gaps.some(([from,to])=>from<=1200 && to>=1260));
    assert.deepEqual(view.week.days[0].zones.find(z=>z.label==="Workshop"),unrelated);
    assert.equal(view.week.days[0].zones.find(z=>z.blockId==="meeting").end,1155);
    assert.deepEqual([oldCollege.start,oldCollege.end],[1185,1260]);
  }
});

test("incomplete College membership keeps historical geometry and a forecast does not acquire spurious free time",()=>{
  for(const flag of ["historyPreview","forecast","pending"]){
    const {week,tasks}=fixture();
    const date=week.days[0];
    date[flag]=true;
    date.zones[0].members.push(["missing","omitted-occurrence"]);
    const stored=structuredClone(date);
    const view=calendarView(week,tasks,[]);
    assert.deepEqual(view.week.days[0],stored);
    date.zones[0].members.pop();
    const complete=calendarView(week,tasks,[]);
    assertCollege(complete.week.days[0],1170,1215,tasks.c);
    assert.deepEqual(complete.week.days[0].gaps,[]);
  }
});
