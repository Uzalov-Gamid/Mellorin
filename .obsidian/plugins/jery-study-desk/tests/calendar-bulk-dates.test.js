// These fixtures express calendar days in UTC+3.
process.env.TZ = "Europe/Moscow";
const test=require("node:test");
const assert=require("node:assert/strict");
const {scheduleChanges}=require("../calendar-bulk-dates");
const {applyBulk}=require("../calendar-bulk");
const {calendarTaskForm}=require("../calendar-popover");

const row={id:"demo",pid:"qa",title:"Example",status:0,start:"2026-03-02T09:00:00.000Z",
  end:"2026-03-02T10:00:00.000Z",allDay:false,repeatFlag:"",priority:0,timeZone:"Europe/Moscow",reminders:[]};
function fixture(record) {
  const ops=[],calendar={tasks:{[record.id]:record},week:{projects:{qa:"local"}},
    occurrenceForm:r=>calendarTaskForm(r,{[r.id]:r}),enqueueEdit:(op,req)=>ops.push([op,req])};
  const selection=[{record,entry:{id:record.id,at:String(Date.parse(record.start)/1000),allDay:record.allDay}}];
  return {ops,edit:(a,hooks)=>applyBulk(calendar,selection,a,hooks)};
}
test("duration changes only edited fields; moving the start preserves elapsed duration",()=>{
  assert.deepEqual(scheduleChanges({reminder:"TRIGGER:-PT5M",repeatFlag:"RRULE:FREQ=WEEKLY"},row),{
    reminders:["TRIGGER:-PT5M"],repeatFlag:"RRULE:FREQ=WEEKLY"});
  assert.deepEqual(scheduleChanges({fromTime:"16:30"},row),{
    start:"2026-03-02T13:30:00.000Z",end:"2026-03-02T14:30:00.000Z",allDay:false});
});
test("a zone change interprets walls in the selected zone, including daylight saving",()=>{
  assert.deepEqual(scheduleChanges({fromDay:"2026-03-09",timeZone:"America/New_York"},row),{
    start:"2026-03-09T16:00:00.000Z",end:"2026-03-09T17:00:00.000Z",allDay:false,timeZone:"America/New_York"});
  assert.throws(()=>scheduleChanges({fromDay:"2026-03-08",fromTime:"02:30",timeZone:"America/New_York"},row),/clock change/);
});
test("overnight durations and all-day dates do not inherit an unintended hour",()=>{
  assert.equal(scheduleChanges({fromTime:"23:00",toDay:"2026-03-03",toTime:"01:00"},row).end,"2026-03-02T22:00:00.000Z");
  assert.deepEqual(scheduleChanges({allDay:true,fromDay:"2026-03-08",toDay:"2026-03-09",timeZone:"America/New_York"},row),
    {start:"2026-03-08T05:00:00.000Z",end:"2026-03-09T04:00:00.000Z",timeZone:"America/New_York",allDay:true});
});
test("clearing a series requires explicit scope and puts a single master operation in the queue",async()=>{
  const {ops,edit}=fixture({...row,repeatFlag:"RRULE:FREQ=DAILY"});
  assert.match((await edit({type:"unschedule"})).errors[0],/entire series/);
  assert.equal(ops.length,0);
  assert.equal((await edit({type:"unschedule",confirmedSeriesIds:["demo"]})).applied,1);
  assert.equal(ops[0][0],"unschedule");assert.equal(ops[0][1].series,true);
});
test("postponing by minutes preserves the interval and gives an all-day task a time",async()=>{
  const {ops,edit}=fixture({...row,allDay:true,start:"2026-03-01T21:00:00Z",end:"2026-03-01T21:00:00Z"});
  assert.equal((await edit({type:"shift",minutes:30})).applied,1);
  assert.equal(ops[0][1].start,"2026-03-01T21:30:00.000Z");assert.equal(ops[0][1].allDay,false);
});
