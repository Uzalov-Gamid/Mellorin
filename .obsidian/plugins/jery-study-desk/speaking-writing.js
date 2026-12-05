const SPEAKING_TOPICS = [
  {
    id: "yesterday-after-class", title: "Yesterday after class",
    description: "Tell JERY about one part of yesterday. Put the events in order and explain how you felt.",
    opening: "What did you do first after class yesterday?"
  },
  {
    id: "a-small-change-of-plan", title: "A small change of plan",
    description: "Talk about your plans for today and a time when your day took a different turn.",
    opening: "What are you planning to do after this lesson?"
  },
  {
    id: "a-moment-in-my-day", title: "A moment in my day",
    description: "Choose one moment from today and tell JERY what it was like.",
    opening: "How are you feeling today?"
  }
];

const WRITING_TOPICS = [
  {
    id: "a-message-worth-opening", title: "A message worth opening",
    description: "Think about one message you received yesterday. Did it help you or interrupt something?",
    source: "Listening · Death to Email",
    plan: ["Describe where you were when the message arrived.", "Say what you did next and why.", "Explain whether you would open a similar message straight away next time."],
    watch: "Yesterday, use the past tense: I saw, I replied, I went. Use to + verb for a purpose, as in “I opened it to check the time.”"
  },
  {
    id: "the-first-half-hour", title: "The first half hour",
    description: "Compare the start of a usual morning with the way you actually spent yesterday morning.",
    source: "Reading · Why I Stopped Checking My Phone in the Morning",
    plan: ["Describe one thing you usually do when you wake up.", "Tell the story of your first half hour yesterday.", "Choose one part of your morning to keep or change. Give a reason."],
    watch: "Use I usually take for a habit and Yesterday I took for one event. Give each sentence a subject and a verb."
  }
];

const WEEK_PLANS = {
  reading: ["Choose one moment from the reading that made you think of your own life.", "Describe a day when something similar or different happened to you.", "Say what you understand about the text after thinking about that day."],
  listening: ["Choose one idea you remember from the recording.", "Describe one real example from your own day.", "Explain where your experience agrees with the speaker or differs from it."],
  speaking: ["Name the part of the conversation that mattered most to you.", "Describe one detail you wanted to add at the time.", "Explain what you would tell JERY about it now."]
};
const SOURCE_NAMES = {reading:"Reading", listening:"Listening", speaking:"Speaking"};

async function loadWritingMaterials(vault, builtins = WRITING_TOPICS) {
  const localDate = new Intl.DateTimeFormat("sv-SE", {timeZone:require("./vault-settings").timeZone}).format(new Date());
  const monday = new Date(localDate + "T12:00:00Z");
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const start = monday.toISOString().slice(0, 10);
  const newest = new Map();
  const notes = [...vault.getMarkdownFiles()].sort((a, b) => b.basename.localeCompare(a.basename));
  for (const file of notes) {
    const match = /^Learning\/English\/(reading|listening|speaking)\/(\d{4}-\d{2}-\d{2})-.+\.md$/.exec(file.path);
    if (!match) continue;
    const [, kind, date] = match;
    if (date < start || date > localDate || newest.has(kind)) continue;
    let body;
    try { body = await vault.cachedRead(file); } catch { continue; }
    const heading = /^#\s+(.+?)\s*$/m.exec(body)?.[1];
    if (!heading) continue;
    const title = heading.replace(/\[\[([^|\]]+?)\|([^\]]+)\]\]/g, "$2").replace(/[\[\]*_]/g, "");
    newest.set(kind, {
      id: "writing-from-" + file.path, title: "After " + SOURCE_NAMES[kind].toLowerCase() + " · " + title,
      description: "Connect this week's " + kind + " lesson with a day you remember.",
      source: SOURCE_NAMES[kind] + " · " + date, sourcePath: file.path, sourceTitle: title,
      plan: WEEK_PLANS[kind], watch: "Use the past tense for a finished event. Check the verb in each sentence before you send your text."
    });
  }
  return [...newest.values(), ...builtins];
}

function speakingQuestion(s) {
  const previous = s.turns?.at(-1);
  return previous?.review?.exercises?.[0] || s.material.opening;
}

