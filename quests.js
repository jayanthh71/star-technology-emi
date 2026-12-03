'use strict';
/* Quest book — a browser recreation of the FTB Quests 2001.4 screen for Star Technology's quests.
   Shares app.js's globals (ST, DB, div, text, hit, drawIcon, ...). Coordinates are GUI pixels. */

const QB = { data: null, loading: null, byId: new Map(), chById: new Map(), done: new Set(), memo: null };
const QS = {
  chapter: null, zoom: 16, cx: 0, cy: 0, quest: null, page: 0, textScroll: 0,
  chExp: false, hover: null, drag: null, collapsed: new Set(), raf: 0,
};
const QT = 'tex/quests/';

// FTB Quests' default theme (ftb_quests_theme.txt)
const QC = {
  border: '#1B1D1E', widgetBg: '#00000044',
  completed: [0x56, 0xFF, 0x56, 0xC8], notStarted: [0xFF, 0xFF, 0xFF, 0x96], locked: [0x99, 0x99, 0x99, 0xFF],
  lineDone: [0x64, 0xDC, 0x64, 0xFF], lineTodo: [0xCC, 0xA3, 0xA3, 0xB4],
  lineRequires: [0x00, 0xC8, 0xC8, 0xFF], lineRequiredFor: [0xC8, 0xC8, 0x00, 0xFF],
  title: 0xAAAAAA, tasks: 0x5555FF, rewards: 0xFFAA00, disabled: 0x999999,
};
const rgba = ([r, g, b, a]) => `rgba(${r},${g},${b},${a / 255})`;

// ------------------------------------------------------------------ data
function loadQuests() {
  if (QB.loading) return QB.loading;
  QB.loading = fetch('data/quests.json').then(r => { if (!r.ok) throw new Error('quests.json: ' + r.status); return r.json(); }).then(d => {
    QB.data = d;
    const tagIdx = new Map(DB.tags.map((t, ti) => [t[0] + ':' + t[1], ti]));
    const ref = r => {
      if (r == null) return null;
      if (Array.isArray(r)) { const a = r.map(ref).filter(x => x != null); return a.length ? a : null; }
      if (r[0] === '#') { const ti = tagIdx.get('i:' + r.slice(1)); return ti == null ? null : -ti - 1; }
      const si = DB.keyIdx.get('i:' + r);
      return si == null ? null : si;
    };
    for (const ch of d.chapters) {
      QB.chById.set(ch.id, ch);
      ch.iconRef = ref(ch.icon);
      for (const q of ch.quests) {
        q.ch = ch;
        q.iconRef = ref(q.icon);
        for (const t of [...q.tasks, ...(q.rw || [])]) { t.ref = ref(t.item); t.iconRef = ref(t.icon); t.missing = t.item && t.ref == null ? t.item : null; }
        QB.byId.set(q.id, q);
      }
    }
    for (const ch of d.chapters) for (const q of ch.quests) for (const dep of q.deps || []) {
      const dq = QB.byId.get(dep);
      if (dq) (dq.dependants || (dq.dependants = [])).push(q);
    }
    d.iconRef = ref(d.icon);
    try { for (const id of JSON.parse(LS.getItem('emi.quests.done') || '[]')) QB.done.add(id); } catch { /* ignore */ }
    try { Object.assign(QS, JSON.parse(LS.getItem('emi.quests.view') || '{}')); } catch { /* ignore */ }
    QS.quest = null; QS.drag = null; QS.hover = null; QS.chExp = false;
    QS.collapsed = new Set(QS.collapsedList || []);
    if (!QB.chById.has(QS.chapter)) selectChapter(d.chapters[0].id);
  });
  return QB.loading;
}
function saveQuestView() {
  LS.setItem('emi.quests.view', JSON.stringify({ chapter: QS.chapter, zoom: QS.zoom, cx: QS.cx, cy: QS.cy, collapsedList: [...QS.collapsed] }));
}
function saveDone() { LS.setItem('emi.quests.done', JSON.stringify([...QB.done])); QB.memo = null; }

// ------------------------------------------------------------------ progress (local, ticked by hand)
function memo() { return QB.memo || (QB.memo = { deps: new Map(), vis: new Map() }); }
const pmOf = q => q.pm || q.ch.pm;
function chapterDone(ch) { return ch.quests.every(q => q.opt || q.inv || QB.done.has(q.id)); }
function isDone(id) {
  const q = QB.byId.get(id);
  if (q) return QB.done.has(id);
  const ch = QB.chById.get(id);
  return ch ? chapterDone(ch) : true;
}
function depsComplete(q) {
  const m = memo().deps;
  if (m.has(q.id)) return m.get(q.id);
  const deps = (q.deps || []).filter(id => QB.byId.has(id) || QB.chById.has(id));
  let ok;
  if (!deps.length) ok = true;
  else if (q.mrd > 0) ok = deps.filter(isDone).length >= q.mrd;
  else if (q.dr === 'one_completed' || q.dr === 'one_started') ok = deps.some(isDone);
  else ok = deps.every(isDone);
  m.set(q.id, ok);
  return ok;
}
const canStart = q => pmOf(q) === 'flexible' || depsComplete(q);
function isVisible(q, depth = 0) {
  const m = memo().vis;
  if (m.has(q.id)) return m.get(q.id);
  let v;
  if (q.inv && !QB.done.has(q.id)) v = false;
  else {
    const deps = (q.deps || []).filter(id => QB.byId.has(id) || QB.chById.has(id));
    v = !deps.length || depth > 64 || deps.some(id => { const d = QB.byId.get(id); return !d || isVisible(d, depth + 1); });
  }
  m.set(q.id, v);
  return v;
}
function toggleDone(q) {
  if (QB.done.has(q.id)) QB.done.delete(q.id); else QB.done.add(q.id);
  saveDone();
  render();
}

// ------------------------------------------------------------------ names & icons
function refName(r) {
  if (r == null) return null;
  if (Array.isArray(r)) return refName(r[0]);
  if (r < 0) return tagName(-r - 1);
  return stackName(r);
}
function taskTitle(t) {
  if (t.t) return t.t;
  if (t.type === 'item' || (t.type === 'item' && t.rb)) {
    const nm = refName(t.ref) || t.missing || 'Unknown Item';
    if (t.rb) return `${t.n || 1}-${(t.n || 1) + t.rb}x ${nm}`;
    return t.n > 1 ? `${t.n}x ${nm}` : nm;
  }
  if (t.type === 'checkmark') return 'Checkmark';
  if (t.type === 'dimension') return `Dimension: §2${t.dim}`;
  if (t.type === 'structure') return `Structure: §2${t.struct}`;
  if (t.type === 'command') return 'Command';
  return t.type;
}
const questTitle = q => q.t || (q.tasks.length ? taskTitle(q.tasks[0]) : 'Unnamed');

