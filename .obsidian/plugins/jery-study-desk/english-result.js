const {createHash} = require("crypto");
const {addWords} = require("./listening.js");
const {inStudyColumn} = require("./reading-result.js");

const BASE = "Learning/English";
const COLUMNS = {speaking:"Речь", writing:"Письмо", grammar:"Грамматика", errors:"Итог/дыры"};
const cell = value => value.trim().replace(/\|/g, "¦").replace(/[\r\n]+/g, " ");
const linkTo = path => "[[" + path.replace(/\.md$/, "") + "]]";

async function createOnce(vault, path, content) {
  if (vault.getAbstractFileByPath(path)) return;
  try { await vault.create(path, content); }
  catch (e) { if (!vault.getAbstractFileByPath(path)) throw e; }
}

function exerciseFields(s, config, index) {
  return (config.stages[index].fields?.(s) || []).map(field => ({
    label:field.label, answer:s.inputs?.[field.key] || ""
  }));
}

function evidence(kind, s, config) {
  const records = s.reviews.map((review, i) => ({
    stage:i, review, attempts:exerciseFields(s, config, i).map(field => field.answer)
  }));
  if (kind === "speaking") {
    records.at(-1).attempts = s.turns.map(turn => turn.answer);
    for (const turn of s.turns) records.push({stage:0, review:turn.review, attempts:[turn.answer]});
  }
  const words = new Map(), errors = [];
  for (const {stage, review, attempts} of records) {
    for (const word of review?.words || []) {
      if (typeof word.word === "string" && word.word.trim() && typeof word.meaning === "string" && word.meaning.trim()) {
        words.set(word.word.trim().toLowerCase(), word);
      }
    }
    for (const error of review?.errors || []) {
      if (kind === "speaking" && !error.recurrent) continue;
      if (typeof error.pattern !== "string" || !error.pattern.trim() || typeof error.example !== "string" || !error.example.trim()) continue;
      if (!attempts.some(answer => typeof answer === "string" && answer.includes(error.example.trim()))) continue;
      errors.push({...error, stage});
    }
  }
  return {words:[...words.values()], errors};
}

function updateErrors(raw, kind, s, errors, source, date) {
  const lines = raw.split("\n");
  const heading = "## Ошибки на занятиях";
  const additions = new Map();
  for (const error of errors) {
    const pattern = cell(error.pattern), quote = cell(error.example);
    const context = kind === "writing" ? (error.stage === 1 ? "ошибка в rewrite" : "исходный текст") : COLUMNS[kind];
    const citation = date + " · " + context + " · «" + quote + "» · " + source;
    const original = Number.isInteger(error.existingIndex) && error.existingIndex > 0 ? s.knownErrors?.[error.existingIndex - 1]?.trim() : "";
    let row = -1;
    if (original?.startsWith("|") && original.endsWith("|")) {
      const base = original.slice(0, -1).trimEnd();
      row = lines.findIndex(line => line.trim() === original || line.trimStart().startsWith(base + " · **Повтор**"));
    }
    if (row < 0) row = lines.findIndex(line => line.startsWith("| " + pattern + " | "));
    if (row >= 0) {
      if (lines[row].includes(citation)) continue;
      lines[row] = lines[row].trimEnd().replace(/\|$/, "").trimEnd() + " · **Повтор** " + citation + " |";
    } else {
      const key = pattern.toLowerCase();
      if (!additions.has(key)) additions.set(key, {pattern, citations:new Set()});
      additions.get(key).citations.add(citation);
    }
  }
  if (additions.size) {
    let header = lines.indexOf(heading);
    if (header < 0) {
      while (lines.length && !lines.at(-1).trim()) lines.pop();
      lines.push("", heading, "", "| Ошибка | Почему | Как исправить |", "|---|---|---|", "");
      header = lines.indexOf(heading);
    }
    let at = lines.indexOf("| Ошибка | Почему | Как исправить |", header) + 2;
    if (at < header + 2) throw Error("The lesson’s error table is missing.");
    while (at < lines.length && lines[at].startsWith("|")) at++;
    const rows = [...additions.values()].map(({pattern, citations}) => "| " + pattern + " | " + [...citations].join("<br>") + " | |");
    lines.splice(at, 0, ...rows);
  }
  return lines.join("\n");
}

