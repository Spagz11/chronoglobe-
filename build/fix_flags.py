"""Remove flags from border records dated before that flag design was adopted.

The flag files (data/flags.png) are today's designs. A record may only carry a flag code from the day the
design shown in the file came into use. Records that straddle that day are split in two.
Run from the repository root:  python3 build/fix_flags.py
Safe to run more than once. The same limits are written into build/eras.js for future rebuilds.
"""
import datetime, glob, json

# flag code -> first day that design was in use
FLAG_FROM = {
    'es': (1981, 12, 5),   # Spain, current coat of arms
    'rs': (2006, 6, 5),    # Serbia, current state flag (arms 2004/2010); first date used in the data
    'mx': (1968, 9, 16),   # Mexico, current eagle
    'be': (1831, 1, 23),   # Belgium
    'cl': (1817, 10, 18),  # Chile
    'py': (1842, 11, 25),  # Paraguay
    'uy': (1830, 7, 11),   # Uruguay
    'pe': (1825, 2, 25),   # Peru (civil flag)
}

K = lambda y, m, d: y * 512 + m * 32 + d
def unkey(k):
    y = k // 512; r = k - y * 512
    return y, r >> 5, r & 31
def prev_day(k):
    y, m, d = unkey(k)
    p = datetime.date(y, m, d) - datetime.timedelta(days=1)
    return K(p.year, p.month, p.day)

changed = 0
for path in sorted(glob.glob('data/c[0-9]*.json') + glob.glob('data/hi/c[0-9]*.json')):
    rows = json.load(open(path))
    out = []
    for r in rows:
        start = FLAG_FROM.get(r.get('fl'))
        if not start:
            out.append(r); continue
        s = K(*start)
        if r['t'] < s:                      # entirely before the design existed: drop the flag
            r = dict(r); del r['fl']; out.append(r); changed += 1
        elif r['f'] < s:                    # straddles the adoption day: split
            a = dict(r); del a['fl']; a['t'] = prev_day(s)
            b = dict(r); b['f'] = s
            out += [a, b]; changed += 1
        else:
            out.append(r)
    if out != rows:
        with open(path, 'w') as fh:
            json.dump(out, fh, separators=(',', ':'))
print('records changed:', changed)