// an icon is { list: [stack...] } (cycled) or { url } or null
function taskIcon(t) {
  if (t.iconRef != null) return { list: refList(t.iconRef) };
  if (t.ref != null) return { list: refList(t.ref) };
  if (t.type === 'checkmark') return { url: QT + (t.q && QB.done.has(t.q.id) ? 'icon_accept.png' : 'icon_accept_gray.png') };
  if (t.missing) return { list: [] };
  return null;
}
function questIcon(q) {
  if (q.iconImg) return { url: q.iconImg };
  if (q.iconRef != null) return { list: refList(q.iconRef) };
  const list = [];
  for (const t of q.tasks) { const ic = taskIcon(t); if (ic && ic.list) list.push(...ic.list.slice(0, 1)); else if (ic && ic.url && !list.length) return ic; }
  return { list };
}
function drawQIcon(parent, ic, x, y, size, info) {
  if (!ic) return null;
  const m = ic.url && /^icons\/(.+)\.png$/.exec(ic.url);
  if (m) { const d = div(parent, 'px ic', x, y, size, size); setIcon(d, m[1]); return d; }
  if (ic.url) {
    const im = document.createElement('img');
    im.className = 'px'; im.src = ic.url; im.draggable = false;
    im.style.left = P(x); im.style.top = P(y); im.style.width = P(size); im.style.height = P(size);
    parent.appendChild(im);
    return im;
  }
  // like a missing model, an item without a rendered icon only shows when nothing else can
  const drawn = ic.list.filter(si => S(si) && S(si)[4]);
  const list = drawn.length ? drawn : ic.list;
  if (!list.length) { const d = drawIcon(parent, -1, x, y); sizeEl(d, size); return d; }
  const k = list.length > 1 ? ST.cycle % list.length : 0;
  const el = drawIcon(parent, list[k], x, y);
  sizeEl(el, size);
  if (info) info.cur = list[k];
  if (list.length > 1) cyclers.push({ icon: el, list, info: info || {} });
  return el;
}
function sizeEl(el, size) { el.style.width = P(size); el.style.height = P(size); }

// ------------------------------------------------------------------ text wrapping (formatting codes carry over)
function fmtState(s) {
  let col = '', rest = '';
  for (let i = 0; i < s.length - 1; i++) {
    if (s[i] !== '§') continue;
    const k = s[i + 1].toLowerCase();
    if (k === '#') { col = s.substr(i, 8); rest = ''; i += 7; }
    else if ('0123456789abcdef'.includes(k)) { col = '§' + k; rest = ''; i++; }
    else if (k === 'r') { col = ''; rest = ''; i++; }
    else { rest += '§' + k; i++; }
  }
  return col + rest;
}
function wrapFmt(str, maxW) {
  const out = [];
  let line = '', carried = '';
  for (const tok of String(str).split(/( +)/)) {
    if (!tok) continue;
    if (line && textW(line + tok) > maxW && line.trim()) {
      out.push(line.replace(/ +$/, ''));
      carried = fmtState(carried + line);
      if (/^ +$/.test(tok)) { line = carried; continue; }
      line = carried + tok;
    } else line += tok;
    // a single word wider than the line is broken by character
    while (textW(line) > maxW && stripFmt(line).length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && textW(line.slice(0, cut)) > maxW) cut--;
      out.push(line.slice(0, cut));
      carried = fmtState(carried + line.slice(0, cut));
      line = carried + line.slice(cut);
    }
  }
  out.push(line);
  return out;
}

// ------------------------------------------------------------------ geometry
const unit = () => QS.zoom * 1.5 + QS.zoom / 4;            // button size + spacing
const btnSize = () => QS.zoom * 1.5;
function chapterNodes(ch) {
  const nodes = [];
  for (const q of ch.quests) if (isVisible(q)) nodes.push({ q, x: q.x, y: q.y, s: q.s || 1, shape: q.sh || ch.shape || QB.data.shape, id: q.id });
  for (const l of ch.links) {
    const q = QB.byId.get(l.q);
    if (q && isVisible(q)) nodes.push({ q, x: l.x, y: l.y, s: l.s || 1, shape: l.sh || q.sh || q.ch.shape || QB.data.shape, id: l.id, link: true });
  }
  return nodes;
}
function bounds(ch, nodes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y, w, h) => { x0 = Math.min(x0, x - w / 2); y0 = Math.min(y0, y - h / 2); x1 = Math.max(x1, x + w / 2); y1 = Math.max(y1, y + h / 2); };
  for (const n of nodes) add(n.x, n.y, n.s, n.s);
  for (const im of ch.images || []) add(im.x, im.y, im.w, im.h);
  if (x0 === Infinity) x0 = y0 = x1 = y1 = 0;
  return { x0, y0, x1, y1 };
}
function mapRect() { return { x: 20, y: 1, w: ST.W - 40, h: ST.H - 2 }; }
function clampCamera(b) {
  const r = mapRect(), u = unit();
  const hw = r.w / 2 / u, hh = r.h / 2 / u;
  const pad = [40, 30];   // FTB pads the scroll area by 40 x 30 quest units
  const clampAxis = (c, lo, hi, half, p) => (hi - lo + 2 * p) <= 2 * half ? (lo + hi) / 2 : clamp(c, lo - p + half, hi + p - half);
  QS.cx = clampAxis(QS.cx, b.x0, b.x1, hw, pad[0]);
  QS.cy = clampAxis(QS.cy, b.y0, b.y1, hh, pad[1]);
}
function selectChapter(id) {
  const ch = QB.chById.get(id);
  if (!ch) return;
  QS.chapter = id; QS.quest = null; QS.hover = null;
  const nodes = chapterNodes(ch);
  const f = ch.focus && nodes.find(n => n.q.id === ch.focus && !n.link);
  if (f) { QS.cx = f.x; QS.cy = f.y; }
  else { const b = bounds(ch, nodes); QS.cx = (b.x0 + b.x1) / 2; QS.cy = (b.y0 + b.y1) / 2; }
  saveQuestView();
}

// ------------------------------------------------------------------ rendering
let QR = null;   // per-render state: content element, node list, line canvas

