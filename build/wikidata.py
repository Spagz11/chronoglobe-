"""Save Wikidata capitals, flags and founding/end dates for every polity that has a Wikidata ID.

Writes:
  data/wikidata.json  {"generated": date, "q": {QID: {"cap": [...], "flag": [...], "inc": key|null, "dis": key|null}}}
     cap  = [name, capitalQID, lon, lat, startKey|null, endKey|null, dated(0/1), vague(0/1)]
     flag = [commonsFile, startKey|null, endKey|null, dated(0/1), vague(0/1)]
  data/flags-wd.png + data/flags-wd.json  sprite of the DATED flags (file -> [x, y, w, h])
Dates are the app's keys (year*512 + month*32 + day). Wikidata entity JSON uses historical years (-0044 = 44 BCE,
no year 0), which is the app's numbering too. Dates less precise than a year are marked vague and not used.
Run from the repository root:  python3 build/wikidata.py      (answers are cached in build/.wikidata-cache/)
Data: Wikidata (CC0). Flag images: Wikimedia Commons (mostly public domain; see each file's page).
"""
import datetime, hashlib, io, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from PIL import Image

UA = 'chronoglobe-build/0.2 (https://github.com/Spagz11/chronoglobe-)'
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.wikidata-cache')
os.makedirs(CACHE, exist_ok=True)
K = lambda y, m, d: y * 512 + m * 32 + d
DIM = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

def get(url, binary=False):
    cf = os.path.join(CACHE, ('img-' if binary else 'api-') + hashlib.sha1(url.encode()).hexdigest())
    if os.path.exists(cf): return open(cf, 'rb').read() if binary else json.load(open(cf))
    for i in range(6 if binary else 10):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=60) as r: data = r.read()
            open(cf, 'wb').write(data); time.sleep(1.2)
            return data if binary else json.loads(data)
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            ra = e.headers.get('Retry-After'); w = int(ra) if ra and ra.isdigit() else 20 * (i + 1)
            print('  retry', e.code, f'wait {min(w, 300)}s', file=sys.stderr); time.sleep(min(w, 300))
        except Exception as e:
            print('  retry', e, file=sys.stderr); time.sleep(20)
    if binary: return None   # a missing flag picture just means that flag is not shown
    raise SystemExit('download failed: ' + url)

