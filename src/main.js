const { invoke, convertFileSrc } = window.__TAURI__.core;
const { open: openDialog } = window.__TAURI__.dialog;
const { openUrl, revealItemInDir } = window.__TAURI__.opener;
const { writeText } = window.__TAURI__.clipboardManager;
const appWindow = window.__TAURI__.window.getCurrentWindow();

const $ = (s) => document.querySelector(s);
const el = {
  app: $("#app"), tree: $("#tree"), doc: $("#doc"), scroller: $("#scroller"), crumbs: $("#crumbs"),
  filter: $("#filter"), folderBtn: $("#folder-btn"), folderName: $("#folder-name"),
  stats: $("#stats"), themeBtn: $("#theme-btn"), widthBtn: $("#width-btn"), yamlBtn: $("#yaml-btn"), resizer: $("#resizer"), topbar: $(".topbar"),
};

const state = {
  scan: null,             // result of scan_folder
  nodes: new Map(),       // path -> node
  files: [],              // flat list of { path, name, rel, lname, lrel }
  expanded: new Set(),
  current: null,
  history: [], hIndex: -1,
  renderSeq: 0,
  kbIndex: -1,            // keyboard selection in the filtered list
};

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};

// ---------------------------------------------------------------- paths

const MD_RE = /\.(md|markdown|mdown|mkdn?)$/i;
const YAML_RE = /\.ya?ml$/i;
const isViewable = (p) => MD_RE.test(p) || (state.yaml && YAML_RE.test(p));
const dirname = (p) => p.slice(0, p.lastIndexOf("/")) || "/";
function normalize(p) {
  const out = [];
  for (const s of p.split("/")) {
    if (!s || s === ".") continue;
    if (s === "..") out.pop(); else out.push(s);
  }
  return "/" + out.join("/");
}
function resolveFrom(file, href) {
  let target = href;
  try { target = decodeURIComponent(href); } catch {}
  // A leading slash means "repo root", like on GitHub.
  if (target.startsWith("/")) return normalize((state.scan?.root ?? "") + target);
  return normalize(dirname(file) + "/" + target);
}
const rel = (p) => (state.scan && p.startsWith(state.scan.root + "/")) ? p.slice(state.scan.root.length + 1) : p;

// ---------------------------------------------------------------- icons

const ICON = {
  chev: '<svg class="chev" viewBox="0 0 16 16" width="14" height="14"><path d="m6 4 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  dir: '<svg class="ico" viewBox="0 0 16 16" width="14" height="14"><path d="M1.75 3.5c0-.55.45-1 1-1h3.1l1.4 1.5h6c.55 0 1 .45 1 1v7.25c0 .55-.45 1-1 1H2.75c-.55 0-1-.45-1-1z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
  file: '<svg class="ico" viewBox="0 0 16 16" width="14" height="14"><path d="M4 1.75h5l3.25 3.25v8.25c0 .55-.45 1-1 1H4c-.55 0-1-.45-1-1V2.75c0-.55.45-1 1-1z M9 1.75V5h3.25" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M5.5 8.5h5M5.5 11h3.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>',
  // Same page, but with indented "key: value" lines.
  yaml: '<svg class="ico yaml" viewBox="0 0 16 16" width="14" height="14"><path d="M4 1.75h5l3.25 3.25v8.25c0 .55-.45 1-1 1H4c-.55 0-1-.45-1-1V2.75c0-.55.45-1 1-1z M9 1.75V5h3.25" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M5.5 7.5h3M7 9.75h3.5M7 12h2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>',
  system: '<svg viewBox="0 0 16 16" width="15" height="15"><circle cx="8" cy="8" r="5.75" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 2.25a5.75 5.75 0 0 1 0 11.5z" fill="currentColor"/></svg>',
  light: '<svg viewBox="0 0 16 16" width="15" height="15"><circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.06 1.06M11.54 11.54l1.06 1.06M3.4 12.6l1.06-1.06M11.54 4.46l1.06-1.06" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  dark: '<svg viewBox="0 0 16 16" width="15" height="15"><path d="M13.5 9.6A5.75 5.75 0 1 1 6.4 2.5a4.6 4.6 0 0 0 7.1 7.1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
};

const fileIcon = (name) => (YAML_RE.test(name) ? ICON.yaml : ICON.file);

// ---------------------------------------------------------------- theme