function renderQuests(layer) {
  if (!QB.data) {
    text(layer, '§7Loading quests…', Math.floor(ST.W / 2), Math.floor(ST.H / 2), { align: 'center' });
    return;
  }
  const ch = QB.chById.get(QS.chapter);
  const root = div(layer, 'qscreen', 0, 0, ST.W, ST.H);
  const bg = div(root, 'qbg', 0, 0, ST.W, ST.H);
  bg.style.backgroundSize = `${64 * ST.g}px ${64 * ST.g}px`;
  // side bars (QuestScreen.drawBackground)
  for (const sx of [0, ST.W - 20]) {
    const b = div(root, '', sx + 1, 1, 18, ST.H - 2); b.style.background = QC.widgetBg;
  }
  div(root, '', 19, 1, 1, ST.H - 2).style.background = QC.border;
  div(root, '', ST.W - 20, 1, 1, ST.H - 2).style.background = QC.border;

  // the map
  const r = mapRect();
  const clip = div(root, 'qclip', r.x, r.y, r.w, r.h);
  clip.dataset.qmap = '1';
  const nodes = chapterNodes(ch);
  clampCamera(bounds(ch, nodes));
  const canvas = document.createElement('canvas');
  canvas.className = 'qlines';
  clip.appendChild(canvas);
  const content = div(clip, 'qcontent', 0, 0);
  QR = { ch, nodes, content, canvas, clip, byQuest: new Map(), els: new Map() };
  for (const n of nodes) { const a = QR.byQuest.get(n.q.id); if (a) a.push(n); else QR.byQuest.set(n.q.id, [n]); }
  placeContent();
  const u = unit();
  for (const im of [...(ch.images || [])].sort((a, b) => a.order - b.order)) {
    const e = document.createElement('img');
    e.className = 'px qimg'; e.src = im.img; e.draggable = false;
    e.style.left = P((im.x - im.w / 2) * u); e.style.top = P((im.y - im.h / 2) * u);
    e.style.width = P(im.w * u); e.style.height = P(im.h * u);
    if (im.rot) e.style.transform = `rotate(${im.rot}deg)`;
    if (im.alpha != null && im.alpha < 255) e.style.opacity = im.alpha / 255;
    content.appendChild(e);
    if (im.hover) hit(content, (im.x - im.w / 2) * u, (im.y - im.h / 2) * u, im.w * u, im.h * u, { tooltip: () => ({ lines: im.hover }) }).style.zIndex = 1;
  }
  for (const n of nodes) drawNode(content, n);
  drawLines();

  renderChapterPanel(root, ch);
  renderSideButtons(root);
  if (QS.quest) renderQuestPanel(root, QB.byId.get(QS.quest));
  animateLines();
}

function placeContent() {
  const r = mapRect(), u = unit();
  QR.ox = r.w / 2 - QS.cx * u; QR.oy = r.h / 2 - QS.cy * u;
  QR.content.style.left = P(QR.ox); QR.content.style.top = P(QR.oy);
}

function shapeEl(parent, shape, part, x, y, s, color) {
  const d = div(parent, 'qshape', x, y, s, s);
  const url = `url(${QT}${shape}_${part}.png)`;
  d.style.webkitMaskImage = url; d.style.maskImage = url;
  d.style.background = color;
  return d;
}

function checkSvg(parent, x, y, s, out = '#408300', inn = '#9BC600') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.style.left = P(x); svg.style.top = P(y); svg.style.width = P(s); svg.style.height = P(s);
  svg.style.position = 'absolute'; svg.style.pointerEvents = 'none';
  svg.innerHTML = `<path fill="${out}" d="M0 8L6 14L6 8L3 5ZM6 8L6 14L16 4L13 1Z"/><path fill="${inn}" d="M1 8L6 13L6 9L3 6ZM6 9L6 13L15 4L13 2Z"/>`;
  parent.appendChild(svg);
  return svg;
}

function drawNode(content, n) {
  const q = n.q, u = unit();
  const w = btnSize() * n.s;
  const x = n.x * u - w / 2, y = n.y * u - w / 2;
  const g = div(content, 'qnode', x, y, w, w);
  const done = QB.done.has(q.id), start = canStart(q), deps = depsComplete(q);
  const outline = !start ? QC.locked : done ? QC.completed : QC.notStarted;
  if (n.shape !== 'none') {
    shapeEl(g, n.shape, 'shape', 0, 0, w, '#404040');
    shapeEl(g, n.shape, 'background', 0, 0, w, 'rgba(255,255,255,0.588)');
    shapeEl(g, n.shape, 'outline', 0, 0, w, rgba(outline));
  }
  const is = w * 2 / 3 * (q.is || 1);
  drawQIcon(g, questIcon(q), (w - is) / 2, (w - is) / 2, is);
  if (QS.quest === q.id) {
    const sel = div(g, 'qsel', 0, 0, w, w);
    shapeEl(sel, n.shape, 'outline', 0, 0, w, '#fff');
    shapeEl(sel, n.shape, 'background', 0, 0, w, '#fff');
  }
  if (!start || !deps) {
    if (n.shape !== 'none') shapeEl(g, n.shape, 'shape', 0, 0, w, 'rgba(0,0,0,0.392)');
  }
  const hov = shapeEl(g, n.shape, 'shape', 0, 0, w, 'rgba(255,255,255,0.392)');
  hov.style.display = 'none';
  const s = w / 8 * 3;
  if (start && done) checkSvg(g, w - s, 0, s);
  if ((!start || !deps) && !q.hli) {
    const li = Math.floor(s);
    const im = document.createElement('img');
    im.className = 'px'; im.src = QT + 'quest_locked.png';
    im.style.left = P(w - li); im.style.top = P(w - 1 - li); im.style.width = P(li); im.style.height = P(li);
    g.appendChild(im);
  }
  const h = hit(g, 0, 0, w, w, {
    button: true,
    onClick: () => openQuest(q.id),
    onRight: () => toggleDone(q),
    tooltip: () => ({ lines: questTooltip(q, n) }),
    enter: () => { hov.style.display = ''; QS.hover = q.id; drawLines(); animateLines(); },
    leave: () => { hov.style.display = 'none'; if (QS.hover === q.id) QS.hover = null; drawLines(); },
  });
  h.style.zIndex = 2;
  if (QS.hover === q.id) hov.style.display = '';
}

function questTooltip(q, n) {
  const L = [];
  for (const s of questTitle(q).split('\n')) if (s) L.push(s);
  if (q.st) L.push('§7' + q.st);
  if (q.opt) L.push('§7[Optional Quest]');
  if (q.rep) L.push('§7Repeatable Quest');
  if (!canStart(q)) L.push('§8[Locked: uncompleted dependencies]');
  if (n && n.link && q.ch.id !== QS.chapter) L.push('§8Linked from: ' + stripFmt(q.ch.t));
  L.push(QB.done.has(q.id) ? '§8Right click: mark as not done' : '§8Right click: mark as done');
  return L;
}

