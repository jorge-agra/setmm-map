const LEVELS = {
  setmm: ["database", "part", "chapter", "section", "subsection", "subsubsection"],
  msc: ["MSC 2020", "class", "subclass", "code"],
};
let DEFS = window.SETMM_DEFS || {};
let MSC = window.SETMM_MSC || { tree: { name: "MSC 2020 (msc.js missing)" }, byLabel: {}, names: {} };

// Both hierarchies, with ids unique across them.
let nid = 0;
const clipIds = new Map();
let TREES, full, setmmLeaf, mscLeaf;
function makeTrees(sections) {
  TREES = { setmm: d3.hierarchy(sections), msc: d3.hierarchy(MSC.tree) };
  for (const [hier, tree] of Object.entries(TREES)) tree.each(d => {
    d.id = hier + ":" + (d.data.id || JSON.stringify(d.ancestors().reverse().map(n => n.data.name)));
    if (!clipIds.has(d.id)) clipIds.set(d.id, nid++);
    d.clipId = clipIds.get(d.id);
  });
  full = TREES.setmm;
  setmmLeaf = new Map(full.leaves().map(l => [l.data.line, l]));
  mscLeaf = new Map();
  TREES.msc.each(n => {
    if (n.data.code === undefined || n.data.code === "") return;
    if (!n.children && (!mscLeaf.has(n.data.code) || n.data.name !== "(general)")) mscLeaf.set(n.data.code, n);
  });
}
makeTrees(window.SETMM);

// Theorem lists, each indexed by the leaf its theorems sit on in each hierarchy.
let REM = window.SETMM_MM100 || { theorems: [], missing: [] };
const LISTS = [
  { key: "mm100", name: "Metamath 100", cls: "l-mm100", on: true, data: REM,
    hint: "Metamath 100 (Freek Wiedijk's 100 theorems) proved in set.mm" },
  { key: "hl", name: "Highlights", cls: "l-hl", on: true, data: window.SETMM_HIGHLIGHTS || { theorems: [] },
    hint: "Hand-picked theorems (highlights.toml)" },
];
function indexLists() {
  for (const L of LISTS) {
    L.byLeaf = new Map();
    const add = (leaf, t) => { if (!leaf) return; if (!L.byLeaf.has(leaf)) L.byLeaf.set(leaf, []); L.byLeaf.get(leaf).push(t); };
    for (const t of L.data.theorems) { add(setmmLeaf.get(t.line), t); for (const c of t.msc) add(mscLeaf.get(c), t); }
  }
}
indexLists();
function listUnder(L, node) {
  return [...new Set(node.leaves().flatMap(l => L.byLeaf.get(l) || []))]
    .sort((a, b) => (a.n ?? 999) - (b.n ?? 999));
}
const activeLists = () => LISTS.filter(L => L.on);

// people: the Contributors heatmap, shown over the set.mm hierarchy (so months apply to it).
const state = { people: false, cell: null, peopleSort: null, hier: "setmm", view: "pack", depth: 2, metric: "all", focus: full, panel: null, sel: null,
                saved: { setmm: full, msc: TREES.msc } };
const LEVEL = () => LEVELS[state.hier];

const svg = d3.select("#chart");
const tip = d3.select("#tip");
const fmt = d3.format(",");

// MSC leaves carry refs (definitions) and p/a: counts of the set.mm sections mapped
// to that code, so a section with two codes counts in both.
function leafVal(d) {
  const m = state.metric;
  if (m === "defs") return d.refs ? d.refs.length : (DEFS[d.line] || []).length;
  if (m === "count") return 1;
  if (m === "p") return d.p || 0;
  if (m === "a") return d.a || 0;
  return (d.p || 0) + (d.a || 0);
}

// Subtree of `focus` cut at `depth` levels; cut nodes keep their full-subtree size.
function buildView() {
  const D = state.depth;
  const strip = (h, k) => ({
    src: h,
    children: (k < D && h.children) ? h.children.map(c => strip(c, k + 1)) : null,
  });
  const root = d3.hierarchy(strip(state.focus, 0), d => d.children)
    .each(n => {
      if (!n.children) n.data.v = n.data.src.copy().sum(x => x.children ? 0 : leafVal(x)).value;
    })
    .sum(d => d.children ? 0 : d.v);
  return root;
}

// Colour by the child of focus the node descends from; deeper = lighter.
function colorer(root) {
  const hue = id => {
    let hash = 0;
    for (const c of id) hash = ((hash * 31) + c.charCodeAt(0)) >>> 0;
    return d3.interpolateRainbow((hash % 360) / 360);
  };
  return d => {
    if (d.depth === 0) return "#eee";
    let a = d; while (a.depth > 1) a = a.parent;
    const c = d3.hsl(hue(a.data.src.id));
    c.s *= 0.55; c.l = Math.min(0.92, 0.55 + 0.1 * (d.depth - 1));
    return c;
  };
}

function displayName(name) { return name.replace(/^Mathbox for\s+/i, ""); }
function pathOf(h) { return h.ancestors().reverse().slice(1).map(a => displayName(a.data.name)); }