def entities(ids, props):
    out = {}
    for i in range(0, len(ids), 50):
        url = 'https://www.wikidata.org/w/api.php?' + urllib.parse.urlencode({'action': 'wbgetentities', 'ids': '|'.join(ids[i:i + 50]), 'props': props, 'languages': 'en', 'format': 'json'})
        out.update(get(url).get('entities', {}))
        if (i // 50) % 5 == 0: print(f'  {min(i + 50, len(ids))}/{len(ids)}', file=sys.stderr)
    return out

def tkey(dv, is_end):
    """Entity-JSON time value -> app key, or None if less precise than a year."""
    if not dv: return None
    t, p = dv['time'], int(dv['precision'])
    if p < 9: return None
    neg = t.startswith('-'); y, m, d = (int(x) for x in t[1:].split('T')[0].split('-'))
    y = -y if neg else y
    if y == 0: return None
    m = m if p >= 10 and m else (12 if is_end else 1)
    d = d if p >= 11 and d else ((DIM[m - 1] if p >= 10 else 31) if is_end else 1)
    return K(y, m, d)

def qual(claim, prop, is_end):
    """(key, vague): vague when the qualifier exists but is coarser than a year."""
    q = claim.get('qualifiers', {}).get(prop)
    if not q: return None, False
    dv = q[0].get('datavalue', {}).get('value')
    k = tkey(dv, is_end) if dv else None
    return k, k is None

def claims(ent, prop):
    cs = [c for c in ent.get('claims', {}).get(prop, []) if c.get('rank') != 'deprecated' and c['mainsnak'].get('datavalue')]
    pref = [c for c in cs if c.get('rank') == 'preferred']
    return cs if not pref or prop != 'P41' else cs  # keep all ranks except deprecated; dates decide which applies

names = json.load(open('data/index.json'))['names']
qids = sorted({n[4] for n in names if n[4]})
print(f'1/3 {len(qids)} polities…', file=sys.stderr)
ents = entities(qids, 'claims')

out, cap_ids, flag_files = {}, set(), set()
for q in qids:
    e = ents.get(q, {}); rec = {'cap': [], 'flag': [], 'inc': None, 'dis': None}
    for c in claims(e, 'P36'):
        s, sv = qual(c, 'P580', False); t, tv = qual(c, 'P582', True)
        cq = c['mainsnak']['datavalue']['value'].get('id'); cap_ids.add(cq)
        rec['cap'].append([None, cq, None, None, s, t, int('qualifiers' in c and ('P580' in c['qualifiers'] or 'P582' in c['qualifiers'])), int(sv or tv)])
    for c in claims(e, 'P41'):
        s, sv = qual(c, 'P580', False); t, tv = qual(c, 'P582', True)
        f = c['mainsnak']['datavalue']['value'].replace(' ', '_')
        if re.search(r'fictitious|fictional|hypothetical|proposed|imaginary|fantasy', f, re.I): continue  # not a flag actually in use
        dated = int('qualifiers' in c and ('P580' in c['qualifiers'] or 'P582' in c['qualifiers']))
        rec['flag'].append([f, s, t, dated, int(sv or tv)])
        if dated and not (sv or tv): flag_files.add(f)
    for prop, key, end in (('P571', 'inc', False), ('P576', 'dis', True)):
        cs = claims(e, prop)
        if cs: rec[key] = tkey(cs[0]['mainsnak']['datavalue']['value'], end)
    out[q] = rec

print(f'2/3 {len(cap_ids)} capitals (names, coordinates)…', file=sys.stderr)
caps = entities(sorted(cap_ids), 'labels|claims')
for rec in out.values():
    keep = []
    for c in rec['cap']:
        ce = caps.get(c[1], {}); lab = ce.get('labels', {}).get('en', {}).get('value')
        co = [x for x in ce.get('claims', {}).get('P625', []) if x['mainsnak'].get('datavalue')]
        if lab and co:
            v = co[0]['mainsnak']['datavalue']['value']; c[0], c[2], c[3] = lab, round(v['longitude'], 4), round(v['latitude'], 4); keep.append(c)
    rec['cap'] = keep

print(f'3/3 {len(flag_files)} dated flag images…', file=sys.stderr)
H, MAXW, sprite, x, y, row_h, ims = 40, 80, {}, 0, 0, 0, []
for f in sorted(flag_files):
    # Commons file page redirects to a 120px thumbnail (thumb.wikimedia.org)
    url = 'https://commons.wikimedia.org/wiki/Special:FilePath/' + urllib.parse.quote(f) + '?width=120'
    data = get(url, binary=True)
    if not data: print('  missing', f, file=sys.stderr); continue
    try: im = Image.open(io.BytesIO(data)).convert('RGBA')
    except Exception: print('  unreadable', f, file=sys.stderr); continue
    w = max(1, min(MAXW, round(im.width * H / im.height))); ims.append((f, im.resize((w, H), Image.LANCZOS)))
W = 1024; placed = []
for f, im in ims:
    if x + im.width > W: x, y = 0, y + H + 2
    placed.append((f, im, x, y)); sprite[f] = [x, y, im.width, H]; x += im.width + 2
sheet = Image.new('RGBA', (W, y + H), (0, 0, 0, 0))
for f, im, px, py in placed: sheet.paste(im, (px, py))
sheet.save('data/flags-wd.png', optimize=True)
json.dump(sprite, open('data/flags-wd.json', 'w'), separators=(',', ':'), ensure_ascii=False)
# flags without an image are dropped from the data so the page never shows a missing flag
for rec in out.values(): rec['flag'] = [fl for fl in rec['flag'] if not fl[3] or fl[4] or fl[0] in sprite]
json.dump({'generated': datetime.date.today().isoformat(), 'source': 'Wikidata (CC0); flag images Wikimedia Commons', 'q': out},
          open('data/wikidata.json', 'w'), separators=(',', ':'), ensure_ascii=False)
n_cap = sum(1 for r in out.values() if r['cap']); n_fl = sum(1 for r in out.values() if any(f[3] and not f[4] for f in r['flag']))
print(f'saved: {len(out)} polities, {n_cap} with capitals, {n_fl} with dated flags, sprite {len(sprite)} images', file=sys.stderr)