const speaking = {
  title: "Speaking",
  materials: SPEAKING_TOPICS,
  customTopic: {
    label: "Custom conversation topic",
    placeholder: "For example, my first train trip",
    build(value) {
      const title = String(value ?? "").normalize("NFC").trim().replace(/\s+/g, " ");
      if (!title) throw Error("Enter a topic.");
      return {
        id: "speaking-custom-" + encodeURIComponent(title.toLowerCase()), title,
        description: "Start with your own example. JERY will choose the next question based on your answer.",
        opening: "What would you like to tell me about “" + title + "”?"
      };
    }
  },
  stages: [
    {
      label: "Conversation",
      instruction: "Switch Spokenly dictation to English. Take your time and send your reply when you have finished speaking.",
      repeatable: true,
      fields: s => [{key:"reply", label:speakingQuestion(s), rows:3, lang:"en"}],
      button: "Send reply",
      render(body, s) {
        const header = body.createDiv({cls:"sw-speaking-round"});
        header.createEl("span",{text:"Round " + ((s.turns?.length || 0) + 1)});
        header.createEl("strong",{text:s.material.title});
      },
      prompt: "You are JERY, the learner’s conversation partner. Read the last speaking lesson and errors.md. Respond naturally to the meaning of this turn in short A2 English. In feedback, give at most one relevant correction followed by one short example. If the sentence is already natural, acknowledge the idea briefly and leave it alone. Use the learner's own words. Dictation can cut off a sentence or mishear it: ask for clarification when needed and never judge pronunciation from a transcript. In exercises return exactly ONE short follow-up question that takes up a detail in this answer. The app displays that question separately; keep it out of feedback. Personalise it using the conversation so far. Set words only for genuinely unfamiliar words discussed. Cite actual learner wording for an error."
    },
    {
      label: "Debrief",
      instruction: "Read your conversation with JERY and ask for your speaking review.",
      fields: () => [],
      button: "Review conversation",
      render(body, s) {
        const section = body.createEl("section", {cls:"sw-turns"});
        for (const turn of s.turns || []) {
          const row = section.createDiv({cls:"sw-turn"});
          row.createEl("strong", {text:turn.question});
          row.createEl("p", {text:turn.answer});
          if (turn.review?.feedback) row.createEl("small", {text:turn.review.feedback});
        }
      },
      prompt: "Finish the conversation using its verbatim transcript. Give a brief friendly review in simple English. In items give up to three main difficulties with real examples from these turns; if there were fewer, report only those supported. Include one clearly labelled next conversation topic based on the learner's interests or difficulty. In errors distinguish repeated patterns supported by errors.md from new ones, and quote exact learner wording. Unclear dictation is not an error. In words include genuinely unfamiliar words and useful phrases discussed, with meanings. Do not invent a turn, a mispronunciation, a mistake, or a reply. Keep exercises empty."
    }
  ]
};

function writingFrame(body, s, revision) {
  const frame = body.createDiv({cls:"sw-writing-brief"});
  frame.createEl("small", {cls:"sw-source", text:s.material.source});
  if (!revision) {
    const plan = frame.createEl("ol", {cls:"sw-plan"});
    for (const line of s.material.plan) plan.createEl("li", {text:line});
    const tip = frame.createEl("p", {cls:"sw-watch"});
    tip.createEl("strong", {text:"Watch out. "});
    tip.appendText(s.material.watch);
  } else {
    const original = frame.createEl("details", {cls:"sw-original"});
    original.createEl("summary", {text:"My first draft"});
    original.createEl("p", {text:s.inputs.original});
  }
  const count = frame.createEl("small", {cls:"sw-word-count"});
  const showCount = value => {
    const n = (value || "").match(/[\p{L}\p{N}]+(?:['’‐-][\p{L}\p{N}]+)*/gu)?.length || 0;
    count.textContent = n + (n === 1 ? " word" : " words") + " · target 100–120";
  };
  showCount(s.inputs[revision ? "rewrite" : "original"]);
  // Fields are mounted immediately after the brief. Input bubbles from the native editor.
  body.addEventListener("input", e => {
    if (e.target.tagName === "TEXTAREA" && frame.isConnected) showCount(e.target.value);
  });
}

const writing = {
  title: "Writing",
  materials: WRITING_TOPICS,
  loadMaterials: loadWritingMaterials,
  customTopic: {
    label: "Write about your own topic",
    placeholder: "What would you like to write about?",
    build(value) {
      const title = String(value ?? "").normalize("NFC").trim().replace(/\s+/g, " ");
      if (!title) throw Error("Enter a topic.");
      return {
        id: "writing-custom-" + encodeURIComponent(title.toLowerCase()), title,
        source: "My topic",
        plan: ["Introduce your topic.", "Develop your idea with details or an example.", "Finish with a final thought."],
        watch: "Check that each sentence has a subject and a verb."
      };
    }
  },
  stages: [
    {
      label: "First draft",
      instruction: "Type 100–120 words in about 20–25 minutes. Work without a translator. If you need a word, put it in Russian in brackets.",
      fields: () => [{key:"original", label:"My text", rows:10, lang:"en"}],
      render: (body, s) => writingFrame(body, s, false),
      button: "Review text",
      prompt: "Use the assignment's three-part plan, any linked lesson material and errors.md. For a learner-chosen topic, review the draft in the context of the chosen title. Review every sentence, in order. In items put the original sentence (verbatim, numbered) in label, and its correction followed by a short reason in text; if already correct, say so. Translate Russian words in brackets in their exact context and put them in words. Keep the learner's voice and meaning. In feedback identify one or two main difficulties and explain which parts of the plan were addressed. Invite the learner to rewrite the whole text. A 100–120 word target is guidance, not a reason to reject an honest draft. Leave revision empty until the learner has written the rewrite. In errors return all distinct evidenced patterns with exact source quotes, marking existing patterns using errors.md; omit unsupported or unclear cases."
    },
    {
      label: "Rewrite",
      instruction: "Rewrite the whole text in your own words. Use JERY’s sentence notes, then read your new version once before sending it.",
      fields: () => [{key:"rewrite", label:"My rewrite", rows:10, lang:"en"}],
      render: (body, s) => writingFrame(body, s, true),
      button: "Check revision",
      prompt: "Compare the learner's complete rewrite against the first draft and the sentence review. Review the rewrite line by line in simple English. In items report corrections to individual rewrite sentences, identifying any error that survived the first correction; also acknowledge correct sentences. In feedback summarise the main change. In revision provide the complete final corrected version yourself, preserving the learner's own ideas and vocabulary. Do not merely copy the rewrite or supply a different model essay. In errors report all actual rewrite mistakes with exact quotations; distinguish those repeated from the first draft or known in errors.md, identifying an existing registry match when available. Include unknown words clarified in words. Do not ask for a third rewrite."
    }
  ]
};

module.exports = {speaking, writing};