function showTip(ev, d) {
  const s = d.data.src, x = s.data;
  if (state.hier === "msc") {
    const refs = s.leaves().flatMap(l => l.data.refs || []);
    const uniq = new Set(refs.map(r => r.join(":"))).size;
    const sp = d3.sum(s.leaves(), l => l.data.p || 0), sa = d3.sum(s.leaves(), l => l.data.a || 0);
    tip.style("display", "block").html(
      `<div class="path">${pathOf(s).slice(0, -1).join(" › ") || "&nbsp;"}</div>` +
      `<b>${esc(leafTitle(s))}</b> <span class="path">(${LEVEL()[s.depth] || "level " + s.depth})</span><br>` +
      `${fmt(sp)} $p · ${fmt(sa)} $a · ${fmt(uniq)} definition${uniq === 1 ? "" : "s"}` +
      (s.children ? ` · ${s.children.length} children` : "") + remTip(s));
    moveTip(ev); return;
  }
  const agg = s.copy().sum(n => n.children ? 0 : (n.p || 0) + (n.a || 0)).value;
  const p = s.copy().sum(n => n.children ? 0 : (n.p || 0)).value;
  tip.style("display", "block").html(
    `<div class="path">${pathOf(s).slice(0, -1).join(" › ") || "&nbsp;"}</div>` +
    `<b>${esc(displayName(x.name))}</b> <span class="path">(${LEVEL()[s.depth] || "level " + s.depth}, line ${fmt(x.line)})</span><br>` +
    `${fmt(agg)} statements · ${fmt(p)} $p · ${fmt(agg - p)} $a` +
    (s.children ? ` · ${s.children.length} children` : "") + changeTip(s) + remTip(s));
  moveTip(ev);
}
function remTip(s) {
  return activeLists().map(L => {
    const r = listUnder(L, s); if (!r.length) return "";
    const names = r.slice(0, 4).map(t => esc(t.title)).join("; ") + (r.length > 4 ? "; …" : "");
    return `<br>${L.name} (${r.length}): ${names}`;
  }).join("");
}
function moveTip(ev) {
  const w = tip.node().offsetWidth, h = tip.node().offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + w > innerWidth) x = ev.clientX - w - 14;
  if (y + h > innerHeight) y = ev.clientY - h - 14;
  tip.style("left", x + "px").style("top", y + "px");
}
function hideTip() { tip.style("display", "none"); }

function drill(src) {
  if (!src.children) { state.sel = src; openPanel(src); highlight(); return; }
  state.focus = src; state.sel = null; render(true);
}

