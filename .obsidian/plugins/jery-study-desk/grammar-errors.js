// Lesson materials and activities for grammar and the Sunday error review.
const BOOK="Learning/English/grammar/new-round-up-2.pdf";
const REGISTER="Learning/English/errors.md";
const grammarMaterials=[
  {
    id:"round-up-2-unit-5",title:"Present Continuous",description:"What is happening right now? Describe a scene, then ask about it.",unit:5,page:38,
    notePath:"Learning/English/grammar/topic-05-present-continuous.md",
    recap:["There is one window. Answer: Are there two windows?","There ___ any flour. Complete the sentence."],
    theory:[
      {heading:"An action happening now",explanation:"Use am, is or are with the -ing form when you describe an action in progress. The subject chooses the form of be. Keep both parts of the verb.",examples:["I am reading a message.","The students are waiting outside."],question:"Your friend is at the keyboard right now. Say what your friend is doing."},
      {heading:"Negative sentences and questions",explanation:"Place not after am, is or are for a negative. For a question, move am, is or are in front of the subject. Keep the -ing form where it is.",examples:["Nina is not writing.","Is Nina reading? Yes, she is."],question:"Your friends are studying. Ask if they are playing a game, then give a short negative answer."}
    ],
    practice:["A lesson is in progress. Use listen to say what you are doing.","Correct this sentence: My sister drawing now.","Ask what the two students are doing. Use a full question."],
    homework:[{page:38,numbers:"1",task:"Образуй формы на -ing."},{page:39,numbers:"2–4",task:"Выбери форму be, сделай отрицания и опиши действия на картинках."},{page:40,numbers:"5–6",task:"Восстанови порядок слов и опиши различия между картинками."}]
  },
  {
    id:"round-up-2-unit-4",title:"There is / There are · Some / Any",description:"Describe what is in a room or in a shopping bag, and give a short answer.",unit:4,page:31,
    notePath:"Learning/English/grammar/topic-04-there-is-are-some-any.md",
    recap:["Write the plural of potato.","You mean food in general. Which one works: a flour or some flour? Explain briefly."],
    theory:[
      {heading:"One, many and uncountable things",explanation:"There is introduces one thing or an uncountable amount. There are introduces more than one countable thing. Look at the noun before choosing the verb.",examples:["There is some rice in the bowl.","There are two keys on the table."],question:"Say what is on your desk. Use one sentence with there is and one with there are."},
      {heading:"Questions, negatives and short answers",explanation:"Some often goes in positive statements. Any often goes in questions and negatives. Match a short answer to the verb in the question.",examples:["Is there any coffee? No, there isn't.","Are there any cups? Yes, there are."],question:"There are two books here. Answer: Is there one book? Then ask if there are any pens."}
    ],
    practice:["Say that there is milk in the fridge. Use some.","Say that there are no potatoes. Use any.","Ask about bread on the table and give a short negative answer."],
    homework:[{page:34,numbers:"6–8",task:"Для повторения: опиши продукты, выбери some/any и задай вопросы к картинке."},{page:36,numbers:"2",task:"Опиши комнату из Progress Check 2 вопросами и короткими ответами."}]
  },
  {
    id:"round-up-2-unit-3",title:"Possessives",description:"Show who owns something and choose between her book and hers.",unit:3,page:26,
    notePath:"Learning/English/grammar/topic-03-possessives.md",
    recap:["Replace Anna with a subject pronoun in Anna works here.","Two friends have a bike. Is it his bike or their bike?"],
    theory:[
      {heading:"My phone or mine",explanation:"Use my, your, his, her, its, our or their before a noun. Use mine, yours, his, hers, ours or theirs when the noun is already clear.",examples:["This is her ticket.","That seat is ours."],question:"The keys belong to you. Write one sentence with my and another with mine."},
      {heading:"A name, a group and a question",explanation:"Add 's to a single person's name to show an owner. With a regular plural ending in s, place the apostrophe after that s. Use whose to ask about the owner.",examples:["It is Amir's bag.","These are the students' books.","Whose notebook is this?"],question:"The jacket belongs to Mila. Ask who owns it, then answer using Mila's name."}
    ],
    practice:["Anna checks ___ messages. Use the correct possessive word.","Two brothers share a room. Say whose room it is using an apostrophe.","Choose whose or who's: ___ sitting at the desk? Explain the form."],
    homework:[{page:28,numbers:"4–5",task:"Опиши владельцев предметов и ответь на вопросы по картинкам."},{page:29,numbers:"6–7",task:"Составь сочетания с of и выбери Who’s / Whose."},{page:30,numbers:"8",task:"Выбери формы и найди отличия между текстом и рисунком."}]
  }
];
const fields=(labels,key,rows=2)=>labels.map((label,i)=>({key:key+(i+1),label,rows,lang:"en"}));
function renderRule(body,rule){
  const part=body.createEl("section",{cls:"ge-rule"});
  part.createEl("h4",{text:rule.heading});
  part.createEl("p",{text:rule.explanation});
  const examples=part.createEl("ul");
  for(const example of rule.examples)examples.createEl("li",{text:example});
}
function theoryStage(index){
  return {
    label:index===0?"Rule":"Application",instruction:"Read the explanation, then try it in your own sentence.",mastery:true,
    render:(body,s)=>renderRule(body,s.material.theory[index]),fields:s=>[{key:"rule"+(index+1),label:s.material.theory[index].question,rows:2,lang:"en"}],
    prompt:"Teach this one part in your own words, check the student's example sentence by sentence, and require correction of the target rule before moving on. Accept a different grammatical example that answers the prompt. Do not assign or mark book homework here."
  };
}
const grammar={
  title:"Grammar",materials:grammarMaterials,
  stages:[
    {label:"Review",instruction:"Start with two short questions from the previous rule.",mastery:true,fields:s=>fields(s.material.recap,"recap"),
      prompt:"Check the previous rule first. If a target form is wrong, explain it briefly and name exactly the fields to try again. When ready, introduce only the first part of today's rule using material.theory[0] and fresh short examples."},
    theoryStage(0),theoryStage(1),
    {label:"Practice",instruction:"Use today's rule in these three situations.",mastery:true,fields:s=>fields(s.material.practice,"practice"),
      prompt:"Check every response against the selected unit; accept equivalent English. Ask for a targeted retry if the current rule is still wrong. Review each error and return a short explanation plus the exact book pages/exercise numbers from material.homework as assigned homework, not completed work."}
  ],
  renderResult(body,s,app){
    const panel=body.createEl("section",{cls:"ge-homework"});
    panel.createEl("h4",{text:"Homework · New Round-Up 2"});
    for(const item of s.material.homework){
      const row=panel.createEl("p");
      const link=row.createEl("a",{cls:"internal-link",text:"Page "+item.page+" · № "+item.numbers,attr:{href:BOOK+"#page="+item.page}});
      link.onclick=e=>{e.preventDefault();app.workspace.openLinkText(BOOK+"#page="+item.page,"",true);};
      row.createSpan({text:" · "+item.task});
    }
  }
};

