const test=require("node:test");
const assert=require("node:assert/strict");
const {read,update,transition,settled,elapsed,combinedHistory,overview,clock}=require("../calendar-focus");

const M=60000;
const empty=()=>read({loadLocalStorage:()=>null});
function command(state,type,now,other={}){
  return transition(state,{type,...other},now,()=>"session");
}
test("a 60 minute Pomo persists its deadline; pausing, a reload and switching tabs leave its elapsed time intact",()=>{
  let state=empty();
  assert.equal(state.minutes,60);assert.equal(clock(60*M,true),"60:00");
  const task={id:"t",pid:"p",title:"Read notes"};
  state=command(state,"task",1000,{task});
  state=command(state,"start",1000,{mode:"pomo"});
  state=command(state,"pause",1000+15*M,{id:"session"});
  state=command(state,"mode",1000+20*M,{mode:"stopwatch"});
  assert.equal(elapsed(state.active,1000+40*M),15*M);
  assert.equal(command(state,"start",1000+40*M,{mode:"stopwatch"}),state);
  state=JSON.parse(JSON.stringify(state));
  state=command(state,"resume",1000+45*M,{id:"session"});
  const completed=settled(state,1000+120*M);
  assert.equal(completed.active,null);assert.equal(completed.history[0].durationMs,60*M);
  assert.equal(completed.history[0].endedAt,1000+90*M);assert.deepEqual(completed.history[0].task,task);
  assert.deepEqual(completed.history[0].segments,[[1000,1000+15*M],[1000+45*M,1000+90*M]]);
  assert.equal(settled(completed,1000+140*M),completed);
});

test("actions from two calendar windows cannot start, finish, or count one session twice",()=>{
  let raw=null,changed=0;
  const app={loadLocalStorage:()=>structuredClone(raw),saveLocalStorage:(_k,next)=>raw=structuredClone(next),
    workspace:{trigger(){changed++;}}};
  update(app,{type:"mode",mode:"stopwatch"},1000);
  const started=update(app,{type:"start",mode:"stopwatch"},1000);
  const id=started.active.id;
  const staleStart=update(app,{type:"start",mode:"stopwatch"},1010);
  assert.equal(staleStart.active.id,id);
  update(app,{type:"pause",id},5000);
  update(app,{type:"pause",id},6000);
  update(app,{type:"resume",id},10000);
  update(app,{type:"finish",id},15000);
  update(app,{type:"finish",id},15500);
  assert.equal(read(app).history.length,1);assert.equal(read(app).history[0].durationMs,9000);
  assert.equal(changed,5);
  const next=update(app,{type:"start",mode:"stopwatch"},17000);
  assert.equal(update(app,{type:"finish",id},18000).active.id,next.active.id);
  assert.equal(clock(75*M+2000),"1:15:02");
});

test("daily statistics split work at midnight and exclude pauses and unfinished countdowns",()=>{
  const midnight=24*60*M;
  let state=command(empty(),"duration",1,{minutes:10});
  state=command(state,"start",midnight-5*M,{mode:"pomo"});
  state=command(state,"pause",midnight-2*M,{id:"session"});
  state=command(state,"resume",midnight+2*M,{id:"session"});
  state=command(state,"finish",midnight+4*M,{id:"session"});
  assert.deepEqual(overview(state.history,midnight,2*midnight),{todayMs:2*M,totalMs:5*M,todayPomos:0,totalPomos:0});
  state=command(state,"start",midnight+15*M,{mode:"pomo"});
  state=settled(state,midnight+60*M);
  assert.deepEqual(overview(state.history,midnight,2*midnight),{todayMs:12*M,totalMs:15*M,todayPomos:1,totalPomos:1});
  assert.equal(command(empty(),"duration",0,{minutes:0}).minutes,60);
});

test("native history combines with local sessions by ID, preserving TickTick duration and confirmed Pomos",()=>{
  const midnight=24*60*M;
  const native={id:"ticktick:a",mode:"pomo",task:null,startedAt:midnight-10*M,endedAt:midnight+10*M,
    durationMs:10*M-200,targetMs:60*M,pomoCount:1,
    segments:[[midnight-10*M,midnight-5*M],[midnight+5*M,midnight+10*M]]};
  const local={id:"a",mode:"stopwatch",task:null,startedAt:midnight+12*M,endedAt:midnight+17*M,
    durationMs:5*M,targetMs:null,segments:[[midnight+12*M,midnight+17*M]]};
  const history=combinedHistory([local],[native,{...native}]);
  assert.deepEqual(history.map(x=>x.id),["a","ticktick:a"]);
  assert.deepEqual(overview(history,midnight,2*midnight),{todayMs:10*M-100,totalMs:15*M-200,todayPomos:1,totalPomos:1});
  assert.deepEqual(overview([{...native,pomoCount:0,targetMs:M}],0,midnight),{
    todayMs:5*M-100,totalMs:10*M-200,todayPomos:0,totalPomos:0});
});

test("the imported overview counts complete minutes per record and still shows sub-minute sessions",()=>{
  const native=elapsed=>({id:"ticktick:"+elapsed,mode:"stopwatch",startedAt:elapsed*M,endedAt:elapsed*M+119000,
    durationMs:119000,overviewDurationMs:M,pomoCount:0,segments:[[elapsed*M,elapsed*M+119000]]});
  const short={...native(8),durationMs:21000,overviewDurationMs:0};
  const records=combinedHistory([],[native(2),native(5),short]);
  assert.equal(records.length,3);assert.equal(records[0].durationMs,21000);
  assert.deepEqual(overview(records,0,24*60*M),{todayMs:2*M,totalMs:2*M,todayPomos:0,totalPomos:0});
});
