// Run against the real calendar renderer and stylesheet in Obsidian or Chromium.
// For an open Obsidian calendar, pass document, Object.getPrototypeOf(view), plugin.calendarBlocks,
// and hours [36, 56, 144]. The fixture creates its own tasks, handlers and temporary grid.
module.exports = function calendarDensitySmoke({document: doc, prototype, blocks, hours}) {
  const date = '2031-02-02';
  const minute = value => new Date(`${date}T00:00:00+03:00`).getTime() + value * 60000;
  const entries = [['project', 1080, 1170], ['study', 1080, 1110], ['review', 1110, 1125]].map(([id, start, end]) =>
    ({id, start, end, at: String(minute(start) / 1000), occurrenceMinutes: end - start}));
  const names = {project:'Mellorin project work', study:'College assignment in C', review:'Review the assignment'};
  const tasks = Object.fromEntries(entries.map(({id,start,end}) => [id, {id, title:names[id], status:0, pid:'fixture',
    start:new Date(minute(start)).toISOString(), end:new Date(minute(end)).toISOString(), project:'Fixture'}]));
  const column = {date, entries, gaps:[], zones:[
    {label:'Campus', start:1050, end:1200, members:[], pid:'fixture', blockId:'campus'},
    {label:'College', start:1080, end:1170, members:entries.map(e=>[e.id,e.at]), pid:'fixture', blockId:'college'},
    {label:'Seminar', start:1170, end:1200, members:[], pid:'fixture', blockId:'seminar'}
  ]};
  const independent=[['long',540,660],['left',540,600],['right',540,585],['wide',600,645],['solo',720,765]];
  for(const [id,start,end] of independent){
    column.entries.push({id,start,end,at:String(minute(start)/1000),occurrenceMinutes:end-start});
    tasks[id]={id,title:id,status:0,pid:'fixture',start:new Date(minute(start)).toISOString(),end:new Date(minute(end)).toISOString()};
  }
  const pairs=[['C lab',780,30],['Mellorin planning',900,15]];
  for(const [label,start,duration] of pairs){
    const members=[];
    for(const n of [0,1]){
      const id=label+' '+n, from=start+duration*n, to=from+duration, at=String(minute(from)/1000);
      members.push([id,at]);column.entries.push({id,start:from,end:to,at,occurrenceMinutes:duration});
      tasks[id]={id,title:id,status:0,pid:'fixture',start:new Date(minute(from)).toISOString(),end:new Date(minute(to)).toISOString()};
    }
    column.zones.push({label,blockId:label,pid:'fixture',members,start,end:start+2*duration});
  }
  const calendar = Object.assign(Object.create(prototype), {tasks, minGap:0, week:{colors:{fixture:'#5289af'}},
    plugin:{calendarBlocks:blocks}, moveItems:new WeakMap(), selectableEntries:new WeakMap()});
  let opened;
  calendar.openCalendarTask = ({record}) => {opened=record.id;};
  const panel = doc.body.createDiv({cls:'wc-calendar'});
  panel.style.cssText='position:fixed;left:0;top:0;z-index:2147483647;opacity:0;';
  const grid=panel.createDiv({cls:'wc-scroll'}).createDiv({cls:'wc-grid'});
  const body=grid.createDiv({cls:'wc-body'});
  const rect = element => element.getBoundingClientRect();
  // The host window itself may be narrower than the emulated panel. Bring each
  // requested point on-screen without resizing the user's window or its real calendar.
  const hitAt = (x,y) => {
    const shift=x>=doc.documentElement.clientWidth ? x-doc.documentElement.clientWidth/2 : 0;
    panel.style.left=-shift+'px';
    try {return doc.elementFromPoint(x-shift,y);}
    finally {panel.style.left='0px';}
  };
  const results=[];
  try {
    for (const [view,days] of [['Day',1],['Multi-Day 5',5],['Week',7],['Multi-Day 7',7]]) {
      for (const width of [440,1240]) for (const hour of hours) {
        panel.style.width=width+'px';panel.style.setProperty('--wc-visible-days',days);
        body.replaceChildren();body.style.setProperty('--wc-hour',hour+'px');body.style.setProperty('--wc-step',hour/4+'px');
        body.createDiv({cls:'wc-axis'});
        const lane=body.createDiv({cls:'wc-day'});lane.dataset.date=date;
        for (let i=1;i<days;i++) body.createDiv({cls:'wc-day'});
        calendar.drawTimed(lane,column);
        const viewport=grid.parentElement;
        viewport.scrollTop=17.8*hour;
        const laneBox=rect(lane), trace={view,width,hour,dayWidth:Math.round(laneBox.width),cards:[]};
        const check=(v,why)=>{if(!v)throw Error(`${why} (${view}, ${width}px window, ${hour}px/hour): ${JSON.stringify(trace)}`);};
        for (const button of lane.querySelectorAll('.wc-host .wc-event')) {
          const {id,start,end}=button.calendarEntry, box=rect(button), title=button.querySelector('.wc-title');
          const titleBox=rect(title), time=button.querySelector('small'), timeBox=rect(time);
          const expectedStart=laneBox.top+start/60*hour, expectedEnd=laneBox.top+end/60*hour;
          const row={id,width:Math.round(box.width),height:Math.round(box.height),titleWidth:Math.round(titleBox.width),
            titleHeight:Math.round(titleBox.height),time:!!timeBox.height};trace.cards.push(row);
          check(box.top>=expectedStart-0.35 && box.bottom<=expectedEnd+0.35,`${id} extends past its time`);
          if(id==='review' && hour===36) check(Math.abs(box.height-9)<.35 && titleBox.height>=8.5,'Unreadable quarter-hour label');
          check(titleBox.top>=box.top-.35 && titleBox.bottom<=box.bottom+.35 && titleBox.right<=box.right+.35,`${id} title exceeds its button`);
          check(!timeBox.height || timeBox.bottom<=box.bottom+.35,`${id} time is clipped vertically`);
          check(titleBox.width>=Math.min(32,laneBox.width/4),`${id} title is too narrow to read`);
          check(button.title.includes(names[id]) && button.title.includes(id==='review'?'18:30':'18:00'),`${id} tooltip is incomplete`);
          // Hit the visible title rather than programmatically clicking through an overlapping caption.
          const hitPoint=hitAt(titleBox.left+Math.min(titleBox.width/2,24), (titleBox.top+titleBox.bottom)/2);
          check(hitPoint?.closest('.wc-event')===button,`${id} label is covered`);
          opened=null;hitPoint.click();check(opened===id,`${id} did not open its own card`);
        }
        check(trace.cards.length===3,'Missing nested task');
        const lanes=Object.fromEntries([...lane.querySelectorAll(':scope > .wc-task-lane')].map(button=>[button.calendarEntry.id,button]));
        check(Object.keys(lanes).length===5,'Missing independent task');
        const solo=rect(lanes.solo), left=rect(lanes.left), right=rect(lanes.right), wide=rect(lanes.wide);
        const inside=laneBox.left+lane.clientLeft;
        const close=(actual,expected)=>Math.abs(actual-expected)<.35;
        check(close(solo.left-inside,2) && close(laneBox.right-parseFloat(doc.defaultView.getComputedStyle(lane).borderRightWidth)-solo.right,10),'Incorrect outer task margins');
        check(close(right.left-left.right,2) && close(left.left-rect(lanes.long).right,2),'Incorrect gap between simultaneous tasks');
        check(close(wide.left,left.left) && close(wide.right,right.right),'The later task did not fill both free lanes');
        for(const [id,button] of Object.entries(lanes)){
          viewport.scrollTop=(button.calendarEntry.start/60-.25)*hour;
          const box=rect(button), hit=hitAt(box.left+box.width/2,box.top+box.height/2);
          check(hit?.closest('.wc-event')===button,`${id} is covered by a neighbouring lane`);
          opened=null;hit.click();check(opened===id,`${id} did not open its own card`);
        }
        for(const [label,start,duration] of pairs){
          viewport.scrollTop=(start/60-.25)*hour;
          const owner=[...lane.querySelectorAll('.wc-zone')].find(z=>z.querySelector(':scope > .wc-zone-name strong')?.textContent===label);
          const caption=owner.querySelector(':scope > .wc-zone-name'), buttons=[...owner.querySelectorAll('.wc-event')];
          const heights=buttons.map(b=>rect(b).height);
          check(Math.abs(heights[0]-heights[1])<=1 && Math.abs(heights[0]-duration/60*hour)<=2.35,
            `${label}: equal durations appear as ${heights.join(' and ')} pixels`);
          opened=null;calendar.openBlock=(_date,id)=>{opened=id;};
          const strong=rect(caption.querySelector('strong')), hit=hitAt(strong.left+strong.width/2,strong.top+strong.height/2);
          check(hit?.closest('.wc-zone-name')===caption && calendar.moveItems.has(owner),`${label}: header cannot be dragged`);
          hit.click();check(opened===label,`${label}: header cannot be opened`);
        }
        results.push(trace);
      }
    }
    return results;
  } finally {panel.remove();}
};