// ------------------------------------------------------------------ dependency lines
const lineTex = new Image();
lineTex.src = QT + 'dependency.png';
lineTex.onload = () => { if (QR) drawLines(); };
const tinted = new Map();
function tintedLine(c) {
  const key = c.slice(0, 3).join(',');
  let t = tinted.get(key);
  if (t) return t;
  t = document.createElement('canvas'); t.width = t.height = 64;
  const x = t.getContext('2d');
  x.drawImage(lineTex, 0, 0);
  x.globalCompositeOperation = 'multiply'; x.fillStyle = `rgb(${key})`; x.fillRect(0, 0, 64, 64);
  x.globalCompositeOperation = 'destination-in'; x.drawImage(lineTex, 0, 0);
  tinted.set(key, t);
  return t;
}
const tmpLine = document.createElement('canvas');

function drawLines() {
  if (!QR || !lineTex.complete || !lineTex.naturalWidth) return;
  const { canvas, nodes, ch } = QR;
  const r = mapRect(), dpr = window.devicePixelRatio || 1, k = ST.g * dpr;
  const cw = Math.round(r.w * k), chh = Math.round(r.h * k);
  if (canvas.width !== cw || canvas.height !== chh) { canvas.width = cw; canvas.height = chh; }
  canvas.style.width = P(r.w); canvas.style.height = P(r.h);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cw, chh);
  const u = unit(), s = QS.zoom * 0.17 / 4 * 3;
  const sel = QS.quest, hov = QS.hover;
  const t = -(performance.now() * 0.001);
  const mSel = t % 1;
  const centre = n => [(QR.ox + n.x * u) * k, (QR.oy + n.y * u) * k];
  const pass2 = [];
  for (const n of nodes) {
    const q = n.q;
    if (q.hdl ?? ch.hdl) { if (hov !== q.id) continue; }
    const unavailable = !canStart(q);
    const complete = !unavailable && QB.done.has(q.id);
    let c = complete ? QC.lineDone : QC.lineTodo;
    if (unavailable || (pmOf(q) === 'flexible' && !depsComplete(q))) c = [c[0], c[1], c[2], Math.max(30, c[3] >> 1)];
    for (const dep of q.deps || []) {
      for (const dn of QR.byQuest.get(dep) || []) {
        if (dn.q.hdt) continue;
        if (dep === sel || dep === hov) pass2.push([n, dn, QC.lineRequiredFor]);
        else if (q.id === sel || q.id === hov) pass2.push([n, dn, QC.lineRequires]);
        else line(ctx, centre(n), centre(dn), s * k, c, 0);
      }
    }
  }
  for (const [n, dn, c] of pass2) line(ctx, centre(n), centre(dn), s * k, c, mSel);
}

function line(ctx, [sx, sy], [ex, ey], s, c, mu) {
  const len = Math.hypot(ex - sx, ey - sy);
  if (len < 1 || s <= 0) return;
  const w = Math.ceil(len), h = Math.ceil(2 * s);
  if (tmpLine.width < w) tmpLine.width = w;
  if (tmpLine.height < h) tmpLine.height = h;
  const tc = tmpLine.getContext('2d');
  tc.setTransform(1, 0, 0, 1, 0, 0);
  tc.globalCompositeOperation = 'copy';
  // u runs from len/(2s)+mu at the dependent quest down to mu at the dependency (QuestPanel.renderConnection)
  const pat = tc.createPattern(tintedLine(c), 'repeat');
  pat.setTransform(new DOMMatrix([-(2 * s) / 64, 0, 0, (2 * s) / 64, len + mu * 2 * s, 0]));
  tc.fillStyle = pat;
  tc.fillRect(0, 0, len, 2 * s);
  // vertex colours fade to 3/4 brightness toward the dependency
  tc.globalCompositeOperation = 'source-atop';
  const gr = tc.createLinearGradient(0, 0, len, 0);
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.25)');
  tc.fillStyle = gr; tc.fillRect(0, 0, len, 2 * s);
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(Math.atan2(ey - sy, ex - sx));
  ctx.globalAlpha = c[3] / 255;
  ctx.drawImage(tmpLine, 0, 0, w, h, 0, -s, w, h);
  ctx.restore();
}

function animateLines() {
  if (QS.raf) return;
  const step = () => {
    QS.raf = 0;
    if (!QR || !QR.canvas.isConnected || !(QS.hover || QS.quest)) return;
    drawLines();
    QS.raf = requestAnimationFrame(step);
  };
  QS.raf = requestAnimationFrame(step);
}

// ------------------------------------------------------------------ chapter list
function chapterColor(ch, dim) {
  const done = chapterDone(ch), started = ch.quests.some(q => QB.done.has(q.id));
  let c = done ? [0x56, 0xFF, 0x56] : started ? [0x00, 0xFF, 0xFF] : [0xFF, 0xFF, 0xFF];
  if (dim) { const b = Math.max(...c) / 255; const f = Math.max(0, b - 0.35) / b; c = c.map(v => Math.round(v * f)); }
  return (c[0] << 16) | (c[1] << 8) | c[2];
}

