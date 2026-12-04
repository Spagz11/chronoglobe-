/* Chronoglobe — "Play a nation": a rules-based alternate-history game.
   It starts from the real map on the chosen date; everything after that is the player's alternate history.
   Board: every territory on the map at the start date. A nation owns territories (colonies start with their ruler).
   One turn = one year. The player has 3 action points per turn. Numbers are game values, not historical data.
   Needs window.CG (set up by index.html). */
(() => {
const CG = window.CG, $ = id => document.getElementById(id);
const SAVE = 'cg-game1', AP = 3, R = 6371;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
let rnd = Math.random;
function seeded(s) { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296 }

const Game = window.Game = { on: false, mode: 'off' };   // mode: 'off' | 'pick' | 'play'
let T = [], N = {}, S = null;        // territories, nations, saved state
let tab = 'act', pending = null;     // pending = action waiting for the player to tap a target on the map

/* ---------- building the board from the real map ---------- */
const ownerOf = f => f.o || f.n;
function value(f) { return clamp(Math.round(Math.sqrt(f.area * R * R) / 40), 1, 60) }
function neighbours(terr) {
  // Territories are neighbours when their outlines come within about half a degree of each other.
  const cell = new Map(), C = 0.5;
  terr.forEach((t, i) => {
    const seen = new Set();
    for (const poly of t.f.geo.coordinates) for (const ring of poly) for (let j = 0; j < ring.length; j += 2) {
      const key = Math.floor(ring[j][0] / C) + ',' + Math.floor(ring[j][1] / C);
      if (seen.has(key)) continue; seen.add(key);
      if (!cell.has(key)) cell.set(key, []); cell.get(key).push(i);
    }
  });
  const nb = terr.map(() => new Set());
  for (const [key, list] of cell) {
    const [cx, cy] = key.split(',').map(Number);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const other = cell.get((cx + dx) + ',' + (cy + dy)); if (!other) continue;
      for (const a of list) for (const b of other) if (a !== b) { nb[a].add(b); nb[b].add(a) }
    }
  }
  return nb.map(s => [...s]);
}
/* Provinces: each nation's real shape is cut by a 3° grid. Small slivers join a neighbouring piece. */
const CELL = 3;
function clipRing(ring, b) {
  let pts = ring.slice(0, ring.length - 1);
  const E = [
    [p => p[0] >= b[0], (p, q) => [b[0], p[1] + (b[0] - p[0]) / (q[0] - p[0]) * (q[1] - p[1])]],
    [p => p[0] <= b[2], (p, q) => [b[2], p[1] + (b[2] - p[0]) / (q[0] - p[0]) * (q[1] - p[1])]],
    [p => p[1] >= b[1], (p, q) => [p[0] + (b[1] - p[1]) / (q[1] - p[1]) * (q[0] - p[0]), b[1]]],
    [p => p[1] <= b[3], (p, q) => [p[0] + (b[3] - p[1]) / (q[1] - p[1]) * (q[0] - p[0]), b[3]]]];
  for (const [inside, cut] of E) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i], prev = pts[(i + pts.length - 1) % pts.length], ci = inside(cur), pi = inside(prev);
      if (ci) { if (!pi) out.push(cut(prev, cur)); out.push(cur) } else if (pi) out.push(cut(prev, cur));
    }
    pts = out; if (pts.length < 3) return null;
  }
  pts.push(pts[0]); return pts;
}
const ringArea = r => { let a = 0; for (let i = 1; i < r.length; i++) a += r[i - 1][0] * r[i][1] - r[i][0] * r[i - 1][1]; return Math.abs(a / 2) };
const km2 = (degArea, lat) => degArea * 111.32 * 111.32 * Math.cos(lat * Math.PI / 180);
const DIRS = ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'];
function provincesOf(f) {
  const [[x0, y0], [x1, y1]] = f.bounds;
  if (x1 < x0 || x1 - x0 > 300) return [{ geo: f.geo, cx: f.lp[0], cy: f.lp[1], a: f.area * R * R }];   // crosses the date line: keep whole
  const pieces = new Map();
  for (let gx = Math.floor(x0 / CELL); gx * CELL < x1; gx++) for (let gy = Math.floor(y0 / CELL); gy * CELL < y1; gy++) {
    const b = [gx * CELL, gy * CELL, gx * CELL + CELL, gy * CELL + CELL], polys = []; let da = 0;
    for (const poly of f.geo.coordinates) {
      const outer = clipRing(poly[0], b); if (!outer) continue;
      const holes = poly.slice(1).map(r => clipRing(r, b)).filter(Boolean);
      polys.push([outer, ...holes]); da += ringArea(outer) - holes.reduce((s, h) => s + ringArea(h), 0);
    }
    if (polys.length && da > 1e-4) pieces.set(gx + ',' + gy, { gx, gy, polys, da });
  }
  if (!pieces.size) return [{ geo: f.geo, cx: f.lp[0], cy: f.lp[1], a: f.area * R * R }];
  // merge slivers (under a fifth of a cell) into their biggest neighbouring piece
  for (const [k, p] of [...pieces].sort((a, b) => a[1].da - b[1].da)) {
    if (p.da >= CELL * CELL * .2 || pieces.size === 1) continue;
    let best = null;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const q = pieces.get((p.gx + dx) + ',' + (p.gy + dy)); if (q && q !== p && (!best || q.da > best.da)) best = q }
    if (best) { best.polys.push(...p.polys); best.da += p.da; pieces.delete(k) }
  }
  return [...pieces.values()].map(p => {
    const lat = (p.gy + .5) * CELL;
    return { geo: { type: 'MultiPolygon', coordinates: p.polys }, cx: (p.gx + .5) * CELL, cy: lat, a: km2(p.da, lat), cell: [p.gx, p.gy] };
  });
}
function buildBoard(owners) {
  const feats = CG.feats.filter(f => f.k === 'p'), terr = [];
  for (const f of feats) {
    const ps = provincesOf(f), name = CG.clean(f.n), core = Math.floor(f.lp[0] / CELL) + ',' + Math.floor(f.lp[1] / CELL);
    const coreP = ps.find(p => p.cell && p.cell.join(',') === core) || ps.slice().sort((a, b) => b.a - a.a)[0], used = {};
    for (const p of ps) {
      let label = ps.length > 1 ? `${name}, capital region` : name;
      if (p !== coreP) { const ang = Math.atan2(p.cy - f.lp[1], p.cx - f.lp[0]); const d = DIRS[(Math.round(ang / (Math.PI / 4)) + 8) % 8]; used[d] = (used[d] || 0) + 1; label = `${name}, ${d}${used[d] > 1 ? ' ' + used[d] : ''}` }
      const lp = p === coreP ? f.lp : (largestCentre(p.geo) || [p.cx, p.cy]);
      terr.push({ f: { n: f.n, geo: p.geo, lp, la: p.a / (R * R), area: p.a / (R * R), bounds: boundsOf(p.geo), o: f.o }, label, core: p === coreP, owner: ownerOf(f) });
    }
  }
  const nb = neighbours(terr);
  T = terr.map((t, i) => ({ i, f: t.f, name: t.label, core: t.core, owner: owners ? owners[i] : t.owner, v: clamp(Math.round(Math.sqrt(t.f.area * R * R) / 40), 1, 60), nb: nb[i] }));
}
function boundsOf(geo) { let a = 180, b = 90, c = -180, d = -90; for (const poly of geo.coordinates) for (const [x, y] of poly[0]) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y) } return [[a, b], [c, d]] }
function largestCentre(geo) { let best = null, ba = 0; for (const poly of geo.coordinates) { const ar = ringArea(poly[0]); if (ar > ba) { ba = ar; best = poly[0] } } if (!best) return null; let x = 0, y = 0; for (const p of best) { x += p[0]; y += p[1] } return [x / best.length, y / best.length] }
function newNation(name, flagFeat) {
  return { name, col: CG.colorOf(name), flagFeat: flagFeat || null, gold: 0, army: 0, stab: 60, tax: .2, infra: 0, rel: {}, war: [], ally: [], alive: true, exhaustion: 0 };
}
function initNations() {
  N = {};
  for (const t of T) if (!N[t.owner]) N[t.owner] = newNation(t.owner, CG.feats.find(f => f.n === t.owner) || null);
  for (const n of Object.values(N)) { const b = base(n.name); n.army = Math.round(b * .8); n.gold = b * 2 }
  const r = seeded(S.start + S.player);
  for (const n of Object.values(N)) for (const m of neighbourNations(n.name)) if (n.rel[m] == null) { const v = Math.round((r() - .5) * 30); n.rel[m] = v; N[m].rel[n.name] = v }
}

