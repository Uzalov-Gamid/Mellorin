const test = require("node:test");
const assert = require("node:assert/strict");
const {targets,openTarget} = require("../calendar-lesson-resume");
const stop = "Где остановились";
function fixture() {
  const files=[],calls=[];
  const data={sections:{Practice:[]}};
  const folder="Learning/Example";
  const app={
    vault:{getAbstractFileByPath:p=>p===folder?{children:files}:null,cachedRead:async file=>file.text},
    metadataCache:{getFileCache:file=>file.metadata},workspace:{openLinkText:async(...args)=>{calls.push(args);}}
  };
  function add(name,key,text,heading=stop) {
    const file={name,extension:"md",path:folder+"/"+name,text};
    const headings=text.split("\n").flatMap((line,index)=>{
      const parsed=/^(#{1,6}) (.*)$/.exec(line);
      const position={start:{line:index},end:{line:index}};
      return parsed?[{heading:parsed[2],level:parsed[1].length,position}]:[];
    });
    file.metadata={frontmatter:{study_key:key},headings};files.push(file);
    return {path:file.path,heading,date:name.slice(0,10)};
  }
  function item(key,source,extra={}) {
    const row={key,title:key,folder,resumeSource:source,...extra};data.sections.Practice.push(row);return row;
  }
  return {app,data,files,calls,add,item};
}

test("only exact links or matching study keys can offer a specific outstanding heading",async()=>{
  const f=fixture(),heading=stop+" (понедельник)";
  const book=f.add("2027-01-03-exercise.md",null,"## "+heading+"\n\nRead the remaining page.\n## Next\nDone.",heading);
  f.item("exercise",book);f.item("unrelated");
  const result=await targets(f.app,f.data);
  assert.deepEqual(result.map(x=>x.path),[book.path+"#"+heading]);
  f.item("another-key",null,{initial:"Verified"});
  f.add("2027-01-04-result.md","another-key","## "+stop+"\nContinue from line 4.");
  assert.equal((await targets(f.app,f.data)).length,1);
  f.add("2027-01-05-new-note.md",null,"# Independent session");
  assert.deepEqual(await targets(f.app,f.data),[]);
});

test("a later keyed session without remaining work suppresses an older lesson",async()=>{
  const f=fixture();f.item("skill");
  f.add("2027-01-01-one.md","skill","## "+stop+"\nUnfinished exercise 2.");
  f.add("2027-01-02-two.md","skill","## "+stop+"\n<!-- outline -->\n- [x] Finished\n1. ✓ Checked\n## Result\nFinished.");
  assert.deepEqual(await targets(f.app,f.data),[]);
  f.add("2027-01-03-three.md","skill","# Result only");
  assert.deepEqual(await targets(f.app,f.data),[]);
});

test("multiple active lessons retain their own paths and dates; a mismatched key cannot borrow a source",async()=>{
  const f=fixture(),old=f.add("2027-01-01-test.md","code","## "+stop+"\nTry the other value.");
  f.item("code");f.item("grammar",old);
  const recent=f.add("2027-01-05-result.md","grammar","## "+stop+"\nReview the third item.");
  assert.deepEqual((await targets(f.app,f.data)).map(row=>[row.title,row.path]),[["grammar",recent.path+"#"+stop],["code",old.path+"#"+stop]]);
});

test("click revalidates the note and preserves the calendar in a separate window or tab",async()=>{
  const f=fixture();f.item("lesson");
  f.add("2027-01-03-example.md","lesson","## "+stop+"\nFinish the paragraph.");
  const calendar={app:f.app,plugin:{readModel:async()=>f.data}},[current]=await targets(f.app,f.data);
  assert.ok(await openTarget(calendar,current,false));assert.ok(await openTarget(calendar,current,true));
  assert.deepEqual(f.calls,[[current.path,"","window"],[current.path,"","tab"]]);
  f.app.workspace.openLinkText=async(...args)=>{f.calls.push(args);if(args[2]==="window")throw Error("Unavailable");};
  assert.ok(await openTarget(calendar,current,false));assert.deepEqual(f.calls.slice(-2).map(args=>args[2]),["window","tab"]);
  f.files[0].text="## "+stop+"\n—";
  assert.equal(await openTarget(calendar,current,false),false);assert.equal(f.calls.length,4);
});

test("an unknown later or equally dated lesson cannot resurrect an older keyed or published session",async()=>{
  for (const date of ["2027-01-03","2027-01-04"]) {
    const f=fixture(),text="## "+stop+"\nFinish the paragraph.";
    const source=f.add("2027-01-03-plan.md",null,text);
    f.item("exercise",source);f.add("2027-01-01-old.md","exercise",text);
    f.add(date+"-unknown.md",null,"# Independent session");
    assert.deepEqual(await targets(f.app,f.data),[]);
    f.add("2027-01-05-new.md","exercise",text);
    assert.equal((await targets(f.app,f.data))[0].path.includes("2027-01-05-new.md#"),true);
    f.add("2027-01-05-closed.md","exercise","# Result only");
    assert.deepEqual(await targets(f.app,f.data),[]);
  }
});

test("a reassigned SQL note waits for the refreshed map and a closed map entry stays hidden",async()=>{
  const {createHash}=require("node:crypto"),f=fixture(),text="## "+stop+"\n- **ex06** — finish.";
  const source=f.add("2027-01-03-sql.md",null,text);
  source.contentHash=createHash("sha256").update(text).digest("hex");
  const item=f.item("exercise",source,{resumeOpen:true});
  assert.equal((await targets(f.app,f.data)).length,1);
  f.files[0].text=text.replace("ex06","ex07");
  assert.deepEqual(await targets(f.app,f.data),[]);
  item.resumeOpen=false;
  f.add("2027-01-05-log.md","exercise",text);
  assert.deepEqual(await targets(f.app,f.data),[]);
});

test("an older SQL snapshot with no assignment evidence cannot offer its hard-coded link",async()=>{
  const f=fixture(),text="## "+stop+"\n- ex07: try again.";
  const old=f.add("2027-01-03-ex.md",null,text);
  f.item("sqlb1-ex04",old);
  assert.deepEqual(await targets(f.app,f.data),[]);
  f.add("2027-01-05-new.md","sqlb1-ex04","## "+stop+"\nComplete the exercise.");
  assert.equal((await targets(f.app,f.data)).length,1);
});
