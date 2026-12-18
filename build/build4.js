// Rebuilds the border data in two levels of detail.
//   node --max-old-space-size=8192 build/build4.js <downloadsDir> <repoDir>
// <downloadsDir> must contain:
//   clioz/cliopatria.geojson                (github.com/Seshat-Global-History-Databank/cliopatria, unzip cliopatria.geojson.zip)
//   cshapes/cshapes_2_gw.topojson           (github.com/cran/cshapes, inst/extdata/cshapes_2_gw.topojson.xz, unxz)
//   hb/world_bc*.geojson                    (github.com/aourednik/historical-basemaps, geojson/)
//   work/gw_states.json, work/gw_capitals.json  (python3 build/rda.py on peacesciencer data/gw_states.rda, gw_capitals.rda)
// Writes into <repoDir>/data: c*.json (overview), hi/c*.json (detail, used when zoomed in), index.json, capitals.json.
// Every record: {i: nameIndex, f, t: date keys, g: delta-encoded rings, o?: owner, st?: status, fl?: flag,
//                a: area (steradians), l: [lon, lat] label point, la: area of the largest polygon, b: [[w,s],[e,n]] bounds}
// Names row: [name, kind(p/c/r), memberOf ('a;b' — every container it belongs to), wiki, wikidata, fromKey, toKey, source]
const fs = require('fs'), path = require('path');
const [DL, REPO] = process.argv.slice(2);
if (!DL || !REPO) { console.error('usage: node build4.js <downloadsDir> <repoDir>'); process.exit(1) }
const d3 = require(path.join(REPO, 'vendor/d3.min.js'));
const { ERA, COLONY, CLIO_FLAGS } = require('./eras.js');
const OUT = path.join(REPO, 'data');
fs.mkdirSync(path.join(OUT, 'hi'), { recursive: true });

// ---------- dates as sortable integers: y*512 + m*32 + d ----------
const K = (y, m, d) => y * 512 + m * 32 + d;
const KS = s => { if (s === '0') return -1e9; const [y, m, d] = s.split('-').map(Number); return K(y, m, d) };
const prevDay = k => { let y = Math.floor(k / 512), r = k - y * 512, m = r >> 5, d = r & 31; d--; if (d < 1) { m--; if (m < 1) { m = 12; y-- } d = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] + (m === 2 && y % 4 === 0 && (y % 100 || y % 400 === 0) ? 1 : 0) } return K(y, m, d) };

// ---------- geometry ----------
// Two levels: LO for the whole-globe view, HI for zoomed-in views.
const LOD = { lo: { Q: 200, big: .025, mid: .015, small: .008, cs: .008, pre: .04 }, hi: { Q: 1000, big: .004, mid: .0025, small: .0015, cs: .0015, pre: .02 } };
function sqSeg(p, a, b) { let x = a[0], y = a[1], dx = b[0] - x, dy = b[1] - y; if (dx || dy) { const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy); if (t > 1) { x = b[0]; y = b[1] } else if (t > 0) { x += dx * t; y += dy * t } } dx = p[0] - x; dy = p[1] - y; return dx * dx + dy * dy }
function dp(pts, tol) { if (pts.length < 3) return pts; const sq = tol * tol, keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1; const st = [[0, pts.length - 1]]; while (st.length) { const [f, l] = st.pop(); let md = 0, idx = 0; for (let i = f + 1; i < l; i++) { const d = sqSeg(pts[i], pts[f], pts[l]); if (d > md) { md = d; idx = i } } if (md > sq) { keep[idx] = 1; st.push([f, idx], [idx, l]) } } return pts.filter((_, i) => keep[i]) }
function ring(rr, tol, Q) {
  let p = dp(rr, tol).map(c => [Math.round(c[0] * Q), Math.round(Math.max(-89.99, Math.min(89.99, c[1])) * Q)]);
  p = p.filter((c, i) => i == 0 || c[0] != p[i - 1][0] || c[1] != p[i - 1][1]);
  if (p.length < 4) return null;
  if (p[0][0] != p.at(-1)[0] || p[0][1] != p.at(-1)[1]) p.push(p[0].slice());
  let a = 0; for (let i = 0; i < p.length - 1; i++) a += p[i][0] * p[i + 1][1] - p[i + 1][0] * p[i][1];
  if (Math.abs(a / 2) < (tol * Q) ** 2 * 1.5) return null;
  return p;
}
// d3's spherical convention: outer rings clockwise (area < 2π), holes the other way
function orient(r, hole, Q) { const a = d3.geoArea({ type: 'Polygon', coordinates: [r.map(c => [c[0] / Q, c[1] / Q])] }); const small = a < 2 * Math.PI; if (hole ? small : !small) r.reverse(); return r }
function enc(r) { const o = [r[0][0], r[0][1]]; for (let i = 1; i < r.length; i++) o.push(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]); return o }
function geom(polys, tol, Q) {
  const o = [], raw = [];
  for (const pl of polys) {
    const outer = ring(pl[0], tol, Q); if (!outer) continue;
    const rings = [orient(outer, false, Q)]; for (const h of pl.slice(1)) { const r = ring(h, tol, Q); if (r) rings.push(orient(r, true, Q)) }
    raw.push(rings.map(r => r.map(c => [c[0] / Q, c[1] / Q]))); o.push(rings.map(enc));
  }
  return o.length ? { g: o, raw } : null;
}
const polysOf = g => !g ? [] : g.type == 'Polygon' ? [g.coordinates] : g.type == 'MultiPolygon' ? g.coordinates : [];

