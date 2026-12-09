const test = require("node:test");
const assert = require("node:assert/strict");
const {buildDeck, commit} = require("../vocabulary.js")({});

const dictionary = "Learning/English/vocabulary/mywords-list.md";
const journal = "Learning/English/progress.md";

function fixture(source="reader", status="learning") {
  const files = {
    [dictionary]: `| read | читать | ${source} | 01.01.2026 | ${status} |\n`,
    [journal]: "# Study log\n"
  };
  return {
    files,
    getAbstractFileByPath(path) { return path in files ? path : null; },
    getMarkdownFiles() { return []; },
    cachedRead(path) { return files[path]; },
    getName() { return "Vault"; },
    process(path, transform) { files[path] = transform(files[path]); }
  };
}

function attempt(id, mode, deck, answers, finished="2026-02-01") {
  return {id, mode, deck, answers, finished};
}
const answer = (stage, ok=true, hinted=false) => ({key:"read", stage, ok, value:ok?"read":"red", hinted});
const deckFor = vault => buildDeck(vault,"2026-02-01","flashcards");

test("a failed journal write and retry award points exactly once across modes", async () => {
  const vault=fixture();
  const deck=await deckFor(vault);
  const first=attempt("one","test",deck,[answer(3)]);
  let fail=true;
  const process=vault.process.bind(vault);
  vault.process=(path, transform)=>{
    if(path===journal&&fail){fail=false;throw Error("write failed");}
    return process(path,transform);
  };
  await assert.rejects(commit(vault,first),/write failed/);
  await commit(vault,first);
  assert.equal((await deckFor(vault))[0].progress,5);
  await commit(vault,attempt("two","spelling",deck,[answer(4)]));
  await commit(vault,first);
  const current=await deckFor(vault);
  assert.equal(current[0].progress,10);
  await commit(vault,attempt("three","spelling",current,[answer(4,false)]));
  await commit(vault,attempt("four","test",current,[answer(1,true,true)]));
  assert.equal((await deckFor(vault))[0].progress,10);
  assert.equal((await deckFor(vault))[0].status,"focus");
  assert.equal((vault.files[journal].match(/vocabulary-session one/g)||[]).length,1);
});

test("existing review days still qualify a successful legacy lesson for mastery", async () => {
  const source=["01.01.2026","02.01.2026","05.01.2026","12.01.2026"].map(date=>"урок слов "+date+" ✓").join("; ");
  const vault=fixture(source);
  const deck=await deckFor(vault);
  assert.equal(deck[0].progress,20);
  await commit(vault,attempt("legacy",undefined,deck,[1,2,3,4].map(s=>answer(s))));
  const [mastered]=await deckFor(vault);
  assert.equal(mastered.progress,100);
  assert.equal(mastered.status,"known");
  assert.equal((await buildDeck(vault,"2026-02-02","test")).length,0);
  assert.equal((await buildDeck(vault,"2026-03-03","test"))[0].retention,true);
  await commit(vault,attempt("retention","spelling",[mastered],[answer(4,false)],"2026-03-03"));
  const [review]=await deckFor(vault);
  assert.equal(review.status,"focus");
  assert.ok(review.progress<100);
});

test("flashcards, practice and incomplete assessed results leave mastery untouched", async () => {
  const vault=fixture("source","known");
  const deck=await deckFor(vault);
  assert.equal(deck[0].progress,100);
  const raw=vault.files[dictionary];
  await commit(vault,{...attempt("cards","flashcards",deck,[]),matched:[0],seenCards:["write"]});
  assert.equal(vault.files[dictionary],raw);
  assert.match(vault.files[journal],/Flashcards · 2 слов/);
  await commit(vault,{practiceOnly:true});
  await assert.rejects(commit(vault,attempt("missing","spelling",deck,[])),/Missing exercise/);
  assert.equal(vault.files[dictionary],raw);
});