/* ---------- helpers ---------- */
const owned = name => T.filter(t => t.owner === name);
const base = name => owned(name).reduce((a, t) => a + t.v, 0);
const income = n => Math.round(base(n.name) * n.tax * 5 * (1 + .1 * n.infra));
const upkeep = n => Math.round(n.army * .1);
const rel = (a, b) => (N[a] && N[a].rel[b]) || 0;
function setRel(a, b, v) { v = clamp(Math.round(v), -100, 100); N[a].rel[b] = v; N[b].rel[a] = v }
function neighbourNations(name) { const s = new Set(); for (const t of owned(name)) for (const j of t.nb) if (T[j].owner !== name) s.add(T[j].owner); return [...s] }
const atWar = (a, b) => N[a].war.includes(b);
const allied = (a, b) => N[a].ally.includes(b);
function capitalOf(name) { const own = owned(name); return own.find(t => t.core && t.f.n === name) || own.find(t => t.core) || own.sort((a, b) => b.v - a.v)[0] }
const fmtY = y => CG.fy(y);
function log(txt, kind = '') { S.log.unshift({ y: S.year, txt, kind }); S.log.length = Math.min(S.log.length, 80) }
const P = () => N[S.player];

/* ---------- diplomacy and war ---------- */
function declareWar(a, b) {
  if (atWar(a, b) || a === b) return;
  N[a].ally = N[a].ally.filter(x => x !== b); N[b].ally = N[b].ally.filter(x => x !== a);
  N[a].war.push(b); N[b].war.push(a); setRel(a, b, -60);
  log(`${a} declared war on ${b}.`, a === S.player || b === S.player ? 'war' : '');
  for (const al of [...N[b].ally]) if (!atWar(al, a) && rnd() < .7) { N[al].war.push(a); N[a].war.push(al); setRel(al, a, -50); log(`${al} joined the war on the side of its ally ${b}.`, al === S.player || a === S.player ? 'war' : '') }
}
function makePeace(a, b) {
  N[a].war = N[a].war.filter(x => x !== b); N[b].war = N[b].war.filter(x => x !== a);
  setRel(a, b, rel(a, b) + 30); log(`${a} and ${b} made peace.`, a === S.player || b === S.player ? 'peace' : '');
}
function battle(att, tIdx) {
  const t = T[tIdx], def = t.owner, A = N[att], D = N[def];
  const mood = n => .8 + n.stab / 250;
  const a = A.army * .5 * (.75 + rnd() * .5) * mood(A);
  const d = D.army / Math.max(1, Math.sqrt(owned(def).length)) * 1.3 * (.75 + rnd() * .5) * mood(D);
  const win = a > d;
  A.army = Math.max(0, Math.round(A.army - (win ? d * .5 : d * .6)));
  D.army = Math.max(0, Math.round(D.army - (win ? a * .35 : a * .25)));
  if (win) {
    t.owner = att; log(`${att} captured ${t.name} from ${def}.`, att === S.player ? 'good' : def === S.player ? 'bad' : '');
    D.stab = clamp(D.stab - (t === capitalOf(def) ? 15 : 3), 0, 100);
    if (!owned(def).length) { D.alive = false; for (const e of [...D.war]) makePeaceSilently(def, e); log(`${def} has been conquered and no longer exists.`, def === S.player ? 'bad' : 'war') }
  } else log(`${att} failed to take ${t.name} from ${def}.`, att === S.player ? 'bad' : def === S.player ? 'good' : '');
  return win;
}
function makePeaceSilently(a, b) { N[a].war = N[a].war.filter(x => x !== b); if (N[b]) N[b].war = N[b].war.filter(x => x !== a) }
const attackable = name => T.filter(t => N[name].war.includes(t.owner) && t.nb.some(j => T[j].owner === name));

