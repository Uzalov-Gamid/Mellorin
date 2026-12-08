const {createHash} = require("crypto");
const {addWords} = require("./listening.js");

const {invalidReadingInput}=require("./reading.js");

const {mergeVocabulary,vocabularyKey} = require("./listening-chat.js");

const BASE = "Learning/English";
const DICTIONARY = BASE + "/vocabulary/mywords-list.md";
const ERRORS = BASE + "/errors.md";
const JOURNAL = BASE + "/progress.md";

function inStudyColumn(raw, date, link, heading = "Чтение") {
  const monday = new Date(date + "T12:00:00Z");
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const week = monday.toISOString().slice(0, 10).split("-").reverse().join(".");
  const lines = raw.split("\n");
  const section = lines.findIndex(row => row.trim() === "## Недельный журнал");
  let header = section + 1;
  while (header < lines.length && !lines[header].trim()) header++;
  const cells = lines[header]?.split("|") || [];
  const column = cells.findIndex(cell => cell.trim() === heading || cell.trim().startsWith(heading + " "));
  if (section < 0 || column < 1 || !lines[header + 1]?.startsWith("|-")) {
    throw Error("Missing column in the weekly journal: " + heading + ".");
  }
  let row = header + 2;
  while (row < lines.length && lines[row].startsWith("|")) {
    const fields = lines[row].split("|");
    if (fields[1].trim() === week) {
      if (fields[column]?.includes(link)) return raw;
      fields[column] = " " + [fields[column]?.trim(), link].filter(Boolean).join(" · ") + " ";
      lines[row] = fields.join("|");
      return lines.join("\n");
    }
    row++;
  }
  const fields = cells.map(() => " ");
  fields[0] = fields[fields.length - 1] = "";
  fields[1] = " " + week + " ";
  fields[column] = " " + link + " ";
  lines.splice(row, 0, fields.join("|"));
  return lines.join("\n");
}

function repeatedErrors(s) {
  // The tutor compares patterns against errors.md. An example must also come
  // from the learner's own retelling, not from a suggested correction.
  return (s.analysis.errors || []).filter(e =>
    e.recurrent === true && typeof e.pattern === "string" && e.pattern.trim() &&
    typeof e.example === "string" && e.example.trim() && s.retelling.includes(e.example.trim())
  );
}

function lessonNote(s, words) {
  const {material, comprehension, analysis, practice, result} = s;
  const parts = [
    ["---","subject: english","skill: reading","created: " + s.date,
      "recorded: " + s.date,"reviewed: [" + s.date + "]","practice: done",
      "topic: " + JSON.stringify(material.title),"lesson_source: " + JSON.stringify(material.source),
      "study_key: en-reading","reading_session: " + JSON.stringify(s.id),"tags: [english, reading]","---"].join("\n"),
    "# " + material.title, [material.source, material.level].filter(Boolean).join(" · "),
    ...(material.sourceUrl ? ["[Оригинал](" + material.sourceUrl + ")"] : []),
    "## Текст", ...material.paragraphs
  ];
  function section(title, lines) {
    const body = lines.filter(v => v !== undefined && v !== null && String(v).trim());
    if (body.length) parts.push("## " + title, ...body);
  }
  section("Отметки в тексте", [
    s.passages?.length && "Предложения · " + s.passages.join(", ") || "",
    ...(s.selected || []).map(word => "- " + word),
    ...(comprehension.passageNotes || []).map(n => "№ " + n.number + " · " + n.explanation)
  ]);
  section("Вопросы и ответы", material.questions.flatMap((q, i) => ["**" + q + "**", s.answers[i]]));
  section("Разбор ответов", [comprehension.feedback]);
  section("Слова и выражения", words.map(w => "- " + w.word + " — " + w.meaning));
  section("Пересказ", [s.retelling]);
  section("Разбор пересказа", [analysis.feedback, ...analysis.lines.flatMap(line =>
    [line.original, "→ " + line.correction, line.note]
  )]);
  section("Главные ошибки", (analysis.errors || []).map(e => "- " + e.pattern + " · " + e.example));
  section("Повтор после разбора", [...analysis.repeat.flatMap((prompt, i) =>
    ["**" + prompt + "**", s.repeats[i]]
  ), practice.feedback]);
  section("Обратный перевод", practice.drills.flatMap((prompt, i) => {
    const check = result.checks[i];
    return ["**" + (i + 1) + ". " + prompt + "**", s.translations[i], check.correct ? "Верно." : "Нужна правка.",
      check.correction, check.explanation];
  }));
  section("Итог JERY", [result.feedback]);
  return parts.join("\n\n") + "\n";
}