const THEMES = ["system", "light", "dark"];
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  el.themeBtn.innerHTML = ICON[t];
  el.themeBtn.title = `Theme: ${t} (click to change)`;
  store.set("theme", t);
}
el.themeBtn.onclick = () => applyTheme(THEMES[(THEMES.indexOf(document.documentElement.dataset.theme) + 1) % 3]);
applyTheme(store.get("theme") ?? "system");

// ---------------------------------------------------------------- document width

const WIDTHS = ["narrow", "wide", "superwide"];
const WIDTH_ICON = {
  narrow: '<svg viewBox="0 0 16 16" width="15" height="15"><path d="M5 3v10M11 3v10M7 8h2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  wide: '<svg viewBox="0 0 16 16" width="15" height="15"><path d="M3 3v10M13 3v10M5 8h6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  superwide: '<svg viewBox="0 0 16 16" width="15" height="15"><path d="M1 3v10M15 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
};
function applyWidth(w) {
  if (!WIDTHS.includes(w)) w = "narrow";
  // Text reflows, so keep the block at the top of the view where it is.
  const top = el.scroller.getBoundingClientRect().top;
  const anchor = el.scroller.scrollTop > 0 && [...el.doc.children].find((c) => c.getBoundingClientRect().bottom > top);
  const before = anchor && anchor.getBoundingClientRect().top;
  document.documentElement.dataset.width = w;
  if (anchor) el.scroller.scrollTop += anchor.getBoundingClientRect().top - before;
  el.widthBtn.innerHTML = WIDTH_ICON[w];
  el.widthBtn.title = `Width: ${w} (click to change)`;
  store.set("width", w);
}
el.widthBtn.onclick = () => applyWidth(WIDTHS[(WIDTHS.indexOf(document.documentElement.dataset.width) + 1) % 3]);
applyWidth(store.get("width"));

// ---------------------------------------------------------------- YAML toggle

// Off by default. Toggling rescans the open folder; other windows follow via the storage event.
state.yaml = store.get("yaml") === "on";
function applyYaml(on, { save = true } = {}) {
  state.yaml = on;
  el.yamlBtn.classList.toggle("on", on);
  el.yamlBtn.setAttribute("aria-pressed", String(on));
  el.yamlBtn.title = on ? "Showing YAML files (click to hide)" : "Show YAML files";
  if (save) store.set("yaml", on ? "on" : "off");
}
el.yamlBtn.onclick = () => { applyYaml(!state.yaml); rescan(); };
window.addEventListener("storage", (e) => {
  if (e.key === "yaml" && (e.newValue === "on") !== state.yaml) { applyYaml(e.newValue === "on", { save: false }); rescan(); }
});
applyYaml(state.yaml, { save: false });

// ---------------------------------------------------------------- folder

async function pickFolder() {
  const dir = await openDialog({ directory: true, multiple: false, title: "Open folder" });
  if (dir) await openFolder(dir);
}

async function openFolder(path, { restore = false, file = null } = {}) {
  let scan;
  try {
    scan = await invoke("scan_folder", { path, yaml: state.yaml });
  } catch (e) {
    showError(e);
    return;
  }
  // A rescan of the same folder keeps the tree's open folders.
  const keepExpanded = state.scan?.root === scan.root ? [...state.expanded] : [];
  state.scan = scan;
  state.nodes.clear();
  state.files = [];
  state.expanded.clear();
  state.history = []; state.hIndex = -1;
  index(scan.tree);
  for (const p of keepExpanded) if (state.nodes.has(p)) state.expanded.add(p);
  renderTree(); // the new scan may add or remove files even if the open document stays the same
  store.set("folder", scan.root);
  invoke("set_folder", { folder: scan.root }).catch(() => {});

  el.folderName.textContent = scan.name;
  el.folderBtn.title = `${scan.root}\nClick to open another folder (⌘O)`;
  el.stats.textContent = `${scan.count} file${scan.count === 1 ? "" : "s"} · ${scan.ms} ms`;
  el.filter.value = "";

  const last = restore && store.get("file:" + scan.root);
  const start = file ?? ((last && state.nodes.has(last)) ? last : scan.readme);
  if (start) {
    await openFile(start);
  } else {
    state.current = null;
    renderTree();
    const kind = state.yaml ? "Markdown or YAML" : "Markdown";
    showWelcome(scan.count
      ? `<h1>${esc(scan.name)}</h1><p>${scan.count} ${kind} files. Pick one in the sidebar.</p>`
      : `<h1>${esc(scan.name)}</h1><p>No ${kind} files in this folder.</p><button class="primary" data-action="open">Open another folder</button>`);
    setCrumbs(null);
  }
}

