// B1 readings for the current everyday-routines unit.
const materials = [
  {
    id: "three-stops-on-foot",
    title: "Three Stops on Foot",
    level: "B1",
    source: "JERY",
    description: "Sam has a seat on the morning bus, but the last ten minutes of his journey are never easy.",
    paragraphs: [
      "Every morning Sam catches the same bus to college. He likes the seat behind the driver because there is space for his long legs. The journey takes twenty minutes. In winter he keeps his gloves on and listens to music. It is the quietest part of his day, until the bus reaches Market Street.",
      "At Market Street, half the town seems to get on. A woman lifts a shopping bag onto Sam's shoes. Two children try to stand together in the narrow space by the door. Sam can see the college through the window, but he still has three stops to go. By the time he gets off, he feels tired.",
      "One wet Thursday, the driver asks everyone to leave at Market Street. Something is wrong with the door. Sam starts walking. He goes under the railway bridge and finds a path behind a row of houses. Someone is baking bread near an open window. When he reaches college, his friend is still waiting at the gate with their usual coffees.",
      "On Friday Sam leaves home at the same time. At Market Street he puts his gloves back on and gets up. The woman with the shopping bag looks surprised when he offers her his seat. This time, nothing is wrong with the door. Later his friend asks if he plans to walk all the way from home. Sam shakes his head. He still wants those first ten minutes on the bus. On Monday, he says, they could meet at the bridge and walk the rest together."
    ],
    questions: [
      "Why does Sam get off at Market Street on Friday? Which part of Thursday's walk helps you understand him?",
      "Why does Sam want to keep the first ten minutes of his bus ride?",
      "What might change for the two friends if they meet at the bridge?"
    ]
  },
  {
    id: "two-cups-at-six",
    title: "Two Cups at Six",
    level: "B1",
    source: "JERY",
    description: "At closing time, a young café worker notices two clean cups beside the coffee machine.",
    paragraphs: [
      "At six o'clock, Leo turns the sign on the café door. His last job is to wash all the cups. He knows exactly how many fit on each shelf. One evening, he finds two small cups beside the coffee machine. They are clean. He puts them away and takes his coat from the hook.",
      "His aunt, who owns the café, takes the cups down again. She makes two coffees and puts them on the table by the window. A man in a long coat walks past, sees the cups and comes in through the side door. Leo expects him to pay. Instead, the man takes a small key from his pocket and begins to fix the loose leg of the table.",
      "The next evening there are two cups again. This time, a woman from the flower shop comes in. She brings a plant for the empty corner by the window. She and Leo's aunt drink their coffee while they talk about the new shops across the road. When Leo asks who is coming tomorrow, his aunt says she has no idea.",
      "A week later his aunt has a cold and stays at home. At six, Leo turns the sign and looks out at the street. There is nobody at the window. For a minute, his hand rests on the switch of the coffee machine. Then he notices the young man who brings their milk every morning. Today the man is sitting alone at the bus stop with a heavy bag at his feet. Leo takes two cups down from the shelf."
    ],
    questions: [
      "Why does Leo expect the first visitor to pay? What does he learn later?",
      "What do you think the two cups mean to Leo's aunt? Use a detail from the story.",
      "Why does Leo leave the coffee machine on at the end?"
    ]
  },
  {
    id: "the-friday-list",
    title: "The Friday List",
    level: "B1",
    source: "JERY",
    description: "Two flatmates share the shopping. One Friday, a very ordinary list starts a different conversation.",
    paragraphs: [
      "On Friday nights, Nina and Max usually buy food for the week. Nina writes the list while Max finds the bags. They walk to the little supermarket near their flat and take the same way around the shelves. For a long time this works well. Then Nina starts a new job, and some evenings she comes home after Max has gone to bed.",
      "One Friday, Max opens the fridge to check whether they need milk. Behind the milk he finds three boxes. Each one holds enough cooked rice for two people. On the top shelf there are also two open bottles of the same sauce. Max laughs and reaches for his phone to take a picture. Nina does not laugh. She takes the shopping list off the table and folds it into a small square.",
      "They go to the shop with one bag instead of three. On the way, Nina says that cooking a big dinner still feels strange when there is no one to share it with. Max says he often waits until he is very hungry and then buys something on his way home. At the shop they choose eggs and a few vegetables. The walk takes longer than the shopping.",
      "That night Nina opens one of the boxes. Max cuts the vegetables, and soon the kitchen smells of fried rice. Before they go to bed, Max puts a piece of paper on the fridge. It has the days of the week across the top. Nina picks up a pen. Under Sunday she writes two names and draws a small frying pan."
    ],
    questions: [
      "Why do you think Nina folds up the list when Max finds the boxes?",
      "How might the new paper on the fridge help them more than a longer shopping list?",
      "What does Nina's drawing tell you about Sunday?"
    ]
  },
  {
    id: "a-printers-day",
    title: "A Printer’s Day",
    level: "B1",
    source: "Benjamin Franklin · adapted by JERY",
    sourceUrl: "https://www.gutenberg.org/cache/epub/36151/pg36151-images.html",
    description: "A printer makes a careful plan for his day. What happens when someone else needs his time?",
    paragraphs: [
      "In his autobiography, Benjamin Franklin describes a page in a small book. On this page he gives each part of his day a place. Early in the morning he has breakfast, studies and thinks about one useful thing he wants to do. In the evening he looks back and asks himself what he actually did.",
      "There is room on the page for more than work. At midday he can read or check his accounts. After work he puts things away. He leaves time for music and conversation before bed. But there is one problem with this tidy page. Franklin runs a printing business, and his visitors do not all arrive at the hour he would choose.",
      "Imagine a customer standing at the door ten minutes before lunch. She wants to order a notice for a concert. She has brought the words with her, but she still needs to choose the size of the letters. If the printer sends her away, she may take the order to another shop. If he helps her now, the quiet time he planned for his book gets shorter.",
      "Look again at the question Franklin asks in the evening. A printer who helps that customer may have a good answer, even if his book stays closed that day. And a printer who follows every line on his page may still have little to say. The visitor and the book ask him to make a choice that a clock cannot make for him. What should he remember when he makes his plan for tomorrow?"
    ],
    questions: [
      "Why might the same timetable be easier for someone who works for the printer than for the printer himself?",
      "In the imagined visit, what does the printer risk with each choice?",
      "How could the evening question change the way he judges his day?"
    ]
  }
];

