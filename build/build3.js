// node build3.js <outDir>
const fs = require('fs'), path = require('path');
const d3 = require('./d3.cjs');
const { ERA, COLONY, CLIO_FLAGS } = require('./eras.js');
const DL = '/home/claude/dl';
const out = process.argv[2];
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(path.join(out, 'data'), { recursive: true }); fs.mkdirSync(path.join(out, 'flags'), { recursive: true });

// ---------- dates as sortable integers: y*512 + m*32 + d ----------
const K = (y, m, d) => y * 512 + m * 32 + d;
const KS = s => { if (s === '0') return -1e9; const [y, m, d] = s.split('-').map(Number); return K(y, m, d) };
const prevDay = k => { let y = Math.floor(k / 512), r = k - y * 512, m = r >> 5, d = r & 31; d--; if (d < 1) { m--; if (m < 1) { m = 12; y-- } d = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] + (m === 2 && y % 4 === 0 && (y % 100 || y % 400 === 0) ? 1 : 0) } return K(y, m, d) };

// ---------- geometry ----------
function sqSeg(p, a, b) { let x = a[0], y = a[1], dx = b[0] - x, dy = b[1] - y; if (dx || dy) { const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy); if (t > 1) { x = b[0]; y = b[1] } else if (t > 0) { x += dx * t; y += dy * t } } dx = p[0] - x; dy = p[1] - y; return dx * dx + dy * dy }
function dp(pts, tol) { if (pts.length < 3) return pts; const sq = tol * tol, keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1; const st = [[0, pts.length - 1]]; while (st.length) { const [f, l] = st.pop(); let md = 0, idx = 0; for (let i = f + 1; i < l; i++) { const d = sqSeg(pts[i], pts[f], pts[l]); if (d > md) { md = d; idx = i } } if (md > sq) { keep[idx] = 1; st.push([f, idx], [idx, l]) } } return pts.filter((_, i) => keep[i]) }
const Q = 200; // 0.005 degree grid
function ring(rr, tol) {
  let p = dp(rr, tol).map(c => [Math.round(c[0] * Q), Math.round(Math.max(-89.99, Math.min(89.99, c[1])) * Q)]);
  p = p.filter((c, i) => i == 0 || c[0] != p[i - 1][0] || c[1] != p[i - 1][1]);
  if (p.length < 4) return null;
  if (p[0][0] != p.at(-1)[0] || p[0][1] != p.at(-1)[1]) p.push(p[0].slice());
  let a = 0; for (let i = 0; i < p.length - 1; i++) a += p[i][0] * p[i + 1][1] - p[i + 1][0] * p[i][1];
  if (Math.abs(a / 2) < (tol * Q) ** 2 * 1.5) return null;
  return p;
}
function orient(r, hole) { const a = d3.geoArea({ type: 'Polygon', coordinates: [r.map(c => [c[0] / Q, c[1] / Q])] }); const small = a < 2 * Math.PI; if (hole ? small : !small) r.reverse(); return r }
function enc(r) { const o = [r[0][0], r[0][1]]; for (let i = 1; i < r.length; i++) o.push(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]); return o }
function geom(polys, tol) {
  const o = [];
  for (const pl of polys) { const outer = ring(pl[0], tol); if (!outer) continue; const rings = [enc(orient(outer, false))]; for (const h of pl.slice(1)) { const r = ring(h, tol); if (r) rings.push(enc(orient(r, true))) } o.push(rings) }
  return o.length ? o : null;
}
const polysOf = g => !g ? [] : g.type == 'Polygon' ? [g.coordinates] : g.type == 'MultiPolygon' ? g.coordinates : [];

// ---------- names ----------
const names = [], nameIdx = new Map();
function nid(n, meta) { if (!nameIdx.has(n)) { nameIdx.set(n, names.length); names.push({ n, k: 'p', m: '', w: '', wd: '', from: Infinity, to: -Infinity, src: 'c', ...meta }) } const N = names[nameIdx.get(n)]; return nameIdx.get(n) }
const span = (id, f, t) => { const N = names[id]; N.from = Math.min(N.from, f); N.to = Math.max(N.to, t) };
const feats = [];
const flagsUsed = new Set();

// ---------- era helpers ----------
function segs(table, a, b) { // split [a,b] by table breakpoints -> [{f,t,name,flag}]
  const out = []; const rows = table.map(r => ({ k: KS(r[0]), n: r[1], fl: r[2] }));
  for (let i = 0; i < rows.length; i++) {
    const s = Math.max(a, rows[i].k), e = Math.min(b, i + 1 < rows.length ? prevDay(rows[i + 1].k) : Infinity);
    if (s <= e) out.push({ f: s, t: e, name: rows[i].n, flag: rows[i].fl });
  }
  return out;
}
const eraName = (gwName, k) => { const t = ERA[gwName]; if (!t) return clean(gwName); let n = null; for (const r of t) if (KS(r[0]) <= k) n = r[1] || clean(gwName); return n || clean(gwName) };
const eraFlag = (gwName, k) => { const t = ERA[gwName]; if (!t) return null; let f = null; for (const r of t) if (KS(r[0]) <= k) f = r[2]; return f };
const clean = n => n.replace(/\s*\(.*?\)\s*/g, ' ').trim();