// ---------- label point: "pole of inaccessibility" of the largest polygon, so names sit well inside the land ----------
function polylabel(polygon, precision) {
  const outer = polygon[0]; let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of outer) { if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y }
  const w = maxX - minX, h = maxY - minY, size = Math.min(w, h); if (!size) return [minX, minY];
  const dist = (x, y) => { let inside = false, md = Infinity; for (const r of polygon) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside; md = Math.min(md, sqSeg([x, y], a, b)) } return (inside ? 1 : -1) * Math.sqrt(md) };
  const cell = (x, y, hh) => { const d = dist(x, y); return { x, y, h: hh, d, max: d + hh * Math.SQRT2 } };
  let best = (() => { let a = 0, cx = 0, cy = 0; for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) { const p = outer[i], q = outer[j], f = p[0] * q[1] - q[0] * p[1]; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f; a += f * 3 } return a ? cell(cx / a, cy / a, 0) : cell(minX, minY, 0) })();
  const bb = cell(minX + w / 2, minY + h / 2, 0); if (bb.d > best.d) best = bb;
  const q = []; const hs = size / 2; for (let x = minX; x < maxX; x += size) for (let y = minY; y < maxY; y += size) q.push(cell(x + hs, y + hs, hs));
  let n = 0;
  while (q.length && n++ < 4000) {
    q.sort((a, b) => b.max - a.max); const c = q.shift();
    if (c.d > best.d) best = c;
    if (c.max - best.d <= precision) continue;
    const hh = c.h / 2; q.push(cell(c.x - hh, c.y - hh, hh), cell(c.x + hh, c.y - hh, hh), cell(c.x - hh, c.y + hh, hh), cell(c.x + hh, c.y + hh, hh));
  }
  return [best.x, best.y];
}
const r3 = v => Math.round(v * 1000) / 1000, r6 = v => +v.toPrecision(5);
function meta(raw) {
  const mp = { type: 'MultiPolygon', coordinates: raw };
  let best = raw[0], ba = -1; for (const p of raw) { const a = d3.geoArea({ type: 'Polygon', coordinates: p }); if (a > ba) { ba = a; best = p } }
  const [[w, s], [e, n]] = d3.geoBounds(mp);
  // dateline-crossing shapes: centroid is safer than a planar search
  const crosses = best[0].some((c, i, r) => i && Math.abs(c[0] - r[i - 1][0]) > 180);
  const lp = crosses ? d3.geoCentroid({ type: 'Polygon', coordinates: best }) : polylabel(best, Math.max(.01, Math.sqrt(ba) * 57.3 / 60));
  return { a: r6(d3.geoArea(mp)), l: [r3(lp[0]), r3(lp[1])], la: r6(ba), b: [[r3(w), r3(s)], [r3(e), r3(n)]] };
}
// both detail levels of one source shape; metadata from the detailed one
function shapes(polys, tolOf) {
  const hi = geom(polys, tolOf('hi'), LOD.hi.Q); if (!hi) return null;
  const lo = geom(polys, tolOf('lo'), LOD.lo.Q);
  return { lo: lo ? lo.g : hi.g.map(p => p.map(r => reQ(r, LOD.hi.Q, LOD.lo.Q))), hi: hi.g, m: meta(hi.raw) };
}
function reQ(e, from, to) { const o = []; let x = 0, y = 0; for (let i = 0; i < e.length; i += 2) { x += e[i]; y += e[i + 1]; o.push([Math.round(x / from * to), Math.round(y / from * to)]) } return enc(o) }