function lessonBody(kind, s, config, words, errors, displayName) {
  const material = s.material;
  const parts = [[
    "---", "subject: english", "skill: " + kind, "created: " + s.date, "recorded: " + s.date,
    "practice: done", "topic: " + JSON.stringify(material.title), "study_key: en-" + kind,
    "english_session: " + JSON.stringify(s.id), "tags: [english, " + kind + "]", "---"
  ].join("\n"), "# " + material.title];
  function section(heading, lines) {
    const content = lines.filter(v => typeof v === "string" && v.trim());
    if (content.length) parts.push("## " + heading, ...content);
  }
  function remarks(review) {
    return [review.feedback, ...(review.items || []).map(item => [item.label, item.text].filter(Boolean).join(" — "))];
  }
  section("Задание", [material.description, ...(material.plan || []).map((line, i) => (i + 1) + ". " + line), material.watch]);
  if (kind === "speaking") {
    const turns = s.turns.flatMap(turn => ["**JERY**\n" + turn.question, "**" + displayName + "**\n" + turn.answer, turn.review?.feedback && "**JERY**\n" + turn.review.feedback]);
    const lastPrompt = s.turns.at(-1).review?.exercises?.[0];
    if (lastPrompt) turns.push("**JERY**\n" + lastPrompt);
    section("Разговор", turns);
    section("Итог разговора", remarks(s.reviews.at(-1)));
  } else if (kind === "writing") {
    section("My text", [s.inputs.original]);
    section("Разбор по предложениям", remarks(s.reviews[0]));
    section("Ошибки в rewrite", [s.reviews[1].feedback, ...errors.filter(e => e.stage === 1).map(e => "- " + e.pattern + " · «" + e.example + "»")]);
    section("Исправленная версия JERY", [s.reviews[1].revision]);
  } else {
    config.stages.forEach((stage, i) => {
      const activity = exerciseFields(s, config, i).flatMap(({label, answer}) => ["**" + label + "**", answer]);
      section(stage.label, [...activity, ...remarks(s.reviews[i])]);
    });
  }
  if (kind === "grammar") {
    section("Конспект", material.notePath ? [linkTo(material.notePath)] : []);
    section("Домашнее задание", (material.homework || []).map(h => "Стр. " + h.page + " · " + h.numbers + " · " + h.task));
  }
  section("Разобранные ошибки", errors.map(e => "- " + e.pattern + " · «" + e.example + "»"));
  section("Слова и выражения", words.map(w => "- " + w.word + " — " + w.meaning));
  return parts.join("\n\n") + "\n";
}

async function saveEnglishResult(vault, kind, s, config, displayName = "Student") {
  if (s.practiceOnly) return null;
  if (!Object.hasOwn(COLUMNS, kind) || !s.id || !/^\d{4}-\d\d-\d\d$/.test(s.date) || !s.material?.title ||
      !config.stages?.length || s.stage !== config.stages.length || s.reviews?.length !== s.stage ||
      !config.stages.every((_, i) => s.reviews[i]?.ready === true && !s.reviews[i].retryFields?.length)) {
    throw Error("Complete the review for each stage before saving.");
  }
  if (kind === "writing" && !(s.inputs?.original?.trim() && s.inputs.rewrite?.trim() && s.reviews[1]?.revision?.trim())) throw Error("The final draft has not been checked.");
  if (kind === "speaking" && !s.turns?.length) throw Error("There are no conversation turns to save.");
  const folder = BASE + "/" + (kind === "errors" ? "review" : kind);
  const slug = s.material.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 70) || kind;
  const id = createHash("sha256").update(s.id).digest("hex").slice(0, 16);
  const path = folder + "/" + s.date + "-" + slug + "-" + id + ".md";
  const source = linkTo(path), date = s.date.split("-").reverse().join(".");
  const {words, errors} = evidence(kind, s, config);
  const journal = vault.getAbstractFileByPath(BASE + "/progress.md");
  const registry = vault.getAbstractFileByPath(BASE + "/errors.md");
  const dictionary = vault.getAbstractFileByPath(BASE + "/vocabulary/mywords-list.md");
  if (!journal || (words.length && !dictionary) || (errors.length && !registry)) throw Error("The learning log, vocabulary list or error log is unavailable.");
  if (!vault.getAbstractFileByPath(folder)) {
    try { await vault.createFolder(folder); }
    catch (e) { if (!vault.getAbstractFileByPath(folder)) throw e; }
  }
  if (kind === "grammar" && s.material.notePath) {
    const notePath = s.material.notePath;
    if (!/^Learning\/English\/grammar\/[^/]+\.md$/.test(notePath)) throw Error("Invalid path for the grammar notes.");
    if (!vault.getAbstractFileByPath(notePath)) {
      const theory = s.material.theory || [];
      if (!theory.length) throw Error("No material is available for the grammar notes.");
      const sections = theory.flatMap(t => ["## " + t.heading, t.explanation, ...(t.examples || []).map(example => "- " + example), t.question]).filter(Boolean);
      await createOnce(vault, notePath, "---\nsubject: english\nblock: grammar\nstage: "+JSON.stringify(String(s.material.unit).padStart(2,"0"))+"\ntopic: " + JSON.stringify(s.material.title) + "\ncreated: " + s.date + "\nreviewed: []\npractice: done\ntags: [english, grammar]\n---\n\n# " + s.material.title + "\n\n" + sections.join("\n\n") + "\n");
    }
  }
  await createOnce(vault, path, lessonBody(kind, s, config, words, errors, displayName));
  if (words.length) await vault.process(dictionary, raw => raw.includes(source) ? raw : addWords(raw, words, source, date));
  if (errors.length) await vault.process(registry, raw => updateErrors(raw, kind, s, errors, source, date));
  await vault.process(journal, raw => inStudyColumn(raw, s.date, source, COLUMNS[kind]));
  return path;
}
module.exports = {saveEnglishResult};