function renderChapterPanel(root, cur) {
  if (!QS.chExp || QS.quest) {
    const arrow = div(root, 'qtint', 4, Math.floor((ST.H - 12) / 2), 12, 12);
    tintMask(arrow, 'arrow_collapsed.png', '#ffffff');
    hit(root, 0, 0, 20, ST.H, {
      button: true,
      onClick: () => { QS.chExp = true; render(); },
      enter: () => { if (!QS.quest && !TOUCH) { QS.chExp = true; render(); } },
    });
    return;
  }
  const items = [{ kind: 'pack' }];
  const groups = [{ id: '', t: '' }, ...QB.data.groups];
  for (const gr of groups) {
    const chs = QB.data.chapters.filter(c => c.group === gr.id);
    if (!chs.length) continue;
    if (gr.id) items.push({ kind: 'group', gr });
    if (!gr.id || !QS.collapsed.has(gr.id)) for (const c of chs) items.push({ kind: 'chapter', ch: c, indent: gr.id ? 7 : 0 });
  }
  let wd = 100;
  for (const it of items) {
    const t = it.kind === 'pack' ? QB.data.title : it.kind === 'group' ? it.gr.t : it.ch.t;
    wd = Math.min(Math.max(wd, textW(t) + 20 + (it.indent || 0) + (it.kind === 'pack' ? 16 : 0)), 800);
  }
  const panel = div(root, 'qpanel', 0, 0, wd, ST.H);
  panel.style.zIndex = 30;
  ctxMenuBg(panel, 0, 0, wd, ST.H);
  const list = div(panel, '', 0, 0, wd, ST.H);
  list.style.overflowY = 'auto'; list.style.overflowX = 'hidden';
  panel.addEventListener('mouseleave', () => { if (!TOUCH) { QS.chExp = false; render(); } });
  let y = 0;
  for (const it of items) {
    if (it.kind === 'pack') {
      const h = 18;
      const row = div(list, '', 0, y, wd, h);
      const hl = div(row, '', 1, 1, wd - 2, h - 2); hl.style.background = '#ffffff28'; hl.style.display = 'none';
      if (QB.data.iconRef != null) sizeEl(drawIcon(row, refFirst(QB.data.iconRef), 2, 3), 12);
      const t = text(row, '§7' + QB.data.title, 16, 5, {});
      div(row, '', 0, h - 1, wd, 1).style.background = QC.border;
      hit(row, 0, 0, wd, h, {
        button: true, onClick: () => { QS.chExp = false; render(); },
        tooltip: () => ({ lines: [QB.data.title, `§7${QB.byId.size} quests · ${QB.done.size} ticked off`] }),
        enter: () => { hl.style.display = ''; t.querySelectorAll('span').forEach(sp => sp.style.setProperty('--c', '255 255 255')); },
        leave: () => { hl.style.display = 'none'; t.querySelectorAll('span').forEach(sp => sp.style.setProperty('--c', '170 170 170')); },
      });
      y += h;
    } else if (it.kind === 'group') {
      const h = 14;
      const row = div(list, '', 0, y, wd, h);
      const col = QS.collapsed.has(it.gr.id);
      const a = div(row, 'qtint', 3, 5, 8, 8);
      tintMask(a, col ? 'arrow_collapsed.png' : 'arrow_expanded.png', '#aaaaaa');
      text(row, '§7' + it.gr.t, 15, 5, {});
      hit(row, 0, 0, wd, h, { button: true, onClick: () => { if (col) QS.collapsed.delete(it.gr.id); else QS.collapsed.add(it.gr.id); saveQuestView(); render(); } });
      y += h;
    } else {
      const c = it.ch, h = 14;
      const row = div(list, '', 0, y, wd, h);
      const selected = c.id === cur.id;
      if (selected) {
        const s = div(row, '', 1, 0, wd - 2, h);
        s.style.background = 'linear-gradient(#99999960, #99999928)'; s.style.outline = `${P(1)} solid #808080c0`; s.style.outlineOffset = P(-1);
      }
      const hl = div(row, '', 1, 0, wd - 2, h); hl.style.background = '#ffffff28'; hl.style.display = 'none';
      if (c.iconRef != null) sizeEl(drawIcon(row, refFirst(c.iconRef), 2 + it.indent, 1), 12);
      const t = text(row, c.t, 16 + it.indent, 3, { color: chapterColor(c, true) });
      const done = c.quests.filter(q => QB.done.has(q.id)).length;
      hit(row, 0, 0, wd, h, {
        button: true,
        onClick: () => { selectChapter(c.id); QS.chExp = false; render(); },
        tooltip: () => ({ lines: [c.t, ...(c.st || []).map(s => '§7' + s), `§8${done} / ${c.quests.length} ticked off`] }),
        enter: () => { hl.style.display = ''; t.querySelectorAll('span').forEach(sp => sp.style.setProperty('--c', rgb(chapterColor(c, false)))); },
        leave: () => { hl.style.display = 'none'; t.querySelectorAll('span').forEach(sp => sp.style.setProperty('--c', rgb(chapterColor(c, true)))); },
      });
      y += h;
    }
  }
}

function tintMask(el, file, color) {
  const url = `url(${QT}${file})`;
  el.style.webkitMaskImage = url; el.style.maskImage = url;
  el.style.background = color;
}

// FTB "context_menu": a round-edged 1px border around the squares background tinted #B4B4B4
function ctxMenuBg(parent, x, y, w, h) {
  const b = div(parent, 'qctx', x, y, w, h);
  b.style.backgroundSize = `${64 * ST.g}px ${64 * ST.g}px`;
  for (const [bx, by, bw, bh] of [[1, 0, w - 2, 1], [1, h - 1, w - 2, 1], [0, 1, 1, h - 2], [w - 1, 1, 1, h - 2]]) div(b, '', bx, by, bw, bh).style.background = QC.border;
  return b;
}

// ------------------------------------------------------------------ right-hand buttons
function renderSideButtons(root) {
  const bx = ST.W - 19;
  const btns = [
    ['close.png', 'Close', () => back(), null],
    ['icon_refresh.png', 'Reset ticked-off quests', () => {
      if (!QB.done.size) { toast('§7Nothing is ticked off'); return; }
      if (confirm(`Untick all ${QB.done.size} quests? This only affects this browser.`)) { QB.done.clear(); saveDone(); render(); }
    }, null],
    ['icon_info.png', 'About this quest book', null, () => ['Star Technology quest book', '§7Progress cannot be read from your world;',
      '§7right click a quest (or use its ✔ button)', '§7to tick it off. Saved in this browser.',
      '§8Drag to move · Scroll to zoom', '§8Click an item to see its recipes']],
  ];
  btns.forEach(([icon, tip, fn, lines], k) => {
    const y = 1 + k * 18;
    const hl = div(root, '', bx, y, 18, 18); hl.style.background = '#ffffff20'; hl.style.display = 'none';
    const im = document.createElement('img');
    im.className = 'px'; im.src = QT + icon; im.style.left = P(bx + 3); im.style.top = P(y + 3); im.style.width = P(12); im.style.height = P(12);
    root.appendChild(im);
    hit(root, bx, y, 18, 18, { button: true, onClick: fn, tooltip: () => ({ lines: lines ? lines() : [tip] }),
      enter: () => { hl.style.display = ''; }, leave: () => { hl.style.display = 'none'; } });
  });
}

// ------------------------------------------------------------------ quest view panel (ViewQuestPanel)
function openQuest(id) {
  const q = QB.byId.get(id);
  if (!q) return;
  if (q.ch.id !== QS.chapter) {
    selectChapter(q.ch.id);
    const n = chapterNodes(q.ch).find(x => x.q.id === id && !x.link);
    if (n) { QS.cx = n.x; QS.cy = n.y; }
  }
  const was = QS.quest;
  QS.quest = id; QS.page = 0; QS.textScroll = 0; QS.chExp = false;
  if (!was) { pushNav(); QS.questNav = true; }
  render();
}
function closeQuest() {
  if (!QS.quest) return;
  if (QS.questNav && navDepth > 0) history.back();
  else { QS.quest = null; render(); }
}

