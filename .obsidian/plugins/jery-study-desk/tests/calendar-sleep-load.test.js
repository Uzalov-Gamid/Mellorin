const test = require("node:test");
const assert = require("node:assert/strict");
const calendarDesk = require("../calendar-desk");

test("browsing history waits for the sleep widget to be visible and shares its saved week", async () => {
  let observe, loads = 0;
  const root = {ownerDocument:{defaultView:{IntersectionObserver:class {
    constructor(callback) { observe = callback; }
    observe() {}
    disconnect() {}
  }}}};
  const day = value => new Date(value).toISOString().slice(0,10);
  const shiftDate = (date, offset) => day(Date.parse(date) + offset * 86400000);
  const Desk = calendarDesk({day, shiftDate, stamp:date => date, btn:() => ({setAttr(){}})});
  const calendar = {register(){}, expanded:false, localModel:{updated:"first"}, plugin:{
    settings:{}, command:async args => {assert.deepEqual(args,["sleep-week","2020-03-02"]);loads++;return {days:[]};}
  }};
  const box = {createDiv:() => ({createEl(){}}),createEl(){}};
  const desk = new Desk(calendar,root);
  desk.date = "2020-03-03";
  desk.render = () => {};
  desk.sleep(box);
  assert.equal(loads,0);
  calendar.expanded = true;
  observe([{isIntersecting:true}]);
  desk.sleep(box);
  assert.equal(loads,0);
  calendar.expanded = false;
  desk.sleep(box);
  assert.equal(loads,1);
  await new Promise(resolve=>setImmediate(resolve));
  calendar.localModel.updated = "new snapshot";
  desk.sleepData = null;
  desk.sleepKey = null;
  desk.sleep(box);
  assert.equal(loads,1);
});
