"""Download every war in Wikidata into data/wars.json.

A war is any item that is an instance of "war" (Q198) or one of its subclasses (civil war, war of succession,
colonial war, ...). Run from the repository root (needs access to query.wikidata.org):
    python3 build/wars.py
Answers are cached in build/.wikidata-cache/ (delete that folder to fetch fresh data).
Data: Wikidata (CC0). Re-run any time to refresh.

Output: {"generated": "YYYY-MM-DD", "wars": [[name, qid, kind, from, to, endKnown, places, placeKind,
          article, participants], ...]}   places = [[lon, lat, placeName], ...] (up to 8; one marker each)
  - from/to are the app's date keys (year*512 + month*32 + day).
  - endKnown: 1 if Wikidata has an end date; 0 if not (then the war is shown only during its start year).
  - placeKind: 'c' = the war's own coordinates, 'l' = coordinates of its recorded location (P276), '' = no place.
  - Dates less precise than a year (decade, century...) are not used; such wars are left out and counted.
"""
import datetime, json, sys, time, urllib.error, urllib.parse, urllib.request

UA = 'chronoglobe-build/0.1 (https://github.com/Spagz11/chronoglobe-)'
WARS = '?w wdt:P31 ?cls . ?cls wdt:P279* wd:Q198 .'

import hashlib, os
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.wikidata-cache')  # answers saved here so a rerun resumes
_last = [0.0]
def sparql(q, tries=15, optional=False):
    """Polite: at most one query a minute (Wikidata may rate-limit), honouring Retry-After."""
    url = 'https://query.wikidata.org/sparql?' + urllib.parse.urlencode({'query': q, 'format': 'json'})
    cf = os.path.join(CACHE, hashlib.sha1(q.encode()).hexdigest() + '.json')
    if os.path.exists(cf):
        print('  (from cache)', file=sys.stderr); return json.load(open(cf))
    for i in range(tries):
        wait = 90 - (time.time() - _last[0])
        if wait > 0: time.sleep(wait)
        _last[0] = time.time()
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/sparql-results+json'})
            with urllib.request.urlopen(req, timeout=120) as r:
                res = json.load(r)['results']['bindings']
            os.makedirs(CACHE, exist_ok=True); json.dump(res, open(cf, 'w'))
            return res
        except urllib.error.HTTPError as e:
            ra = e.headers.get('Retry-After')
            print('  retry', i + 1, e.code, e.reason, file=sys.stderr)
            if ra and ra.isdigit(): time.sleep(min(int(ra), 120))
        except Exception as e:
            print('  retry', i + 1, e, file=sys.stderr)
    if optional:
        print('  gave up on this optional step', file=sys.stderr); return None
    raise SystemExit('Wikidata query failed')

val = lambda b, k: b[k]['value'] if k in b else None
qid = lambda u: u.rsplit('/', 1)[-1]
K = lambda y, m, d: y * 512 + m * 32 + d
DIM = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

def key(v, prec, is_end):
    """Wikidata time -> app key. SPARQL years are astronomical (0 = 1 BCE); the app has no year 0."""
    if v is None or prec is None or int(prec) < 9: return None
    neg = v.startswith('-'); y, m, d = v.lstrip('-').split('T')[0].split('-')
    y = -int(y) if neg else int(y)
    if y <= 0: y -= 1
    p = int(prec); m = int(m) if p >= 10 else (12 if is_end else 1)
    d = int(d) if p >= 11 else ((DIM[m - 1] if is_end else 1) if p >= 10 else (31 if is_end else 1))
    return K(y, m, d)

print('1/4 wars, names, kinds, articles…', file=sys.stderr)
base = {}
for b in sparql(f'''SELECT ?w ?wLabel ?clsLabel ?art WHERE {{ {WARS}
  OPTIONAL {{ ?art schema:about ?w ; schema:isPartOf <https://en.wikipedia.org/> . }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en,mul". }} }}'''):
    w = qid(val(b, 'w')); name = val(b, 'wLabel')
    if not name or name == w: continue  # no readable name
    e = base.setdefault(w, {'name': name, 'kinds': set(), 'art': None})
    e['kinds'].add(val(b, 'clsLabel') or 'war')
    if val(b, 'art'): e['art'] = urllib.parse.unquote(val(b, 'art').rsplit('/', 1)[-1])

print('2/4 dates (Wikidata API, 50 wars per request)…', file=sys.stderr)
# The query service times out on this step, so dates come from the regular Wikidata API (entity records).
# Note: in entity JSON, "-0044" already means 44 BCE (no year 0), unlike the query service.
def api_claims(ids):
    url = 'https://www.wikidata.org/w/api.php?' + urllib.parse.urlencode({'action': 'wbgetentities', 'ids': '|'.join(ids), 'props': 'claims', 'format': 'json'})
    cf = os.path.join(CACHE, 'api-' + hashlib.sha1(url.encode()).hexdigest() + '.json')
    if os.path.exists(cf): return json.load(open(cf))
    for i in range(12):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=60) as r: res = json.load(r)['entities']
            os.makedirs(CACHE, exist_ok=True); json.dump(res, open(cf, 'w')); time.sleep(3); return res
        except urllib.error.HTTPError as e:
            ra = e.headers.get('Retry-After'); wait = int(ra) if ra and ra.isdigit() else 30 * (i + 1)
            print('  retry', i + 1, e.code, f'waiting {min(wait, 300)} s', file=sys.stderr); time.sleep(min(wait, 300))
        except Exception as e:
            print('  retry', i + 1, e, file=sys.stderr); time.sleep(30)
    raise SystemExit('Wikidata API failed')