function index(nodes) {
  for (const n of nodes) {
    state.nodes.set(n.path, n);
    if (n.dir) index(n.children ?? []);
    else {
      const r = rel(n.path);
      state.files.push({ path: n.path, name: n.name, rel: r, lname: n.name.toLowerCase(), lrel: r.toLowerCase() });
    }
  }
}

// ---------------------------------------------------------------- tree

function renderTree() {
  if (el.filter.value.trim()) return renderFiltered();
  if (!state.scan) { el.tree.replaceChildren(); return; }
  el.tree.replaceChildren(buildList(state.scan.tree, 0));
}

function buildList(nodes, depth) {
  const ul = document.createElement("ul");
  for (const n of nodes) {
    const li = document.createElement("li");
    const row = document.createElement("div");
    const open = n.dir && state.expanded.has(n.path);
    row.className = "row" + (n.dir ? " dir" : "") + (open ? " open" : "") + (n.path === state.current ? " active" : "");
    row.dataset.path = n.path;
    row.style.paddingLeft = 6 + depth * 14 + "px";
    row.innerHTML = (n.dir ? ICON.chev + ICON.dir : '<span class="chev"></span>' + fileIcon(n.name)) + `<span class="name">${esc(n.name)}</span>`;
    li.append(row);
    if (open) li.append(buildList(n.children ?? [], depth + 1));
    ul.append(li);
  }
  return ul;
}

function toggleDir(row) {
  const path = row.dataset.path;
  const li = row.parentElement;
  if (state.expanded.has(path)) {
    state.expanded.delete(path);
    row.classList.remove("open");
    li.querySelector(":scope > ul")?.remove();
  } else {
    state.expanded.add(path);
    row.classList.add("open");
    const depth = Math.round((parseFloat(row.style.paddingLeft) - 6) / 14);
    li.append(buildList(state.nodes.get(path).children ?? [], depth + 1));
  }
}

function revealInTree(path) {
  let changed = false;
  for (let d = dirname(path); state.scan && d.startsWith(state.scan.root + "/"); d = dirname(d)) {
    if (!state.expanded.has(d)) { state.expanded.add(d); changed = true; }
  }
  if (changed || !el.tree.firstChild) renderTree();
  else {
    el.tree.querySelector(".row.active")?.classList.remove("active");
    el.tree.querySelector(`.row[data-path="${CSS.escape(path)}"]`)?.classList.add("active");
  }
  el.tree.querySelector(".row.active")?.scrollIntoView({ block: "nearest" });
}

// Filtered flat list: every whitespace-separated term must appear in the relative path.
function renderFiltered() {
  const terms = el.filter.value.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = [];
  for (const f of state.files) {
    if (!terms.every((t) => f.lrel.includes(t))) continue;
    const score = terms.reduce((s, t) => s + (f.lname.includes(t) ? 0 : 1), 0) + (f.lname.startsWith(terms[0]) ? -1 : 0);
    hits.push([score, f]);
    if (hits.length > 2000) break;
  }
  hits.sort((a, b) => a[0] - b[0] || a[1].rel.length - b[1].rel.length);
  const ul = document.createElement("ul");
  for (const [, f] of hits.slice(0, 300)) {
    const li = document.createElement("li");
    const d = f.rel.includes("/") ? f.rel.slice(0, f.rel.lastIndexOf("/")) : "";
    li.innerHTML = `<div class="row${f.path === state.current ? " active" : ""}" data-path="${esc(f.path)}" style="padding-left:6px">${fileIcon(f.name)}<span class="name">${esc(f.name)}</span><span class="sub">${esc(d)}</span></div>`;
    ul.append(li);
  }
  el.tree.replaceChildren(hits.length ? ul : Object.assign(document.createElement("div"), { className: "empty", textContent: "No matches" }));
  setKb(hits.length ? 0 : -1);
}

function setKb(i) {
  const rows = el.tree.querySelectorAll(".row");
  rows[state.kbIndex]?.classList.remove("kb");
  state.kbIndex = Math.max(-1, Math.min(i, rows.length - 1));
  rows[state.kbIndex]?.classList.add("kb");
  rows[state.kbIndex]?.scrollIntoView({ block: "nearest" });
}