function firstUnchecked(s) {
  const checks = [
    ["readAnswers","comprehension",s.material?.questions?.length||0,s.answers],
    ["readRetell","analysis",1,[s.retelling]],
    ["readRepeat","practice",s.analysis?.repeat?.length||0,s.repeats],
    ["readDrills","result",10,s.translations]
  ];
  for (let i=0;i<checks.length;i++) {
    const [kind,key,count,values] = checks[i];
    const retryFields = Array.from({length:count},(_,j)=>j+1).filter(n=>invalidReadingInput(values?.[n-1]));
    if (retryFields.length || s[key]?.ready!==true) return {stage:i+1,kind,retryFields};
  }
  return null;
}

async function saveResult(vault, s, vocabulary = []) {
  if (s.practiceOnly) return null;
  if (!s.id || !/^\d{4}-\d\d-\d\d$/.test(s.date) || s.stage!==5 || firstUnchecked(s) || s.result?.checks?.length!==10 || s.practice?.drills?.length!==10 || !s.analysis?.lines?.length) {
    throw Error("Finish the lesson review before saving your reading session.");
  }
  const slug = s.material.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 72) || "reading";
  const uid = createHash("sha256").update(s.id).digest("hex").slice(0, 16);
  const path = BASE + "/reading/" + s.date + "-" + slug + "-" + uid + ".md";
  const link = "[[" + path.slice(0, -3) + "]]";
  const known = new Set((s.knownGlossaryItems || []).map(vocabularyKey));
  const words = mergeVocabulary(s.comprehension.words, s.analysis?.words, s.practice?.words, s.result?.words, vocabulary)
    .filter(w => !known.has(vocabularyKey(w.word)));
  const errors = repeatedErrors(s);
  const journal = vault.getAbstractFileByPath(JOURNAL);
  const dictionary = vault.getAbstractFileByPath(DICTIONARY), registry = vault.getAbstractFileByPath(ERRORS);
  if (!journal || (words.length && !dictionary) || (errors.length && !registry)) {
    throw Error("The progress log, vocabulary or error log is unavailable.");
  }
  const note = lessonNote(s, words);
  if (!vault.getAbstractFileByPath(path)) {
    try { await vault.create(path, note); }
    catch (err) { if (!vault.getAbstractFileByPath(path)) throw err; }
  }
  // Each file is updated atomically. A retry fills only the parts still missing.
  const date = s.date.split("-").reverse().join(".");
  if (words.length) await vault.process(dictionary, raw => raw.includes(link) ? raw : addWords(raw, words, link, date));
  if (errors.length) await vault.process(registry, raw => {
    if (raw.includes(link)) return raw;
    const heading = "## Повторы из Reading";
    const rows = errors.map(e => "- " + e.pattern + " · «" + e.example.trim() + "»").join("\n");
    const block = date + " · " + link + "\n" + rows;
    const lines = raw.split("\n"), index = lines.findIndex(line => line.trim() === heading);
    if (index < 0) return raw.trimEnd() + "\n\n" + heading + "\n\n" + block + "\n";
    lines.splice(index + 1, 0, "", block);
    return lines.join("\n");
  });
  await vault.process(journal, raw => inStudyColumn(raw, s.date, link));
  return path;
}
module.exports = {saveResult,firstUnchecked,inStudyColumn};