// ---- definitions panel ----
const esc = s => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// set.mm comment markup: ` math ` and ~ label
function markup(s) {
  return esc(s).split("`").map((part, i) => i % 2 ? `<code>${part.trim()}</code>`
    : part.replace(/~ (\S+)/g, '<span class="ref">$1</span>')).join("");
}
// Entries: { d: [label, statement, comment], line, i } — line/i locate it in DEFS.
function entriesOf(leaf) {
  if (leaf.data.refs) return leaf.data.refs.map(([line, i]) => ({ d: DEFS[line][i], line, i }));
  return (DEFS[leaf.data.line] || []).map((d, i) => ({ d, line: leaf.data.line, i }));
}
function defsUnder(node) {
  return node.leaves().map(l => ({ leaf: l, defs: entriesOf(l) })).filter(g => g.defs.length);
}
function leafTitle(n) {
  return (n.data.name === "(general)" || n.data.name === "(intro)") && n.parent
    ? `${displayName(n.parent.data.name)} ${n.data.name}` : displayName(n.data.name);
}
// Switch hierarchy and show `leaf` selected with its definitions.
function jumpTo(hier, leaf) {
  if (!leaf) return;
  const ancestors = leaf.ancestors().map(n => n.id);
  setHier(hier, false);
  const byId = new Map(TREES[hier].descendants().map(n => [n.id, n]));
  leaf = ancestors.map(id => byId.get(id)).find(Boolean);
  if (!leaf) return;
  state.focus = leaf.parent || leaf; state.sel = leaf;
  render(true); openPanel(leaf); highlight();
}
function openPanel(node) {
  state.panel = node; state.cell = null;
  showPanel();
}
function showPanel() {
  d3.select("#p-filter").property("value", "")
    .attr("placeholder", state.cell ? "Filter by section title…" : "Filter by label, statement or comment…");
  fillPanel();
  const a = d3.select("#panel");
  if (!a.classed("open")) {
    a.classed("open", true);
    if (reducedMotion.matches) queueMicrotask(() => render(false));
  }
}
function closePanel() {
  state.panel = null; state.sel = null; state.cell = null; markCell();
  d3.select("#panel").classed("open", false); highlight();
  if (reducedMotion.matches) queueMicrotask(() => render(false));
}
function fillPanel() {
  if (state.cell) { fillCell(); return; }
  const node = state.panel; if (!node) return;
  const q = d3.select("#p-filter").property("value").trim().toLowerCase();
  const groups = defsUnder(node).map(g => ({ leaf: g.leaf,
    defs: q ? g.defs.filter(e => e.d.join(" ").toLowerCase().includes(q)) : g.defs })).filter(g => g.defs.length);
  const total = d3.sum(groups, g => g.defs.length);
  d3.select("#p-title").text(leafTitle(node));
  d3.select("#p-sub").text(`${pathOf(node).slice(0, -1).join(" › ")} — ${total} definition${total === 1 ? "" : "s"}` +
    (node.children ? ` in ${groups.length} section${groups.length === 1 ? "" : "s"}` : ""));
  const list = d3.select("#p-list").html("");
  let nrem = 0; const tags = [];
  for (const L of activeLists()) {
    const rems = listUnder(L, node).filter(t => !q || [t.title, t.label, t.stmt, t.comment, t.note].join(" ").toLowerCase().includes(q));
    if (!rems.length) continue;
    nrem += rems.length; tags.push(`${rems.length} ${L.name}`);
    list.append("h3").attr("class", "rem " + L.cls).text(`${L.name} (${rems.length})`);
    for (const t of rems) remEntry(list, t, L);
  }
  const rems = { length: nrem };
  if (!node.parent && !q && REM.missing.length && LISTS[0].on) {
    const det = list.append("details").attr("class", "missing");
    det.append("summary").text(`${REM.missing.length} of the Metamath 100 not (yet) in set.mm`);
    det.append("div").text(REM.missing.map(([n, t]) => `#${n} ${t}`).join(" · "));
  }
  d3.select("#p-sub").text(d3.select("#p-sub").text() + (tags.length ? " · " + tags.join(" · ") : ""));
  if (!groups.length) { if (!rems.length) list.append("div").attr("class", "empty").text(q ? "No match." : "No df- definitions here."); return; }
  if (rems.length) list.append("h3").text(`Definitions (${total})`).style("cursor", "default");
  for (const g of groups) {
    if (node.children) list.append("h3").text(leafTitle(g.leaf)).attr("title", "Show only this section")
      .on("click", () => { state.sel = g.leaf; openPanel(g.leaf); highlight(); });
    for (const { d: [lbl, math, cm], line } of g.defs) {
      const el = list.append("div").attr("class", "def");
      el.append("div").attr("class", "lbl").text(lbl);
      el.append("div").attr("class", "math").text(math);
      const meta = el.append("div").attr("class", "meta");
      if (state.hier === "setmm") {
        const codes = MSC.byLabel[lbl] || [];
        meta.append("span").text(codes.length ? "MSC" : "MSC: none");
        for (const c of codes) meta.append("span").attr("class", "chip").text(c)
          .attr("title", (MSC.names[c] || "") + " — show in MSC view")
          .on("click", () => jumpTo("msc", mscLeaf.get(c)));
      } else {
        const sl = setmmLeaf.get(line);
        if (sl) meta.append("span").attr("class", "loc").attr("title", "Show in set.mm view")
          .text("set.mm: " + pathOf(sl).filter(x => x !== "(intro)").slice(1).join(" › "))
          .on("click", () => jumpTo("setmm", sl));
        const other = (MSC.byLabel[lbl] || []).filter(c => !g.leaf.data.code || c !== g.leaf.data.code);
        if (other.length) meta.append("span").text("also");
        for (const c of other) meta.append("span").attr("class", "chip").text(c)
          .attr("title", MSC.names[c] || "").on("click", () => jumpTo("msc", mscLeaf.get(c)));
      }
      if (cm) { const det = el.append("details"); det.append("summary").text("comment");
                det.append("div").attr("class", "cm").html(markup(cm)); }
    }
  }
  list.node().scrollTop = 0;
}
function remEntry(list, t, L) {
  const el = list.append("div").attr("class", "def rem " + L.cls);
  const h = el.append("div");
  if (t.n != null) h.append("span").attr("class", "num").text("#" + t.n);
  h.append("span").attr("class", "ttl").text(t.title);
  if (state.hier === "setmm" && t.new) h.append("span").attr("class", "new-tag").text("new this month");
  el.append("div").attr("class", "lbl").text(t.label + (t.also.length ? "   (also " + t.also.join(", ") + ")" : ""));
  el.append("div").attr("class", "math").text(t.stmt);
  if (t.note) el.append("div").attr("class", "note").text(t.note);
  const meta = el.append("div").attr("class", "meta");
  const sl = setmmLeaf.get(t.line);
  if (state.hier === "msc" && sl) meta.append("span").attr("class", "loc").attr("title", "Show in set.mm view")
    .text("set.mm: " + pathOf(sl).filter(x => x !== "(intro)").slice(1).join(" › "))
    .on("click", () => jumpTo("setmm", sl));
  if (state.hier === "setmm") meta.append("span").text(t.msc.length ? "MSC" : "MSC: none");
  for (const c of t.msc) meta.append("span").attr("class", "chip").text(c)
    .attr("title", (MSC.names[c] || "") + " — show in MSC view").on("click", () => jumpTo("msc", mscLeaf.get(c)));
  if (t.comment) { const det = el.append("details"); det.append("summary").text("comment");
                   det.append("div").attr("class", "cm").html(markup(t.comment)); }
}
function highlight() {
  svg.selectAll("g.layer g").classed("sel", d => state.sel && d.data.src === state.sel);
}
// Panel follows the focus once the view is at the last level.
function syncPanel() {
  if (state.focus.height === 1) {
    if (!state.sel || state.sel.parent !== state.focus) state.sel = null;
    openPanel(state.sel || state.focus);
  } else if (state.panel && !(state.sel && (state.sel.ancestors().includes(state.focus) ||
                                            state.focus.ancestors().includes(state.sel)))) {
    closePanel();
  }
}
d3.select("#panel .close").on("click", closePanel);
d3.select("#p-filter").on("input", fillPanel);
d3.select("#panel").on("transitionend", ev => { if (ev.propertyName === "width" && !state.people) render(false); });

function crumbs() {
  const el = d3.select("#crumbs").html("");
  const anc = state.focus.ancestors().reverse();
  anc.forEach((a, i) => {
    if (i) el.append("span").attr("class", "sep").text("›");
    if (i === anc.length - 1) el.append("span").attr("class", "cur").text(displayName(a.data.name));
    else el.append("a").text(displayName(a.data.name)).on("click", () => { state.focus = a; render(true); });
  });
}