// ---------- 1. Cliopatria before 1886 ----------
const CUT = K(1886, 1, 1);
const clio = JSON.parse(fs.readFileSync(DL + '/clioz/cliopatria.geojson')).features;
for (const f of clio) {
  const p = f.properties; let fy = p.FromYear, ty = p.ToYear;
  if (fy >= 1886) continue; if (ty >= 1886) ty = 1885;
  const tol = p.Area > 2e6 ? 0.025 : p.Area > 2e5 ? 0.015 : 0.008;
  const g = geom(polysOf(f.geometry), tol); if (!g) continue;
  const kind = p.Type === 'RELATION' ? 'r' : p.Name.startsWith('(') ? 'c' : 'p';
  const id = nid(p.Name, { k: kind, m: (p.MemberOf || '').split(';')[0] || '', w: p.Wikipedia || '', wd: p.Wikidata || '', src: 'c' });
  const a = K(fy, 1, 1), b = K(ty, 12, 31);
  const fl = CLIO_FLAGS[p.Name];
  if (fl && kind === 'p') {
    for (const s of segs([['0', null, null], ...fl.map(x => [x[0], null, x[1]])], a, b)) { feats.push({ i: id, f: s.f, t: s.t, g, fl: s.flag || undefined }); if (s.flag) flagsUsed.add(s.flag) }
  } else feats.push({ i: id, f: a, t: b, g });
  span(id, a, b);
}
// ---------- 2. Prehistory (Historical Basemaps) ----------
const pre = [[-123000, 'world_bc123000'], [-10000, 'world_bc10000'], [-8000, 'world_bc8000'], [-5000, 'world_bc5000'], [-4000, 'world_bc4000']];
pre.forEach(([y, fn], k) => {
  const to = k + 1 < pre.length ? pre[k + 1][0] - 1 : -3401;
  for (const f of JSON.parse(fs.readFileSync(DL + '/hb/geojson/' + fn + '.geojson')).features) {
    const p = f.properties || {}; if (!p.NAME) continue; const g = geom(polysOf(f.geometry), 0.04); if (!g) continue;
    const id = nid(p.NAME, { src: 'h' }); const a = K(y, 1, 1), b = K(to, 12, 31); feats.push({ i: id, f: a, t: b, g }); span(id, a, b);
  }
});
// ---------- 3. CShapes 1886-01-01 .. 2019-12-31 (extended to 2024-12-31) ----------
const topo = JSON.parse(fs.readFileSync(DL + '/cshapes/inst/extdata/cshapes_2_gw.topojson'));
const arcs = topo.arcs;
const arc = i => i >= 0 ? arcs[i] : arcs[~i].slice().reverse();
const ringFrom = list => { const r = []; for (const i of list) { const a = arc(i); r.push(...(r.length ? a.slice(1) : a)) } return r };
const geos = topo.objects.cshapes_2_gw.geometries;
const gwName = {}; for (const x of geos) gwName[x.properties.gwcode] = gwName[x.properties.gwcode] || (x.properties.status === 'independent' ? x.properties.country_name : null);
for (const x of geos) if (x.properties.status === 'independent') gwName[x.properties.gwcode] = x.properties.country_name;
const STATUS = { colony: 'Colony', protectorate: 'Protectorate', mandate: 'Mandate', occupied: 'Occupied territory', 'N/A': '' };
const capRows = [];
let csN = 0;
for (const x of geos) {
  const p = x.properties;
  const polys = x.type === 'Polygon' ? [x.arcs.map(ringFrom)] : x.type === 'MultiPolygon' ? x.arcs.map(pl => pl.map(ringFrom)) : [];
  const g = geom(polys, 0.008); if (!g) continue;
  let a = KS(p.start), b = KS(p.end); if (p.end === '2019-12-31') b = K(2024, 12, 31);
  const indep = p.status === 'independent';
  const ownerGw = indep ? null : (p.owner === '0' ? null : gwName[+p.owner] || null);
  // breakpoints: own era (independent) or colony names + owner's era (dependent)
  let table;
  if (indep) table = ERA[p.country_name] ? ERA[p.country_name].map(r => [r[0], r[1] || clean(p.country_name), r[2]]) : [['0', clean(p.country_name), null]];
  else {
    const ct = COLONY[p.country_name + '|' + p.owner] || [['0', clean(p.country_name)]];
    const br = new Set(ct.map(r => r[0])); if (ownerGw && ERA[ownerGw]) ERA[ownerGw].forEach(r => br.add(r[0]));
    table = [...br].sort((u, v) => KS(u) - KS(v)).map(d => { const k = KS(d); let n = ct[0][1]; for (const r of ct) if (KS(r[0]) <= k) n = r[1]; return [d, n, null] });
  }
  for (const s of segs(table, a, b)) {
    const ownerName = ownerGw ? eraName(ownerGw, s.f) : null;
    const flag = indep ? s.flag : (ownerGw ? eraFlag(ownerGw, s.f) : null);
    // owner flag may change inside the segment; split again on owner flag boundaries
    const id = nid(s.name, { src: 's', w: s.name });
    const row = { i: id, f: s.f, t: s.t, g };
    if (ownerName) row.o = nid(ownerName, { src: 's' });
    if (!indep) row.st = STATUS[p.status] ?? p.status;
    if (flag) { row.fl = flag; flagsUsed.add(flag) }
    feats.push(row); span(id, s.f, s.t); csN++;
    capRows.push({ c: p.capname, x: p.caplong, y: p.caplat, s: s.name, f: s.f, t: s.t, dep: !indep });
  }
}
// ---------- 4. Capitals 1816-1885 (G-W system members) ----------
const gws = JSON.parse(fs.readFileSync('gw_states.json')).gw_states, gwc = JSON.parse(fs.readFileSync('gw_capitals.json')).gw_capitals;
for (const c of gwc) {
  for (const st of gws.filter(s => s.gwcode === c.gwcode)) {
    let a = Math.max(KS(c.stdate), KS(st.startdate)), b = Math.min(KS(c.enddate), KS(st.enddate), prevDay(CUT));
    if (a > b) continue;
    // split by era names of the state
    const t = ERA[st.statename] || [['0', clean(st.statename), null]];
    for (const s of segs(t.map(r => [r[0], r[1] || clean(st.statename), null]), a, b)) capRows.push({ c: c.capital, x: c.lng, y: c.lat, s: s.name, f: s.f, t: s.t });
  }
}
// merge consecutive identical capital rows
capRows.sort((u, v) => (u.s + u.c).localeCompare(v.s + v.c) || u.f - v.f);
const caps = [];
for (const r of capRows) { const l = caps.at(-1); if (l && l.s === r.s && l.c === r.c && r.f <= l.t + 40) { l.t = Math.max(l.t, r.t) } else caps.push({ ...r }) }
fs.writeFileSync(path.join(out, 'data/capitals.json'), JSON.stringify(caps.map(c => [c.c, Math.round(c.x * 1e4) / 1e4, Math.round(c.y * 1e4) / 1e4, c.s, c.f, c.t, c.dep ? 1 : 0])));