// ---------- names ----------
const names = [], nameIdx = new Map();
function nid(n, metaN) { if (!nameIdx.has(n)) { nameIdx.set(n, names.length); names.push({ n, k: 'p', m: '', w: '', wd: '', from: Infinity, to: -Infinity, src: 'c', ...metaN }) } return nameIdx.get(n) }
const span = (id, f, t) => { const N = names[id]; N.from = Math.min(N.from, f); N.to = Math.max(N.to, t) };
const feats = [];

// ---------- era helpers ----------
function segs(table, a, b) {
  const out = []; const rows = table.map(r => ({ k: KS(r[0]), n: r[1], fl: r[2] }));
  for (let i = 0; i < rows.length; i++) { const s = Math.max(a, rows[i].k), e = Math.min(b, i + 1 < rows.length ? prevDay(rows[i + 1].k) : Infinity); if (s <= e) out.push({ f: s, t: e, name: rows[i].n, flag: rows[i].fl }) }
  return out;
}
const clean = n => n.replace(/\s*\(.*?\)\s*/g, ' ').trim();
const eraName = (gwName, k) => { const t = ERA[gwName]; if (!t) return clean(gwName); let n = null; for (const r of t) if (KS(r[0]) <= k) n = r[1] || clean(gwName); return n || clean(gwName) };
const eraFlag = (gwName, k) => { const t = ERA[gwName]; if (!t) return null; let f = null; for (const r of t) if (KS(r[0]) <= k) f = r[2]; return f };
const push = (row, sh) => feats.push({ ...row, lo: sh.lo, hi: sh.hi, ...sh.m });

