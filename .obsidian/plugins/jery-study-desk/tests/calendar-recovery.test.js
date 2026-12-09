const test=require("node:test");
const assert=require("node:assert/strict");
const {replacementForDeleted}=require("../calendar-recovery");

const start="2026-03-05T10:00:00Z",end="2026-03-05T11:00:00Z";
const record={id:"old",pid:"list",version:"original",status:0,title:"Phone",body:"Original",
  start,end,allDay:false,priority:3,reminders:["TRIGGER:-PT15M"],ticktickSnapshot:{
    tags:["reading"],columnId:"section",timeZone:"Europe/Moscow",estimatedPomo:2,sortOrder:42}};
const entry=(op,fields={})=>({op,req:{id:record.id,pid:record.pid,baseTask:record,...fields}});

test("recreation retains local fields and chronology only for the deleted editable task",()=>{
  const desired=replacementForDeleted(entry("update",{title:"Local edit",targetPid:"inbox"}));
  assert.deepEqual([desired.title,desired.body,desired.id,desired.restoredFrom,desired.pid,desired.estimatedPomo,desired.sortOrder],
    ["Local edit","Original","old","old","inbox",2,42]);
  assert.equal(desired.columnId,undefined);
  assert.deepEqual(desired.tags,["reading"]);
  assert.deepEqual(desired.reminders,["TRIGGER:-PT15M"]);
  assert.equal(desired.timeZone,"Europe/Moscow");
  const moved=replacementForDeleted(entry("move",{delta:30,start,end}));
  assert.equal(Date.parse(moved.start),Date.parse(start)+1800000);
  assert.equal(Date.parse(moved.end),Date.parse(end)+1800000);
  const unscheduled=replacementForDeleted(entry("unschedule"));
  assert.deepEqual([unscheduled.start,unscheduled.end,unscheduled.reminders],[null,null,[]]);
  for(const field of [{children:1},{historyOnly:true},{status:2},{parent:"another"},{repeatFlag:"RRULE:FREQ=DAILY"}]){
    assert.equal(replacementForDeleted(entry("update",{baseTask:{...record,...field}})),null);
  }
  assert.equal(replacementForDeleted({...entry("update"),wire:{}}),null);
});