function depthOptions() {
  const maxD = Math.max(1, state.focus.height);
  if (state.depth > maxD) state.depth = maxD;
  const sel = d3.select("#depth");
  sel.selectAll("option").data(d3.range(1, maxD + 1)).join("option")
    .attr("value", d => d).text(d => `${d} — ${LEVEL()[state.focus.depth + d] || "level " + (state.focus.depth + d)}`);
  sel.property("value", state.depth);
}

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let frameDuration = 0;
function motion(selection) {
  selection.interrupt("layout");
  return frameDuration ? selection.transition("layout").duration(frameDuration).ease(d3.easeCubicInOut) : selection;
}
function render(animate) {
  if (state.people) { renderPeople(); return; }
  depthOptions(); crumbs(); hideTip();
  if (animate) syncPanel();
  const { width, height } = svg.node().getBoundingClientRect();
  if (!width || !height) return;
  frameDuration = animate && !reducedMotion.matches ? 700 : 0;
  svg.attr("viewBox", [0, 0, width, height]);
  const root = buildView(), color = colorer(root);
  d3.select("#chart-empty").property("hidden", root.value > 0);
  if (!(root.value > 0)) { svg.selectAll("g.layer").remove(); return; }
  const g = svg.selectAll("g.layer").data([state.view]).join("g").attr("class", "layer");
  if (g.attr("data-view") !== state.view) g.selectAll("*").remove();
  g.attr("data-view", state.view);
  (state.view === "pack" ? drawPack : drawTreemap)(g, root, color, width, height);
  highlight();
}
function changeClass(src) {
  if (state.hier !== "setmm") return "";
  const c = src.data.change;
  return c?.new ? " new-area" : c?.delta > 0 ? " growing" : "";
}
function bind(sel) {
  sel.attr("class", d => "node" + (d.data.src.children && d.depth > 0 ? "" : " leafy") + changeClass(d.data.src))
     .on("mouseenter", showTip).on("mousemove", moveTip).on("mouseleave", hideTip)
     .on("click", (ev, d) => { ev.stopPropagation();
       if (d.depth > 0) drill(d.data.src);
       else if (state.focus.parent) { state.focus = state.focus.parent; state.sel = null; render(true); } });
}
function joinNodes(g, data, position) {
  const node = g.selectAll("g.node").data(data, d => d.data.src.id).join(
    enter => enter.append("g").attr("class", "node").attr("transform", position).style("opacity", 0),
    update => update,
    exit => { motion(exit).style("opacity", 0).remove(); }
  ).order();
  motion(node).attr("transform", position).style("opacity", 1);
  // Retain shapes for interpolation; rebuild text and pills against the new data.
  node.selectAll("text, clipPath, g.mb, .change-ring").remove();
  bind(node);
  return node;
}
function drawPack(g, root, color, W, H) {
  const size = Math.max(1, Math.min(W, H) - 10);
  d3.pack().size([size, size]).padding(d => d.depth === 0 ? 6 : 3)(root);
  motion(g).attr("transform", `translate(${(W - size) / 2},${(H - size) / 2})`);
  const node = joinNodes(g, root.descendants(), d => `translate(${d.x},${d.y})`);
  const circle = node.selectAll("circle.n").data(d => [d]).join("circle").attr("class", "n");
  motion(circle).attr("r", d => d.r).attr("fill", color).attr("fill-opacity", d => d.children ? 0.55 : 0.95);
  node.filter(d => d.depth > 0 && changeClass(d.data.src)).append("circle")
    .attr("class", "change-ring").attr("r", d => d.r);
  node.filter(d => !d.children && d.r > 18).append("text")
    .attr("text-anchor", "middle").attr("dy", "0.35em")
    .style("font-size", d => Math.min(13, Math.max(8, d.r / 4)) + "px")
    .text(d => clip(displayName(d.data.src.data.name), Math.floor(d.r / 3.2)));
  badges(node.filter(d => !d.children && d.depth > 0 && d.r > 6), d => [0, -d.r + Math.min(9, d.r * 0.5)]);
}
function openRem(src) { state.sel = src; openPanel(src); highlight(); }

// One count pill per box: distinct theorems across the active lists.
// Vivid when at least one of them is a Metamath 100 theorem.
function badges(sel, at) {
  sel.each(function (d) {
    const per = activeLists().map(L => [L, listUnder(L, d.data.src)]);
    const all = new Set(per.flatMap(([, ts]) => ts.map(t => t.label)));
    if (!all.size) return;
    const n100 = per.filter(([L]) => L.key === "mm100").reduce((k, [, ts]) => k + ts.length, 0);
    const fresh = new Set(per.flatMap(([, ts]) => ts.filter(t => t.new).map(t => t.label))).size;
    const [ax, ay] = at(d), w = 12 + 6 * String(all.size).length;
    const b = d3.select(this).append("g").attr("class", "mb pill" + (n100 ? " hot" : "") + (state.hier === "setmm" && per.some(([, ts]) => ts.some(t => t.new)) ? " fresh" : ""))
      .attr("transform", `translate(${ax},${ay})`)
      .on("click", ev => { ev.stopPropagation(); openRem(d.data.src); });
    b.append("title").text(`${all.size} theorem${all.size === 1 ? "" : "s"}: ` +
      per.filter(([, ts]) => ts.length).map(([L, ts]) => `${ts.length} ${L.name}`).join(", ") +
      (state.hier === "setmm" && fresh ? ` · ${fresh} new this month` : "") + " — click to list");
    b.append("rect").attr("class", "badgebg").attr("rx", 6.5).attr("x", -w / 2).attr("y", -6.5).attr("width", w).attr("height", 13);
    b.append("text").attr("class", "badge").attr("text-anchor", "middle").attr("dy", "0.35em").style("font-size", "10px").text(all.size);
  });
}