function clean(cell){return cell.replace(/\*\*|`/g,"").replace(/\\\|/g,"|").trim();}
function errorRecords(raw){
  let section="",type="",date="";
  const rows=[];
  for(const line of raw.split(/\r?\n/)){
    if(line.startsWith("## ")){section=clean(line.slice(3));type="";date="";continue;}
    if(/^---+$/.test(line)){section="From lessons";type="written";date="";continue;}
    const header=line.match(/^(\d{2})\.(\d{2})\.(\d{4})\s*·\s*\[\[/);
    if(header){date=header[3]+header[2]+header[1];continue;}
    if(date&&line.startsWith("- ")){
      const quote=line.match(/«([^»]+)»/);
      if(quote){
        const why=clean(line.slice(2).replace(quote[0],"").replace(/^[ ·]+|[ ·]+$/g,""));
        rows.push({section,type:"written",example:quote[1],citation:quote[1],why,right:"",latest:date,repeated:true,ordinal:rows.length});
      }
      continue;
    }
    if(!line.startsWith("|"))continue;
    const cells=line.trim().slice(1).replace(/\|$/,"").split(/(?<!\\)\|/).map(clean);
    if(cells.length!==3||cells.some(c=>!c)||/^[-: ]+$/.test(cells[0]))continue;
    if(cells[0]==="Ошибка"){type="written";continue;}
    if(cells[0]==="Слово"&&cells[1]==="Неправильно"){type="sound";continue;}
    if(!type)continue;
    const [example,why,right]=cells;
    const dates=[...example.matchAll(/(\d{2})\.(\d{2})\.(\d{4})/g)].map(m=>m[3]+m[2]+m[1]);
    const citation=example.match(/^["“«]([^"”»]+)["”»]/)?.[1]||example.split(" (")[0];
    rows.push({section,type,example,why,right,citation,latest:dates.sort().at(-1)||"",repeated:/повтор|[2-9] раза|[2-9]-й раз/i.test(example),ordinal:rows.length});
  }
  return rows;
}
function buildSets(records){
  const recent=[...records].sort((a,b)=>b.latest.localeCompare(a.latest)||b.ordinal-a.ordinal);
  const written=recent.filter(r=>r.type==="written");
  const preposition=written.find(r=>/at weekdays/i.test(r.example))||written.find(r=>/addicted on|go(?:es)? at home|during on/i.test(r.example));
  const possessive=written.find(r=>/he['’]s name|your messages|they['’]re names/i.test(r.example));
  const unique=items=>[...new Set(items.filter(Boolean))];
  return [
    {id:"weekly-mix",title:"Weekly Review",description:"Prepositions, possessives and recent mistakes from your answers.",records:unique([preposition,possessive,...written.filter(r=>r.repeated),...written]).slice(0,3)},
    {id:"recent-errors",title:"Recent corrections",description:"Correct examples from recent lessons and apply the rule in a new situation.",records:written.slice(0,3)},
    {id:"collocations",title:"Words that go together",description:"Prepositions and common phrases from your error log.",records:written.filter(r=>/словосочет/i.test(r.section)).slice(0,3)},
    {id:"pronunciation",title:"Pronunciation",description:"Say the strong and weak forms aloud and describe the difference.",records:recent.filter(r=>r.type==="sound").slice(0,3)}
  ].filter(m=>m.records.length).map(m=>({...m,source:REGISTER}));
}
function repairPrompt(r){
  if(r.type==="sound")return "Say “"+r.citation+"” in a short sentence, first with stress, then without it. Write the sentence and describe the difference you hear.";
  return "Repair this example or complete it in the right context: “"+r.citation+"”.";
}
function errorExercises(s,reviewIndex,step){
  const tasks=s.reviews?.[reviewIndex]?.exercises;
  if(tasks?.length===s.material.records.length&&tasks.every(x=>typeof x==="string"&&x.trim()))return tasks;
  return s.material.records.map(r=>r.type==="sound"?"Say a new sentence with “"+r.citation+"”. Explain whether the word is stressed.":
    step==="transfer"?"Write your own example using the corrected form of “"+r.citation+"”.":
    "Use the same rule in a short spoken example about the coming week: “"+r.citation+"”.");
}
const errors={
  title:"Error Review",materials:[],
  async loadMaterials(vault){
    const file=vault.getAbstractFileByPath(REGISTER);
    if(!file)throw Error("Could not find the English error log.");
    return buildSets(errorRecords(await vault.cachedRead(file)));
  },
  stages:[
    {label:"Quiz",instruction:"Read your examples. Correct each one and explain your choice.",fields:s=>fields(s.material.records.map(repairPrompt),"repair"),
      prompt:"The examples, reasons and verified corrections come from the student's live error register in material.records (some entries are incomplete fragments, risks or contrastive examples). Check each answer in context, accepting equivalent statements. For pronunciation, review the student's stated stress choice, never claim to have heard audio. Return one new targeted exercise per record in exercises, in the same order: a new situation, an RU-to-EN prompt, or a speaking/stress task as appropriate."},
    {label:"Application",instruction:"Try the same rules in new situations.",fields:s=>fields(errorExercises(s,0,"transfer"),"transfer"),
      prompt:"Check each response against its displayed prompt. Keep actual corrections and a short why. Derive one different final speaking or production task per record, in the same order, based on the student's answers. Do not just give the target answer."},
    {label:"Speaking practice",instruction:"Switch dictation to English for spoken examples. Use the corrected forms in your own words.",fields:s=>fields(errorExercises(s,1,"reuse"),"reuse"),
      prompt:"Review each example as transcribed. Do not assess sound from text. Name the patterns the student handled and the ones worth revisiting next Sunday. Mark an error as recurrent only if the submitted answer itself repeats that register pattern; do not re-log a displayed historical example."}
  ]
};
module.exports={grammar,errors};
