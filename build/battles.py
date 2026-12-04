"""Download battles, sieges and naval battles from Wikidata into data/battles.json.

Each row: [name, qid, kind(b|s|n), fromKey, toKey, lon, lat, warQid, enwikiTitle, yearOnly(0/1)]
  - Only items with coordinates (P625) and a date at least as precise as a year (P585, or P580/P582).
  - warQid: the war it was part of (P361), when Wikidata says so ('' otherwise).
Run from the repository root:  python3 build/battles.py   (answers cached in build/.wikidata-cache/)
Data: Wikidata (CC0).
"""
import datetime, hashlib, json, os, sys, time, urllib.error, urllib.parse, urllib.request

UA = 'chronoglobe-build/0.2 (https://github.com/Spagz11/chronoglobe-)'
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.wikidata-cache')
os.makedirs(CACHE, exist_ok=True)
K = lambda y, m, d: y * 512 + m * 32 + d
DIM = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
KINDS = {'Q178561': 'b', 'Q188055': 's', 'Q1261499': 'n'}  # battle, siege, naval battle

def get(url, accept=None):
    cf = os.path.join(CACHE, 'api-' + hashlib.sha1(url.encode()).hexdigest())
    if os.path.exists(cf): return json.load(open(cf))
    for i in range(12):
        try:
            h = {'User-Agent': UA}
            if accept: h['Accept'] = accept
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=120) as r: data = r.read()
            open(cf, 'wb').write(data); time.sleep(1.2); return json.loads(data)
        except urllib.error.HTTPError as e:
            ra = e.headers.get('Retry-After'); w = int(ra) if ra and ra.isdigit() else 30 * (i + 1)
            print('  retry', e.code, f'wait {min(w, 300)}s', file=sys.stderr); time.sleep(min(w, 300))
        except Exception as e:
            print('  retry', e, file=sys.stderr); time.sleep(30)
    raise SystemExit('download failed: ' + url[:120])

def tkey(dv, is_end):
    t, p = dv['time'], int(dv['precision'])
    if p < 9: return None
    neg = t.startswith('-'); y, m, d = (int(x) for x in t[1:].split('T')[0].split('-'))
    y = -y if neg else y
    if y == 0: return None
    m = m if p >= 10 and m else (12 if is_end else 1)
    d = d if p >= 11 and d else ((DIM[m - 1] if p >= 10 else 31) if is_end else 1)
    return K(y, m, d), p

def first(ent, prop):
    for c in ent.get('claims', {}).get(prop, []):
        if c.get('rank') != 'deprecated' and c['mainsnak'].get('datavalue'): return c['mainsnak']['datavalue']['value']
    return None

print('1/2 battle list with positions…', file=sys.stderr)
pos, kind = {}, {}
for cls, k in KINDS.items():
    q = f'SELECT ?b ?c WHERE {{ ?b wdt:P31 wd:{cls} ; wdt:P625 ?c . }}'
    res = get('https://query.wikidata.org/sparql?' + urllib.parse.urlencode({'query': q, 'format': 'json'}), 'application/sparql-results+json')
    for b in res['results']['bindings']:
        qid = b['b']['value'].rsplit('/', 1)[-1]; c = b['c']['value']
        if 'Point(' not in c or qid in pos: continue
        lon, lat = (round(float(v), 4) for v in c[c.index('(') + 1:-1].split()[:2])
        pos[qid] = (lon, lat); kind[qid] = k
    print(f'  {cls}: total {len(pos)}', file=sys.stderr)

print('2/2 names, dates, wars, articles…', file=sys.stderr)
ids = sorted(pos); out = []; skipped = 0
for i in range(0, len(ids), 50):
    url = 'https://www.wikidata.org/w/api.php?' + urllib.parse.urlencode({'action': 'wbgetentities', 'ids': '|'.join(ids[i:i + 50]), 'props': 'labels|claims|sitelinks', 'languages': 'en', 'sitefilter': 'enwiki', 'format': 'json'})
    for q, e in get(url).get('entities', {}).items():
        name = e.get('labels', {}).get('en', {}).get('value')
        pt, st, en = first(e, 'P585'), first(e, 'P580'), first(e, 'P582')
        s = tkey(pt, False) if pt else (tkey(st, False) if st else None)
        t = tkey(pt, True) if pt else (tkey(en, True) if en else None)
        if not name or not s: skipped += 1; continue
        if not t or t[0] < s[0]: t = tkey(pt or st, True)
        war = first(e, 'P361'); war = war.get('id', '') if isinstance(war, dict) else ''
        art = e.get('sitelinks', {}).get('enwiki', {}).get('title', '')
        out.append([name, q, kind[q], s[0], t[0], pos[q][0], pos[q][1], war, art, int(min(s[1], t[1]) < 11 and s[1] == 9)])
    if (i // 50) % 20 == 0: print(f'  {min(i + 50, len(ids))}/{len(ids)}', file=sys.stderr)

out.sort(key=lambda r: r[3])
json.dump({'generated': datetime.date.today().isoformat(), 'source': 'Wikidata (CC0): battles, sieges, naval battles', 'battles': out},
          open('data/battles.json', 'w'), separators=(',', ':'), ensure_ascii=False)
print(f'saved {len(out)} battles; left out (no name or no usable date): {skipped}', file=sys.stderr)