/* ---------- player decisions ---------- */
const ACTIONS = {
  taxUp: { label: 'Raise taxes', hint: n => `Tax ${Math.round(n.tax * 100)}% → ${Math.round(Math.min(.45, n.tax + .05) * 100)}%. Stability −6.`, ok: n => n.tax < .45, run: n => { n.tax = +(n.tax + .05).toFixed(2); n.stab = clamp(n.stab - 6, 0, 100); return 'Taxes raised.' } },
  taxDown: { label: 'Lower taxes', hint: n => `Tax ${Math.round(n.tax * 100)}% → ${Math.round(Math.max(.05, n.tax - .05) * 100)}%. Stability +6.`, ok: n => n.tax > .05, run: n => { n.tax = +(n.tax - .05).toFixed(2); n.stab = clamp(n.stab + 6, 0, 100); return 'Taxes lowered.' } },
  recruit: { label: 'Recruit troops', hint: n => { const k = recruitSize(n); return `+${k} troops for ${k * 3} gold.` }, ok: n => recruitSize(n) > 0, run: n => { const k = recruitSize(n); n.gold -= k * 3; n.army += k; return `Recruited ${k} troops.` } },
  build: { label: 'Build roads & ports', hint: n => `Income +10%. Costs ${buildCost(n)} gold.`, ok: n => n.gold >= buildCost(n), run: n => { n.gold -= buildCost(n); n.infra++; return 'Infrastructure improved.' } },
  festival: { label: 'Hold a festival', hint: n => `Stability +10. Costs ${festCost(n)} gold.`, ok: n => n.gold >= festCost(n) && n.stab < 100, run: n => { n.gold -= festCost(n); n.stab = clamp(n.stab + 10, 0, 100); return 'The people celebrate.' } },
};
const recruitSize = n => Math.max(0, Math.min(Math.floor(n.gold / 3), Math.ceil(base(n.name) * .5)));
const buildCost = n => 20 + n.infra * 15, festCost = n => Math.max(5, Math.round(base(n.name) * .5));
function spend(msg) { S.ap--; if (msg) log(msg, 'me'); save(); render(); CG.redraw() }
function doAction(key) { const n = P(); if (S.ap < 1 || !ACTIONS[key].ok(n)) return; spend(ACTIONS[key].run(n)) }
function diplo(kind, other) {
  const n = P(); if (S.ap < 1 || !N[other] || !N[other].alive) return;
  if (kind === 'improve') { if (n.gold < 10) return; n.gold -= 10; setRel(n.name, other, rel(n.name, other) + 15); return spend(`Envoys sent to ${other}. Relations improved.`) }
  if (kind === 'ally') {
    if (rel(n.name, other) >= 40 && !atWar(n.name, other)) { n.ally.push(other); N[other].ally.push(n.name); return spend(`${other} accepted an alliance.`) }
    setRel(n.name, other, rel(n.name, other) - 5); return spend(`${other} refused an alliance (relations must be 40 or more).`);
  }
  if (kind === 'war') { declareWar(n.name, other); return spend('') }
  if (kind === 'peace') {
    const o = N[other], lost = o.exhaustion > 1, weaker = o.army < n.army;
    if (rnd() < .25 + (lost ? .35 : 0) + (weaker ? .2 : 0)) { makePeace(n.name, other); return spend('') }
    return spend(`${other} refused peace.`);
  }
}
const MIN_ARMY = 5;
function attack(tIdx) {
  if (S.ap < 1 || !attackable(S.player).includes(T[tIdx])) return;
  if (P().army < MIN_ARMY) { log(`Not enough troops to attack (at least ${MIN_ARMY} needed). Recruit first.`, 'bad'); save(); render(); return }
  const def = T[tIdx].owner, won = battle(S.player, tIdx);
  if (won) N[def].exhaustion++;
  spend(''); CG.pushData(true);
}

