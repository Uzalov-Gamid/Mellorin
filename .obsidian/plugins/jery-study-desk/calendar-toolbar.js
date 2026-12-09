const {randomUUID}=require("node:crypto");

function render(calendar,root,{btn,setIcon,day,shiftDate,Notice,Platform}){
  const toolbar=calendar.toolbar=root.createDiv({cls:"wc-toolbar"});
  const period=toolbar.createDiv({cls:"wc-period"});
  const heading=period.createEl("h2",{cls:"wc-period-heading",attr:{id:"wc-period-"+randomUUID()}});
  const date=calendar.toolbarDate=heading.createEl("input",{attr:{type:"date",tabindex:"-1","aria-label":"Start date"}});
  const first=()=>calendar.week.days[0].date;
  const choose=calendar.plugin.calendarField(date,"Start date");
  choose.empty();
  calendar.rangeHeading=choose.createSpan();
  setIcon(choose.createSpan({attr:{"aria-hidden":"true"}}),"chevron-down");
  date.onchange=()=>{
    if(date.validity.valid && /^\d{4}-\d{2}-\d{2}$/.test(date.value))calendar.showDate(date.value);
    else date.value=first();
  };
  calendar.forecastLabel=period.createEl("small",{text:"Forecast from tasks and recurrence rules"});
  calendar.syncButton=btn(period,"",()=>calendar.queueDetails(),"wc-queue-status");
  calendar.syncGlyph=calendar.syncButton.createSpan();calendar.syncCount=calendar.syncButton.createSpan();
  calendar.syncState=null;calendar.paintSync();calendar.syncToolbar();

  const nav=toolbar.createDiv({cls:"wc-nav"});
  function icon(parent,label,iconName,action){
    const button=btn(parent,"",action,"wc-icon");
    button.setAttr("aria-label",label);button.title=label;setIcon(button,iconName);
    return button;
  }
  const paging=nav.createDiv({cls:"wc-nav-group",attr:{role:"group","aria-label":"Navigate dates"}});
  icon(paging,"Previous days","chevron-left",()=>calendar.showDate(shiftDate(first(),-calendar.visibleDays)));
  btn(paging,"Today",()=>calendar.showDate(day(Date.now())));
  icon(paging,"Next days","chevron-right",()=>calendar.showDate(shiftDate(first(),calendar.visibleDays)));

  calendar.plugin.calendarRange.controls(nav,{range:calendar.range,changeRange:range=>{
    calendar.range=range;
    calendar.app.saveLocalStorage(calendar.plugin.calendarRange.STORE,range);
    const start=calendar.plugin.calendarRange.startDate(range,calendar.localModel?.week?.days[0]?.date||first(),day(Date.now()),calendar.chosenStart);
    if(start!==first()){calendar.showDate(start,true,false);return;}
    calendar.marquee?.clear();
    if(calendar.week.days.length<calendar.rangeDayCount()){
      calendar.previewRange(first(),calendar.rawWeek,calendar.rawTasks);
      calendar.loadRange(first());
    }else calendar.fitColumns();
    calendar.desk.highlight();
  }});

  const add=icon(nav,"New task or note","plus",()=>calendar.openCalendarTask({anchor:add,
    date:calendar.desk.date||first(),undated:true,resumeDraft:true,pid:calendar.creationList()}));

  const more=calendar.optionsButton=nav.createEl("button",{cls:"wc-icon",attr:{type:"button","aria-label":"Calendar options",title:"Calendar options","aria-haspopup":"dialog"}});
  setIcon(more,"ellipsis");
  const menu=nav.createDiv({cls:"wc-view-options",attr:{popover:"auto",role:"dialog","aria-label":"Calendar options"}});
  more.popoverTargetElement=menu;
  more.toggleAttribute("data-active",!!(calendar.minGap||calendar.editMode||calendar.arrangeOpen));
  menu.addEventListener("toggle",e=>more.setAttr("aria-expanded",String(e.newState==="open")));
  function action(label,fn){
    return btn(menu,label,()=>{menu.hidePopover();return fn();},"wc-menu-action");
  }
  calendar.arrangeButton=action("Arrange tasks",()=>{calendar.toggleArrange();more.toggleAttribute("data-active",!!(calendar.minGap||calendar.editMode||calendar.arrangeOpen));});
  calendar.arrangeButton.setAttr("aria-pressed",String(!!calendar.arrangeOpen));
  action("Add block",()=>calendar.openBlock(calendar.week.days.slice(0,calendar.visibleDays).some(d=>d.date===calendar.desk.date)?calendar.desk.date:first()));
  const edit=action("Edit mode",()=>{calendar.editMode=!calendar.editMode;calendar.render();});
  edit.setAttr("aria-pressed",String(!!calendar.editMode));

  calendar.countdownToggle=action("Show countdowns in calendar",()=>calendar.countdownGrid.toggle());
  calendar.countdownToggle.addClass("wc-countdown-toggle");
  calendar.countdownToggle.setAttr("aria-pressed",String(calendar.countdownGrid.enabled));
  calendar.plugin.calendarLessonMenu(calendar,menu,{Notice,Platform});
  const view=menu.createDiv({cls:"wc-menu-view"});
  const gap=view.createEl("label",{text:"Free time"});
  const filter=gap.createEl("select",{attr:{"aria-label":"Show free time"}});
  for(const n of [0,15,45,90])filter.createEl("option",{text:n?n+" min or more":"Off",attr:{value:String(n)}});
  filter.value=String(calendar.minGap);filter.onchange=()=>{calendar.minGap=Number(filter.value);menu.hidePopover();calendar.render();};
  const zoom=view.createDiv({cls:"wc-menu-zoom"});
  zoom.createSpan({text:"Zoom"});
  icon(zoom,"Zoom out","minus",()=>calendar.zoom(calendar.hour*.8));
  calendar.zoomLabel=zoom.createEl("small",{cls:"wc-zoom-label"});
  icon(zoom,"Zoom in","plus",()=>calendar.zoom(calendar.hour*1.25));
  calendar.expandButton=action("Fill window",()=>calendar.setExpanded(!calendar.expanded));calendar.updateExpandButton();
  if(root.ownerDocument===calendar.app.workspace.containerEl.ownerDocument)action("Open calendar in new window",()=>calendar.plugin.openCalendarWindow(calendar));
  function mountRail(workspace){
    const rail=workspace.createEl("nav",{cls:"wc-rail",attr:{"aria-label":"Calendar workspace"}});
    function tool(label,glyph,action){
      const button=rail.createEl("button",{cls:"wc-rail-tool",attr:{type:"button","aria-label":label,title:label}});
      setIcon(button,glyph);button.onclick=action;return button;
    }
    calendar.gridButton=tool("Calendar grid","calendar-days",()=>{
      calendar.toggleListNavigation(false);
      workspace.querySelector(".wc-scroll")?.focus({preventScroll:true});
    });
    calendar.gridButton.addEventListener("dragenter",()=>{
      if(calendar.navigationState.open && workspace.classList.contains("wc-sidebar-dragging"))calendar.toggleListNavigation(false);
    });
    calendar.navigationButton=tool("Task lists","list-todo",()=>{
      calendar.toggleListNavigation(true);
      calendar.listNavigation.focusTree();
    });
    calendar.searchButton=tool("Search all tasks","search",()=>calendar.searchOverlay?.toggle());
    calendar.searchButton.setAttr("aria-haspopup","dialog");
    calendar.countdownButton=tool("Countdown","calendar-heart",()=>calendar.openWorkspacePage("countdown"));
    calendar.focusButton=tool("Focus","timer",()=>calendar.openWorkspacePage("focus"));
    calendar.fillRailButton=tool("Fill window","maximize",()=>calendar.setExpanded(!calendar.expanded,false));
    calendar.fillRailButton.addClass("wc-rail-fill");
    calendar.updateExpandButton();
  }
  return {heading,nav,mountRail};
}

module.exports={render};