function renderQuestPanel(root, q) {
  const shade = div(root, '', 0, 0, ST.W, ST.H);
  shade.style.zIndex = 40;
  hits.set(shade, { button: true, onClick: () => closeQuest(), onRight: () => closeQuest() });
  shade.classList.add('hit');

  const title = '§#AAAAAA' + questTitle(q);
  const tLines = title.split('\n').flatMap(l => wrapFmt(fmtState(title.slice(0, title.indexOf(l))) + l, 500));
  const titleW = clamp(Math.max(...tLines.map(textW)), 150, 500);
  let w = Math.max(200, titleW + 54);
  if (q.mw) w = Math.max(w, q.mw);
  const tasks = q.tasks, rewards = q.rw || [];
  w = Math.max(w, 70 * 2 + 10);
  if (w % 2 === 0) w++;
  const w2 = Math.floor(w / 2);
  const titleH = tLines.length * 9;
  const top = Math.max(16, titleH + 8);
  const cols = Math.max(1, Math.floor((w2 - 3 + 2) / 20));
  const tRows = Math.max(1, Math.ceil(Math.max(tasks.length, 1) / cols)), rRows = Math.max(1, Math.ceil(Math.max(rewards.length, 1) / cols));
  const gridH = Math.max(tRows, rRows) * 20 - 2;

  // text
  const tw = w - 6;
  const textLines = [];   // {s} | {img} | {j} | {space}
  if (q.st) for (const l of wrapFmt('§7§o' + q.st, tw)) textLines.push({ s: l, center: true });
  const showText = !q.htc || QB.done.has(q.id);
  const pages = [[]];
  for (const d of (showText && q.d) || []) {
    if (d && d.pb) { pages.push([]); continue; }
    pages[pages.length - 1].push(d);
  }
  QS.page = clamp(QS.page, 0, pages.length - 1);
  if (q.st && pages[QS.page].length) textLines.push({ space: 7 });
  for (const d of pages[QS.page]) {
    if (typeof d === 'string') { for (const l of wrapFmt(d, tw)) textLines.push({ s: l }); }
    else if (d.img !== undefined) textLines.push(d);
    else if (d.j) textLines.push(d);
  }
  const lineH = l => l.space ?? (l.img !== undefined ? imgSize(l, tw)[1] + 1 : 9 + 1);
  let textH = textLines.reduce((a, l) => a + lineH(l), 0);
  if (pages.length > 1) textH += 3 + 15;
  const textTop = 16 + gridH + 12;
  const fullH = top + textTop + textH + (textLines.length || pages.length > 1 ? 4 : -6);
  const h = Math.min(fullH, ST.H - 10);
  const x = Math.floor((ST.W - w) / 2), y = Math.floor((ST.H - h) / 2);

  const p = div(root, 'qview', x, y, w, h);
  p.style.zIndex = 41;
  hits.set(ctxMenuBg(p, 0, 0, w, h), { tooltip: () => null });
  p.firstChild.classList.add('hit');
  // header
  const iconSize = Math.min(16, titleH + 2);
  drawQIcon(p, questIcon(q), 4, 4, iconSize);
  tLines.forEach((l, k) => text(p, l, Math.floor(w / 2), 4 + k * 9, { align: 'center' }));
  iconButton(p, w - iconSize - 2, 4, iconSize, 'close.png', ['Close'], () => closeQuest());
  // local completion toggle (stands in for in-game progress)
  const done = QB.done.has(q.id);
  const tbx = w - iconSize * 2 - 4;
  const tb = div(p, '', tbx, 4, iconSize, iconSize);
  if (done) checkSvg(tb, 0, 0, iconSize);
  else { const box = div(tb, '', 1, 1, iconSize - 2, iconSize - 2); box.style.outline = `${P(1)} solid #9a9a9a`; box.style.outlineOffset = P(-1); }
  hit(p, tbx, 4, iconSize, iconSize, { button: true, onClick: () => toggleDone(q),
    tooltip: () => ({ lines: [done ? 'Ticked off' : 'Not ticked off', '§7Click to ' + (done ? 'untick' : 'tick off') + ' this quest', '§8Saved in this browser only'] }) });
  if (q.ch.id !== QS.chapter) iconButton(p, iconSize + 6, 4, iconSize, 'link.png', ['Go to quest in ' + stripFmt(q.ch.t)], () => openQuest(q.id));
  div(p, '', 1, top, w - 2, 1).style.background = QC.border;

  const c = div(p, '', 0, top, w, h - top);
  c.style.overflow = 'hidden';
  // dependency arrows
  const deps = (q.deps || []).map(id => QB.byId.get(id)).filter(Boolean), dts = q.dependants || [];
  arrowButton(c, 0, 2, 'arrow_left.png', deps, 'Dependencies');
  arrowButton(c, w - 13, 2, 'arrow_right.png', dts, 'Dependants');
  text(c, 'Tasks', Math.floor((2 + w2 - 1) / 2), 4, { align: 'center', color: QC.tasks });
  text(c, 'Rewards', w2 + 2 + Math.floor((w2 - 3) / 2), 4, { align: 'center', color: QC.rewards });
  layoutButtons(c, 2, 16, w2 - 3, gridH, tasks, true, q);
  layoutButtons(c, w2 + 2, 16, w2 - 3, gridH, rewards, false, q);
  // dividers
  const hasText = textLines.length || pages.length > 1;
  div(c, '', w2, 0, 1, hasText ? 16 + gridH + 6 : 16 + gridH + 40).style.background = QC.border;
  if (hasText) div(c, '', 1, 16 + gridH + 6, w - 2, 1).style.background = QC.border;

  // description
  const viewH = h - top - textTop - 3;
  const maxScroll = Math.max(0, textH - viewH);
  QS.textScroll = clamp(QS.textScroll, 0, maxScroll);
  QR.textMax = maxScroll;
  const tclip = div(c, 'qtext', 3, textTop, tw, Math.max(0, viewH));
  tclip.style.overflow = 'hidden';
  tclip.dataset.qtext = '1';
  const tc = div(tclip, '', 0, -QS.textScroll);
  let ty = 0;
  for (const l of textLines) {
    if (l.space) { ty += l.space; continue; }
    if (l.img !== undefined) {
      const [iw, ih] = imgSize(l, tw);
      const ix = l.fit ? 0 : l.align === 'left' ? 0 : l.align === 'right' ? tw - iw : Math.floor((tw - iw) / 2);
      if (l.img) {
        const im = document.createElement('img');
        im.className = 'px'; im.src = l.img; im.draggable = false;
        im.style.left = P(ix); im.style.top = P(ty); im.style.width = P(iw); im.style.height = P(ih);
        tc.appendChild(im);
      } else {
        const miss = div(tc, '', ix, ty, iw, ih); miss.style.background = '#00000040';
        text(tc, '§8(image not available)', ix + iw / 2, ty + ih / 2 - 4, { align: 'center' });
      }
      ty += ih + 1;
      continue;
    }
    if (l.j) {
      let lx = 0;
      for (const seg of l.j) {
        const sw = textW(seg.s);
        text(tc, seg.s, lx, ty, {});
        if (seg.link || seg.url || seg.hover) {
          const target = seg.link && (QB.byId.get(seg.link) || QB.chById.get(seg.link));
          hit(tc, lx, ty, sw, 9, {
            button: true,
            onClick: () => {
              if (seg.url) window.open(seg.url, '_blank', 'noopener');
              else if (target && target.tasks) openQuest(target.id);
              else if (target) { selectChapter(target.id); closeQuest(); }
            },
            tooltip: () => ({ lines: seg.hover || (target ? [target.tasks ? questTitle(target) : target.t, '§8Click to open'] : seg.url ? ['§9' + seg.url] : []) }),
          });
        }
        lx += sw;
      }
      ty += 10;
      continue;
    }
    if (l.center) text(tc, l.s, Math.floor(tw / 2), ty, { align: 'center' });
    else text(tc, l.s, 0, ty, {});
    ty += 10;
  }
  if (pages.length > 1) {
    ty += 3;
    const lbl = `§7${QS.page + 1}/${pages.length}`;
    const lw = textW(lbl);
    text(tc, lbl, tw - 24 - lw, ty + 3, {});
    if (QS.page > 0) iconButton(tc, tw - 40 - lw, ty, 14, 'arrow_left.png', ['Previous Page'], () => { QS.page--; QS.textScroll = 0; render(); }, '#AAAAAA');
    if (QS.page < pages.length - 1) iconButton(tc, tw - 16, ty, 14, 'arrow_right.png', ['Next Page'], () => { QS.page++; QS.textScroll = 0; render(); }, '#AAAAAA');
  }
  if (maxScroll > 0) {
    const sbH = Math.max(8, viewH * viewH / textH);
    const sb = div(c, '', w - 4, textTop + (viewH - sbH) * QS.textScroll / maxScroll, 2, sbH);
    sb.style.background = '#ffffff40';
  }
}

