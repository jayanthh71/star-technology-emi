'use strict';
/* EMI for Star Technology — a browser recreation of the EMI recipe viewer.
   Coordinates are in Minecraft GUI pixels; everything is scaled by the GUI scale (ST.g). */

// ------------------------------------------------------------------ state
const ST = {
  g: 3, scaleSetting: 'auto', theme: 'dark', shaded: true, showIds: true,
  W: 0, H: 0,
  query: '', indexPage: 0, favPage: 0,
  view: null, history: [],
  hover: null, mouse: { x: -100, y: -100, cx: -100, cy: -100 },
  cycle: 0, settingsOpen: false,
};
let DB = null;
const TEX = { size: {}, bars: {} };
let WIDTHS = {};
const LS = window.localStorage;

const COLORS = '000000 0000AA 00AA00 00AAAA AA0000 AA00AA FFAA00 AAAAAA 555555 5555FF 55FF55 55FFFF FF5555 FF55FF FFFF55 FFFFFF'
  .split(' ').map(h => parseInt(h, 16));
const TIER_NAMES = ['ULV', 'LV', 'MV', 'HV', 'EV', 'IV', 'LuV', 'ZPM', 'UV', 'UHV', 'UEV', 'UIV', 'UXV', 'OpV', 'MAX'];
const TIER_COLORS = ['§8', '§7', '§b', '§6', '§5', '§9', '§d', '§c', '§3', '§4', '§a', '§2', '§e', '§9§l', '§c§l'];
const NF = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

// ------------------------------------------------------------------ helpers
const $ = id => document.getElementById(id);
const P = n => (n * ST.g) + 'px';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function div(parent, cls, x, y, w, h) {
  const d = document.createElement('div');
  if (cls) d.className = cls;
  d.style.left = P(x); d.style.top = P(y);
  if (w != null) d.style.width = P(w);
  if (h != null) d.style.height = P(h);
  parent.appendChild(d);
  return d;
}

function texUrl(name) { return `tex/${ST.theme}/${name}`; }

function tex(parent, name, u, v, w, h, x, y, dw, dh) {
  const [tw, th] = TEX.size[name] || [256, 256];
  const d = div(parent, 'tex', x, y, dw ?? w, dh ?? h);
  d.style.backgroundImage = `url(${texUrl(name)})`;
  d.style.backgroundPosition = `${-u * ST.g}px ${-v * ST.g}px`;
  d.style.backgroundSize = `${tw * ST.g}px ${th * ST.g}px`;
  return d;
}

// corner: px, or [vertical, horizontal] like vanilla blitNineSliced
function nine(parent, piece, x, y, w, h, corner) {
  const [cv, ch] = Array.isArray(corner) ? corner : [corner, corner];
  const d = div(parent, 'np', x, y, w, h);
  d.style.borderWidth = `${P(cv)} ${P(ch)}`;
  d.style.borderImage = `url(${texUrl('np_' + piece + '.png')}) ${cv} ${ch} fill / ${P(cv)} ${P(ch)} stretch`;
  return d;
}

// vanilla Button: widgets.png nine-sliced (20 x 4 corners), white label with shadow
function vbutton(parent, x, y, w, h, label, onClick) {
  const ch = Math.min(20, Math.floor(w / 2));
  const bg = nine(parent, 'button', x, y, w, h, [4, ch]);
  text(parent, label, x + Math.floor(w / 2), y + Math.floor((h - 8) / 2), { align: 'center', shadow: true });
  const set = hov => { bg.style.borderImageSource = `url(${texUrl('np_button' + (hov ? '_hover' : '') + '.png')})`; };
  hit(parent, x, y, w, h, { button: true, onClick, enter: () => set(true), leave: () => set(false) });
  return bg;
}

// ------------------------------------------------------------------ text
// formatting codes: vanilla §0-f §k-o §r, plus §#rrggbb for exact RGB colours from the in-game export
function stripFmt(s) { return String(s).replace(/§#[0-9a-fA-F]{6}|§./g, ''); }

function charW(ch) {
  if (ch === ' ') return 4;
  const w = WIDTHS[ch.codePointAt(0)];
  if (w != null) return w;
  return ch.codePointAt(0) > 0x2E80 ? 9 : 6;
}

function textW(str) {
  let w = 0, bold = false;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '§' && i + 1 < s.length) {
      const k = s[++i].toLowerCase();
      if (k === '#') { i += 6; bold = false; continue; }
      if (k === 'l') bold = true; else if (k === 'r' || '0123456789abcdef'.includes(k)) bold = false;
      continue;
    }
    w += charW(c) + (bold ? 1 : 0);
  }
  return w;
}

function segments(str, base) {
  const segs = [];
  let cur = { t: '', c: base, b: 0, i: 0, u: 0, s: 0 };
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '§' && i + 1 < s.length) {
      const k = s[++i].toLowerCase();
      if (cur.t) { segs.push(cur); cur = { ...cur, t: '' }; }
      const ci = '0123456789abcdef'.indexOf(k);
      if (k === '#') { cur = { t: '', c: parseInt(s.substr(i + 1, 6), 16) || 0, b: 0, i: 0, u: 0, s: 0 }; i += 6; continue; }
      if (ci >= 0) cur = { t: '', c: COLORS[ci], b: 0, i: 0, u: 0, s: 0 };
      else if (k === 'l') cur.b = 1;
      else if (k === 'o') cur.i = 1;
      else if (k === 'n') cur.u = 1;
      else if (k === 'm') cur.s = 1;
      else if (k === 'r') cur = { t: '', c: base, b: 0, i: 0, u: 0, s: 0 };
      continue;
    }
    cur.t += ch;
  }
  if (cur.t) segs.push(cur);
  return segs;
}

const rgb = c => `${(c >> 16) & 255} ${(c >> 8) & 255} ${c & 255}`;
const shadowOf = c => ((c & 0xFCFCFC) >> 2);

/** Draws Minecraft-formatted text with its top-left at (x, y). opts: color, shadow, align, half */
function text(parent, str, x, y, opts = {}) {
  const color = opts.color ?? 0xFFFFFF;
  const scale = opts.half ? 0.5 : 1;
  const w = textW(str) * scale;
  if (opts.align === 'center') x -= Math.floor(w / 2);
  else if (opts.align === 'right') x -= w;
  const d = div(parent, 't' + (opts.shadow === false ? '' : ' sh') + (opts.half ? ' half' : ''), x, y);
  for (const sg of segments(str, color)) {
    const sp = document.createElement('span');
    sp.textContent = sg.t;
    sp.style.setProperty('--c', rgb(sg.c));
    sp.style.setProperty('--sc', rgb(shadowOf(sg.c)));
    let cls = '';
    if (sg.b) cls += ' b'; if (sg.i) cls += ' i'; if (sg.u) cls += ' u'; if (sg.s) cls += ' s';
    if (cls) sp.className = cls.trim();
    d.appendChild(sp);
  }
  if (opts.z) d.style.zIndex = opts.z;
  return d;
}