// ---------- 1. Cliopatria before 1886 ----------
const CUT = K(1886, 1, 1);
const clio = JSON.parse(fs.readFileSync(path.join(DL, 'clioz/cliopatria.geojson'))).features;
let n = 0;
for (const f of clio) {
  const p = f.properties; let fy = p.FromYear, ty = p.ToYear;
  if (fy >= 1886) continue; if (ty >= 1886) ty = 1885;
  const L = p.Area > 2e6 ? 'big' : p.Area > 2e5 ? 'mid' : 'small';
  const sh = shapes(polysOf(f.geometry), lod => LOD[lod][L]); if (!sh) continue;
  const kind = p.Type === 'RELATION' ? 'r' : p.Name.startsWith('(') ? 'c' : 'p';
  const id = nid(p.Name, { k: kind, m: (p.MemberOf || '').split(';').map(s => s.trim()).filter(Boolean).join(';'), w: p.Wikipedia || '', wd: p.Wikidata || '', src: 'c' });
  const a = K(fy, 1, 1), b = K(ty, 12, 31), fl = CLIO_FLAGS[p.Name];
  if (fl && kind === 'p') { for (const s of segs([['0', null, null], ...fl.map(x => [x[0], null, x[1]])], a, b)) push({ i: id, f: s.f, t: s.t, ...(s.flag ? { fl: s.flag } : {}) }, sh) }
  else push({ i: id, f: a, t: b }, sh);
  span(id, a, b);
  if (++n % 2000 === 0) console.error('  cliopatria', n);
}
// ---------- 2. Prehistory (Historical Basemaps): approximate regions ----------
const pre = [[-123000, 'world_bc123000'], [-10000, 'world_bc10000'], [-8000, 'world_bc8000'], [-5000, 'world_bc5000'], [-4000, 'world_bc4000']];
pre.forEach(([y, fn], k) => {
  const to = k + 1 < pre.length ? pre[k + 1][0] - 1 : -3401;
  for (const f of JSON.parse(fs.readFileSync(path.join(DL, 'hb', fn + '.geojson'))).features) {
    const p = f.properties || {}; if (!p.NAME) continue;
    const sh = shapes(polysOf(f.geometry), lod => LOD[lod].pre); if (!sh) continue;
    const id = nid(p.NAME, { src: 'h' }); const a = K(y, 1, 1), b = K(to, 12, 31); push({ i: id, f: a, t: b }, sh); span(id, a, b);
  }
});
// ---------- 3. CShapes 1886-01-01 .. 2019-12-31 (extended to 2024-12-31) ----------
const topo = JSON.parse(fs.readFileSync(path.join(DL, 'cshapes/cshapes_2_gw.topojson')));
const T = topo.transform, arcs = topo.arcs.map(a => { if (!T) return a; let x = 0, y = 0; return a.map(([dx, dy]) => [(x += dx) * T.scale[0] + T.translate[0], (y += dy) * T.scale[1] + T.translate[1]]) });
const arc = i => i >= 0 ? arcs[i] : arcs[~i].slice().reverse();
const ringFrom = list => { const r = []; for (const i of list) { const a = arc(i); r.push(...(r.length ? a.slice(1) : a)) } return r };
const geos = topo.objects.cshapes_2_gw.geometries;
const gwName = {}; for (const x of geos) if (x.properties.status === 'independent') gwName[x.properties.gwcode] = x.properties.country_name;
const STATUS = { colony: 'Colony', protectorate: 'Protectorate', mandate: 'Mandate', occupied: 'Occupied territory', 'N/A': '' };
const capRows = [];
for (const x of geos) {
  const p = x.properties;
  const polys = x.type === 'Polygon' ? [x.arcs.map(ringFrom)] : x.type === 'MultiPolygon' ? x.arcs.map(pl => pl.map(ringFrom)) : [];
  const sh = shapes(polys, lod => LOD[lod].cs); if (!sh) continue;
  let a = KS(p.start), b = KS(p.end); if (p.end === '2019-12-31') b = K(2024, 12, 31);
  const indep = p.status === 'independent';
  const ownerGw = indep ? null : (p.owner === '0' ? null : gwName[+p.owner] || null);
  let table;
  if (indep) table = ERA[p.country_name] ? ERA[p.country_name].map(r => [r[0], r[1] || clean(p.country_name), r[2]]) : [['0', clean(p.country_name), null]];
  else {
    const ct = COLONY[p.country_name + '|' + p.owner] || [['0', clean(p.country_name)]];
    const br = new Set(ct.map(r => r[0])); if (ownerGw && ERA[ownerGw]) ERA[ownerGw].forEach(r => br.add(r[0]));
    table = [...br].sort((u, v) => KS(u) - KS(v)).map(d => { const k = KS(d); let nn = ct[0][1]; for (const r of ct) if (KS(r[0]) <= k) nn = r[1]; return [d, nn, null] });
  }
  for (const s of segs(table, a, b)) {
    const ownerName = ownerGw ? eraName(ownerGw, s.f) : null;
    const flag = indep ? s.flag : (ownerGw ? eraFlag(ownerGw, s.f) : null);
    const id = nid(s.name, { src: 's', w: s.name });
    const row = { i: id, f: s.f, t: s.t };
    if (ownerName) row.o = nid(ownerName, { src: 's' });
    if (!indep) row.st = STATUS[p.status] ?? p.status;
    if (flag) row.fl = flag;
    push(row, sh); span(id, s.f, s.t);
    capRows.push({ c: p.capname, x: p.caplong, y: p.caplat, s: s.name, f: s.f, t: s.t, dep: !indep });
  }
}
// ---------- 4. Capitals 1816-1885 (G-W system members, peacesciencer) ----------
const gws = JSON.parse(fs.readFileSync(path.join(DL, 'work/gw_states.json'))).gw_states, gwc = JSON.parse(fs.readFileSync(path.join(DL, 'work/gw_capitals.json'))).gw_capitals;
for (const c of gwc) for (const st of gws.filter(s => s.gwcode === c.gwcode)) {
  const a = Math.max(KS(c.stdate), KS(st.startdate)), b = Math.min(KS(c.enddate), KS(st.enddate), prevDay(CUT)); if (a > b) continue;
  const t = ERA[st.statename] || [['0', clean(st.statename), null]];
  for (const s of segs(t.map(r => [r[0], r[1] || clean(st.statename), null]), a, b)) capRows.push({ c: c.capital, x: c.lng, y: c.lat, s: s.name, f: s.f, t: s.t });
}
capRows.sort((u, v) => (u.s + u.c).localeCompare(v.s + v.c) || u.f - v.f);
const caps = [];
for (const r of capRows) { const l = caps.at(-1); if (l && l.s === r.s && l.c === r.c && r.f <= l.t + 40) l.t = Math.max(l.t, r.t); else caps.push({ ...r }) }
fs.writeFileSync(path.join(OUT, 'capitals.json'), JSON.stringify(caps.map(c => [c.c, Math.round(c.x * 1e4) / 1e4, Math.round(c.y * 1e4) / 1e4, c.s, c.f, c.t, c.dep ? 1 : 0])));

