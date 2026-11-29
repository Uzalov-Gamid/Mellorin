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