function fmtNum(n) { return NF.format(n); }
function fmtShort(n) {
  const a = Math.abs(n);
  for (const [v, s] of [[1e15, 'P'], [1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k']]) {
    if (a >= v) return (n / v).toFixed(1).replace(/\.0$/, '') + s;
  }
  return String(n);
}
function fmtSeconds(ticks) { return NF.format(Math.round(ticks / 20 * 100) / 100); }

// ------------------------------------------------------------------ stacks
const S = i => DB.stacks[i];
const isFluid = i => DB.stacks[i][0] === 'f';
function stackName(i) { return DB.stacks[i][2]; }

function refList(ref) {
  if (Array.isArray(ref)) { const out = []; for (const r of ref) out.push(...refList(r)); return out; }
  if (ref < 0) return DB.tags[-ref - 1][2];
  return [ref];
}
// like EmiIngredient.of(tag): a tag with exactly one member is shown as that stack
function refIsTag(ref) { return !Array.isArray(ref) && ref < 0 && DB.tags[-ref - 1][2].length !== 1; }
function refFirst(ref) { const l = refList(ref); return l.length ? l[0] : -1; }

function stackKey(i) {
  const s = DB.stacks[i];
  const ex = s[6] || {};
  return s[0] + ':' + s[1] + (ex.cfg != null ? '@' + ex.cfg : '') + (ex.nbt ? '{' + ex.nbt : '');
}

function tagName(ti) {
  const [kind, name] = DB.tags[ti];
  const k = (kind === 'f' ? 'tag.fluid.' : 'tag.item.') + name.replace(':', '.').replace(/\//g, '.');
  return DB.tagNames?.[k] || '#' + name;
}

// ------------------------------------------------------------------ search
function compileQuery(q) {
  q = q.trim();
  if (!q) return null;
  const groups = q.split('|').map(g => g.trim()).filter(Boolean).map(g => {
    const terms = [];
    const rx = /(-?)([@#$&]?)("([^"]*)"|\/((?:\\\/|[^/])*)\/|(\S+))/g;
    let m;
    while ((m = rx.exec(g))) {
      const neg = !!m[1], pre = m[2];
      let val, re = null;
      if (m[5] != null) { try { re = new RegExp(m[5], 'i'); } catch { re = null; } val = m[5]; }
      else val = (m[4] ?? m[6] ?? '').toLowerCase();
      if (!val && !pre) continue;
      terms.push({ neg, pre, val, re });
    }
    return terms;
  });
  return i => groups.some(terms => terms.every(t => {
    const h = DB.search[i];
    let ok;
    const test = s => t.re ? t.re.test(s) : s.includes(t.val);
    if (t.pre === '@') ok = test(h.mod);
    else if (t.pre === '#') ok = test(tagsOf(i));
    else if (t.pre === '$') ok = test(h.tip);
    else if (t.pre === '&') ok = test(h.id);
    else ok = test(h.name) || test(h.tip);
    return t.neg ? !ok : ok;
  }));
}

function tagsOf(i) {
  if (!DB.stackTags) {
    DB.stackTags = new Map();
    DB.tags.forEach(([kind, name, members]) => {
      for (const s of members) {
        const cur = DB.stackTags.get(s);
        DB.stackTags.set(s, cur ? cur + ' ' + name : name);
      }
    });
  }
  return DB.stackTags.get(i) || '';
}

let filteredCache = { q: null, list: null };
function filteredIndex() {
  if (filteredCache.q === ST.query) return filteredCache.list;
  const f = compileQuery(ST.query);
  const list = f ? DB.index.filter(f) : DB.index;
  filteredCache = { q: ST.query, list };
  return list;
}

// ------------------------------------------------------------------ favourites
// entries are { s: stack } or, for EMI "recipe favorites", { s: output stack, r: recipe }
function loadFavs() {
  try {
    const saved = JSON.parse(LS.getItem('emi.favorites') || 'null');
    if (Array.isArray(saved)) {
      const rIdx = new Map(DB.recipes.map((r, ri) => [r.id, ri]));
      return saved.map(e => {
        if (typeof e === 'string') { const si = DB.keyIdx.get(e); return si != null ? { s: si } : null; }
        const si = DB.keyIdx.get(e.k), ri = rIdx.get(e.r);
        return si != null ? (ri != null ? { s: si, r: ri } : { s: si }) : null;
      }).filter(Boolean);
    }
  } catch { /* ignore */ }
  return (DB.favorites || []).map(si => ({ s: si }));
}
function saveFavs() {
  LS.setItem('emi.favorites', JSON.stringify(ST.favs.map(e => e.r != null ? { k: stackKey(e.s), r: DB.recipes[e.r].id } : stackKey(e.s))));
}
function favIndex(si, ri) { return ST.favs.findIndex(e => ri != null ? e.r === ri : (e.s === si && e.r == null)); }
function toggleFav(si, ri) {
  const at = favIndex(si, ri);
  if (at >= 0) ST.favs.splice(at, 1); else ST.favs.push(ri != null ? { s: si, r: ri } : { s: si });
  saveFavs();
  render();
}

// ------------------------------------------------------------------ recipe lookups
function buildIndices() {
  const byOut = new Map(), byIn = new Map(), byWs = new Map();
  const add = (m, k, ri) => { const a = m.get(k); if (!a) m.set(k, [ri]); else if (a[a.length - 1] !== ri) a.push(ri); };
  DB.recipes.forEach((r, ri) => {
    for (const key of ['o', 'fo']) for (const s of r[key] || []) if (s) for (const st of refList(s[0])) add(byOut, st, ri);
    for (const key of ['i', 'fi']) for (const s of r[key] || []) if (s) for (const st of refList(s[0])) add(byIn, st, ri);
  });
  DB.cats.forEach((c, ci) => { for (const w of c.ws) { const a = byWs.get(w) || []; a.push(ci); byWs.set(w, a); } });
  DB.byOut = byOut; DB.byIn = byIn; DB.byWs = byWs;
}

function baseOf(i) { const ex = DB.stacks[i][6]; return ex && ex.base != null ? ex.base : i; }

function groupsFor(mode, si) {
  const ids = new Set([si, baseOf(si)]);
  const byCat = new Map();
  const push = (ri) => { const c = DB.recipes[ri].c; let a = byCat.get(c); if (!a) byCat.set(c, a = []); a.push(ri); };
  const seen = new Set();
  const src = mode === 'recipes' ? DB.byOut : DB.byIn;
  for (const id of ids) for (const ri of src.get(id) || []) if (!seen.has(ri)) { seen.add(ri); push(ri); }
  for (const a of byCat.values()) a.sort((x, y) => x - y);
  const groups = [...byCat.entries()].map(([cat, recipes]) => ({ cat, recipes }));
  if (mode === 'uses') {
    for (const id of ids) for (const ci of DB.byWs.get(id) || []) {
      const g = groups.find(x => x.cat === ci);
      const all = DB.catRecipes[ci];
      if (g) g.recipes = all; else groups.push({ cat: ci, recipes: all, ws: true });
    }
  }
  groups.sort((a, b) => a.cat - b.cat);
  return groups;
}

// ------------------------------------------------------------------ recipe layouts
const EMPTY_ARROW = [44, 0, 24, 17], FULL_ARROW = [44, 17, 24, 17];
const EMPTY_FLAME = [68, 0, 14, 14], FULL_FLAME = [68, 14, 14, 14];
const SHAPELESS = [95, 0, 16, 13];

function slotW(s, x, y, extra = {}) {
  if (!s) return { t: 'slot', x, y, ref: null, ...extra };
  return { t: 'slot', x, y, ref: s[0], amt: s[1], ch: s[2], bo: s[3], ...extra };
}

function gtGrid(n) {
  if (n <= 0) return [0, 0];
  const sq = Math.sqrt(n);
  if (sq % 1 === 0) return [sq, sq];
  if (n === 3) return [3, 1];
  let left = Math.ceil(sq), down = left - 1;
  if (n > left * down) down = left;
  return [left, down];
}

/** GT slot block (items grid + fluids) — returns {w, h, place(list, flist, ox, oy, out)} */
function gtBlock(nItems, nFluids, isOut) {
  const [cols, rows] = gtGrid(nItems);
  const beside = nFluids > 0 && rows >= nFluids && cols < 3 && nItems > 0;
  let w, h;
  if (beside) { w = cols * 18 + 18; h = Math.max(rows, nFluids) * 18; }
  else {
    const fcols = Math.min(3, nFluids), frows = Math.ceil(nFluids / 3);
    w = Math.max(cols * 18, fcols * 18); h = rows * 18 + frows * 18;
  }
  return {
    w, h,
    slots(items, fluids, ox, oy, mkExtra) {
      const ws = [];
      const ix = beside && !isOut ? ox + 18 : ox;
      for (let k = 0; k < cols * rows; k++) {
        ws.push(slotW(items[k], ix + (k % cols) * 18, oy + Math.floor(k / cols) * 18, mkExtra(false)));
      }
      for (let k = 0; k < nFluids; k++) {
        let fx, fy;
        if (beside) { fx = isOut ? ox + cols * 18 : ox; fy = oy + k * 18; }
        else { fx = ox + (k % 3) * 18; fy = oy + rows * 18 + Math.floor(k / 3) * 18; }
        ws.push(slotW(fluids[k], fx, fy, mkExtra(true)));
      }
      return ws;
    },
  };
}

function tierOf(eu) {
  const a = Math.abs(eu);
  for (let t = 0; t < 15; t++) if (a <= 8 * Math.pow(4, t)) return t;
  return 14;
}

function gtLayout(r, cat) {
  const [mi, mo, mfi, mfo] = cat.io || [0, 0, 0, 0];
  const I = r.i || [], FI = r.fi || [], O = r.o || [], FO = r.fo || [];
  const inB = gtBlock(Math.max(mi, I.length), Math.max(mfi, FI.length), false);
  const outB = gtBlock(Math.max(mo, O.length), Math.max(mfo, FO.length), true);
  const barName = 'gt_progress_bar_' + (TEX.bars[cat.bar] ? cat.bar : 'arrow') + '.png';
  const [bw, bh2] = TEX.size[barName] || [20, 40];
  const bh = Math.floor(bh2 / 2);
  const blockH = Math.max(inB.h, outB.h, 18);
  const inX = 4, inY = 4 + Math.floor((blockH - inB.h) / 2);
  const barX = inX + inB.w + 15;
  let W = 164;
  let outX = Math.max(barX + bw + 12, W - 22 - outB.w);
  W = Math.max(W, outX + outB.w + 22);
  const ws = [];
  const ex = (isOut) => (fl) => ({ fluid: fl, gt: true, out: isOut });
  ws.push(...inB.slots(I, FI, inX, inY, ex(false)));
  ws.push(...outB.slots(O, FO, outX, 4 + Math.floor((blockH - outB.h) / 2), ex(true)));
  ws.push({ t: 'bar', name: barName, x: barX, y: 4 + Math.floor((blockH - bh) / 2), w: bw, h: bh, dur: r.d / 20 });
  // info text
  const L = [];
  const x = r.x || {};
  if (!x.hide_duration) L.push(`Duration: ${fmtSeconds(r.d)}s`);
  if (r.eu) {
    if (r.eu > 0) {
      L.push(`Total: ${fmtShort(r.eu * r.d)} EU`);
      L.push(`Usage: ${fmtNum(r.eu)} EU/t`);
    } else L.push(`Generation: ${fmtNum(-r.eu)} EU/t`);
  }
  if (x.duration_is_total_cwu) L.push(`Computation: ${fmtNum(r.d)} CWU`);
  if (r.cwu) L.push(`Min. Computation: ${fmtNum(r.cwu)} CWU/t`);
  if (x.ebf_temp) L.push(`Temp: ${fmtNum(x.ebf_temp)}K`);
  if (x.eu_to_start) L.push(`EU To Start: ${fmtShort(x.eu_to_start)}EU`);
  if (x.reflector_tier) L.push(`Reflector Tier: ${x.reflector_tier}`);
  if (x.vacuum_level) L.push(`Vacuum Level: ${x.vacuum_level}`);
  if (x.min_saturation != null) L.push(`Saturation: ${x.min_saturation}-${x.max_saturation}`);
  for (const c of r.cond || []) L.push(c);
  let ty = 4 + blockH + 8;
  for (const line of L) { ws.push({ t: 'text', x: 2, y: ty, s: line, c: 0xFFFFFF }); ty += 10; W = Math.max(W, textW(line) + 4); }
  if (r.eu) {
    const t = tierOf(r.eu);
    ws.push({ t: 'text', x: W - 2, y: ty, s: TIER_COLORS[t] + TIER_NAMES[t], align: 'right', shadow: false });
  }
  return { w: W, h: ty + (r.eu ? 11 : 1), ws };
}

function craftingLayout(r) {
  const ws = [];
  const g = r.g || [3, 3];
  const gw = Math.max(3, g[0]), gh = Math.max(3, g[1]);
  const cells = new Array(gw * gh).fill(null);
  if (r.sl) r.i.forEach((s, k) => { cells[k] = s; });
  else r.i.forEach((s, k) => { cells[Math.floor(k / g[0]) * gw + (k % g[0])] = s; });
  cells.forEach((s, k) => ws.push(slotW(s, (k % gw) * 18, Math.floor(k / gw) * 18)));
  const ax = gw * 18 + 6, ay = Math.floor((gh * 18 - 17) / 2);
  ws.push({ t: 'tex', name: 'widgets.png', uv: EMPTY_ARROW, x: ax, y: ay });
  if (r.sl) ws.push({ t: 'tex', name: 'widgets.png', uv: SHAPELESS, x: gw * 18 + 43, y: 0, tip: ['Shapeless'] });
  ws.push(slotW(r.o[0], gw * 18 + 38, Math.floor((gh * 18 - 26) / 2), { large: true, out: true }));
  return { w: gw * 18 + 64, h: gh * 18, ws };
}

function cookingLayout(r) {
  const ws = [];
  ws.push({ t: 'tex', name: 'widgets.png', uv: EMPTY_FLAME, x: 1, y: 24 });
  ws.push({ t: 'flame', x: 1, y: 24 });
  ws.push({ t: 'arrow', x: 24, y: 5, dur: r.t / 20, tip: [`${fmtSeconds(r.t)} Seconds`] });
  ws.push(slotW(r.i[0], 0, 4));
  ws.push(slotW(r.o[0], 56, 0, { large: true, out: true }));
  if (r.xp) ws.push({ t: 'text', x: 26, y: 28, s: `${fmtNum(r.xp)} XP`, c: 0xFFFFFF });
  return { w: 82, h: 38, ws };
}

function stonecutLayout(r) {
  return { w: 82, h: 18, ws: [slotW(r.i[0], 0, 0), { t: 'tex', name: 'widgets.png', uv: EMPTY_ARROW, x: 27, y: 1 },
    slotW(r.o[0], 58, 0, { out: true })] };
}

function smithingLayout(r) {
  const ws = r.i.map((s, k) => slotW(s, k * 18, 0));
  ws.push({ t: 'tex', name: 'widgets.png', uv: EMPTY_ARROW, x: 62, y: 1 });
  ws.push(slotW(r.o[0], 94, 0, { out: true }));
  return { w: 112, h: 18, ws };
}

function cols(n) { return n <= 1 ? 1 : n <= 4 ? 2 : 3; }

function genericLayout(r) {
  const ins = [...(r.i || []).map(s => [s, false]), ...(r.fi || []).map(s => [s, true])];
  const outs = [...(r.o || []).map(s => [s, false]), ...(r.fo || []).map(s => [s, true])];
  const ic = cols(ins.length), oc = cols(outs.length);
  const inW = ins.length ? ic * 18 : 0, inH = Math.ceil(ins.length / ic) * 18;
  const outW = outs.length ? oc * 18 : 0, outH = Math.ceil(outs.length / oc) * 18;
  const bodyH = Math.max(inH, outH, 18);
  const ws = [];
  const iy = Math.floor((bodyH - inH) / 2), oy = Math.floor((bodyH - outH) / 2);
  ins.forEach(([s, fl], k) => ws.push(slotW(s, (k % ic) * 18, iy + Math.floor(k / ic) * 18)));
  const ax = inW ? inW + 6 : 0;
  ws.push({ t: 'tex', name: 'widgets.png', uv: EMPTY_ARROW, x: ax, y: Math.floor((bodyH - 17) / 2) });
  const ox = ax + 24 + 8;
  outs.forEach(([s, fl], k) => ws.push(slotW(s, ox + (k % oc) * 18, oy + Math.floor(k / oc) * 18, { out: true })));
  let W = ox + outW, y = bodyH + 3;
  for (const line of r.tx || []) { ws.push({ t: 'text', x: 0, y, s: line, c: 0xFFFFFF }); y += 10; W = Math.max(W, textW(line)); }
  return { w: Math.max(W, 60), h: r.tx && r.tx.length ? y - 1 : bodyH, ws };
}

function tagLayout(r) {
  const ws = [{ t: 'text', x: 0, y: 0, s: r.title, c: 0xFFFFFF }];
  r.items.forEach((si, k) => ws.push(slotW([si, 1], (k % 8) * 18, 11 + Math.floor(k / 8) * 18)));
  return { w: Math.max(144, textW(r.title)), h: 11 + Math.ceil(r.items.length / 8) * 18, ws };
}

const layoutCache = new Map();
function layoutOf(ri) {
  if (typeof ri === 'object') return tagLayout(ri);
  let l = layoutCache.get(ri);
  if (l) return l;
  const r = DB.recipes[ri], cat = DB.cats[r.c];
  switch (cat.kind) {
    case 'gt': l = gtLayout(r, cat); break;
    case 'crafting': l = craftingLayout(r); break;
    case 'cooking': l = cookingLayout(r); break;
    case 'stonecutting': l = stonecutLayout(r); break;
    case 'smithing': l = smithingLayout(r); break;
    default: l = genericLayout(r);
  }
  layoutCache.set(ri, l);
  return l;
}

// ------------------------------------------------------------------ screen geometry
function computeScale() {
  const vw = window.innerWidth, vh = window.innerHeight;
  let g;
  if (ST.scaleSetting === 'auto') {
    g = 1;
    while (g < 6 && vw / (g + 1) >= 320 && vh / (g + 1) >= 240) g++;
  } else g = +ST.scaleSetting;
  ST.g = g;
  ST.W = Math.floor(vw / g); ST.H = Math.floor(vh / g);
  document.documentElement.style.setProperty('--g', g);
}

function recipeScreenGeom() {
  const v = ST.view;
  const grp = v.groups[v.tab];
  const minW = 176;
  let bgH = Math.min(256, ST.H - 52 - 20);
  if (!grp.geom || grp.geom.baseH !== bgH) {
    const baseH = bgH;
    let tallest = 0;
    for (const ri of grp.recipes) tallest = Math.max(tallest, layoutOf(ri).h + 8);
    bgH = Math.max(bgH, tallest + 33 + 5);
    let maxBox = 0;
    const heights = [];
    for (const ri of grp.recipes) {
      const l = layoutOf(ri);
      maxBox = Math.max(maxBox, l.w + 8 + buttonCols(l.h + 8) * 14 - 1);
      heights.push(l.h + 8);
    }
    const avail = bgH - 33 - 5;
    const pages = [];
    let cur = [], used = 0;
    grp.recipes.forEach((ri, k) => {
      const h = heights[k];
      if (cur.length && used + h > avail) { pages.push(cur); cur = []; used = 0; }
      cur.push(ri); used += h + 2;
    });
    if (cur.length) pages.push(cur);
    grp.geom = { baseH, bgH, bgW: Math.max(minW, maxBox + 9), pages };
  }
  const { bgW, pages } = grp.geom;
  bgH = grp.geom.bgH;
  const x = Math.floor((ST.W - bgW) / 2), y = Math.max(28, Math.floor((ST.H - bgH) / 2) + 1);
  return { x, y, bgW, bgH, pages, minW, bo: Math.floor((bgW - minW) / 2) };
}

function buttonCols(boxH) {
  const per = Math.max(1, Math.floor((boxH - 4 + 2) / 14));
  return Math.ceil(3 / per);
}

// ------------------------------------------------------------------ hover / tooltip
const hits = new WeakMap();
function hit(parent, x, y, w, h, info) {
  const d = div(parent, 'hit', x, y, w, h);
  hits.set(d, info);
  d.style.zIndex = 4;
  return d;
}

function slotTooltip(info) {
  const lines = [];
  let grid = null;
  const ref = info.ref;
  const si = info.cur ?? refFirst(ref);
  if (ref != null && refIsTag(ref)) {
    const ti = -ref - 1;
    lines.push(tagName(ti));
    lines.push('§8#' + DB.tags[ti][1]);
    grid = DB.tags[ti][2];
  } else if (si >= 0) {
    const s = S(si);
    lines.push(s[2]);
    if (s[6] && s[6].nbt && !s[6].base) { /* nbt variants show their name already */ }
    for (const t of s[5] || []) lines.push(t.startsWith('§') ? t : '§7' + t);
    if (isFluid(si) && info.amt != null && info.inRecipe) lines.push(`§7${typeof info.amt === 'number' ? fmtNum(info.amt) : info.amt} mB`);
    if (Array.isArray(ref) && ref.length > 1) lines.push(`§8Accepts ${ref.length} alternatives`);
    if (ST.showIds) lines.push('§8' + s[1]);
  }
  if (info.inRecipe && typeof info.amt === 'string' && !isFluid(si)) lines.push(`§7Amount: ${info.amt}`);
  if (info.ch != null) {
    if (info.gt) {
      if (info.ch === 0) lines.push(info.out ? '§cNot Produced§r' : '§cNot Consumed§r');
      else {
        lines.push(`Chance: ${NF.format(info.ch * 100)}%`);
        if (info.bo) lines.push(`Bonus Chance: +${NF.format(info.bo * 100)}%/tier`);
      }
    } else if (info.ch === 0) lines.push('§cNot Consumed');
    else lines.push(info.out ? `Production chance: ${NF.format(info.ch * 100)}%` : `Consumption chance: ${NF.format(info.ch * 100)}%`);
  }
  if (si >= 0 && !(ref != null && refIsTag(ref))) lines.push('§9§o' + DB.mods[S(si)[3]]);
  if (info.recipeId && info.out && ST.showIds) lines.push('§8Recipe ID: ' + info.recipeId);
  return { lines, grid };
}

function showTooltip(tt) {
  const box = $('tooltip');
  box.innerHTML = '';
  if (!tt || !tt.lines.length) { box.hidden = true; return; }
  const lines = tt.lines;
  let w = Math.max(...lines.map(textW));
  let h = 8 + (lines.length - 1) * 10 + (lines.length > 1 ? 2 : 0);
  let gridCols = 0, gridRows = 0, gridItems = null;
  if (tt.grid && tt.grid.length) {
    gridCols = Math.min(9, tt.grid.length);
    gridItems = tt.grid.slice(0, 9 * 6);
    gridRows = Math.ceil(gridItems.length / gridCols);
    w = Math.max(w, gridCols * 18);
    h += 4 + gridRows * 18;
  }
  box.hidden = false;
  box.style.width = P(w); box.style.height = P(h);
  div(box, 'tt-bg', -3, -4, w + 6, h + 8);
  div(box, 'tt-bg', -4, -3, w + 8, h + 6);
  div(box, 'tt-border', -3, -3, w + 6, h + 6);
  let y = 0;
  lines.forEach((ln, k) => { text(box, ln, 0, y, {}); y += k === 0 ? 12 : 10; });
  if (gridItems) {
    const gy = y + 2;
    gridItems.forEach((si, k) => drawIcon(box, si, (k % gridCols) * 18 + 1, gy + Math.floor(k / gridCols) * 18 + 1));
    if (tt.grid.length > gridItems.length) text(box, `§7+${tt.grid.length - gridItems.length} more`, w, gy + gridRows * 18 - 9, { align: 'right' });
  }
  box._w = w; box._h = h;
  positionTooltip();
}

function positionTooltip() {
  const box = $('tooltip');
  if (box.hidden) return;
  const { x: mx, y: my } = ST.mouse;
  const w = box._w, h = box._h;
  let tx = mx + 12, ty = my - 12;
  if (tx + w + 4 > ST.W) tx = Math.max(4, mx - 16 - w);
  if (ty + h + 6 > ST.H) ty = ST.H - h - 6;
  ty = Math.max(4, ty);
  box.style.left = P(tx); box.style.top = P(ty);
}

let hoverEl = null, hlEl = null;
function setHover(el) {
  if (hoverEl === el) return;
  hoverEl = el;
  if (hlEl) { hlEl.remove(); hlEl = null; }
  const info = el ? hits.get(el) : null;
  ST.hover = info || null;
  if (!info) { showTooltip(null); return; }
  if (info.slot) {
    const sz = info.large ? 26 : 18;
    const off = info.large ? 5 : 1;
    hlEl = document.createElement('div');
    hlEl.className = 'hl';
    const x0 = parseFloat(el.style.left) / ST.g, y0 = parseFloat(el.style.top) / ST.g;
    hlEl.style.left = P(x0 + off); hlEl.style.top = P(y0 + off);
    hlEl.style.width = P(16); hlEl.style.height = P(16);
    el.parentNode.appendChild(hlEl);
    void sz;
  }
  showTooltip(info.tooltip ? info.tooltip() : (info.slot ? slotTooltip(info) : null));
}

// ------------------------------------------------------------------ drawing stacks & slots
// icons come from sprite sheets (tools/build_atlas.py); percentages keep the
// sprite right at any element size. Falls back to the single icon file.
let ATLAS = null;
function setIcon(el, name) {
  const a = ATLAS, k = a && a.icons[name];
  const st = el.style;
  if (k == null) {
    st.backgroundImage = `url(icons/${name}.png)`; st.backgroundSize = '100% 100%'; st.backgroundPosition = '0 0';
    return;
  }
  const per = a.cols * a.rows, j = k % per, c = j % a.cols, r = (j / a.cols) | 0, sd = a.cell + 2 * a.pad;
  st.backgroundImage = `url(atlas/${a.sheets[(k / per) | 0]})`;
  st.backgroundSize = `${a.cols * sd / a.cell * 100}% ${a.rows * sd / a.cell * 100}%`;
  st.backgroundPosition = `${(c * sd + a.pad) / (a.cols * sd - a.cell) * 100}% ${(r * sd + a.pad) / (a.rows * sd - a.cell) * 100}%`;
}
function drawIcon(parent, si, x, y) {
  const s = S(si);
  if (s && s[4]) {
    const d = div(parent, 'stack px ic', x, y, 16, 16);
    setIcon(d, s[4]);
    return d;
  }
  const d = div(parent, 'stack', x, y, 16, 16);   // missing texture
  d.style.background = 'conic-gradient(#f800f8 25%, #000 0 50%, #f800f8 0 75%, #000 0)';
  d.style.backgroundSize = `${8 * ST.g}px ${8 * ST.g}px`;
  return d;
}

const cyclers = [];
function drawSlot(parent, w, ctx) {
  const large = !!w.large;
  const size = large ? 26 : 18;
  const chanceRow = w.ch != null && w.ch !== 1;
  if (w.gt && w.fluid) tex(parent, 'gt_fluid_slot.png', 0, 0, 18, 18, w.x, w.y);
  else tex(parent, 'widgets.png', large ? 18 : 0, chanceRow ? size : 0, size, size, w.x, w.y);
  const ix = w.x + (size - 16) / 2, iy = w.y + (size - 16) / 2;
  const info = { slot: true, ref: w.ref, amt: w.amt, ch: w.ch, bo: w.bo, out: !!w.out, gt: !!w.gt, large, inRecipe: true,
    recipeId: ctx && ctx.recipeId };
  if (w.ref != null) {
    const list = refList(w.ref);
    if (list.length) {
      const k = list.length > 1 ? ST.cycle % list.length : 0;
      info.cur = list[k];
      const icon = drawIcon(parent, list[k], ix, iy);
      if (list.length > 1) cyclers.push({ icon, list, info, parent, ix, iy });
      const si = list[k];
      // amount
      if (w.amt != null && w.amt !== 1 && !(S(si)[6] && S(si)[6].cfg != null)) {
        let label, half = false;
        if (isFluid(si) && typeof w.amt === 'number') {
          label = w.amt % 1000 === 0 ? `${w.amt / 1000}B` : `${fmtNum(w.amt)}mB`;
          half = textW(label) > 15;
        } else { label = typeof w.amt === 'number' ? fmtNum(w.amt) : String(w.amt); half = textW(label) > 17; }
        const tw = textW(label) * (half ? 0.5 : 1);
        text(parent, label, ix + 17 - Math.min(14, tw) - (half ? 0 : 0) , iy + (half ? 12.5 : 9), { half, z: 3 })
          .style.left = P(ix + 17 - tw);
      }
      if (S(si)[6] && S(si)[6].cfg != null) text(parent, String(S(si)[6].cfg), ix + 17 - textW(String(S(si)[6].cfg)), iy + 9, { z: 3 });
      if (w.ch === 0) text(parent, w.out ? 'NP' : 'NC', ix, iy, { half: true, color: 0xFF5555, z: 3 });
      if (refIsTag(w.ref)) tex(parent, 'widgets.png', 0, 252, 4, 4, ix, iy + 12).style.zIndex = 3;
    }
  }
  return hit(parent, w.x, w.y, size, size, info);
}

function drawWidgets(parent, layout, ox, oy, ctx) {
  for (const w of layout.ws) {
    const x = ox + w.x, y = oy + w.y;
    if (w.t === 'slot') drawSlot(parent, { ...w, x, y }, ctx);
    else if (w.t === 'tex') {
      const [u, v, tw, th] = w.uv;
      tex(parent, w.name, u, v, tw, th, x, y);
      if (w.tip) hit(parent, x, y, tw, th, { tooltip: () => ({ lines: w.tip }) });
    } else if (w.t === 'text') text(parent, w.s, x, y, { color: w.c, align: w.align, shadow: w.shadow });
    else if (w.t === 'arrow') {
      tex(parent, 'widgets.png', ...EMPTY_ARROW, x, y);
      const f = tex(parent, 'widgets.png', ...FULL_ARROW, x, y);
      animate(f, 'x', 24, Math.max(0.5, w.dur || 10));
      hit(parent, x, y, 24, 17, { tooltip: () => ({ lines: w.tip || [] }) });
    } else if (w.t === 'flame') {
      const f = tex(parent, 'widgets.png', ...FULL_FLAME, x, y);
      f.style.animation = 'none';
      flameAnim(f, x, y);
    } else if (w.t === 'bar') {
      tex(parent, w.name, 0, 0, w.w, w.h, x, y);
      const f = tex(parent, w.name, 0, w.h, w.w, w.h, x, y);
      animate(f, 'x', w.w, clamp(w.dur || 1, 0.5, 60));
      hit(parent, x, y, w.w, w.h, { tooltip: () => ctx && ctx.recipeId && ST.showIds ? ({ lines: ['§8' + ctx.recipeId] }) : null });
    }
  }
}

function animate(el, axis, size, seconds) {
  el.style.setProperty('--w', P(size));
  el.style.setProperty('--dur', seconds + 's');
  el.style.setProperty('--steps', size);
  el.classList.add('anim-x');
}
function flameAnim(el, x, y) {
  // the lit flame burns down from the top, like EMI's animated FULL_FLAME
  el.animate([
    { top: P(y), height: P(14), backgroundPositionY: P(-14) },
    { top: P(y + 14), height: '0px', backgroundPositionY: P(-28) },
  ], { duration: 4000, iterations: Infinity, easing: 'steps(14)' });
}

// ------------------------------------------------------------------ buttons
const BTN = { left: 0, right: 12, plus: 24, tree: 36, heart: 48 };
function button12(parent, kind, x, y, onClick, opts = {}) {
  const st = opts.disabled ? 24 : 0;
  const u = BTN[kind], v = opts.active ? 36 : st;
  const t = tex(parent, 'buttons.png', u, v, 12, 12, x, y);
  const h = hit(parent, x, y, 12, 12, { button: true, onClick: opts.disabled ? null : onClick, tooltip: opts.tip ? () => ({ lines: opts.tip }) : null });
  h.addEventListener('mouseenter', () => { if (!opts.disabled && !opts.active) t.style.backgroundPosition = `${-u * ST.g}px ${-12 * ST.g}px`; });
  h.addEventListener('mouseleave', () => { t.style.backgroundPosition = `${-u * ST.g}px ${-v * ST.g}px`; });
  return h;
}
function button16(parent, dir, x, y, onClick) {
  const u = dir === 'left' ? 224 : 240;
  const t = tex(parent, 'buttons.png', u, 0, 16, 16, x, y);
  const h = hit(parent, x, y, 16, 16, { button: true, onClick });
  h.addEventListener('mouseenter', () => { t.style.backgroundPosition = `${-u * ST.g}px ${-16 * ST.g}px`; });
  h.addEventListener('mouseleave', () => { t.style.backgroundPosition = `${-u * ST.g}px 0px`; });
  return h;
}

function pageText(page, total, maxW) {
  const long = `Page ${page} of ${total}`;
  if (textW(long) <= maxW) return long;
  const short = `${page}/${total}`;
  return textW(short) <= maxW ? short : String(page);
}

// ------------------------------------------------------------------ sidebars
function sidebarGeom(side) {
  const cx = Math.floor(ST.W / 2);
  let half = 88 + 2;
  let leftExtra = 44;
  if (ST.view) {
    const g = recipeScreenGeom();
    half = Math.ceil(g.bgW / 2) + 2;
    const grp = ST.view.groups[ST.view.tab];
    const nws = DB.cats[grp.cat] ? DB.cats[grp.cat].ws.length : 0;
    const rows = Math.max(1, Math.floor((g.bgH - 18) / 18));
    leftExtra = nws ? Math.ceil(nws / rows) * 18 + 6 : 0;
  }
  const top = 2 + 18, bottom = ST.H - 2;
  const rows = clamp(Math.floor((bottom - top) / 18), 1, 100);
  if (side === 'right') {
    const space = ST.W - 2 - (cx + half);
    const cols = clamp(Math.floor(space / 18), 0, 12);
    return { cols, rows, x: ST.W - 2 - cols * 18, y: top };
  }
  const space = (cx - half - leftExtra) - 2;
  const cols = clamp(Math.floor(space / 18), 0, 12);
  return { cols, rows, x: 2, y: top };
}

function renderSidebar(layer, side) {
  const geo = sidebarGeom(side);
  if (geo.cols < 1) return;
  const list = side === 'right' ? filteredIndex() : ST.favs;   // numbers / fav entries
  const per = geo.cols * geo.rows;
  const pages = Math.max(1, Math.ceil(list.length / per));
  const key = side === 'right' ? 'indexPage' : 'favPage';
  ST[key] = clamp(ST[key], 0, pages - 1);
  const page = ST[key];
  const w = geo.cols * 18;
  // header
  if (list.length || side === 'right') {
    if (geo.cols >= 3) {
      button16(layer, 'left', geo.x, geo.y - 18, () => { ST[key] = (page - 1 + pages) % pages; render(); });
      button16(layer, 'right', geo.x + w - 16, geo.y - 18, () => { ST[key] = (page + 1) % pages; render(); });
    }
    const pt = pageText(page + 1, pages, geo.cols >= 3 ? w - 36 : w);
    if (textW(pt) <= w) text(layer, pt, geo.x + Math.floor(w / 2), geo.y - 14, { align: 'center' });
  }
  const area = div(layer, '', geo.x, geo.y, w, geo.rows * 18);
  area.dataset.sidebar = side;
  const start = page * per;
  for (let k = 0; k < per && start + k < list.length; k++) {
    const ent = list[start + k];
    const si = typeof ent === 'number' ? ent : ent.s;
    const x = (k % geo.cols) * 18, y = Math.floor(k / geo.cols) * 18;
    drawIcon(area, si, x + 1, y + 1);
    hit(area, x, y, 18, 18, { slot: true, ref: si, index: true, fav: side === 'left', favRecipe: ent.r, recipeId: ent.r != null ? DB.recipes[ent.r].id : undefined });
  }
  if (side === 'left' && !list.length) {
    text(layer, '§7Favorites', geo.x, geo.y - 14, {});
    text(layer, '§8Hover + A to add', geo.x, geo.y, {});
  }
}

// ------------------------------------------------------------------ recipe screen
function renderRecipeScreen(layer) {
  const v = ST.view;
  const g = recipeScreenGeom();
  const { x, y, bgW, bgH, bo, minW } = g;
  v.page = clamp(v.page, 0, g.pages.length - 1);
  const grp = v.groups[v.tab];
  const cat = grp.tagView ? null : DB.cats[grp.cat];
  const root = div(layer, '', 0, 0);

  // tabs
  const tabPage = Math.max(1, Math.floor((minW - 32) / 24));
  const tabExtra = Math.floor(((minW - 32) % 24) / 2);
  const tabOff = bo + tabExtra;
  const firstTab = Math.floor(v.tab / tabPage) * tabPage;
  const tabs = v.groups.slice(firstTab, firstTab + tabPage);
  const drawTab = (k, sel) => {
    const gi = firstTab + k;
    const tx = x + tabOff + k * 24 + 16, sOff = sel ? 2 : 0;
    nine(root, sel ? 'tab_sel' : 'tab', tx, y - 24 - sOff, 24, 27 + sOff, 4);
    const grp2 = v.groups[gi];
    const icon = grp2.tagView ? grp2.icon : DB.cats[grp2.cat].icon;
    drawIcon(root, icon, tx + 4, y - 20 - sOff);
    hit(root, tx, y - 24 - sOff, 24, 24, {
      button: true, onClick: () => { v.tab = gi; v.page = 0; render(); },
      tooltip: () => ({ lines: [grp2.tagView ? 'Tags' : DB.cats[grp2.cat].name, `§8${grp2.recipes.length} recipe${grp2.recipes.length === 1 ? '' : 's'}`] }),
    });
  };
  tabs.forEach((_, k) => { if (firstTab + k !== v.tab) drawTab(k, false); });

  // workstations
  const wsList = cat ? cat.ws : [];
  if (wsList.length) {
    const rows = Math.max(1, Math.floor((bgH - 18) / 18));
    const cols = Math.ceil(wsList.length / rows);
    const n = Math.min(rows, wsList.length);
    nine(root, 'ws_left', x - 18 * cols - 5, y + 9 - 5, 28 + 18 * (cols - 1), 10 + 18 * n, 5);
    wsList.forEach((si, k) => {
      const c = Math.floor(k / rows), r = k % rows;
      const sx = x - 18 * (c + 1), sy = y + 9 + r * 18;
      tex(root, 'widgets.png', 0, 0, 18, 18, sx, sy);
      drawIcon(root, si, sx + 1, sy + 1);
      hit(root, sx, sy, 18, 18, { slot: true, ref: si, ws: true });
    });
  }

  // panel
  nine(root, 'panel', x, y, bgW, bgH, 4);
  tabs.forEach((_, k) => { if (firstTab + k === v.tab) drawTab(k, true); });

  // tab arrows
  const cycleTab = d => { v.tab = (v.tab + d + v.groups.length) % v.groups.length; v.page = 0; render(); };
  button12(root, 'left', x + 2 + bo, y - 18, () => cycleTab(-1));
  button12(root, 'right', x + bgW - 14 - bo, y - 18, () => cycleTab(1));

  // title + page bars
  nine(root, 'bar', x + 19 + bo, y + 5, minW - 38, 12, 3);
  nine(root, 'bar', x + 19 + bo, y + 19, minW - 38, 12, 3);
  button12(root, 'left', x + 5 + bo, y + 5, () => cycleTab(-1));
  button12(root, 'right', x + bgW - 17 - bo, y + 5, () => cycleTab(1));
  const pages = g.pages.length;
  const flip = d => { v.page = (v.page + d + pages) % pages; render(); };
  button12(root, 'left', x + 5 + bo, y + 19, () => flip(-1));
  button12(root, 'right', x + bgW - 17 - bo, y + 19, () => flip(1));
  let title = cat ? cat.name : 'Tags';
  const maxT = minW - 40;
  if (textW(title) > maxT) { while (title.length && textW(title + '...') > maxT) title = title.slice(0, -1); title += '...'; }
  const titleEl = text(root, title, x + Math.floor(bgW / 2), y + 7, { align: 'center' });
  if (cat) {
    hit(root, x + 19 + bo, y + 5, minW - 38, 12, {
      button: true,
      onClick: () => openCategory(grp.cat),
      tooltip: () => ({ lines: [cat.name, `§8${cat.id}`, `§7${fmtNum(cat.n)} recipes`, '§8Click to view all'] }),
      enter: () => titleEl.querySelectorAll('span').forEach(s => { s.style.setProperty('--c', rgb(0x22ffff)); s.style.setProperty('--sc', rgb(shadowOf(0x22ffff))); }),
      leave: () => titleEl.querySelectorAll('span').forEach(s => { s.style.setProperty('--c', rgb(0xffffff)); s.style.setProperty('--sc', rgb(shadowOf(0xffffff))); }),
    });
  }
  text(root, pageText(v.page + 1, pages, minW - 40), x + Math.floor(bgW / 2), y + 21, { align: 'center' });

  // recipes
  let ry = y + 33;
  for (const ri of g.pages[v.page] || []) {
    const l = layoutOf(ri);
    const boxW = l.w + 8, boxH = l.h + 8;
    const bcols = buttonCols(boxH);
    const groupW = boxW + 1 + bcols * 14 - 2;
    const rx = x + Math.floor((bgW - groupW) / 2);
    nine(root, 'recipe', rx, ry, boxW, boxH, 4);
    const rid = typeof ri === 'object' ? null : DB.recipes[ri].id;
    const content = div(root, '', rx + 4, ry + 4, l.w, l.h);
    hit(content, 0, 0, l.w, l.h, { recipeBg: true, recipeId: rid }).style.zIndex = 0;
    drawWidgets(content, l, 0, 0, { recipeId: rid });
    if (rid != null) {
      const r = DB.recipes[ri];
      const outRef = (r.o && r.o[0]) || (r.fo && r.fo[0]);
      const outSi = outRef ? refFirst(outRef[0]) : -1;
      const per = Math.max(1, Math.floor((boxH - 4 + 2) / 14));
      const btns = [
        ['heart', () => outSi >= 0 && toggleFav(outSi, ri), { active: favIndex(outSi, ri) >= 0, tip: [favIndex(outSi, ri) >= 0 ? 'Remove from favorites' : 'Add to favorites'] }],
        ['tree', null, { disabled: true, tip: ['Recipe tree', '§8Not available outside the game'] }],
        ['plus', null, { disabled: true, tip: ['Fill recipe', '§8Not available outside the game'] }],
      ];
      btns.forEach(([kind, fn, o], k) => {
        const col = Math.floor(k / per), row = k % per;
        const n = Math.min(per, btns.length - col * per);
        const bx = rx + boxW + 1 + col * 14;
        const by = ry + boxH - 4 - (n - row) * 14 + 2;
        button12(root, kind, bx, by, fn, o);
      });
    }
    ry += boxH + 2;
  }
}

// ------------------------------------------------------------------ home / settings
function questBookButton(layer, x, y) {
  const bg = nine(layer, 'button', x, y, 20, 20, [4, 10]);
  const im = document.createElement('img');
  im.className = 'px'; im.src = 'tex/quests/book.png'; im.draggable = false;
  im.style.left = P(x + 2); im.style.top = P(y + 2); im.style.width = P(16); im.style.height = P(16);
  layer.appendChild(im);
  const set = hov => { bg.style.borderImageSource = `url(${texUrl('np_button' + (hov ? '_hover' : '') + '.png')})`; };
  hit(layer, x, y, 20, 20, { button: true, onClick: openQuests, tooltip: () => ({ lines: ['Quest Book', '§8Star Technology quests'] }),
    enter: () => set(true), leave: () => set(false) });
}

function renderHome(layer) {
  const w = 176, h = 136;
  const x = Math.floor((ST.W - w) / 2), y = Math.floor((ST.H - h) / 2) - 10;
  nine(layer, 'panel', x, y, w, h, 4);
  text(layer, 'Star Technology', x + w / 2, y + 7, { align: 'center' });
  text(layer, `§7${fmtNum(DB.recipes.length)} recipes · ${fmtNum(DB.index.length)} items`, x + w / 2, y + 19, { align: 'center' });
  const lines = TOUCH ? [
    ['§eTap', '§fDetails'],
    ['§eTap again', '§fRecipes'],
    ['§eTouch and hold', '§fUses'],
    ['§e\u2665 on a recipe', '§fFavorite'],
    ['§eBack gesture', '§fBack'],
    ['§e@mod #tag $tip', '§fSearch'],
  ] : [
    ['§eLeft click §7/ §eR', '§fRecipes'],
    ['§eRight click §7/ §eU', '§fUses'],
    ['§eA', '§fFavorite'],
    ['§eBackspace', '§fBack'],
    ['§eC', '§fCopy recipe ID'],
    ['§e@mod #tag $tip', '§fSearch'],
  ];
  lines.forEach(([k, v], i) => {
    text(layer, k, x + 8, y + 36 + i * 11, { shadow: true });
    text(layer, v, x + w - 8, y + 36 + i * 11, { align: 'right' });
  });
  vbutton(layer, x + Math.floor((w - 120) / 2), y + h - 26, 120, 20, 'Open Quest Book', openQuests);
}

const SETTINGS = [
  ['GUI Scale', () => ST.scaleSetting === 'auto' ? `Auto (${ST.g})` : String(ST.scaleSetting), () => {
    const opts = ['auto', '1', '2', '3', '4', '5', '6'];
    ST.scaleSetting = opts[(opts.indexOf(String(ST.scaleSetting)) + 1) % opts.length];
  }],
  ['Theme', () => ST.theme === 'dark' ? 'Dark Mode' : 'Vanilla', () => { ST.theme = ST.theme === 'dark' ? 'light' : 'dark'; }],
  ['Font', () => ST.shaded ? 'Shaded' : 'Vanilla', () => { ST.shaded = !ST.shaded; }],
  ['Show IDs', () => ST.showIds ? 'On' : 'Off', () => { ST.showIds = !ST.showIds; }],
];
function renderSettings(layer) {
  const bw = 90, w = 200, h = 24 + SETTINGS.length * 24 + 30;
  const x = Math.floor((ST.W - w) / 2), y = Math.floor((ST.H - h) / 2);
  const shade = div(layer, '', 0, 0, ST.W, ST.H);
  shade.style.background = '#000000a0'; shade.style.zIndex = 40;
  hits.set(shade, { button: true, onClick: () => { ST.settingsOpen = false; render(); } });
  const root = div(layer, '', 0, 0); root.style.zIndex = 41;
  nine(root, 'panel', x, y, w, h, 4);
  text(root, 'EMI Config', x + w / 2, y + 8, { align: 'center' });
  SETTINGS.forEach(([label, val, act], i) => {
    const by = y + 22 + i * 24;
    text(root, label, x + 8, by + 6, {});
    vbutton(root, x + w - bw - 6, by, bw, 20, val(), () => { act(); saveSettings(); applySettings(); render(); });
  });
  vbutton(root, x + Math.floor((w - 100) / 2), y + h - 26, 100, 20, 'Done', () => { ST.settingsOpen = false; render(); });
}

function saveSettings() {
  LS.setItem('emi.settings', JSON.stringify({ scale: ST.scaleSetting, theme: ST.theme, shaded: ST.shaded, showIds: ST.showIds }));
}
function loadSettings() {
  try {
    const s = JSON.parse(LS.getItem('emi.settings') || '{}');
    if (s.scale) ST.scaleSetting = s.scale;
    if (s.theme) ST.theme = s.theme;
    if (s.shaded != null) ST.shaded = s.shaded;
    if (s.showIds != null) ST.showIds = s.showIds;
  } catch { /* ignore */ }
}
function applySettings() {
  document.body.classList.toggle('dark', ST.theme === 'dark');
  document.body.classList.toggle('light', ST.theme !== 'dark');
  document.body.classList.toggle('shaded', ST.shaded);
}

// ------------------------------------------------------------------ toast
let toastTimer = null;
function toast(msg) {
  ST.toast = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { ST.toast = null; render(); }, 1800);
  render();
}

function drawToast(layer) {
  const tw = textW(ST.toast) + 8;
  const tx = Math.floor((ST.W - tw) / 2), ty = ST.H - 44;
  const bg = div(layer, '', tx, ty, tw, 14); bg.style.background = '#000000b0'; bg.style.zIndex = 50;
  text(layer, ST.toast, tx + 4, ty + 3, { z: 51 });
}

// ------------------------------------------------------------------ main render
function render() {
  computeScale();
  const layer = $('layer');
  layer.innerHTML = '';
  cyclers.length = 0;
  hoverEl = null; hlEl = null;
  QR = null;
  const sb0 = $('search');
  sb0.hidden = inQuests();
  if (inQuests()) {
    renderQuests(layer);
    if (ST.toast) drawToast(layer);
    const el = ST.touched ? null : document.elementFromPoint(ST.mouse.cx, ST.mouse.cy);
    setHover(el && el.classList.contains('hit') ? el : null);
    return;
  }
  if (ST.view) renderRecipeScreen(layer); else if (!ST.settingsOpen) renderHome(layer);
  renderSidebar(layer, 'right');
  renderSidebar(layer, 'left');
  // EMI config button, bottom left
  const cfg = tex(layer, 'buttons.png', 204, 0, 20, 20, 2, ST.H - 22);
  const ch = hit(layer, 2, ST.H - 22, 20, 20, { button: true, onClick: () => { ST.settingsOpen = !ST.settingsOpen; render(); }, tooltip: () => ({ lines: ['EMI Config'] }) });
  ch.addEventListener('mouseenter', () => { cfg.style.backgroundPosition = `${-204 * ST.g}px ${-20 * ST.g}px`; });
  ch.addEventListener('mouseleave', () => { cfg.style.backgroundPosition = `${-204 * ST.g}px 0px`; });
  questBookButton(layer, 24, ST.H - 22);
  // search bar
  const sb = $('search');
  sb.style.left = P(Math.floor((ST.W - 160) / 2)); sb.style.top = P(ST.H - 21);
  sb.style.width = P(160); sb.style.height = P(18);
  sb.classList.toggle('nomatch', !!ST.query && filteredIndex().length === 0);
  if (ST.settingsOpen) renderSettings(layer);
  if (ST.toast) drawToast(layer);
  // keep the tooltip in sync with whatever is under the cursor after a re-render (a finger is not a cursor)
  const el = ST.touched ? null : document.elementFromPoint(ST.mouse.cx, ST.mouse.cy);
  setHover(el && el.classList.contains('hit') ? el : null);
}

// ------------------------------------------------------------------ navigation
function openView(mode, si) {
  if (si == null || si < 0) return;
  const groups = groupsFor(mode, si);
  if (!groups.length) { toast(`§7No ${mode === 'recipes' ? 'recipes' : 'uses'} for ${stripFmt(stackName(si))}`); return; }
  if (ST.view) ST.history.push(ST.view);
  ST.view = { mode, si, groups, tab: 0, page: 0 };
  pushNav();
  ST.settingsOpen = false;
  render();
}

// like EmiApi.displayRecipe: open the item's recipes on the tab and page holding this recipe
function openRecipe(si, ri) {
  openView('recipes', si);
  const v = ST.view;
  if (!v || v.si !== si) return;
  const gi = v.groups.findIndex(g => g.recipes.includes(ri));
  if (gi < 0) return;
  v.tab = gi;
  v.page = Math.max(0, recipeScreenGeom().pages.findIndex(pg => pg.includes(ri)));
  render();
}

function openCategory(ci) {
  if (ST.view) ST.history.push(ST.view);
  ST.view = { mode: 'category', groups: [{ cat: ci, recipes: DB.catRecipes[ci] }], tab: 0, page: 0 };
  pushNav();
  render();
}

function openTag(ti) {
  const items = DB.tags[ti][2];
  const chunks = [];
  for (let k = 0; k < items.length; k += 48) chunks.push({ title: tagName(ti), items: items.slice(k, k + 48) });
  if (!chunks.length) return;
  if (ST.view) ST.history.push(ST.view);
  ST.view = { mode: 'tag', groups: [{ tagView: true, recipes: chunks, icon: items[0] }], tab: 0, page: 0 };
  pushNav();
  render();
}

// Every opened view adds a browser history entry, so the browser's Back button, the mouse back button and the
// phone's back gesture all step back through EMI screens like Backspace does.
let navDepth = 0;
function pushNav() { navDepth++; history.pushState({ emi: navDepth }, ''); }
function popView() {
  ST.settingsOpen = false;
  if (inQuests() && QS.quest) { QS.quest = null; QS.questNav = false; QS.listOpen = null; render(); return; }
  if (inQuests()) { QS.chExp = false; QS.drag = null; }
  ST.view = ST.history.pop() || null;
  render();
}
window.addEventListener('popstate', () => { navDepth = Math.max(0, navDepth - 1); popView(); });

function back() {
  if (ST.settingsOpen) { ST.settingsOpen = false; render(); return; }
  if (!ST.view) return;
  if (navDepth > 0) history.back(); else popView();
}

function closeAllViews() {
  const n = navDepth;
  ST.view = null; ST.history = []; navDepth = 0;
  render();
  if (n) history.go(-n);
}

function hoveredStack() {
  const h = ST.hover;
  if (!h || !h.slot || h.ref == null) return null;
  if (h.cur != null) return h.cur;
  return refFirst(h.ref);
}

// ------------------------------------------------------------------ events
// Touch: a tap shows the tooltip (like hovering), a second tap on the same stack opens its recipes,
// touch-and-hold opens its uses. Buttons act on the first tap.
const TOUCH = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches;
function setupTouch(scr) {
  let t = null, armed = null;
  const slotSi = info => info.cur ?? refFirst(info.ref);
  scr.addEventListener('touchstart', e => {
    if (t) clearTimeout(t.timer);
    t = null;
    ST.touched = true;
    if (e.touches.length !== 1 || e.target === $('search')) return;
    const p = e.touches[0];
    const el = e.target.closest ? e.target.closest('.hit') : null;
    const info = el ? hits.get(el) : null;
    t = { el, info, x: p.clientX, y: p.clientY, long: false, moved: false };
    if (info && (info.slot && info.ref != null || info.onRight)) {
      const cur = t;
      t.timer = setTimeout(() => {
        cur.long = true; armed = null; setHover(null);
        if (navigator.vibrate) navigator.vibrate(12);
        if (info.slot && info.ref != null) openView('uses', slotSi(info)); else info.onRight();
      }, 450);
    }
  }, { passive: true });
  scr.addEventListener('touchmove', e => {
    if (!t) return;
    const p = e.touches[0];
    if (Math.abs(p.clientX - t.x) > 10 || Math.abs(p.clientY - t.y) > 10) { t.moved = true; clearTimeout(t.timer); }
  }, { passive: true });
  scr.addEventListener('touchcancel', () => { if (t) clearTimeout(t.timer); t = null; });
  scr.addEventListener('touchend', e => {
    const cur = t;
    t = null;
    if (!cur) return;
    clearTimeout(cur.timer);
    e.preventDefault();   // no emulated mouse events after this
    if (cur.long || cur.moved) return;
    if (document.activeElement === $('search')) $('search').blur();
    ST.mouse = { x: Math.floor(cur.x / ST.g), y: Math.floor(cur.y / ST.g), cx: cur.x, cy: cur.y };
    const info = cur.info;
    if (!info) { armed = null; setHover(null); return; }
    if (info.slot && info.ref != null) {
      if (armed === cur.el) {
        armed = null; setHover(null);
        if (info.favRecipe != null) openRecipe(slotSi(info), info.favRecipe); else openView('recipes', slotSi(info));
      } else {
        armed = cur.el; setHover(cur.el);
      }
      return;
    }
    armed = null; setHover(null);
    if (info.onClick) info.onClick();
  }, { passive: false });
}

function setupEvents() {
  const scr = $('screen');
  setupTouch(scr);
  scr.addEventListener('mousemove', e => {
    if (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) return;
    ST.touched = false;
    ST.mouse = { x: Math.floor(e.clientX / ST.g), y: Math.floor(e.clientY / ST.g), cx: e.clientX, cy: e.clientY };
    const el = e.target.closest ? e.target.closest('.hit') : null;
    if (el !== hoverEl) {
      if (hoverEl) { const i = hits.get(hoverEl); i && i.leave && i.leave(); }
      setHover(el);
      if (el) { const i = hits.get(el); i && i.enter && i.enter(); }
    }
    positionTooltip();
  });
  scr.addEventListener('mouseleave', () => setHover(null));
  scr.addEventListener('contextmenu', e => e.preventDefault());
  scr.addEventListener('mousedown', e => {
    if (e.target === $('search')) { if (e.button === 2) { ST.query = ''; $('search').value = ''; ST.indexPage = 0; render(); } return; }
    const el = e.target.closest ? e.target.closest('.hit') : null;
    const info = el ? hits.get(el) : null;
    if (document.activeElement === $('search')) $('search').blur();   // like EMI: any click outside the field unfocuses it
    if (!info) return;
    e.preventDefault();
    if (info.button) { if (info.onClick && e.button === 0) info.onClick(); else if (info.onRight && e.button === 2) info.onRight(); return; }
    if (info.slot && info.ref != null) {
      if (refIsTag(info.ref) && e.button === 0 && e.shiftKey) { openTag(-info.ref - 1); return; }
      const si = info.cur ?? refFirst(info.ref);
      if (e.button === 0 && info.favRecipe != null) openRecipe(si, info.favRecipe);
      else if (e.button === 0) openView('recipes', si);
      else if (e.button === 2) openView('uses', si);
    }
  });
  scr.addEventListener('wheel', e => {
    if (inQuests()) { questWheel(e); return; }
    const dir = e.deltaY > 0 ? 1 : -1;
    const sb = e.target.closest && e.target.closest('[data-sidebar]');
    const mx = ST.mouse.x;
    if (sb || (!ST.view && mx > ST.W / 2) || (ST.view && mx > ST.W - sidebarGeom('right').cols * 18 - 4)) {
      const side = sb ? sb.dataset.sidebar : (mx > ST.W / 2 ? 'right' : 'left');
      const key = side === 'right' ? 'indexPage' : 'favPage';
      ST[key] += dir; render();
    } else if (ST.view) {
      const g = recipeScreenGeom();
      if (ST.mouse.y < g.y && ST.mouse.y > g.y - 30) { ST.view.tab = (ST.view.tab + dir + ST.view.groups.length) % ST.view.groups.length; ST.view.page = 0; }
      else ST.view.page = (ST.view.page + dir + g.pages.length) % g.pages.length;
      render();
    }
  }, { passive: true });

  const sb = $('search');
  sb.addEventListener('input', () => { ST.query = sb.value; ST.indexPage = 0; render(); sb.focus(); });
  sb.addEventListener('keydown', e => {
    if (e.key === 'Escape' || e.key === 'Enter') { sb.blur(); e.stopPropagation(); }
  });

  window.addEventListener('keydown', e => {
    if (e.target === sb) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); sb.focus(); sb.select(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const si = hoveredStack();
    if (k === 'backspace') { e.preventDefault(); back(); return; }
    if (k === 'escape') { if (ST.settingsOpen) { ST.settingsOpen = false; render(); } else if (inQuests()) back(); else if (ST.view) closeAllViews(); return; }
    if (k === 'r' && si != null) { openView('recipes', si); return; }
    if (k === 'u' && si != null) { openView('uses', si); return; }
    if (k === 'a' && si != null) { const fr = ST.hover && ST.hover.fav ? ST.hover.favRecipe : undefined; toggleFav(si, fr); return; }
    if (k === 'c' && ST.hover && ST.hover.recipeId) {
      navigator.clipboard?.writeText(ST.hover.recipeId).then(() => toast('§aCopied ' + ST.hover.recipeId), () => toast('§cClipboard unavailable'));
      return;
    }
    if (k === 't' && ST.hover && ST.hover.ref != null && refIsTag(ST.hover.ref)) { openTag(-ST.hover.ref - 1); return; }
    if (inQuests()) return;
    if (k === 'arrowright' && ST.view) { ST.view.page++; const g = recipeScreenGeom(); ST.view.page %= g.pages.length; render(); return; }
    if (k === 'arrowleft' && ST.view) { const g = recipeScreenGeom(); ST.view.page = (ST.view.page - 1 + g.pages.length) % g.pages.length; render(); return; }
    // typing anywhere goes to the search bar
    if (e.key.length === 1 && !/[rua]/i.test(e.key) || (e.key.length === 1 && si == null)) {
      sb.focus();
    }
  });
  window.addEventListener('resize', () => { for (const v of [ST.view, ...ST.history]) if (v) v.groups.forEach(g => { g.geom = null; }); render(); });

  setInterval(() => {
    ST.cycle++;
    for (const c of cyclers) {
      const si = c.list[ST.cycle % c.list.length];
      const s = S(si);
      if (c.icon.classList.contains('ic') && s[4]) setIcon(c.icon, s[4]);
      c.info.cur = si;
    }
    if (ST.hover && ST.hover.slot && Array.isArray(ST.hover.ref) || (ST.hover && ST.hover.slot && ST.hover.ref < 0)) {
      showTooltip(ST.hover.tooltip ? ST.hover.tooltip() : slotTooltip(ST.hover));
    }
  }, 1000);
}

// ------------------------------------------------------------------ boot
// the service worker keeps atlas sheets forever (their names are content hashes);
// drop sheets the current atlas no longer uses
function pruneIconCache() {
  if (!ATLAS || !window.caches) return;
  const keep = new Set(ATLAS.sheets);
  caches.open('atlas').then(c => c.keys().then(ks => ks.forEach(rq => {
    if (!keep.has(rq.url.split('/').pop())) c.delete(rq);
  }))).catch(() => {});
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

async function boot() {
  loadSettings();
  applySettings();
  const detail = $('loading-detail');
  const get = async (url, label) => {
    detail.textContent = label;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r.json();
  };
  try {
    const [stacks, recipes, bars, widths, atlas] = await Promise.all([
      get('data/stacks.json', 'Loading items…'),
      get('data/recipes.json', 'Loading recipes…'),
      get('tex/bars.json', ''),
      get('font/widths.json', ''),
      get('data/atlas.json', '').catch(() => null),
    ]);
    ATLAS = atlas;
    pruneIconCache();
    detail.textContent = 'Indexing…';
    await document.fonts.load(`${8 * 3}px MC`).catch(() => {});
    WIDTHS = widths;
    TEX.bars = bars;
    for (const [k, v] of Object.entries(bars)) TEX.size[`gt_progress_bar_${k}.png`] = v;
    TEX.size['gt_fluid_slot.png'] = [18, 18];
    TEX.size['gt_slot.png'] = [18, 18];
    DB = { mods: stacks.mods, stacks: stacks.stacks, index: stacks.index, tags: stacks.tags, favorites: stacks.favorites, tagNames: stacks.tagNames || {},
      cats: recipes.categories, recipes: recipes.recipes };
    DB.keyIdx = new Map(DB.stacks.map((_, i) => [stackKey(i), i]));
    DB.search = DB.stacks.map((s, i) => ({
      name: stripFmt(s[2]).toLowerCase(),
      tip: (s[5] || []).map(stripFmt).join(' ').toLowerCase(),
      mod: (DB.mods[s[3]] + ' ' + s[1].split(':')[0]).toLowerCase(),
      id: s[1].toLowerCase(),
    }));
    DB.catRecipes = DB.cats.map(() => []);
    DB.recipes.forEach((r, ri) => DB.catRecipes[r.c].push(ri));
    buildIndices();
    ST.favs = loadFavs();
    setupEvents();
    setupQuestInput();
    if (location.hash === '#quests') openQuests();
    render();
    $('loading').classList.add('done');
  } catch (err) {
    detail.textContent = 'Failed to load: ' + err.message + ' — run the build script, then serve this folder over http.';
    console.error(err);
  }
}

boot();