function drawTreemap(g, root, color, W, H) {
  d3.treemap().size([W, H]).tile(d3.treemapSquarify.ratio(1.3))
    .paddingOuter(3).paddingTop(d => d.depth > 0 ? 16 : 3).paddingInner(1).round(true)(root);
  motion(g).attr("transform", "translate(0,0)");
  const node = joinNodes(g, root.descendants().filter(d => d.depth > 0), d => `translate(${d.x0},${d.y0})`);
  const rect = node.selectAll("rect.n").data(d => [d]).join("rect").attr("class", "n");
  motion(rect).attr("width", d => Math.max(0, d.x1 - d.x0)).attr("height", d => Math.max(0, d.y1 - d.y0)).attr("fill", color);
  node.filter(d => changeClass(d.data.src)).append("rect").attr("class", "change-ring")
    .attr("width", d => Math.max(0, d.x1 - d.x0)).attr("height", d => Math.max(0, d.y1 - d.y0));
  node.append("clipPath").attr("id", d => "c" + d.data.src.clipId)
    .append("rect").attr("width", d => Math.max(0, d.x1 - d.x0 - 2)).attr("height", d => Math.max(0, d.y1 - d.y0));
  node.filter(d => (d.x1 - d.x0) > 30 && (d.y1 - d.y0) > 13).append("text").attr("class", "t-tm")
    .attr("clip-path", d => `url(#c${d.data.src.clipId})`)
    .attr("x", 4).attr("y", 12)
    .style("font-weight", d => d.children ? 600 : 400)
    .each(function (d) {
      const t = d3.select(this), w = d.x1 - d.x0 - 8, h = d.y1 - d.y0 - 2;
      // Group headers sit in the 16px top band: one line, clipped.
      if (d.children) { t.text(displayName(d.data.src.data.name)); return; }
      const maxLines = Math.max(1, Math.floor((h - 2) / LINE_H));
      const lines = wrap(displayName(d.data.src.data.name), w, maxLines - 1 || 1);
      if (lines.length < maxLines) lines.push(fmt(d.value));
      lines.forEach((ln, i) => t.append("tspan").attr("x", 4).attr("dy", i ? LINE_H : 0)
        .attr("fill-opacity", i === lines.length - 1 && ln === fmt(d.value) ? 0.6 : 1).text(ln));
    });
  badges(node.filter(d => !d.children && (d.x1 - d.x0) > 26 && (d.y1 - d.y0) > 14),
         d => [d.x1 - d.x0 - 14, d.y1 - d.y0 - 9]);
}

// Greedy word wrap into at most maxLines lines of width w (px); last line gets "…" if cut.
const LINE_H = 12;
const measureCtx = document.createElement("canvas").getContext("2d");
measureCtx.font = "11px system-ui, sans-serif";
const textW = s => measureCtx.measureText(s).width;
function wrap(text, w, maxLines) {
  const words = text.split(/\s+/), lines = [];
  let cur = "";
  for (let i = 0; i < words.length; i++) {
    const tryLine = cur ? cur + " " + words[i] : words[i];
    if (textW(tryLine) <= w || !cur) { cur = tryLine; continue; }
    lines.push(cur); cur = words[i];
    if (lines.length === maxLines) { cur = null; break; }
  }
  if (cur !== null) lines.push(cur);
  const cut = lines.length > maxLines || cur === null;
  lines.length = Math.min(lines.length, maxLines);
  // Ellipsize the last line if truncated or too wide.
  let last = lines[lines.length - 1];
  if (cut || textW(last) > w) {
    while (last.length > 1 && textW(last + "…") > w) last = last.slice(0, -1);
    lines[lines.length - 1] = last + "…";
  }
  return lines;
}

// ---- Contributors: mathbox authors x MSC class ----
// A section counts once in each distinct class of its codes, so a row's cells can
// add up to more than its total.
function peopleRows() {
  const rows = [];
  full.each(n => {
    if (!/^Mathbox for\s/i.test(n.data.name)) return;
    const row = { node: n, name: displayName(n.data.name), total: 0, cells: new Map() };
    for (const leaf of n.leaves()) {
      const v = leafVal(leaf.data);
      if (!v) continue;
      row.total += v;
      const classes = new Set((MSC.sections?.[leaf.data.line] || []).map(c => c.slice(0, 2)));
      for (const c of classes.size ? classes : ["?"]) {
        if (!row.cells.has(c)) row.cells.set(c, { v: 0, leaves: [] });
        const cell = row.cells.get(c);
        cell.v += v; cell.leaves.push(leaf);
      }
    }
    if (row.total) rows.push(row);
  });
  return rows;
}
function className(c) {
  const n = (TREES.msc.children || []).find(n => n.data.code === c);
  return n ? n.data.name.replace(/^\d\d\s+/, "") : "Unclassified";
}
const metricUnit = () => ({ all: "statements", p: "theorems ($p)", a: "axioms/definitions ($a)",
                            defs: "definitions", count: "sections" })[state.metric];
