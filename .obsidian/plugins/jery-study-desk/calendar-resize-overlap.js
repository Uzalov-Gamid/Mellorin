// Report only time added by this gesture. Existing parallel work is intentional.
function addedOverlaps(peers, edge, entry, extension) {
  if (!(extension > 0)) return [];
  const start = edge === "start" ? Math.max(0, entry.start - extension) : entry.end;
  const end = edge === "start" ? entry.start : Math.min(1440, entry.end + extension);
  const hits = [];
  for (const peer of peers) {
    const other = peer.entry;
    if (other.allDay || (other.id === entry.id && other.at === entry.at)) continue;
    const from = Math.max(start, other.start), to = Math.min(end, other.end);
    if (to > from) hits.push({peer, from, minutes:to - from});
  }
  return hits.sort((a,b) => a.from - b.from || b.minutes - a.minutes);
}

function mount(cell, source, entry, edge) {
  const doc = cell.ownerDocument;
  const peers = [];
  for (const node of cell.querySelectorAll(".wc-event")) {
    if (node !== source && node.calendarEntry) {
      peers.push({node, entry:node.calendarEntry, title:node.querySelector(".wc-title")?.textContent || ""});
    }
  }
  let panel, width = 0, height = 0, measuredWidth = 0, previous = null, hits = [];

  function clear() {
    for (const {peer} of hits) peer.node.classList.remove("wc-resize-overlap");
    hits = [];
    panel?.remove();
    panel = null;
    previous = null;
  }

  function show(extension, x, y, viewport) {
    if (extension !== previous) {
      clear();
      previous = extension;
      hits = addedOverlaps(peers, edge, entry, extension);
      if (hits.length) {
        panel = doc.createElement("div");
        panel.className = "wc-resize-report";
        panel.setAttribute("role","status");
        const heading = doc.createElement("strong");
        heading.textContent = "Extra time overlaps";
        panel.append(heading);
        for (const [i,{peer,minutes}] of hits.entries()) {
          peer.node.classList.add("wc-resize-overlap");
          if (i >= 3) continue;
          const row = doc.createElement("div"), title = doc.createElement("span"), amount = doc.createElement("span");
          title.textContent = peer.title;
          amount.textContent = (minutes < 1 ? "<1" : Math.round(minutes)) + " min";
          row.append(title,amount); panel.append(row);
        }
        if (hits.length > 3) {
          const more = doc.createElement("small");
          more.textContent = "+" + (hits.length - 3) + " more";
          panel.append(more);
        }
        doc.body.append(panel);
        measuredWidth = 0;
      }
    }
    if (!panel) return;
    const left = Math.max(0,viewport.left) + 4, right = Math.min(doc.documentElement.clientWidth,viewport.right) - 4;
    const top = Math.max(0,viewport.top) + 4, bottom = Math.min(doc.documentElement.clientHeight,viewport.bottom) - 4;
    const available = Math.max(1,right - left);
    if (measuredWidth !== available) {
      panel.style.maxWidth = Math.min(292,available) + "px";
      width = panel.offsetWidth; height = panel.offsetHeight;
      measuredWidth = available;
    }
    const beside = x + 14 + width <= right ? x + 14 : x - 14 - width;
    const below = y + 14 + height <= bottom ? y + 14 : y - 14 - height;
    panel.style.left = Math.max(left,Math.min(right - width,beside)) + "px";
    panel.style.top = Math.max(top,Math.min(bottom - height,below)) + "px";
  }
  return {show, clear};
}

module.exports = {addedOverlaps, mount};