// ---------- chunks ----------
const edges = [-123000, -3400];
for (let y = -3200; y < -1000; y += 200) edges.push(y);
for (let y = -1000; y < 0; y += 100) edges.push(y);
for (let y = 0; y < 1500; y += 50) edges.push(y);
for (let y = 1500; y < 1800; y += 25) edges.push(y);
for (let y = 1800; y < 1886; y += 10) edges.push(y);
edges.push(1886); for (let y = 1890; y <= 2020; y += 5) edges.push(y);
edges.push(2025);
const chunks = []; let total = 0;
for (let c = 0; c < edges.length - 1; c++) {
  const a = K(edges[c], 1, 1), b = K(edges[c + 1] - 1, 12, 31);
  const fs_ = feats.filter(f => f.f <= b && f.t >= a);
  const file = 'c' + c + '.json'; const s = JSON.stringify(fs_);
  fs.writeFileSync(path.join(out, 'data', file), s); total += s.length;
  chunks.push([edges[c], edges[c + 1] - 1, file, s.length]);
}
const nm = names.map(n => [n.n, n.k, n.m, n.w === n.n ? '' : n.w, n.wd, n.from, n.to, n.src]);
fs.writeFileSync(path.join(out, 'data/index.json'), JSON.stringify({ chunks: chunks.map(c => c.slice(0, 3)), names: nm }));
// land (Natural Earth 50m)
const land = JSON.parse(fs.readFileSync(DL + '/ne/geojson/ne_50m_land.geojson')); const lg = [];
for (const f of land.features) { const g = geom(polysOf(f.geometry), 0.02); if (g) lg.push(...g) }
fs.writeFileSync(path.join(out, 'data/land.json'), JSON.stringify(lg));
// flags
const missing = [];
for (const fl of flagsUsed) {
  const src = [DL + '/svgflags/flags/' + fl + '.svg', DL + '/svgflags/historical_flags/' + fl + '.svg'].find(p => fs.existsSync(p));
  if (src) fs.copyFileSync(src, path.join(out, 'flags', fl + '.svg')); else missing.push(fl);
}
fs.copyFileSync(DL + '/tg/example/img/earth-blue-marble.jpg', path.join(out, 'data/earth.jpg'));
console.log('features', feats.length, 'cshapes segs', csN, 'names', names.length, 'chunks', chunks.length, 'total MB', (total / 1e6).toFixed(1), 'caps', caps.length, 'flags', flagsUsed.size, 'missing', missing);
console.log('biggest', chunks.slice().sort((x, y) => y[3] - x[3]).slice(0, 5).map(c => c[0] + ':' + (c[3] / 1024 | 0) + 'KB').join(' '));