const shortNum = v => v < 1000 ? String(v) : (v / 1000).toFixed(1) + "k";
function renderPeople() {
  hideTip();
  const rows = peopleRows();
  const classes = [...new Set(rows.flatMap(r => [...r.cells.keys()]))].sort((a, b) => (a === "?") - (b === "?") || d3.ascending(a, b));
  if (state.peopleSort && !classes.includes(state.peopleSort)) state.peopleSort = null;
  const by = state.peopleSort, val = r => by ? r.cells.get(by)?.v || 0 : r.total;
  rows.sort((a, b) => val(b) - val(a) || b.total - a.total || d3.ascending(a.name, b.name));
  d3.select("#crumbs").html("").append("span")
    .text(`${rows.length} mathbox authors × MSC class, in ${metricUnit()}` +
      (by ? ` · sorted by ${by} ${className(by)}` : "") + " · work already moved to the main part of set.mm is not credited");
  const max = d3.max(rows, r => d3.max([...r.cells.values()], c => c.v)) || 1;
  const shade = v => 0.08 + 0.92 * Math.log1p(v) / Math.log1p(max);
  const box = d3.select("#people"), at = [box.node().scrollLeft, box.node().scrollTop];
  const table = box.html("").append("table");
  const head = table.append("thead").append("tr");
  const sortBy = c => () => { state.peopleSort = c; renderPeople(); };
  head.append("th").attr("class", "who").attr("scope", "col").text("Author");
  head.append("th").attr("class", "sum").attr("scope", "col").attr("aria-sort", by ? null : "descending")
    .append("button").attr("class", by ? null : "on").attr("title", "Sort by total").text("Total").on("click", sortBy(null));
  for (const c of classes) head.append("th").attr("scope", "col").attr("aria-sort", by === c ? "descending" : null)
    .append("button").attr("class", by === c ? "on" : null)
    .attr("title", `${c} ${className(c)} — sort authors by this area`).text(`${c} ${clip(className(c), 26)}`).on("click", sortBy(c));
  const tr = table.append("tbody").selectAll("tr").data(rows).join("tr");
  tr.append("th").attr("class", "who").attr("scope", "row").append("button").text(r => r.name)
    .attr("title", "Show this mathbox in the set.mm view").on("click", (ev, r) => showArea(r.node));
  tr.append("td").attr("class", "sum").text(r => fmt(r.total));
  tr.each(function (r) {
    for (const c of classes) {
      const cell = r.cells.get(c), td = d3.select(this).append("td");
      if (!cell) continue;
      const s = shade(cell.v), label = `${r.name} — ${c} ${className(c)}: ${fmt(cell.v)} ${metricUnit()}`;
      td.append("button").datum({ name: r.name, cls: c }).attr("class", "cell").attr("title", label).attr("aria-label", label)
        .style("background", d3.interpolateBlues(s)).style("color", s > 0.55 ? "#fff" : "#222")
        .text(shortNum(cell.v)).on("click", (ev, d) => { state.panel = null; state.cell = d; showPanel(); markCell(); });
    }
  });
  if (!rows.length) box.append("div").attr("class", "empty").text("No mathbox statements for this metric.");
  box.node().scrollLeft = at[0]; box.node().scrollTop = at[1];
  if (state.cell) fillCell();
  markCell();
}
function markCell() {
  d3.selectAll("#people .cell").classed("sel", d => !!state.cell && d.name === state.cell.name && d.cls === state.cell.cls);
}
// Leave Contributors with `node` (a set.mm area) in focus.
function showArea(node) {
  setHier("setmm", false);
  state.focus = node; state.sel = null;
  render(true);
}
// Panel for one heatmap cell: that author's sections in that class.
function fillCell() {
  const { name, cls } = state.cell, q = d3.select("#p-filter").property("value").trim().toLowerCase();
  const row = peopleRows().find(r => r.name === name), all = row?.cells.get(cls)?.leaves || [];
  const title = l => l.ancestors().reverse().slice(row.node.depth + 1).map(n => n.data.name).join(" › ") || "(whole mathbox)";
  const leaves = all.filter(l => !q || title(l).toLowerCase().includes(q))
    .sort((a, b) => leafVal(b.data) - leafVal(a.data));
  d3.select("#p-title").text(name);
  d3.select("#p-sub").text(`${cls} ${className(cls)} — ${all.length} section${all.length === 1 ? "" : "s"}, ` +
    `${fmt(d3.sum(all, l => leafVal(l.data)))} ${metricUnit()}`);
  const list = d3.select("#p-list").html("");
  if (!leaves.length) { list.append("div").attr("class", "empty").text(q ? "No match." : "Nothing here in this snapshot."); return; }
  for (const l of leaves) {
    const def = list.append("div").attr("class", "def");
    def.append("button").attr("class", "area").attr("title", "Show in set.mm view").text(title(l)).on("click", () => jumpTo("setmm", l));
    const codes = MSC.sections?.[l.data.line] || [];
    def.append("div").attr("class", "meta").text(`${fmt(leafVal(l.data))} ${metricUnit()}` + (codes.length ? " · " + codes.join(", ") : ""));
  }
}

function clip(s, n) { return s.length <= n ? s : s.slice(0, Math.max(1, n - 1)) + "…"; }