el.tree.addEventListener("click", (e) => {
  const row = e.target.closest(".row");
  if (!row) return;
  if (row.classList.contains("dir")) toggleDir(row);
  else openFile(row.dataset.path);
});

// ---------------------------------------------------------------- context menus

const IS_MAC = navigator.userAgent.includes("Mac");
const SEPARATOR = { item: "Separator" };
const vscode = (path, text) => ({ text, action: () => invoke("open_in_vscode", { path }).catch((err) => flash(String(err))) });
const reveal = (path) => ({ text: IS_MAC ? "Reveal in Finder" : "Show in Folder", action: () => revealItemInDir(path).catch((err) => flash(String(err))) });

// Relative to the open folder. Uses the plugin because WebKit blocks navigator.clipboard outside a user gesture.
const copyPath = (path) => ({ text: "Copy Path", action: () => writeText(rel(path)).catch((err) => flash(String(err))) });

async function popup(items) {
  const menu = await window.__TAURI__.menu.Menu.new({ items });
  await menu.popup();
}

function rootMenu() {
  const items = [{ text: "Open Folder…", accelerator: "CmdOrCtrl+O", action: pickFolder }];
  if (state.scan) {
    items.push(
      { text: "Rescan Folder", accelerator: "CmdOrCtrl+R", action: rescan },
      SEPARATOR,
      vscode(state.scan.root, "Open in VS Code"),
      reveal(state.scan.root),
    );
  }
  return popup(items);
}

el.folderBtn.addEventListener("contextmenu", (e) => { e.preventDefault(); rootMenu(); });

el.tree.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  const row = e.target.closest(".row");
  if (!row) return rootMenu(); // empty space below the tree
  const path = row.dataset.path;
  if (row.classList.contains("dir")) {
    popup([
      { text: "Open as Root Folder", action: () => openFolder(path) },
      SEPARATOR,
      vscode(path, "Open in VS Code"),
      reveal(path),
    ]);
  } else {
    popup([vscode(path, "Edit in VS Code"), reveal(path), SEPARATOR, copyPath(path)]);
  }
});

// Brief message in the sidebar footer.
function flash(msg) {
  const prev = el.stats.textContent;
  el.stats.textContent = msg;
  el.stats.style.color = "var(--caution)";
  setTimeout(() => { el.stats.textContent = prev; el.stats.style.color = ""; }, 4000);
}

el.filter.addEventListener("input", () => { state.kbIndex = -1; renderTree(); if (!el.filter.value && state.current) revealInTree(state.current); });
el.filter.addEventListener("keydown", (e) => {
  const filtering = !!el.filter.value.trim();
  if (e.key === "ArrowDown" && filtering) { e.preventDefault(); setKb(state.kbIndex + 1); }
  else if (e.key === "ArrowUp" && filtering) { e.preventDefault(); setKb(state.kbIndex - 1); }
  else if (e.key === "Enter" && filtering) {
    const row = el.tree.querySelectorAll(".row")[state.kbIndex];
    if (row) { openFile(row.dataset.path); el.filter.value = ""; renderTree(); el.filter.blur(); }
  } else if (e.key === "Escape") {
    el.filter.value = ""; renderTree(); el.filter.blur();
    if (state.current) revealInTree(state.current);
  }
});

// ---------------------------------------------------------------- document

