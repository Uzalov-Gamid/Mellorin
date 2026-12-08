const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm");
const obsidian=Object.fromEntries(["Plugin","ItemView","MarkdownRenderChild","Modal"].map(name=>[name,class {}]));
const Calendar=vm.runInNewContext(fs.readFileSync(require.resolve("../main.js"),"utf8")+"\nWeekCalendar",
  {module:{},require:name=>name==="obsidian"?obsidian:require(name)});

test("only the visible popout claims its saved date, task and scroll after window adoption",()=>{
  const main={},floating={},saved={date:"2027-01-02",selected:"2027-01-03",arrangeOpen:true,
    scroll:{x:10,y:180},task:{id:"example",date:"2027-01-03",at:"12345"}};
  const calendar=Object.create(Calendar.prototype);
  const seeds=new WeakMap([[floating,saved]]);
  Object.assign(calendar,{app:{workspace:{containerEl:{ownerDocument:main}},loadLocalStorage:()=>null},
    panel:{ownerDocument:main,clientWidth:400},plugin:{calendarWindowSeeds:seeds},desk:{selectDate(date){this.date=date;}}});
  calendar.initializeCalendarWindow();
  calendar.panel.ownerDocument=floating;calendar.panel.clientWidth=0;
  calendar.initializeCalendarWindow();
  assert.ok(seeds.has(floating));assert.equal(calendar.windowInitialized,undefined);
  calendar.panel.clientWidth=400;calendar.initializeCalendarWindow();
  assert.equal(calendar.chosenStart,saved.date);assert.equal(calendar.desk.date,saved.selected);
  assert.equal(calendar.reopenTask,saved.task);assert.equal(calendar.initialViewport,saved.scroll);
  assert.equal(seeds.has(floating),false);
  calendar.desk.date="2027-01-04";calendar.initializeCalendarWindow();
  assert.equal(calendar.desk.date,"2027-01-04");
});
