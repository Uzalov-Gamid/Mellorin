const test = require("node:test");
const assert = require("node:assert/strict");
const {invalidReadingInput} = require("../reading.js");
const {firstUnchecked, saveResult} = require("../reading-result.js");
const {saveEnglishResult} = require("../english-result.js");
const {practiceApp} = require("../english-practice.js");

test("a placeholder cannot be promoted by an old positive-looking review", async () => {
  const attempt = {
    id:"attempt", date:"2026-01-01", stage:5, material:{questions:["Why?", "How?", "Where?"]},
    answers:["test", "…", "I think she likes the walk."], comprehension:{ready:true},
    analysis:{ready:true, lines:[{}]}, result:{ready:true, checks:Array(10).fill({})}
  };
  assert.deepEqual(firstUnchecked(attempt), {stage:1, kind:"readAnswers", retryFields:[1,2]});
  await assert.rejects(saveResult(null, attempt), /Finish the lesson review/);
  assert.equal(invalidReadingInput("Не помню"), false);
  assert.equal(invalidReadingInput("I have a test tomorrow."), false);
});

test("a refusal for a genuine retelling keeps the draft on that exercise", () => {
  const attempt = {
    material:{questions:["Why?"]}, answers:["He wants to walk."], comprehension:{ready:true},
    retelling:"He walks home after class.", analysis:{ready:false}
  };
  assert.deepEqual(firstUnchecked(attempt), {stage:2, kind:"readRetell", retryFields:[]});
});

test("rehearsal drafts and chats never use the learner's storage", async () => {
  const real = {vault:{},saveLocalStorage(){assert.fail("production write");}};
  const first=practiceApp(real), second=practiceApp(real);
  first.saveLocalStorage("chat",{messages:["sample"]});
  const copy=second.loadLocalStorage("chat");
  copy.messages.push("unsubmitted");
  assert.deepEqual(first.loadLocalStorage("chat").messages,["sample"]);
  second.saveLocalStorage("chat",null);
  assert.equal(first.loadLocalStorage("chat"),null);
  assert.equal(await saveResult(null,{practiceOnly:true}),null);
  for(const kind of ["writing","speaking","grammar","errors"]){
    assert.equal(await saveEnglishResult(null,kind,{practiceOnly:true},{}),null);
  }
});

test("Writing saves vocabulary from chat and both reviews once at lesson completion", async () => {
  const {conversation, lessonVocabulary} = require("../listening-chat.js");
  const storage = practiceApp({vault:{}});
  const session = {
    id:"writing-test", date:"2026-12-05", stage:2, material:{title:"A meeting"},
    inputs:{original:"I visitted her.", rewrite:"I visited her."},
    reviews:[
      {ready:true, words:[{word:"visited",meaning:"навестил"}]},
      {ready:true, revision:"I visited her.", words:[{word:"keep in touch",meaning:"поддерживать связь"}]}
    ]
  };
  const chat = conversation(storage,session,new EventTarget());
  const word = {word:"mixed feelings",meaning:"смешанные чувства"};
  await chat.exchange("message","How do I say this?","chat1",async()=>({words:[word]}),()=>"mixed feelings");
  const turn = chat.exchange("activityStep","second attempt","chat2",
    async()=>({words:[{...word,word:"Mixed feelings"}]}),()=>"Review");
  const vocabulary = await lessonVocabulary(storage, session);
  await turn;
  assert.equal(vocabulary.length,1);
  const base="Learning/English/", dict=base+"vocabulary/mywords-list.md";
  const files=new Map([[dict,""],[base+"writing",""],[base+"progress.md","## Недельный журнал\n| Дата | Письмо |\n|---|---|\n"]]);
  const vault={
    getAbstractFileByPath:p=>files.has(p)?p:null,
    create:async(p,s)=>files.set(p,s),
    process:async(p,fn)=>files.set(p,fn(files.get(p)))
  };
  const finish=()=>saveEnglishResult(vault,"writing",session,{stages:[{},{}]},"Student",vocabulary);
  assert.equal(files.get(dict),"");
  const path=await finish();
  await finish();
  for(const term of ["visited","keep in touch","Mixed feelings"]){
    assert.equal(files.get(dict).split("| "+term+" |").length,2);
    assert.ok(files.get(path).includes(term));
  }
});