/* ---------- end of turn: the rest of the world moves ---------- */
const EVENTS = [
  [.06, n => { const g = Math.round(base(n.name) * 1.5); n.gold += g; return `A good harvest brought in ${g} gold.` }],
  [.05, n => { const l = Math.round(n.army * .15); n.army -= l; n.stab = clamp(n.stab - 5, 0, 100); return `Plague struck: ${l} troops lost, stability −5.` }],
  [.05, n => { n.stab = clamp(n.stab + 8, 0, 100); return 'A respected reformer calmed the country: stability +8.' }],
  [.05, n => { const g = Math.round(base(n.name)); n.gold += g; return `A trade boom: +${g} gold.` }],
  [.05, n => { const nb = neighbourNations(n.name); if (!nb.length) return null; const o = nb[Math.floor(rnd() * nb.length)]; setRel(n.name, o, rel(n.name, o) - 20); return `A border incident angered ${o}: relations −20.` }],
];
function economy(n) {
  n.gold += income(n) - upkeep(n);
  if (n.gold < 0) { n.army = Math.round(n.army * .9); n.stab = clamp(n.stab - 5, 0, 100); n.gold = 0; if (n.name === S.player) log('The treasury is empty: troops deserted and stability fell.', 'bad') }
  if (n.war.length) n.stab = clamp(n.stab - 2, 0, 100); else { n.stab = clamp(n.stab + (n.stab < 50 ? 1 : 0), 0, 100); n.exhaustion = Math.max(0, n.exhaustion - 1) }
  for (const o in n.rel) if (!atWar(n.name, o)) n.rel[o] += n.rel[o] > 0 ? -1 : n.rel[o] < 0 ? 1 : 0;
}
function revolt(n) {
  const own = owned(n.name), cap = capitalOf(n.name);
  const cand = own.filter(t => t !== cap); if (!cand.length) return;
  const t = cand[Math.floor(rnd() * cand.length)], rebel = t.f.n !== n.name && !N[t.f.n]?.alive ? t.f.n : `Free ${t.name}`;
  if (!N[rebel]) N[rebel] = newNation(rebel, CG.feats.find(f => f.n === rebel) || null);
  Object.assign(N[rebel], { alive: true, army: Math.round(t.v * 2), gold: t.v, stab: 55, war: [], ally: [] });
  t.owner = rebel; declareWar(rebel, n.name); n.stab = clamp(n.stab + 10, 0, 100);
  log(`Revolt! ${t.name} broke away from ${n.name}.`, n.name === S.player ? 'bad' : '');
}
function aiTurn(n) {
  if (n.name === S.player || !n.alive) return;
  if (n.gold > 30) { const k = Math.min(Math.floor(n.gold * .5 / 3), Math.ceil(base(n.name) * .4)); n.gold -= k * 3; n.army += k }
  if (n.war.length) {
    const targets = attackable(n.name);
    if (targets.length && rnd() < .55) { const t = targets.sort((a, b) => N[a.owner].army - N[b.owner].army)[0]; const def = t.owner; if (battle(n.name, t.i)) N[def].exhaustion++ }
    for (const e of [...n.war]) {
      if (!N[e] || !N[e].alive) { makePeaceSilently(n.name, e); continue }
      const tired = n.exhaustion > 2 || n.army < N[e].army * .5;
      if (e === S.player) { if (tired && rnd() < .5 && !S.offers.includes(n.name)) { S.offers.push(n.name); log(`${n.name} offers peace.`, 'peace') } }
      else if (tired ? rnd() < .3 : rnd() < .06) makePeace(n.name, e);
    }
  } else if (rnd() < .035) {
    const prey = neighbourNations(n.name).filter(o => N[o].alive && rel(n.name, o) < 0 && N[o].army < n.army * .7 && !allied(n.name, o));
    if (prey.length) declareWar(n.name, prey[Math.floor(rnd() * prey.length)]);
  }
}
function endTurn() {
  const nations = Object.values(N).filter(n => n.alive);
  for (const n of nations) aiTurn(n);
  for (const n of nations) economy(n);
  for (const n of nations) if (n.stab < 25 && rnd() < (n.name === S.player ? .35 : .15)) revolt(n);
  const p = P();
  if (p.alive) for (const [chance, ev] of EVENTS) if (rnd() < chance) { const m = ev(p); if (m) { log(m, 'event'); break } }
  S.year += S.year === -1 ? 2 : 1; S.ap = AP;
  log(`— ${fmtY(S.year)} —`, 'year');
  save(); CG.pushData(true); render(); CG.redraw();
  if (!p.alive) showGameOver();
}