def json_time(dv):
    """Entity-JSON time -> same text form the query service uses (astronomical year), so key() can read it."""
    t = dv['time']; neg = t.startswith('-'); y = int(t[1:].split('-')[0])
    y = -y + 1 if neg else y  # 44 BCE (-0044) -> astronomical -43
    return ('-' if y < 0 else '') + f'{abs(y):04d}' + t[t.index('-', 1):].replace('-00', '-01'), str(dv['precision'])
dates = {}
ids = sorted(base)
PROPS = {'P580': 's', 'P582': 'e', 'P585': 'pt', 'P571': 'inc', 'P576': 'dis'}
for i in range(0, len(ids), 50):
    for w, ent in api_claims(ids[i:i + 50]).items():
        for prop, tag in PROPS.items():
            for c in ent.get('claims', {}).get(prop, []):
                if c.get('rank') == 'deprecated': continue
                dv = c['mainsnak'].get('datavalue')
                if dv and dv.get('type') == 'time': dates.setdefault(w, {}).setdefault(tag, []).append(json_time(dv['value']))
    if (i // 50) % 10 == 0: print(f'  {min(i + 50, len(ids))}/{len(ids)}', file=sys.stderr)

print('3/4 places…', file=sys.stderr)
coord, loc = {}, {}
pt = lambda s: tuple(round(float(x), 4) for x in s[s.index('(') + 1:-1].split()[:2])
for b in sparql(f'SELECT ?w ?c WHERE {{ {WARS} ?w wdt:P625 ?c . }}'):
    if 'Point(' in val(b, 'c'): coord.setdefault(qid(val(b, 'w')), pt(val(b, 'c')))
for b in sparql(f'''SELECT ?w ?l ?lLabel ?c WHERE {{ {WARS} ?w wdt:P276 ?l . ?l wdt:P625 ?c .
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en,mul". }} }}'''):
    if 'Point(' in val(b, 'c'):
        lst = loc.setdefault(qid(val(b, 'w')), [])
        if all(x[2] != val(b, 'lLabel') for x in lst): lst.append([*pt(val(b, 'c')), val(b, 'lLabel') or ''])

print('4/4 participants…', file=sys.stderr)
parts = {}
for b in sparql(f'''SELECT ?w ?pLabel WHERE {{ {WARS} ?w wdt:P710 ?p .
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en,mul". }} }}''', tries=4, optional=True) or []:
    n = val(b, 'pLabel')
    if n and not (n.startswith('Q') and n[1:].isdigit()):
        lst = parts.setdefault(qid(val(b, 'w')), [])
        if n not in lst: lst.append(n)

def pick(lst, is_end):
    """Most precise usable value; for several equally precise ones take the earliest start / latest end."""
    ok = [(int(pr), key(t, pr, is_end)) for t, pr in lst or [] if key(t, pr, is_end) is not None]
    if not ok: return None
    best = max(p for p, _ in ok); ks = [k for p, k in ok if p == best]
    return max(ks) if is_end else min(ks)

out, skipped = [], {'no usable date': 0}
for w, e in base.items():
    d = dates.get(w, {})
    s = pick(d.get('s'), False) or pick(d.get('pt'), False) or pick(d.get('inc'), False)
    t = pick(d.get('e'), True) or pick(d.get('pt'), True) or pick(d.get('dis'), True)
    if s is None:
        skipped['no usable date'] += 1; continue
    end_known = 1
    if t is None or t < s:  # no end recorded: show only during the start year
        y = s // 512; t = K(y, 12, 31); end_known = 0
    kinds = sorted(e['kinds'] - {'war'}) or ['war']
    if w in coord: places, pk = [[*coord[w], '']], 'c'
    elif w in loc: places, pk = sorted(loc[w], key=lambda x: x[2])[:8], 'l'
    else: places, pk = [], ''
    out.append([e['name'], w, kinds[0], s, t, end_known, places, pk, e['art'] or '', parts.get(w, [])[:12]])

out.sort(key=lambda r: r[3])
json.dump({'generated': datetime.date.today().isoformat(), 'source': 'Wikidata (CC0), instances of war (Q198) and subclasses',
           'wars': out}, open('data/wars.json', 'w'), separators=(',', ':'), ensure_ascii=False)
placed = sum(1 for r in out if r[7])
print(f'wars saved: {len(out)} (on the map: {placed}, no place: {len(out) - placed}, end unknown: {sum(1 for r in out if not r[5])}); left out: {skipped}', file=sys.stderr)