// Controls
function setHier(h, rerender = true) {
  const mode = h, people = h === "people";
  if (people) h = "setmm";
  if (people !== state.people) {
    if (state.panel || state.cell) closePanel();
    state.people = people;
    d3.select("body").classed("people", people);
    d3.selectAll("#hier button").classed("on", function () { return this.dataset.h === mode; });
    if (h === state.hier) { if (rerender) render(true); return; }
  }
  if (h === state.hier) return;
  stopPlayback();
  timeline.request++;
  timeline.pending = false;
  timeline.error = "";
  timeline.requested = timeline.index;
  state.saved[state.hier] = state.focus;
  if (state.panel) closePanel();
  state.hier = h; state.focus = state.saved[h]; state.sel = null;
  if (timeline.ready) installDataset(h === "msc" ? timeline.latest : timeline.current);
  d3.selectAll("#hier button").classed("on", function () { return this.dataset.h === mode; });
  d3.select("#metric-l").attr("title", h === "msc"
    ? "MSC view: $p/$a are counted per set.mm section, so a section with two codes counts in both" : null);
  updateTimeline();
  if (rerender) render(true);
}
d3.selectAll("#hier button").on("click", function () { setHier(this.dataset.h); });
for (const L of LISTS) {
  const lab = d3.select("#lists").append("label").attr("class", L.cls).attr("title", L.hint)
    .style("margin-right", "10px").style("cursor", "pointer");
  lab.append("input").attr("type", "checkbox").property("checked", L.on).style("vertical-align", "middle")
    .on("change", function () { L.on = this.checked; render(true); if (state.panel) fillPanel(); updateTimeline(); });
  lab.append("span").text(L.name);
}
d3.select("#remlist").on("click", () => openRem(state.focus));
d3.selectAll("#view button").on("click", function () {
  state.view = this.dataset.v;
  d3.selectAll("#view button").classed("on", function () { return this.dataset.v === state.view; });
  render(true);
});
d3.select("#depth").on("change", function () { state.depth = +this.value; render(true); });
d3.select("#metric").on("change", function () { state.metric = this.value; render(true); });
svg.on("click", () => { if (state.focus.parent) { state.focus = state.focus.parent; render(true); } });
addEventListener("keydown", e => {
  if (e.target.tagName === "INPUT") { if (e.key === "Escape") e.target.blur(); return; }
  if (state.people) { if (e.key === "Escape" && state.cell) closePanel(); return; }
  if (e.key === "Escape" && state.panel && state.focus.height !== 1) { closePanel(); return; }
  if ((e.key === "Backspace" || e.key === "Escape") && state.focus.parent) { state.focus = state.focus.parent; render(true); }
});
addEventListener("resize", () => { if (!state.people) render(false); });

// Monthly history is independent of MSC, which always uses the latest source.
const timeline = { ready: false, manifest: null, index: 0, requested: 0, current: null, latest: null,
                   cache: new Map(), request: 0, pending: false, playing: false, timer: null, error: "" };
function remap(node, tree) {
  if (!node) return null;
  const byId = new Map(tree.descendants().map(n => [n.id, n]));
  return node.ancestors().map(n => byId.get(n.id)).find(Boolean) || tree;
}
function installDataset(data) {
  const old = { ...state.saved, [state.hier]: state.focus }, panel = state.panel, selected = state.sel;
  DEFS = data.defs; MSC = data.msc; REM = data.mm100;
  LISTS[0].data = REM; LISTS[1].data = data.highlights;
  makeTrees(data.sections); indexLists();
  state.saved = { setmm: remap(old.setmm, TREES.setmm), msc: remap(old.msc, TREES.msc) };
  state.focus = state.saved[state.hier];
  state.sel = remap(selected, TREES[state.hier]);
  state.panel = remap(panel, TREES[state.hier]);
  if (state.panel) fillPanel();
}
function monthName(date) {
  return new Date(date).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}