// `refresh`: re-render the open document in place. Keeps the scroll position, does nothing if the
// output is unchanged (so text selections survive), and keeps the last good render on errors,
// e.g. while an editor is halfway through saving or the file was deleted.
async function openFile(path, { push = true, keepScroll = false, hash = null, refresh = false } = {}) {
  const seq = ++state.renderSeq;
  let html;
  try {
    html = await invoke("render_file", { path });
  } catch (e) {
    if (seq === state.renderSeq && !refresh) showError(e);
    return;
  }
  if (seq !== state.renderSeq) return; // a newer request won
  if (refresh) {
    if (path !== state.current || html === state.html) return;
    keepScroll = true;
    push = false;
  }
  state.html = html;

  const tpl = document.createElement("template");
  tpl.innerHTML = html; // inert: images don't load until we fix their src
  postProcess(tpl.content, path);

  const top = el.scroller.scrollTop;
  el.doc.replaceChildren(tpl.content);
  el.doc.classList.toggle("source-view", YAML_RE.test(path));
  highlight();

  const changed = state.current !== path;
  state.current = path;
  if (changed) invoke("watch_file", { path }).catch(() => {}); // see the "file-changed" listener
  if (state.scan) store.set("file:" + state.scan.root, path);
  if (push && changed) {
    state.history.splice(state.hIndex + 1);
    state.history.push(path);
    state.hIndex = state.history.length - 1;
  }

  if (hash) scrollToId(hash);
  else el.scroller.scrollTop = keepScroll ? top : 0;

  if (!find.bar.hidden) findRun({ keep: !changed });

  setCrumbs(path);
  if (!el.filter.value.trim()) revealInTree(path);
  else el.tree.querySelectorAll(".row").forEach((r) => r.classList.toggle("active", r.dataset.path === path));
  appWindow.setTitle(path.split("/").pop()).catch(() => {});
}

