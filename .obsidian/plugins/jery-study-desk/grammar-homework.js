const {execFile} = require("child_process");
const path = require("path");

const MESSAGES = {
  missing: "The annotated textbook is not available in Books on this Mac yet.",
  syncing: "Books is still syncing the file, or the file changed during the check.",
  stale: "The PDF predates the edit you made on your iPad.",
  undated: "This PDF has no modification date. Its version could not be verified.",
  blank: "No handwritten answers were found on this page.",
  unreadable: "The handwriting on this page could not be read reliably."
};

function request(vault, input) {
  return new Promise((resolve, reject) => {
    const script = path.join(vault.adapter.getBasePath(), "JERY", "dashboard", "grammar_homework.py");
    const child = execFile("/opt/homebrew/bin/python3", ["-B", script], {
      timeout:260000, maxBuffer:1024 * 1024,
      env:{...process.env, PATH:"/opt/homebrew/bin:/usr/local/bin:" + (process.env.PATH || "")}
    }, (error, stdout) => {
      if (error) { reject(Error("Could not start the page check.")); return; }
      try { resolve(JSON.parse(stdout)); }
      catch { reject(Error("Could not read the page check result.")); }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(input));
  });
}

function renderHomework(root, app, setIcon) {
  const box = root.createEl("details", {cls:"grammar-homework"});
  const heading = box.createEl("summary", {cls:"gh-heading"});
  setIcon?.(heading.createSpan({cls:"gh-book-icon",attr:{"aria-hidden":"true"}}),"book-open-check");
  heading.createSpan({cls:"gh-title",text:"Homework"});
  heading.createEl("small", {cls:"gh-source",text:"Apple Books"});
  const form = box.createEl("form", {cls:"gh-form"});
  const pageLabel = form.createEl("label", {cls:"gh-field gh-page"});
  pageLabel.createSpan({text:"Page"});
  const page = pageLabel.createEl("input", {attr:{type:"number",min:"1",step:"1",required:"",inputmode:"numeric",placeholder:"№"}});
  const dateLabel = form.createEl("label", {cls:"gh-field gh-date"});
  const dateHeading = dateLabel.createSpan();
  dateHeading.appendText("Last edited on iPad ");
  dateHeading.createEl("small", {text:"optional"});
  const date = dateLabel.createEl("input", {attr:{type:"datetime-local"}});
  const submit = form.createEl("button", {cls:"gh-submit jd-button mod-cta",text:"Check page",attr:{type:"submit"}});
  const status = box.createEl("p", {cls:"gh-status",attr:{role:"status","aria-live":"polite"}});
  const result = box.createDiv({cls:"gh-results"});
  let token = 0, retryTimer = null;
  const clear = () => {
    token++;
    clearTimeout(retryTimer);
    submit.disabled = false;
    status.empty();
    result.empty();
  };
  form.addEventListener("input", clear);
  box.addEventListener("toggle", () => { if (!box.open) clear(); });
  form.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) event.stopPropagation();
  });
  form.onsubmit = event => {
    event.preventDefault();event.stopPropagation();
    if (!form.reportValidity()) return;
    const pageNumber = Number(page.value), editedAt = date.value ? new Date(date.value).toISOString() : null;
    clear();
    const session = token;
    const check = async retryAllowed => {
      if (!box.isConnected || !box.open || token !== session) return;
      submit.disabled = true;
      status.setText("JERY is checking page " + pageNumber + "…");
      try {
        const response = await request(app.vault, {page:pageNumber, editedAt});
        if (!box.isConnected || !box.open || token !== session) return;
        result.empty();
        if (response.status === "error") throw Error(response.message);
        const stamp = response.modified ? " · PDF updated " + new Intl.DateTimeFormat("en-GB", {
          dateStyle:"short", timeStyle:"short"
        }).format(new Date(response.modified)) : "";
        if (response.status !== "checked") {
          const syncing = ["missing","syncing","stale","blank"].includes(response.status);
          let message = MESSAGES[response.status] || "Could not verify this page.";
          if (syncing) {
            message += " Open the book on your iPad to sync.";
            if (retryAllowed) {
              message += " Retrying in one minute.";
              retryTimer = setTimeout(() => check(false), 60000);
            }
          }
          status.setText("Page " + pageNumber + " · " + message + stamp);
          return;
        }
        const count = response.items.filter(item => item.verdict !== "unclear").length;
        const flagged = response.items.filter(item => item.verdict !== "correct");
        status.setText("Page " + pageNumber + stamp + " · Answers checked: " + count +
          (flagged.length ? "" : ". All legible answers are correct."));
        for (const item of flagged) {
          const row = result.createEl("section", {cls:"gh-answer",attr:{"data-verdict":item.verdict}});
          row.createEl("strong", {text:"Page " + pageNumber + " · " + (item.exercise || "Illegible exercise number")});
          const answer = row.createEl("p");answer.createEl("small", {text:"Written · "});
          answer.appendText(item.written || "Illegible");
          if (item.verdict === "unclear") row.createEl("p", {text:"Could not verify this answer from the handwriting."});
          else {
            const correction = row.createEl("p");correction.createEl("small", {text:"Correct · "});
            correction.createEl("strong", {text:item.correct});
          }
        }
      } catch (error) {
        if (token === session && box.isConnected && box.open) status.setText(error.message || "Could not check the page.");
      } finally {
        if (token === session) submit.disabled = false;
      }
    };
    void check(true);
  };
  return box;
}

module.exports = {renderHomework};