function imgSize(l, tw) {
  let w = l.w || 16, h = l.h || 16;
  if (l.fit || w > tw) { const s = tw / w; w = Math.floor(w * s); h = Math.floor(h * s); }
  return [w, h];
}

function iconButton(parent, x, y, s, file, tip, onClick, tint) {
  const hl = div(parent, '', x, y, s, s); hl.style.background = '#ffffff30'; hl.style.display = 'none';
  if (tint) tintMask(div(parent, 'qtint', x, y, s, s), file, tint);
  else {
    const im = document.createElement('img');
    im.className = 'px'; im.src = QT + file; im.draggable = false;
    im.style.left = P(x); im.style.top = P(y); im.style.width = P(s); im.style.height = P(s);
    parent.appendChild(im);
  }
  return hit(parent, x, y, s, s, { button: true, onClick, tooltip: () => ({ lines: tip }), enter: () => { hl.style.display = ''; }, leave: () => { hl.style.display = 'none'; } });
}

function arrowButton(parent, x, y, file, list, label) {
  const el = div(parent, 'qtint', x, y, 13, 13);
  tintMask(el, file, list.length ? '#AAAAAA' : QC.border);
  hit(parent, x, y, 13, 13, {
    button: true,
    onClick: list.length ? () => { if (list.length === 1) openQuest(list[0].id); else QS.listOpen = QS.listOpen === label ? null : label, render(); } : null,
    tooltip: () => ({ lines: list.length ? ['View ' + label, ...list.slice(0, 12).map(d => '§7' + stripFmt(questTitle(d).split('\n')[0]) + (d.ch.id !== QS.chapter ? ' §8(' + stripFmt(d.ch.t) + ')' : '')),
      ...(list.length > 12 ? [`§8+${list.length - 12} more`] : []), list.length === 1 ? '§8Click to open' : '§8Click for a list'] : ['No ' + label] }),
  });
  if (QS.listOpen === label && list.length > 1) {
    const lw = Math.min(220, Math.max(...list.map(d => textW(stripFmt(questTitle(d).split('\n')[0])))) + 24);
    const lx = file === 'arrow_left.png' ? x + 14 : x - lw - 1;
    const lh = list.length * 14 + 2;
    const box = div(parent, '', lx, y, lw, lh);
    box.style.zIndex = 10;
    box.style.background = '#202224f0'; box.style.outline = `${P(1)} solid ${QC.border}`;
    list.forEach((d, k) => {
      const ry = 1 + k * 14;
      const hl = div(box, '', 1, ry, lw - 2, 14); hl.style.background = '#ffffff28'; hl.style.display = 'none';
      drawQIcon(box, questIcon(d), 3, ry + 1, 12);
      let t = stripFmt(questTitle(d).split('\n')[0]);
      while (t.length > 1 && textW(t) > lw - 22) t = t.slice(0, -1);
      text(box, (QB.done.has(d.id) ? '§a' : '§f') + t, 18, ry + 3, {});
      hit(box, 0, ry, lw, 14, { button: true, onClick: () => { QS.listOpen = null; openQuest(d.id); },
        enter: () => { hl.style.display = ''; }, leave: () => { hl.style.display = 'none'; } });
    });
  }
}