/* ---------- map: colours by owner, names on the overlay ---------- */
Game.buildFC = () => ({ type: 'FeatureCollection', features: T.map(t => ({ type: 'Feature', id: t.i, properties: { uid: t.i, n: t.owner, k: 'p', col: t.owner === S.player ? '#2f7de1' : N[t.owner].col, sub: owned(t.owner).length > 1 }, geometry: t.f.geo })) });
Game.draw = (ctx, sat) => {
  if (Game.mode !== 'play') return false;
  const W = CG.W, H = CG.H, r = CG.radiusPx(), boxes = [];
  const groups = Object.values(N).filter(n => n.alive).map(n => { const own = owned(n.name); const big = own.sort((a, b) => b.f.la - a.f.la)[0]; return { n, own, big, la: own.reduce((a, t) => a + t.f.la, 0) } }).filter(g => g.big).sort((a, b) => b.la - a.la);
  const cap = capitalOf(S.player);
  if (cap) { const p = CG.proj(cap.f.lp); if (p) { ctx.font = '700 18px Figtree,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.strokeText('★', p[0], p[1] - 20); ctx.fillStyle = '#ffd34d'; ctx.fillText('★', p[0], p[1] - 20); boxes.push([p[0] - 9, p[1] - 30, p[0] + 9, p[1] - 10]) } }
  let count = 0;
  for (const g of groups) {
    const px = g.big.f.la * r * r, me = g.n.name === S.player; if (px < (me ? 200 : 1400)) continue;
    const p = CG.proj(g.big.f.lp); if (!p || p[0] < 0 || p[0] > W || p[1] < 0 || p[1] > H) continue;
    const fs = Math.max(11, Math.min(22, Math.sqrt(g.la * r * r) / 8)), txt = CG.clean(g.n.name), up = fs > 14;
    ctx.font = `${up ? 600 : 500} ${fs}px "EB Garamond",Georgia,serif`; const w = ctx.measureText(up ? txt.toUpperCase() : txt).width;
    const b = [p[0] - w / 2 - 3, p[1] - fs / 2 - 2, p[0] + w / 2 + 3, p[1] + fs / 2 + 2]; if (boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue; boxes.push(b);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 3.5; ctx.strokeStyle = sat ? 'rgba(0,0,0,.7)' : 'rgba(255,255,255,.85)';
    const s = up ? txt.toUpperCase() : txt; ctx.strokeText(s, p[0], p[1]); ctx.fillStyle = me ? '#ffd34d' : sat ? '#fff' : '#2a2118'; ctx.fillText(s, p[0], p[1]);
    if (g.n.war.includes(S.player)) { ctx.font = '700 12px Figtree,sans-serif'; ctx.fillStyle = '#ff8a80'; ctx.strokeText('AT WAR WITH YOU', p[0], p[1] + fs / 2 + 8); ctx.fillText('AT WAR WITH YOU', p[0], p[1] + fs / 2 + 8) }
    if (++count > 120) break;
  }
  return true;
};
Game.tip = id => { const t = T[id]; if (!t) return ''; return `<b>${CG.esc(t.name)}</b><br><span style="color:var(--mute)">Held by ${CG.esc(t.owner)}${t.owner === S.player ? ' (you)' : ''}</span>` };

/* ---------- tapping the map ---------- */
Game.click = id => {
  if (Game.mode === 'pick') return false;           // pick mode: the normal map click shows the nation card with a Play button
  const t = T[id]; if (!t) { CG.closeInfo(); return true }
  showTerritory(t); return true;
};
function showTerritory(t) {
  const i = $('info'), o = N[t.owner], me = t.owner === S.player, canAttack = attackable(S.player).includes(t);
  const r = rel(S.player, t.owner);
  i.innerHTML = `<button class="x" aria-label="Close">×</button><div class="body">${flagImg(o)}<h2>${CG.esc(t.name)}</h2>
    <p>Held by <b>${CG.esc(t.owner)}</b>${me ? ' (you)' : ''}${t.f.n !== t.owner ? ` · originally ${CG.esc(CG.clean(t.f.n))}` : ''}</p>
    <p>Value <b>${t.v}</b> · ${o.alive ? `${o.army} troops · ${owned(o.name).length} territories` : ''}</p>
    ${me ? '' : `<p>Relations with you <b>${r}</b>${atWar(S.player, o.name) ? ' · <b style="color:#d93025">at war</b>' : allied(S.player, o.name) ? ' · allied' : ''}</p>`}
    <div class="row">${canAttack ? `<button class="pill solid" data-a="attack">Attack (${oddsText(t)})</button>` : ''}
    ${!me ? `<button class="pill" data-a="dip">Diplomacy</button>` : ''}</div></div>`;
  i.style.display = 'block';
  i.querySelector('.x').onclick = () => CG.closeInfo();
  i.onclick = e => { const b = e.target.closest('[data-a]'); if (!b) return; if (b.dataset.a === 'attack') { attack(t.i); showTerritory(t) } else { tab = 'dip'; focusNation = t.owner; render(); CG.closeInfo() } };
}
function oddsText(t) {
  if (N[S.player].army < MIN_ARMY) return 'no troops';
  const A = N[S.player], D = N[t.owner], a = A.army * .5 * (.8 + A.stab / 250), d = D.army / Math.max(1, Math.sqrt(owned(D.name).length)) * 1.3 * (.8 + D.stab / 250);
  const q = a / (a + d + 1e-9); return q > .62 ? 'good odds' : q > .45 ? 'even odds' : 'poor odds';
}
let focusNation = null;
function flagImg(n) {
  const f = n && n.flagFeat && CG.flagOf(n.flagFeat); if (!f) return '';
  const c = document.createElement('canvas'); c.width = f.w; c.height = f.h; c.getContext('2d').drawImage(f.im, f.sx, f.sy, f.w, f.h, 0, 0, f.w, f.h);
  try { return `<img class="flag" alt="" src="${c.toDataURL('image/png')}">` } catch (e) { return '' }
}

/* ---------- HUD ---------- */
function render() {
  const g = $('game'); if (!g) return;
  if (Game.mode === 'pick') { renderPick(); return }
  const n = P(), inc = income(n) - upkeep(n);
  $('gname').textContent = CG.clean(n.name);
  $('gflag').innerHTML = flagImg(n).replace('class="flag"', 'class="gflag"');
  $('gsub').textContent = `${fmtY(S.year)} · alternate history from ${S.startLabel}`;
  $('gstats').innerHTML = [
    ['Gold', `${n.gold}`, `${inc >= 0 ? '+' : ''}${inc}/yr`], ['Troops', n.army, ''], ['Stability', `${n.stab}%`, ''],
    ['Land', owned(n.name).length, ''], ['Wars', n.war.length, ''],
  ].map(([k, v, d]) => `<div class="st"><small>${k}</small><b>${v}</b>${d ? `<small>${d}</small>` : ''}</div>`).join('') +
    `<div class="st ap"><small>Actions</small><b>${'●'.repeat(S.ap)}${'○'.repeat(AP - S.ap)}</b></div>`;
  document.querySelectorAll('#gtabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === tab));
  $('gtabs').querySelector('[data-v=news]').textContent = S.offers.length ? `News (${S.offers.length})` : 'News';
  const body = $('gbody'), dis = S.ap < 1 ? ' disabled' : '';
  if (tab === 'act') {
    body.innerHTML = Object.entries(ACTIONS).map(([k, a]) => `<button class="gcard" data-act="${k}"${!a.ok(n) || S.ap < 1 ? ' disabled' : ''}><b>${a.label}</b><small>${a.hint(n)}</small></button>`).join('') +
      `<p class="gnote">To attack, declare war in Diplomacy, then tap an enemy territory next to your land (or use the War tab). ${S.ap < 1 ? 'No actions left this year: press End turn.' : ''}</p>`;
  } else if (tab === 'dip') {
    const list = [...new Set([...(focusNation && focusNation !== S.player ? [focusNation] : []), ...n.war, ...n.ally, ...neighbourNations(n.name)])].filter(x => N[x] && N[x].alive);
    body.innerHTML = list.length ? list.map(o => {
      const r = rel(n.name, o), w = atWar(n.name, o), al = allied(n.name, o);
      return `<div class="gnat"><div><b>${CG.esc(CG.clean(o))}</b><small>${w ? '<span class="bad">At war</span>' : al ? 'Ally' : 'Relations ' + r} · ${N[o].army} troops · ${owned(o).length} land</small></div>
        <div class="gbtns">${w ? `<button data-dip="peace" data-o="${CG.esc(o)}"${dis}>Offer peace</button>` : `<button data-dip="improve" data-o="${CG.esc(o)}"${dis || (n.gold < 10 ? ' disabled' : '')}>Improve (10 gold)</button>${al ? '' : `<button data-dip="ally" data-o="${CG.esc(o)}"${dis}>Alliance</button>`}<button class="danger" data-dip="war" data-o="${CG.esc(o)}"${dis}>Declare war</button>`}</div></div>`;
    }).join('') : '<p class="gnote">No neighbours. Your lands border nobody.</p>';
  } else if (tab === 'war') {
    const ts = attackable(n.name);
    const noArmy = n.army < MIN_ARMY ? ' disabled' : '';
    body.innerHTML = (n.war.length ? `<p class="gnote">At war with ${n.war.map(x => CG.esc(CG.clean(x))).join(', ')}.${noArmy ? ' You need at least 5 troops to attack: recruit in Decisions.' : ''}</p>` : '<p class="gnote">You are at peace. Declare war in Diplomacy to attack.</p>') +
      ts.map(t => `<div class="gnat"><div><b>${CG.esc(t.name)}</b><small>${CG.esc(CG.clean(t.owner))} · value ${t.v} · ${oddsText(t)}</small></div><div class="gbtns"><button data-go="${t.i}">Show</button><button class="danger" data-att="${t.i}"${dis || noArmy}>Attack</button></div></div>`).join('');
  } else {
    body.innerHTML = S.offers.map(o => `<div class="gnat offer"><div><b>${CG.esc(CG.clean(o))} offers peace</b></div><div class="gbtns"><button data-offer="yes" data-o="${CG.esc(o)}">Accept</button><button data-offer="no" data-o="${CG.esc(o)}">Decline</button></div></div>`).join('') +
      S.log.slice(0, 40).map(l => `<p class="glog ${l.kind}">${l.kind === 'year' ? '' : `<small>${fmtY(l.y)}</small> `}${CG.esc(l.txt)}</p>`).join('');
  }
}
function renderPick() {
  $('gname').textContent = 'Choose your nation';
  $('gflag').innerHTML = '';
  $('gsub').textContent = `Starting ${CG.fk(CG.shownK)} · tap any nation on the map`;
  $('gstats').innerHTML = '';
  const saved = load();
  $('gbody').innerHTML = `<p class="gnote">Tap a nation on the map (or search for it), then press <b>Play as…</b> on its card. The game starts from the real borders of this date; after that it's your alternate history. To start in another year, go back to history and move the timeline.</p>` +
    (saved ? `<button class="gcard" id="gcont"><b>Continue saved game</b><small>${CG.esc(CG.clean(saved.player))}, ${fmtY(saved.year)} (started ${CG.esc(saved.startLabel)})</small></button>` : '');
  if ($('gcont')) $('gcont').onclick = () => resume(saved);
}

/* ---------- start, save, resume, quit ---------- */
function save() { try { localStorage.setItem(SAVE, JSON.stringify({ ...S, owners: T.map(t => t.owner), nations: N })) } catch (e) { } }
function load() { try { const s = JSON.parse(localStorage.getItem(SAVE)); return s && s.v === 1 ? s : null } catch (e) { return null } }
function enter(mode) {
  Game.on = true; Game.mode = mode; document.body.classList.add('playing');
  $('game').hidden = false; $('tl').hidden = true; CG.closeInfo(); render(); CG.redraw();
}
Game.pick = () => { enter('pick') };
Game.start = f => {
  const player = ownerOf(f);
  S = { v: 1, start: CG.shownK, startLabel: CG.fk(CG.shownK), player, year: Math.floor(CG.shownK / 512) + 1, ap: AP, log: [], offers: [] };
  if (S.year === 0) S.year = 1;
  buildBoard(null); initNations();
  log(`You lead ${player}. The story leaves real history from here.`, 'me');
  log(`— ${fmtY(S.year)} —`, 'year');
  begin();
};
async function resume(saved) {
  const k = saved.start; CG.setDate({ y: Math.floor(k / 512), m: ((k - Math.floor(k / 512) * 512) >> 5) - 1, d: (k - Math.floor(k / 512) * 512) & 31 });
  await CG.showDate(true);
  S = { ...saved }; delete S.owners; delete S.nations;
  buildBoard(saved.owners.length === CG.feats.filter(f => f.k === 'p').length ? saved.owners : null);
  N = {}; for (const [k2, n] of Object.entries(saved.nations)) N[k2] = { ...n, flagFeat: CG.feats.find(f => f.n === k2) || null };
  begin();
}
function begin() {
  enter('play'); tab = 'act'; save();
  const q = $('q'); if (q) { q.value = ''; q.dispatchEvent(new Event('input')) }
  CG.setSel(S.player); CG.pushData(true); render();
  const cap = capitalOf(S.player); if (cap) CG.flyToFeat(cap.f);
}
Game.exit = () => {
  Game.on = false; Game.mode = 'off'; pending = null; document.body.classList.remove('playing');
  $('game').hidden = true; $('tl').hidden = false; CG.closeInfo(); CG.setSel(null); CG.pushData(true); CG.redraw();
};
function showGameOver() {
  const i = $('info');
  i.innerHTML = `<div class="body"><h2>${CG.esc(CG.clean(S.player))} has fallen</h2><p>Your nation was conquered in ${fmtY(S.year)}. Your alternate history ends here.</p><div class="row"><button class="pill solid" id="gnew">Pick another nation</button></div></div>`;
  i.style.display = 'block'; $('gnew').onclick = () => { try { localStorage.removeItem(SAVE) } catch (e) { } Game.exit(); Game.pick() };
}

/* ---------- HUD events ---------- */
document.addEventListener('click', e => {
  if (!Game.on) return;
  const b = e.target.closest('button'); if (!b || !b.closest('#game,#info')) return;
  if (b.closest('#gtabs')) { tab = b.dataset.v; render(); return }
  if (b.id === 'endTurn') { if (Game.mode === 'play') endTurn(); return }
  if (b.id === 'gExit') { Game.exit(); return }
  if (b.dataset.act) doAction(b.dataset.act);
  else if (b.dataset.dip) { if (b.dataset.dip === 'war' && !confirm(`Declare war on ${b.dataset.o}?`)) return; diplo(b.dataset.dip, b.dataset.o) }
  else if (b.dataset.att) attack(+b.dataset.att);
  else if (b.dataset.go) { const t = T[+b.dataset.go]; CG.flyToFeat(t.f); showTerritory(t) }
  else if (b.dataset.offer) { const o = b.dataset.o; S.offers = S.offers.filter(x => x !== o); if (b.dataset.offer === 'yes' && atWar(S.player, o)) makePeace(S.player, o); else log(`You declined peace with ${o}.`, 'me'); save(); render(); CG.redraw() }
});
Game.inPlay = () => Game.mode === 'play';
})();
