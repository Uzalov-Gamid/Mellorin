const test = require("node:test");
const assert = require("node:assert/strict");
const {addedOverlaps} = require("../calendar-resize-overlap");

const entry = {id:"series", at:30000, start:600, end:660};
const peer = (id,start,end,options={}) => ({entry:{id, at:1, start, end, ...options}});
const summary = hits => hits.map(({peer,minutes}) => [peer.entry.id, minutes]);

test("extending the end reports only new time, including the next occurrence of the same series", () => {
  const others = [
    {entry}, peer("series",660,675,{at:30001}), peer("parallel",615,645),
    peer("partial",650,670), peer("late",680,700), peer("touching",690,720),
    peer("point",675,675), peer("all day",0,1440,{allDay:true}),
  ];
  assert.deepEqual(summary(addedOverlaps(others,"end",entry,30)),[
    ["series",15],["partial",10],["late",10],
  ]);
  assert.deepEqual(addedOverlaps(others,"end",entry,-15),[]);
});

test("extending the start uses only the newly covered interval on that day", () => {
  const carried = {...entry, start:12, end:1440};
  const others = [peer("overnight",0,4),peer("outside",32,50),peer("touching",12,20)];
  assert.deepEqual(summary(addedOverlaps(others,"start",carried,15)),[["overnight",4]]);
});

test("long simultaneous tasks each get their own overlap duration", () => {
  const others = [peer("short",662,667),peer("long",660,710),peer("last",664,665)];
  assert.deepEqual(summary(addedOverlaps(others,"end",entry,15)),[
    ["long",15], ["short",5], ["last",1],
  ]);
});