function layoutButtons(parent, px, py, pw, ph, items, isTask, q) {
  if (!items.length) {
    const s = isTask ? 'No tasks' : 'No rewards';
    const bw = textW(s) + 8;
    text(parent, s, px + Math.floor(pw / 2), py + Math.floor((ph - 8) / 2) + 1, { align: 'center', color: QC.disabled });
    void bw;
    return;
  }
  const cols = Math.max(1, Math.floor((pw + 2) / 20));
  const n = items.length, rows = Math.ceil(n / cols);
  const usedCols = Math.min(cols, n);
  const ox = px + Math.floor((pw - (usedCols * 20 - 2)) / 2), oy = py + Math.floor((ph - (rows * 20 - 2)) / 2);
  items.forEach((t, k) => {
    t.q = q;
    const bx = ox + (k % cols) * 20, by = oy + Math.floor(k / cols) * 20;
    const hov = div(parent, '', bx, by, 18, 18);
    hov.style.outline = `${P(1)} solid ${QC.border}`; hov.style.outlineOffset = P(-1); hov.style.background = '#00000044'; hov.style.display = 'none';
    const ic = taskIcon(t) || (t.type === 'command' ? { url: QT + 'icon_globe.png' } : null);
    const info = {};
    if (ic) drawQIcon(parent, ic, bx + 1, by + 1, 16, info);
    const done = QB.done.has(q.id);
    if (done && (isTask || false)) checkSvg(parent, bx + 18 - 9, by + 1, 8);
    else if (!isTask && done) { const a = document.createElement('img'); a.className = 'px'; a.src = QT + 'alert.png'; a.style.left = P(bx + 9); a.style.top = P(by + 1); a.style.width = P(8); a.style.height = P(8); parent.appendChild(a); }
    else if ((t.n || 1) > 1) {
      const s = fmtShort(t.n);
      text(parent, s, bx + 19 - textW(s) / 2, by + 15, { half: true, z: 3 });
    }
    const lines = () => {
      const L = [taskTitle(t)];
      if (isTask) {
        if (t.type === 'item' && (t.n || 1) > 1) L.push(`§2${done ? fmtNum(t.n) : 0} / ${fmtNum(t.n)}`);
        if (t.opt) L.push('§7Optional Task');
        if (t.consume) L.push('§8Items will be consumed');
        if (t.type === 'checkmark') L.push('§8Click the ✔ next to the quest title to tick it off');
      } else {
        if (t.team) L.push('§7Team Reward');
        if (t.type === 'command') L.push('§8' + t.cmd);
      }
      const list = t.ref != null ? refList(t.ref) : [];
      if (t.ref != null && list.length) {
        const st = slotTooltip({ slot: true, ref: t.ref, cur: info.cur });
        const extra = st.lines.slice(1);
        if (stripFmt(st.lines[0]) !== stripFmt(L[0]).replace(/^\d+(-\d+)?x /, '')) extra.unshift(st.lines[0]);
        L.push(...extra);
        return { lines: L, grid: st.grid };
      }
      if (t.missing) L.push('§8' + t.missing + ' (not in the recipe data)');
      return { lines: L };
    };
    Object.assign(info, t.ref != null && refList(t.ref).length
      ? { slot: true, ref: t.ref, tooltip: lines, enter: () => { hov.style.display = ''; }, leave: () => { hov.style.display = 'none'; } }
      : { button: true, onClick: t.type === 'checkmark' ? () => toggleDone(q) : null, tooltip: lines,
        enter: () => { hov.style.display = ''; }, leave: () => { hov.style.display = 'none'; } });
    hit(parent, bx, by, 18, 18, info);
  });
}

// ------------------------------------------------------------------ input
function questWheel(e) {
  const dir = e.deltaY > 0 ? 1 : -1;
  if (QS.quest) {
    const t = e.target.closest && e.target.closest('.qview');
    if (t) { QS.textScroll = clamp(QS.textScroll + dir * 20, 0, (QR && QR.textMax) || 0); render(); }
    return;
  }
  if (e.target.closest && e.target.closest('.qpanel')) return;
  setZoom(QS.zoom - dir * 4, ST.mouse.x, ST.mouse.y);
}
function setZoom(z, mx, my) {
  z = clamp(z, 4, 28);
  if (z === QS.zoom) return;
  const r = mapRect();
  // keep the quest point under the cursor still
  const ux = (mx - r.x - r.w / 2) / unit() + QS.cx, uy = (my - r.y - r.h / 2) / unit() + QS.cy;
  QS.zoom = z;
  QS.cx = ux - (mx - r.x - r.w / 2) / unit(); QS.cy = uy - (my - r.y - r.h / 2) / unit();
  saveQuestView();
  render();
}
function panBy(dx, dy) {
  if (!QR) return;
  QS.cx -= dx / unit(); QS.cy -= dy / unit();
  clampCamera(bounds(QR.ch, QR.nodes));
  placeContent();
  drawLines();
}

function setupQuestInput() {
  const scr = $('screen');
  scr.addEventListener('mousedown', e => {
    if (!inQuests() || e.button !== 0 && e.button !== 1) return;
    const map = e.target.closest && e.target.closest('[data-qmap]');
    if (!map || QS.quest) return;
    const el = e.target.closest('.hit');
    if (el && hits.get(el) && (hits.get(el).button || hits.get(el).slot)) return;
    QS.drag = { x: e.clientX, y: e.clientY };
    e.preventDefault();
  });
  window.addEventListener('mousemove', e => {
    if (!QS.drag) return;
    panBy((e.clientX - QS.drag.x) / ST.g, (e.clientY - QS.drag.y) / ST.g);
    QS.drag = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener('mouseup', () => { if (QS.drag) { QS.drag = null; saveQuestView(); } });
  // touch: one finger pans, two fingers zoom
  let tp = null;
  scr.addEventListener('touchstart', e => {
    if (!inQuests() || QS.quest) { tp = null; return; }
    if (e.touches.length === 1) {
      const onMap = e.target.closest && e.target.closest('[data-qmap]');
      tp = onMap ? { x: e.touches[0].clientX, y: e.touches[0].clientY, moved: false } : null;
    } else if (e.touches.length === 2) {
      const [a, b] = e.touches;
      tp = { pinch: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: QS.zoom, mx: (a.clientX + b.clientX) / 2 / ST.g, my: (a.clientY + b.clientY) / 2 / ST.g };
    }
  }, { passive: true });
  scr.addEventListener('touchmove', e => {
    if (!tp || !inQuests()) return;
    if (tp.pinch && e.touches.length === 2) {
      const [a, b] = e.touches;
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const z = clamp(Math.round(tp.z * d / tp.pinch), 4, 28);
      if (z !== QS.zoom) setZoom(z, tp.mx, tp.my);
    } else if (!tp.pinch && e.touches.length === 1) {
      const p = e.touches[0];
      const dx = p.clientX - tp.x, dy = p.clientY - tp.y;
      if (tp.moved || Math.abs(dx) > 10 || Math.abs(dy) > 10) {
        tp.moved = true;
        panBy(dx / ST.g, dy / ST.g);
        tp.x = p.clientX; tp.y = p.clientY;
      }
    }
  }, { passive: true });
  scr.addEventListener('touchend', e => { if (tp && tp.moved) saveQuestView(); if (!e.touches.length) tp = null; }, { passive: true });
}

const inQuests = () => !!(ST.view && ST.view.mode === 'quests');

function openQuests() {
  if (inQuests()) return;
  if (ST.view) ST.history.push(ST.view);
  ST.view = { mode: 'quests', groups: [] };
  ST.settingsOpen = false;
  pushNav();
  render();
  if (!QB.data) loadQuests().then(() => { if (inQuests()) render(); }, err => { console.error(err); toast('§cCould not load the quest book'); });
}