function signed(n) { return (n > 0 ? "+" : "") + fmt(n); }
function changeTip(node) {
  const c = node.data.change;
  if (!c || state.hier !== "setmm" || !timeline.current?.previous) return "";
  return `<br>${c.new ? "New area · " : ""}${signed(c.delta)} statements since ${monthName(timeline.current.previous)}` +
    `<br>${fmt(c.added)} added · ${fmt(c.removed)} removed` +
    (c.movedIn || c.movedOut ? ` · ${fmt(c.movedIn)} moved in · ${fmt(c.movedOut)} moved out` : "");
}
function updateTimeline() {
  if (!timeline.ready) return;
  const msc = state.hier === "msc", snapshots = timeline.manifest.snapshots;
  const snapshot = msc ? timeline.latest : timeline.current;
  d3.select("#month").attr("max", snapshots.length - 1).property("value", timeline.requested)
    .property("disabled", msc).attr("aria-valuetext", monthName(snapshots[timeline.requested].date));
  d3.select("#month-label").text(msc ? "Latest database" : monthName(snapshot.date));
  d3.select("#prev-month").property("disabled", msc || timeline.requested === 0);
  d3.select("#next-month").property("disabled", msc || timeline.requested === snapshots.length - 1);
  d3.select("#play-history").property("disabled", msc || snapshots.length < 2).text(timeline.playing ? "Pause" : "Play");
  const stats = snapshot.stats || {
    p: d3.sum(full.leaves(), n => n.data.p), a: d3.sum(full.leaves(), n => n.data.a),
    defs: Object.values(DEFS).reduce((n, ds) => n + ds.length, 0),
  };
  d3.select("#snapshot-stats").text(`${fmt(stats.p)} $p · ${fmt(stats.a)} $a · ${fmt(stats.defs)} definitions · ` +
    `${snapshot.mm100.theorems.filter(t => t.n != null).length}/100 · source ${snapshot.sourceDate.slice(0, 10)} · ${snapshot.commit.slice(0, 8)}.`);
  d3.select("#timeline-status").classed("error", !!timeline.error).text(timeline.error || (msc
    ? "History available in set.mm view. MSC uses the latest database."
    : timeline.pending ? `Loading ${monthName(snapshots[timeline.requested].date)}…`
    : snapshot.previous ? `State on ${snapshot.date} (UTC); changes since ${snapshot.previous}.`
    : `State on ${snapshot.date} (UTC); baseline snapshot.`));
  d3.select("#change-key").style("display", msc ? "none" : null);
  d3.select("#changes-toggle").property("disabled", msc || !snapshot.previous);
  fillChanges();
}
function fillChanges() {
  const list = d3.select("#changes-list").html("");
  const expanded = d3.select("#changes-toggle").attr("aria-expanded") === "true";
  list.property("hidden", !expanded || state.hier === "msc" || !timeline.current?.previous);
  if (state.hier === "msc" || !timeline.current?.previous) return;
  const add = (text, action) => list.append("li").append("button").text(text).on("click", action);
  let count = 0;
  for (const L of activeLists()) for (const t of L.data.theorems.filter(t => t.new)) {
    count++;
    add(`New ${L.name}: ${t.title} (${t.label})`, () => {
      stopPlayback();
      setHier("setmm", false);
      const leaf = setmmLeaf.get(t.line);
      if (leaf) { state.focus = leaf.parent || leaf; state.sel = leaf; render(true); openPanel(leaf); highlight(); }
    });
  }
  const changed = full.leaves().filter(n => {
    const c = n.data.change;
    return c && (c.new || c.delta || c.added || c.removed || c.movedIn || c.movedOut);
  }).sort((a, b) => (b.data.change.new - a.data.change.new) || b.data.change.delta - a.data.change.delta);
  for (const node of changed) {
    count++;
    const c = node.data.change;
    const text = `${c.new ? "New area · " : ""}${pathOf(node).join(" › ")}: ${signed(c.delta)} statements` +
      ` (${c.added} added, ${c.removed} removed${c.movedIn || c.movedOut ? `, ${c.movedIn} moved in, ${c.movedOut} moved out` : ""})`;
    add(text, () => { stopPlayback(); setHier("setmm", false); state.focus = node.parent || node; state.sel = node; render(true); openPanel(node); highlight(); });
  }
  for (const node of timeline.current.removedSections || []) {
    count++;
    list.append("li").attr("class", "removed-area").text(`Area no longer present: ${JSON.parse(node.id).slice(1).map(displayName).join(" › ")} (${node.total} statements previously)`);
  }
  if (!count) list.append("li").text("No changes in tracked statements or notable theorems this month.");
}
async function loadJSON(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}
function loadMonth(index) {
  if (!timeline.cache.has(index)) {
    const promise = loadJSON("history/" + timeline.manifest.snapshots[index].file)
      .catch(error => { timeline.cache.delete(index); throw error; });
    timeline.cache.set(index, promise);
  }
  return timeline.cache.get(index);
}
async function selectMonth(index, updateURL = true) {
  if (!timeline.ready || state.hier !== "setmm") return false;
  index = Math.max(0, Math.min(timeline.manifest.snapshots.length - 1, index));
  const request = ++timeline.request;
  timeline.requested = index; timeline.pending = true; timeline.error = ""; updateTimeline();
  try {
    const data = await loadMonth(index);
    if (request !== timeline.request || state.hier !== "setmm") return false;
    timeline.index = index; timeline.current = data; timeline.pending = false;
    installDataset(data); render(true); updateTimeline();
    if (updateURL) {
      const url = new URL(location.href); url.searchParams.set("month", data.date.slice(0, 7));
      window.history.replaceState(null, "", url);
    }
    return true;
  } catch (error) {
    if (request !== timeline.request) return false;
    timeline.pending = false; timeline.requested = timeline.index;
    timeline.error = `Could not load this month. ${error.message}`;
    stopPlayback(); updateTimeline(); return false;
  }
}
function stopPlayback() {
  timeline.playing = false; clearTimeout(timeline.timer); updateTimeline();
}
async function playStep(index) {
  const loaded = await selectMonth(index);
  if (!timeline.playing || !loaded) return;
  if (index >= timeline.manifest.snapshots.length - 1) { stopPlayback(); return; }
  timeline.timer = setTimeout(() => playStep(index + 1), 3000);
}
d3.select("#month").on("input", function () { const index = +this.value; stopPlayback(); selectMonth(index); });
d3.select("#prev-month").on("click", () => { stopPlayback(); selectMonth(timeline.requested - 1); });
d3.select("#next-month").on("click", () => { stopPlayback(); selectMonth(timeline.requested + 1); });
d3.select("#play-history").on("click", () => {
  if (timeline.playing) { stopPlayback(); return; }
  timeline.playing = true; updateTimeline();
  playStep(timeline.index >= timeline.manifest.snapshots.length - 1 ? 0 : timeline.index + 1);
});
d3.select("#changes-toggle").on("click", function () {
  this.setAttribute("aria-expanded", this.getAttribute("aria-expanded") !== "true"); fillChanges();
});
async function initHistory() {
  try {
    const [manifest, latest] = await Promise.all([loadJSON("history/manifest.json"), loadJSON("history/latest.json")]);
    if (manifest.version !== 1 || !manifest.snapshots.length) throw new Error("Unsupported or empty history manifest");
    timeline.manifest = manifest; timeline.latest = latest;
    const month = new URL(location.href).searchParams.get("month");
    const requested = manifest.snapshots.findIndex(s => s.date.slice(0, 7) === month);
    timeline.index = timeline.requested = requested < 0 ? manifest.snapshots.length - 1 : requested;
    timeline.current = await loadMonth(timeline.index); timeline.ready = true;
    installDataset(state.hier === "msc" ? latest : timeline.current); render(false); updateTimeline();
  } catch (error) {
    d3.select("#month-label").text("History unavailable");
    d3.select("#timeline-status").classed("error", true).text(`Serve this folder over HTTP to load history. ${error.message}`);
  }
}
render(false);
initHistory();
