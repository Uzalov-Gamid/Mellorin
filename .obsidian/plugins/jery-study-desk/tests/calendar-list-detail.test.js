const test=require("node:test");
const assert=require("node:assert/strict");
const {viewOptions,boardColumns,viewData,preference}=require("../calendar-navigation");

test("list views honor TickTick defaults and keep each scope's explicit display choices",()=>{
  const directory={listViews:{a:"board",b:"timeline"},folderViews:{work:"board"}};
  const old=preference({selected:"p/a"});
  assert.equal(viewOptions(old,"p/a",directory).mode,"board");
  assert.equal(viewOptions(old,"f/work",directory).mode,"board");
  assert.equal(viewOptions(old,"all",directory).mode,"list");
  const restored=preference({listOptions:{"p/a":{mode:"list",showCompleted:true,hideDetails:true},"p/b":{mode:"unknown"}}});
  assert.deepEqual(viewOptions(restored,"p/a",directory),{mode:"list",showCompleted:true,hideDetails:true});
  assert.deepEqual(viewOptions(restored,"p/b",directory),{mode:"timeline",showCompleted:false,hideDetails:false});
});

test("board preserves the ordered empty columns and combines unassigned tasks with the first column",()=>{
  const records=[{id:"a",title:"A",sortOrder:2},{id:"b",title:"B",columnId:"tasks",sortOrder:1},
    {id:"c",title:"Child",parent:"a",columnId:"goals"}];
  const columns=boardColumns(records,"p",{tasks:"Tasks",goals:"Goals",later:"Later"});
  assert.deepEqual(columns.map(c=>[c.title,c.roots.map(n=>n.record.id)]),[["Tasks",["b","a"]],["Goals",[]],["Later",[]]]);
  assert.equal(columns[0].roots[1].children[0].record.id,"c");
  assert.equal(boardColumns([],"empty")[0].key,"");
});

test("displaying completed records keeps the open sidebar counts and omits deleted tasks",()=>{
  const record={id:"open",title:"Open",pid:"p",status:0};
  const tasks={open:record,closed:{...record,id:"closed",title:"Closed",status:2},removed:{...record,id:"removed",status:2,deleted:true}};
  const week={projects:{p:"Example"},days:[]};
  const go=show=>viewData(tasks,week,{},"2026-12-10","p/p","",[],new Map(),show);
  assert.deepEqual(go(false).results.map(r=>r.id),["open"]);
  assert.deepEqual(go(true).results.map(r=>r.id),["open","closed"]);
  assert.equal(go(true).counts.get("p/p"),1);
});

test("the list inspector uses the existing editor without locking the calendar's transient popup route",()=>{
  const fs=require("node:fs"),vm=require("node:vm");
  const obsidian=Object.fromEntries(["Plugin","ItemView","MarkdownRenderChild","Modal"].map(name=>[name,class {}]));
  const Calendar=vm.runInNewContext(fs.readFileSync(require.resolve("../main.js"),"utf8")+"\nWeekCalendar",
    {module:{},require:name=>name==="obsidian"?obsidian:require(name)});
  const calendar=Object.create(Calendar.prototype);
  const dock={},record={id:"selected",pid:"p"},entry={at:"1820000000"},options={dock,record,entry};
  const popup={close(){assert.fail("Opening a list detail must not close a floating editor");}};
  const inspector={close(){}};
  calendar.taskPopup=popup;
  calendar.plugin={calendarTaskPopover(instance,received,dependencies){
    assert.equal(instance,calendar);assert.equal(received,options);
    assert.equal(typeof dependencies.openEditor,"function");
    return inspector;
  }};
  assert.equal(calendar.openCalendarTask(options),inspector);
  assert.equal(calendar.taskPopup,popup);
  assert.equal(calendar.selectedCalendarTask,undefined);
});