function postProcess(root, file) {
  // Local images -> Tauri asset protocol.
  for (const img of root.querySelectorAll("img[src]")) {
    const src = img.getAttribute("src");
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) continue;
    img.src = convertFileSrc(resolveFrom(file, src.split(/[?#]/)[0]));
    img.loading = "lazy";
  }
  // GitHub-style heading anchors.
  const seen = new Map();
  for (const h of root.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
    if (h.id) continue;
    const base = h.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    h.id = n ? `${base}-${n}` : base;
  }
}

// Unlabelled blocks only when short (auto-detection is slow); nothing huge, e.g. a multi-MB YAML dump.
const canHighlight = (b) => b.textContent.length < 300000 && (b.className.includes("language-") || b.textContent.length < 20000);

// The macOS webview (WebKit) has no requestIdleCallback: use short timer slices there.
const onIdle = window.requestIdleCallback?.bind(window) ?? ((fn) => setTimeout(() => {
  const end = performance.now() + 10;
  fn({ timeRemaining: () => Math.max(0, end - performance.now()) });
}, 1));

function highlight() {
  if (!window.hljs) return;
  const blocks = el.doc.querySelectorAll("pre code");
  const seq = state.renderSeq;
  // Highlight in small slices so huge documents paint immediately.
  let i = 0;
  const step = (deadline) => {
    if (seq !== state.renderSeq) return;
    while (i < blocks.length && (deadline?.timeRemaining?.() ?? 1) > 2) {
      const b = blocks[i++];
      if (canHighlight(b)) hljs.highlightElement(b);
    }
    if (i < blocks.length) onIdle(step); else done();
  };
  // Highlighting replaces the code's text nodes, so search results must be recomputed.
  const done = () => { if (blocks.length && !find.bar.hidden) findRun({ keep: true }); };
  for (; i < Math.min(blocks.length, 12); i++) if (canHighlight(blocks[i])) hljs.highlightElement(blocks[i]); // first screens synchronously
  if (i < blocks.length) onIdle(step); else done();
}
window.hljs?.configure({ ignoreUnescapedHTML: true });

function scrollToId(id) {
  const t = document.getElementById(id) ?? document.getElementById(id.toLowerCase());
  if (t) t.scrollIntoView({ block: "start" });
}

el.doc.addEventListener("click", (e) => {
  const a = e.target.closest("a[href]");
  if (a) {
    e.preventDefault();
    const href = a.getAttribute("href");
    if (href.startsWith("#")) return scrollToId(decodeURIComponent(href.slice(1)));
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return openUrl(href);
    const [p, hash] = href.split("#");
    if (!p) return;
    const target = resolveFrom(state.current, p);
    const node = state.nodes.get(target);
    if (node?.dir) {
      const readme = (node.children ?? []).find((c) => !c.dir && /^readme\./i.test(c.name));
      if (readme) openFile(readme.path);
      else { state.expanded.add(target); el.filter.value = ""; renderTree(); }
    } else if (isViewable(target)) {
      openFile(target, { hash });
    }
    return;
  }
  const btn = e.target.closest("[data-action=open]");
  if (btn) pickFolder();
});

function setCrumbs(path) {
  if (!path) { el.crumbs.innerHTML = ""; return; }
  const parts = rel(path).split("/");
  el.crumbs.innerHTML = parts.map((p, i) => i === parts.length - 1 ? `<b>${esc(p)}</b>` : esc(p)).join("<i>/</i>");
}

function showWelcome(inner) {
  state.html = null;
  el.doc.innerHTML = `<div class="welcome">${inner}</div>`;
  el.scroller.scrollTop = 0;
}
function showError(e) {
  state.html = null;
  el.doc.innerHTML = `<p class="error">${esc(String(e))}</p>`;
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// ---------------------------------------------------------------- navigation & chrome

function go(delta) {
  const i = state.hIndex + delta;
  if (i < 0 || i >= state.history.length) return;
  state.hIndex = i;
  openFile(state.history[i], { push: false });
}

function findFile() {
  el.app.classList.remove("no-sidebar");
  el.filter.focus();
  el.filter.select();
}

function rescan() {
  if (!state.scan) return;
  const top = el.scroller.scrollTop, before = state.current;
  // Keep the scroll position only if we're still on the same document (YAML off can move us to the README).
  openFolder(state.scan.root, { restore: true }).then(() => { if (state.current === before) el.scroller.scrollTop = top; });
}

// ---------------------------------------------------------------- find in document

// Case-insensitive plain-text search. Matches are painted with the CSS Custom Highlight API,
// so the document's DOM is never touched. Matches may span elements ("foo **bar**").
const find = {
  bar: $("#findbar"), input: $("#find-input"), count: $("#find-count"),
  ranges: [], index: -1,
};
const hasHighlightApi = !!(window.CSS?.highlights && window.Highlight);

function findOpen() {
  find.bar.hidden = false;
  find.input.focus();
  find.input.select();
  findRun({ keep: true });
}

function findClose() {
  find.bar.hidden = true;
  find.ranges = []; find.index = -1;
  if (hasHighlightApi) { CSS.highlights.delete("find"); CSS.highlights.delete("find-current"); }
}

// Recompute matches. `keep`: stay near the current match (used when the document re-renders).
function findRun({ keep = false } = {}) {
  const q = find.input.value.toLowerCase();
  const prev = find.index;
  find.ranges = [];
  if (q) {
    const nodes = [], starts = [];
    let text = "";
    const walker = document.createTreeWalker(el.doc, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => /^(SCRIPT|STYLE)$/.test(n.parentNode.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    for (let n; (n = walker.nextNode());) { nodes.push(n); starts.push(text.length); text += n.data; }
    const hay = text.toLowerCase();
    // Map an offset in `text` to (node, offset). `end` prefers the end of the previous node.
    let ni = 0;
    const at = (pos, end) => {
      while (ni < nodes.length - 1 && (end ? starts[ni + 1] < pos : starts[ni + 1] <= pos)) ni++;
      return [nodes[ni], pos - starts[ni]];
    };
    if (hay.length === text.length) { // toLowerCase can change length for a few exotic characters
      for (let i = hay.indexOf(q); i !== -1; i = hay.indexOf(q, i + q.length)) {
        const r = document.createRange();
        r.setStart(...at(i, false));
        r.setEnd(...at(i + q.length, true));
        find.ranges.push(r);
      }
    }
  }
  find.index = !find.ranges.length ? -1 : keep && prev >= 0 ? Math.min(prev, find.ranges.length - 1) : findFirstVisible();
  findPaint(!keep);
}

// The first match at or below the top of the viewport, so typing doesn't jump backwards.
function findFirstVisible() {
  const top = el.scroller.getBoundingClientRect().top;
  const i = find.ranges.findIndex((r) => r.getBoundingClientRect().bottom >= top);
  return i === -1 ? 0 : i;
}

function findStep(delta) {
  if (find.bar.hidden) return findOpen();
  if (find.ranges.some((r) => !r.startContainer.isConnected)) findRun({ keep: true });
  if (!find.ranges.length) return;
  find.index = (find.index + delta + find.ranges.length) % find.ranges.length;
  findPaint(true);
}

function findPaint(scroll) {
  const n = find.ranges.length;
  find.count.textContent = find.input.value ? (n ? `${find.index + 1}/${n}` : "0/0") : "";
  find.count.classList.toggle("none", !!find.input.value && !n);
  const cur = find.ranges[find.index];
  if (hasHighlightApi) {
    CSS.highlights.set("find", new Highlight(...find.ranges.filter((r) => r !== cur)));
    if (cur) CSS.highlights.set("find-current", new Highlight(cur)); else CSS.highlights.delete("find-current");
  }
  if (!cur || !scroll) return;
  // Reveal matches inside collapsed <details>.
  for (let d = cur.startContainer.parentElement?.closest("details:not([open])"); d; d = d.parentElement?.closest("details:not([open])")) d.open = true;
  if (!hasHighlightApi) { const s = getSelection(); s.removeAllRanges(); s.addRange(cur); }
  const box = el.scroller.getBoundingClientRect(), r = cur.getBoundingClientRect();
  if (r.top < box.top + 8 || r.bottom > box.bottom - 8) el.scroller.scrollTop += r.top - box.top - box.height / 3;
}

find.input.addEventListener("input", () => findRun());
find.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
  else if (e.key === "Escape") { e.preventDefault(); findClose(); }
});
$("#find-next").addEventListener("click", () => findStep(1));
$("#find-prev").addEventListener("click", () => findStep(-1));
$("#find-close").addEventListener("click", findClose);

// ⌘O, ⌘P and ⌘R are menu bar accelerators (see build_menu in lib.rs) and arrive as "menu" events.
const MENU = { "open-folder": pickFolder, "find-file": findFile, rescan };
window.__TAURI__.webviewWindow.getCurrentWebviewWindow().listen("menu", (e) => MENU[e.payload]?.());

window.addEventListener("keydown", (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (!mod) return;
  const k = e.key.toLowerCase();
  if (k === "k") { e.preventDefault(); findFile(); }
  else if (k === "f") { e.preventDefault(); findOpen(); }
  else if (k === "g") { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
  else if (k === "[") { e.preventDefault(); go(-1); }
  else if (k === "]") { e.preventDefault(); go(1); }
  else if (k === "\\") { e.preventDefault(); el.app.classList.toggle("no-sidebar"); }
});

// The backend watches the open document and tells us when it changes on disk.
window.__TAURI__.webviewWindow.getCurrentWebviewWindow().listen("file-changed", (e) => {
  if (e.payload === state.current) openFile(state.current, { refresh: true });
});

// Fallback for file systems that don't report changes (some network drives): check again on focus.
window.addEventListener("focus", () => {
  if (state.current) openFile(state.current, { refresh: true });
});

el.scroller.addEventListener("scroll", () => el.topbar.classList.toggle("scrolled", el.scroller.scrollTop > 4), { passive: true });

// Sidebar resizing.
{
  const saved = store.get("sidebar-w");
  if (saved) document.documentElement.style.setProperty("--sidebar-w", saved);
  el.resizer.addEventListener("pointerdown", (e) => {
    el.resizer.setPointerCapture(e.pointerId);
    el.resizer.classList.add("dragging");
    const move = (ev) => {
      const w = Math.max(180, Math.min(560, ev.clientX)) + "px";
      document.documentElement.style.setProperty("--sidebar-w", w);
      store.set("sidebar-w", w);
    };
    const up = () => {
      el.resizer.classList.remove("dragging");
      el.resizer.removeEventListener("pointermove", move);
      el.resizer.removeEventListener("pointerup", up);
    };
    el.resizer.addEventListener("pointermove", move);
    el.resizer.addEventListener("pointerup", up);
  });
}

el.folderBtn.onclick = pickFolder;

// `pleph some/file.md` while this window already shows its folder.
window.__TAURI__.webviewWindow.getCurrentWebviewWindow().listen("open-file", (e) => openFile(e.payload));

// ---------------------------------------------------------------- boot

(async () => {
  // `pleph <path>`: new windows get it injected, the first window reads the process args.
  const target = window.__PLEPH_OPEN__ ?? await invoke("initial_target").catch(() => null);
  const last = store.get("folder");
  if (target) return target.dir ? openFolder(target.path) : openFolder(dirname(target.path), { file: target.path });
  if (last) {
    await openFolder(last, { restore: true });
    if (state.scan) return;
  }
  showWelcome(`
    <h1>Pleph</h1>
    <p>A quiet place to read your Markdown.</p>
    <button class="primary" data-action="open">Open Folder</button>
    <p class="hint"><kbd>⌘O</kbd> open · <kbd>⌘P</kbd> find file · <kbd>⌘F</kbd> find in page · <kbd>⌘[</kbd> <kbd>⌘]</kbd> back/forward · <kbd>⌘\\</kbd> sidebar</p>`);
})();