// ---------- chunks ----------
const edges = [-123000, -3400];
for (let y = -3200; y < -1000; y += 200) edges.push(y);
for (let y = -1000; y < 0; y += 100) edges.push(y);
for (let y = 0; y < 1500; y += 50) edges.push(y);
for (let y = 1500; y < 1800; y += 25) edges.push(y);
for (let y = 1800; y < 1886; y += 10) edges.push(y);
edges.push(1886); for (let y = 1890; y <= 2020; y += 5) edges.push(y);
edges.push(2025);
for (const f of fs.readdirSync(OUT)) if (/^c\d+\.json$/.test(f)) fs.unlinkSync(path.join(OUT, f));
for (const f of fs.readdirSync(path.join(OUT, 'hi'))) fs.unlinkSync(path.join(OUT, 'hi', f));
const chunks = []; let totLo = 0, totHi = 0;
const rec = (f, g) => { const { lo, hi, ...r } = f; return { ...r, g } };
for (let c = 0; c < edges.length - 1; c++) {
  const a = K(edges[c], 1, 1), b = K(edges[c + 1] - 1, 12, 31), file = 'c' + c + '.json';
  const fs_ = feats.filter(f => f.f <= b && f.t >= a);
  const lo = JSON.stringify(fs_.map(f => rec(f, f.lo))), hi = JSON.stringify(fs_.map(f => rec(f, f.hi)));
  fs.writeFileSync(path.join(OUT, file), lo); fs.writeFileSync(path.join(OUT, 'hi', file), hi);
  totLo += lo.length; totHi += hi.length; chunks.push([edges[c], edges[c + 1] - 1, file, lo.length, hi.length]);
}
const nm = names.map(x => [x.n, x.k, x.m, x.w === x.n ? '' : x.w, x.wd, x.from, x.to, x.src]);
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ q: [LOD.lo.Q, LOD.hi.Q], chunks: chunks.map(c => c.slice(0, 3)), names: nm }));
console.log('records', feats.length, 'names', names.length, 'chunks', chunks.length, 'overview MB', (totLo / 1e6).toFixed(1), 'detail MB', (totHi / 1e6).toFixed(1), 'capitals', caps.length);
console.log('largest detail chunks', chunks.slice().sort((x, y) => y[4] - x[4]).slice(0, 5).map(c => c[0] + ':' + (c[4] / 1e6).toFixed(1) + 'MB').join(' '));
