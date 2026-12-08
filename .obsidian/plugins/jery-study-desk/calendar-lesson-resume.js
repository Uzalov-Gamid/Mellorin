const {createHash} = require("node:crypto");
const STOP = /^Где остановились(?:\s*\([^)]*\))?$/i;

function recorded(value) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T[\d:.+-]+Z?)?$/.exec(String(value || ""));
  if (!match) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function sectionBody(text, headings, heading) {
  const next = headings.find(item => item.position.start.line > heading.position.start.line && item.level <= heading.level);
  const lines = text.split(/\r?\n/).slice(heading.position.end.line + 1, next?.position.start.line);
  const body = lines.join("\n").replace(/<!--[\s\S]*?-->/g, "").trim();
  const remaining = body.split("\n").map(line => line.trim())
    .filter(line => line && !/^(?:[-*+] |\d+[.)] )?(?:\[[xX]\]|[✓✔])(?:\s|$)/.test(line));
  return remaining.some(line => !/^(?:[-—…]|нет|ничего|готово|вс[её] (?:готово|сделано|завершено|выполнено)|none|done)[.!…\s]*$/i.test(line));
}

async function targets(app, model) {
  const results = new Map(), contents = new Map(), folders = new Map();
  for (const [group, items] of Object.entries(model?.sections || {})) {
    for (const item of items) {
      if (!item.folder || !item.key || item.unverified || item.initial || item.resumeOpen === false || item.tick?.status > 0) continue;
      if (!folders.has(item.folder)) {
        const folder = app.vault.getAbstractFileByPath(item.folder);
        const files = (folder?.children || []).filter(file => file.extension === "md").map(file => {
          const metadata = app.metadataCache.getFileCache(file);
          const meta = metadata?.frontmatter;
          const time = recorded(meta?.recorded) ?? recorded(meta?.created) ?? recorded(file.name.slice(0,10));
          return {file, headings:metadata?.headings || [], key:meta?.study_key, time};
        });
        folders.set(item.folder,files);
      }
      const files = folders.get(item.folder);
      // Earlier SQL snapshots attached every stop to a fixed exercise. Wait for
      // a refreshed assignment, or resolve an independently keyed lesson note.
      const legacySql = /^sqlb1-ex\d{2}$/.test(item.key) && !item.resumeSource?.contentHash;
      const source = legacySql ? null : item.resumeSource;
      // The snapshot names an exact ordinary lesson. Newer unkeyed sessions in the
      // same folder invalidate a stale snapshot but cannot create a new link.
      const published = source && files.find(row => row.file.path === source.path && (!row.key || row.key === item.key));
      const publishedTime = published && (published.time ?? recorded(source.date));
      const unknownDates = files.filter(row => row !== published && !row.key && row.time != null &&
        /^\d{4}-\d{2}-\d{2}-/.test(row.file.name)).map(row => row.time);
      const cutoff = Math.max(-Infinity, ...unknownDates);
      const rows = files.filter(row => row.key === item.key && row.time != null);
      if (published && publishedTime != null && !rows.includes(published)) rows.push({...published,time:publishedTime});
      if (!rows.length) continue;
      const latest = Math.max(...rows.map(row => row.time));
      // An unassigned session at or after the last known one may supersede it.
      // An exact tie for the same exercise has no trustworthy order either.
      const current = rows.filter(row => row.time === latest);
      if (latest <= cutoff || current.length !== 1) continue;
      const row = current[0];
      const headings = row.headings.filter(h => STOP.test(h.heading));
      const heading = row.file.path === source?.path ? headings.find(h => h.heading === source.heading) : headings.at(-1);
      if (!heading || row.headings.filter(h => h.heading === heading.heading).length !== 1) continue;
      if (!contents.has(row.file.path)) contents.set(row.file.path,app.vault.cachedRead(row.file));
      const text = await contents.get(row.file.path);
      if (row.file.path === source?.path && source.contentHash &&
        createHash("sha256").update(text.replace(/\r\n?/g,"\n")).digest("hex") !== source.contentHash) continue;
      if (!sectionBody(text,row.headings,heading)) continue;
      const path = row.file.path + "#" + heading.heading;
      results.set(path,{path, group, title:item.title, time:row.time});
    }
  }
  return [...results.values()].sort((a,b) => b.time - a.time);
}

async function openTarget(calendar, target, mobile) {
  const app = calendar.app;
  // A note or its study status can change while the menu stays open.
  const available = await targets(app, await calendar.plugin.readModel());
  if (!available.some(row => row.path === target.path)) return false;
  const open = mode => app.workspace.openLinkText(target.path, "", mode);
  if (mobile) await open("tab");
  else {
    try { await open("window"); }
    catch { await open("tab"); }
  }
  return true;
}

function addMenu(calendar, menu, {Notice,Platform}) {
  const host = menu.createDiv({cls:"wc-lesson-resume"});
  host.hidden = true;
  let revision = 0;
  menu.addEventListener("toggle",async event => {
    if (event.target !== menu) return;
    const read = ++revision;
    host.hidden = true; host.empty();
    if (event.newState !== "open") return;
    try {
      const lessons = await targets(calendar.app,calendar.localModel);
      if (read !== revision || !host.isConnected || !lessons.length) return;
      host.hidden = false;
      const many = lessons.length > 1;
      const list = many ? host.createEl("details") : host;
      if (many) list.createEl("summary",{text:"Continue lesson…"});
      for (const target of lessons) {
        const date = new Date(target.time).toISOString().slice(0,10);
        const name = [target.group,target.title].filter(Boolean).join(" · ");
        const button = list.createEl("button",{cls:"wc-menu-action",text:many ? name+" · "+date : "Continue lesson · "+name,attr:{type:"button",title:name+" · "+date}});
        button.onclick = async () => {
          menu.hidePopover();
          try { if (!await openTarget(calendar,target,Platform.isMobile)) new Notice("The lesson continuation is no longer available."); }
          catch { new Notice("Could not open the lesson note."); }
        };
      }
    } catch { host.hidden = true; }
  });
}

module.exports = {targets,openTarget,addMenu};