function practiceMenu(actions,hasDraft,begin,setIcon,makeButton){
  const mode=actions.createEl("details",{cls:"ef-practice"});
  const toggle=mode.createEl("summary",{cls:"ef-practice-toggle"});
  setIcon?.(toggle.createSpan({attr:{"aria-hidden":"true"}}),"flask-conical");
  toggle.createSpan({text:"Practice mode"});
  const panel=mode.createDiv({cls:"ef-practice-panel"});
  panel.createEl("p",{text:"Progress is saved only for this attempt. Your vocabulary, lesson history and task stay as they are."});
  const label=hasDraft?"Resume practice":"Start practice";
  const test=makeButton?makeButton(panel,label,begin,"lesson-test"):panel.createEl("button",{cls:"jd-button lesson-test",text:label,attr:{type:"button"}});
  if(!makeButton)test.onclick=begin;
  mode.onkeydown=e=>{if(e.key==="Escape"&&mode.open){e.stopPropagation();mode.open=false;toggle.focus();}};
  return test;
}

const wordCount=item=>item.paragraphs.join(" ").match(/[\p{L}]+(?:['’-][\p{L}]+)*/gu)?.length||0;
const catalogTitles={reading:"READING",writing:"WRITING",speaking:"SPEAKING",grammar:"GRAMMAR",errors:"ERROR REVIEW"};
function formatHeading(parent,title,setIcon){
  const icons={READING:"book-open",WRITING:"pen-line",SPEAKING:"mic",LISTENING:"headphones",VOCABULARY:"layers",GRAMMAR:"list-tree","ERROR REVIEW":"list-checks"};
  const heading=parent.createEl("h4",{cls:"ef-format-heading"});
  setIcon?.(heading.createSpan({attr:{"aria-hidden":"true"}}),icons[title]);
  heading.createSpan({text:title});
  return heading;
}
function speakingRail(choices,heading,setIcon){
  const options=()=>[...choices.querySelectorAll("button.rd-choice")];
  function reveal(button){
    if(!button)return;
    const frame=choices.getBoundingClientRect(),item=button.getBoundingClientRect();
    if(item.left<frame.left)choices.scrollLeft+=item.left-frame.left;
    else if(item.right>frame.right)choices.scrollLeft+=item.right-frame.right;
  }
  const nav=heading.parentElement.createDiv({cls:"ef-rail-nav"});
  const buttons=[[-1,"Previous topics","chevron-left"],[1,"Next topics","chevron-right"]].map(([direction,label,icon])=>{
    const b=nav.createEl("button",{cls:"jd-button",attr:{type:"button","aria-label":label}});
    setIcon(b,icon);
    b.onclick=()=>{
      const card=choices.firstElementChild;
      if(!card)return;
      const step=card.getBoundingClientRect().width+parseFloat(getComputedStyle(choices).columnGap);
      const reduced=choices.ownerDocument.defaultView.matchMedia("(prefers-reduced-motion: reduce)").matches;
      choices.scrollBy({left:direction*step,behavior:reduced?"instant":"smooth"});
    };
    return b;
  });
  function refresh(){
    const max=choices.scrollWidth-choices.clientWidth;
    nav.hidden=max<2;buttons[0].disabled=choices.scrollLeft<=1;buttons[1].disabled=choices.scrollLeft>=max-1;
  }
  choices.addEventListener("scroll",refresh,{passive:true});
  choices.onkeydown=e=>{
    const all=options(),i=all.indexOf(e.target);
    if(i<0||!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;
    e.preventDefault();
    const next=all[e.key==="Home"?0:e.key==="End"?all.length-1:Math.min(all.length-1,Math.max(0,i+(e.key==="ArrowRight"?1:-1)))];
    next.focus({preventScroll:true});reveal(next);
  };
  reveal(choices.querySelector('[aria-pressed="true"]'));refresh();
  const resize=new ResizeObserver(()=>{if(choices.isConnected)refresh();else resize.disconnect();});
  resize.observe(choices);
}
function materialInfo(kind,item){
  switch(kind){
    case "reading":return [item.level,wordCount(item)+" words"];
    case "writing":return [item.source?.split(" · ")[0]];
    case "grammar":return ["Unit "+item.unit,"p. "+item.page];
    case "errors":return [item.records.length===1?"1 example":item.records.length+" examples"];
    default:return [];
  }
}
function briefContent(brief,kind,item){
  if(kind==="reading"){
    const first=item.paragraphs[0]?.match(/^.*?[.!?](?:[”’"']|$|\s)/u)?.[0]?.trim()||item.paragraphs[0];
    if(first)brief.createEl("blockquote",{cls:"ef-excerpt",text:first,attr:{lang:"en"}});
  }else if(kind==="writing"){
    const outline=brief.createEl("ol",{cls:"ef-outline",attr:{"aria-label":"Text outline"}});
    for(const step of item.plan||[])outline.createEl("li",{text:step});
  }else if(kind==="speaking"){
    const line=brief.createDiv({cls:"ef-opening"});
    line.createEl("small",{text:"JERY’s opening question"});
    line.createEl("p",{text:item.opening,attr:{lang:"en"}});
  }else if(kind==="grammar"){
    const contents=brief.createEl("ul",{cls:"ef-unit-contents",attr:{"aria-label":"In this chapter"}});
    for(const rule of item.theory||[])contents.createEl("li",{text:rule.heading});
  }else if(kind==="errors"){
    const list=brief.createEl("ul",{cls:"ef-error-samples",attr:{"aria-label":"Examples from your error log"}});
    for(const record of item.records||[]){
      const row=list.createEl("li");
      row.createSpan({text:record.citation});row.createEl("small",{text:record.section});
    }
  }
}
function renderLibrary({root,items,selected,select,start,draft,testDraft,generate,custom,busy,error,setIcon,kind="reading",detail}){
  const library=root.createDiv({cls:"rd-library ef-library ef-library-"+kind});
  const title=catalogTitles[kind];
  const catalogue=library.createEl("section",{cls:"rd-catalogue"});
  const bar=catalogue.createDiv({cls:"ef-catalog-head"});
  const heading=formatHeading(bar,title,setIcon);
  const choices=catalogue.createDiv({cls:"rd-choices",attr:{role:"group","aria-label":title}});
  for(const item of items){
    const choice=choices.createEl("button",{cls:"rd-choice",attr:{type:"button","aria-pressed":String(selected?.id===item.id)}});
    choice.createEl("strong",{text:item.title});
    const meta=[...materialInfo(kind,item),draft?.material?.id===item.id&&"In progress"].filter(Boolean);
    if(meta.length)choice.createEl("small",{text:meta.join(" · ")});
    setIcon(choice.createSpan({cls:"rd-chevron",attr:{"aria-hidden":"true"}}),"chevron-right");
    choice.disabled=Boolean(busy);
    choice.onclick=()=>{select(item.id);root.querySelector('.rd-choice[aria-pressed="true"]')?.focus({preventScroll:true});};
  }
  if(error)catalogue.createEl("p",{cls:"rd-error",text:error,attr:{role:"alert"}});
  if(!selected)return;
  const brief=library.createEl("section",{cls:"rd-brief"});
  let byline="";
  if(kind==="reading")byline=[selected.level,selected.source].filter(Boolean).join(" · ");
  if(kind==="writing")byline="100–120 words · 20–25 minutes";
  if(kind==="grammar")byline="New Round-Up 2 · Unit "+selected.unit;
  if(byline)brief.createEl("small",{cls:"rd-byline",text:byline});
  brief.createEl("h3",{text:selected.title});
  if(selected.description)brief.createEl("p",{cls:"ef-description",text:selected.description});
  briefContent(brief,kind,selected);
  if(selected.sourceUrl)brief.createEl("a",{cls:"rd-byline external-link",text:"Original on Project Gutenberg",attr:{href:selected.sourceUrl,target:"_blank",rel:"noopener noreferrer"}});
  detail?.(brief,selected);
  if(generate){
    const pick=catalogue.createEl("button",{cls:"jd-button rd-generate",attr:{type:"button","aria-label":"Find a new text with JERY"}});
    setIcon(pick.createSpan({attr:{"aria-hidden":"true"}}),"feather");pick.createSpan({text:busy?"Finding a text…":"Find a text"});
    pick.disabled=Boolean(busy);pick.onclick=()=>generate();
  }
  if(custom){
    const choose=choices.createEl("button",{cls:"rd-choice ef-custom-topic",attr:{type:"button","aria-expanded":"false"}});
    choose.createEl("strong",{text:custom.label});setIcon(choose.createSpan({cls:"rd-chevron",attr:{"aria-hidden":"true"}}),"feather");
    const form=catalogue.createEl("form",{cls:"je-topic-form"});form.hidden=true;
    const name=form.createEl("input",{attr:{type:"text",required:"",maxlength:"120",placeholder:custom.placeholder,"aria-label":custom.label}});
    form.createEl("button",{cls:"jd-button",text:"Choose topic",attr:{type:"submit"}});
    choose.onclick=()=>{form.hidden=!form.hidden;choose.setAttribute("aria-expanded",String(!form.hidden));if(!form.hidden)name.focus();};
    form.onkeydown=e=>{if(e.key==="Escape"){e.preventDefault();form.hidden=true;choose.setAttribute("aria-expanded","false");choose.focus({preventScroll:true});}};
    form.onsubmit=e=>{e.preventDefault();if(name.value.trim()){custom.add(name.value);root.querySelector('.rd-choice[aria-pressed="true"]')?.focus({preventScroll:true});}};
  }
  if(kind==="speaking")speakingRail(choices,heading,setIcon);
  const actions=brief.createDiv({cls:"lesson-actions"});
  practiceMenu(actions,testDraft,()=>start(true),setIcon).disabled=Boolean(busy);
  const launch=actions.createEl("button",{cls:"jd-button mod-cta lesson-start",text:draft?.material?.id===selected.id?"Continue lesson":"Start lesson",attr:{type:"button"}});
  launch.disabled=Boolean(busy);launch.onclick=()=>start();
}
module.exports={materials,renderLibrary,practiceMenu,formatHeading};