test("continuing a round saves progress once and leaves the linked task for the new round", async () => {
  const vault = fixture();
  const day = () => "2026-02-01";
  const task = {id:"task-a", pid:"list-a", title:"Vocabulary practice", start:1};
  const key = "jery-vocabulary-session-v1";
  const initial = {
    ...attempt("round-a", "test", await deckFor(vault), [answer(3)]),
    stage:5, step:1, task, promptLanguage:"en"
  };
  const storage = new Map([[key, initial]]);
  const app = {
    vault,
    loadLocalStorage: name => structuredClone(storage.get(name)),
    saveLocalStorage: (name, value) => storage.set(name, structuredClone(value))
  };
  const buttons = new Map();
  class Element extends EventTarget {
    dataset = {};
    style = {setProperty() {}};
    addClass() {}
    toggleClass() {}
    setAttr() {}
    focus() {}
    querySelector() { return null; }
    empty() { buttons.clear(); }
    createEl() { return new Element(); }
    createDiv() { return this.createEl(); }
    createSpan() { return this.createEl(); }
  }
  const btn = (parent, label, action) => {
    const button = parent.createEl("button");
    buttons.set(label, action);
    return button;
  };
  const root = new Element();
  root.ownerDocument = {defaultView:{AbortController, CustomEvent}};
  root.jdPendingEnglishLocation = {lesson:true};
  const closed = [];
  require("../vocabulary.js")({day, btn}).mount(root, app, {
    finish: (...args) => closed.push(args)
  });

  const again = buttons.get("Продолжить обучение");
  const finish = buttons.get("Finish lesson and task");
  assert.equal(typeof again, "function");
  await Promise.all([again(), again(), finish()]);
  await again();
  await finish();

  const next = storage.get(key);
  assert.notEqual(next.id, initial.id);
  assert.deepEqual(next.task, task);
  assert.equal(next.stage, 1);
  assert.deepEqual(next.answers, []);
  assert.equal(next.deck[0].progress, 5);
  assert.equal((vault.files[journal].match(/vocabulary-session round-a/g) || []).length, 1);
  assert.deepEqual(closed, []);
});

test("three independent answers rotate words for two assessed rounds and spread their return over later tens",async()=>{
  const vault=fixture(),date="2026-02-01";
  vault.files[dictionary]=Array.from({length:35},(_,i)=>
    "| word "+i+" | meaning "+i+" | lesson | 01.01.2026 | learning |").join("\n");
  let active=[];
  const next=()=>buildDeck(vault,date,"test",[],active);
  const keys=deck=>deck.map(card=>card.key);
  const finish=async(id,deck,mode="test",miss,help)=>{
    active=keys(deck);
    const session=attempt(id,mode,deck,deck.map(card=>({key:card.key,stage:mode==="test"?3:4,
      ok:card.key!==miss,hinted:card.key===help,value:card.word})),date);
    await commit(vault,session);
    return session;
  };
  const initial=await next(),first=keys(initial),miss=first[0],help=first[1];
  await finish("1",initial);
  await finish("2",await next(),"spelling");
  const third=await next();
  assert.deepEqual(keys(third),first);
  const session=await finish("3",third,"test",miss,help);
  const after=vault.files[dictionary];
  await commit(vault,session);
  await commit(vault,{...session,id:"dry",practiceOnly:true});
  await commit(vault,{...session,id:"cards",mode:"flashcards",answers:[],matched:third.map((_,i)=>i)});
  assert.equal(vault.files[dictionary],after);
  const fourth=await next();
  assert.equal(fourth.length,10);
  assert.deepEqual(keys(fourth).filter(key=>first.includes(key)),[miss,help]);
  await finish("4",fourth);
  const fifth=await next();
  assert.deepEqual(keys(fifth),keys(fourth));
  await finish("5",fifth);
  const sixth=await next();
  const returns=sixth.filter(card=>card.returning);
  assert.equal(returns.length,2);
  assert.ok(returns.every(card=>first.slice(2).includes(card.key)));
  assert.equal(new Set(keys(sixth)).size,10);
  await finish("6",sixth,"spelling",returns[0].key);
  const seventh=await next();
  assert.ok(seventh.some(card=>card.key===returns[0].key&&!card.returning));
  assert.ok(seventh.filter(card=>card.returning).every(card=>!keys(returns).includes(card.key)));
});

test("rotation keeps a small dictionary usable and legacy rounds do not advance its counter",async()=>{
  const vault=fixture();
  const legacy=attempt("old",undefined,await deckFor(vault),[1,2,3,4].map(stage=>answer(stage)));
  await commit(vault,legacy);
  assert.doesNotMatch(vault.files[dictionary],/vocabulary-round/);
  for(let i=1;i<=5;i++){
    const deck=await buildDeck(vault,"2026-02-01","test",[],["read"]);
    assert.equal(deck.length,1);
    await commit(vault,attempt("test-"+i,"test",deck,[answer(3)]));
  }
  assert.match(vault.files[dictionary],/<!-- vocabulary-round 5 -->/);
  assert.equal((vault.files[dictionary].match(/<!-- rotation /g)||[]).length,1);
});
