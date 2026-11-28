"""Minimal reader for R .rda files containing data frames. usage: python3 rda.py file.rda out.json"""
import sys, gzip, bz2, lzma, struct, json, math

def open_any(p):
    raw = open(p, 'rb').read()
    for f in (gzip.decompress, bz2.decompress, lzma.decompress):
        try: return f(raw)
        except Exception: pass
    return raw

class R:
    def __init__(s, b):
        s.b = b; s.i = 0; s.refs = []
    def int(s):
        v = struct.unpack('>i', s.b[s.i:s.i+4])[0]; s.i += 4; return v
    def len(s):
        n = s.int()
        if n == -1: a = s.int(); c = s.int(); n = (a << 32) + c
        return n
    def item(s):
        fl = s.int(); t = fl & 0xFF; has_attr = fl & (1 << 9); has_tag = fl & (1 << 10)
        if t == 254: return None
        if t in (253, 242, 241, 251, 247, 252): return None
        if t == 255:
            idx = fl >> 8
            if idx == 0: idx = s.int()
            return s.refs[idx - 1]
        if t == 1:
            v = s.item(); s.refs.append(('sym', v)); return ('sym', v)
        if t in (2, 6, 17):  # pairlist / lang / dots
            out = []
            while True:
                attr = s.item() if has_attr else None
                tag = s.item() if has_tag else None
                car = s.item()
                out.append((tag[1] if isinstance(tag, tuple) else tag, car))
                fl = s.int(); t2 = fl & 0xFF; has_attr = fl & (1 << 9); has_tag = fl & (1 << 10)
                if t2 == 254: break
                if t2 not in (2, 6, 17): raise ValueError('pairlist tail %d' % t2)
            return ('pairlist', out)
        if t == 9:
            n = s.int()
            if n == -1: return None
            v = s.b[s.i:s.i+n].decode('utf-8', 'replace'); s.i += n; return v
        if t in (10, 13):
            n = s.len(); v = list(struct.unpack('>%di' % n, s.b[s.i:s.i+4*n])); s.i += 4*n
            v = [None if x == -2147483648 else x for x in v]
            return s.wrap(v, has_attr)
        if t == 14:
            n = s.len(); v = list(struct.unpack('>%dd' % n, s.b[s.i:s.i+8*n])); s.i += 8*n
            v = [None if (isinstance(x, float) and math.isnan(x)) else x for x in v]
            return s.wrap(v, has_attr)
        if t == 16:
            n = s.len(); v = [s.item() for _ in range(n)]; return s.wrap(v, has_attr)
        if t == 19 or t == 20:
            n = s.len(); v = [s.item() for _ in range(n)]; return s.wrap(v, has_attr)
        if t == 238:  # ALTREP
            info = s.item(); state = s.item(); attr = s.item()
            cls = info[1][0][1][1] if info and info[0] == 'pairlist' else None
            if cls == 'compact_intseq' or cls == 'compact_realseq':
                st = state['v'] if isinstance(state, dict) else state
                n, start, inc = int(st[0]), st[1], st[2]
                v = [start + k * inc for k in range(n)]
            elif isinstance(state, dict) and isinstance(state['v'], list):
                v = state['v'][0]; v = v['v'] if isinstance(v, dict) else v
            else:
                v = state
            return {'v': v, 'a': s.attrs(attr)}
        if t == 22:  # external pointer
            s.refs.append('extptr'); s.item(); s.item()
            if has_attr: s.item()
            return None
        if t == 23:  # weak reference
            s.refs.append('weakref')
            if has_attr: s.item()
            return None
        if t == 4:  # environment
            s.int(); s.refs.append('env'); s.item(); s.item(); s.item(); s.item(); return None
        raise ValueError('type %d at %d' % (t, s.i))
    def attrs(s, pl):
        if not pl or pl[0] != 'pairlist': return {}
        return {k: v for k, v in pl[1]}
    def wrap(s, v, has_attr):
        return {'v': v, 'a': s.attrs(s.item()) if has_attr else {}}

def val(x):
    return x['v'] if isinstance(x, dict) else x

def frame(obj):
    cols = val(obj['a']['names']); data = val(obj)
    out = {}
    for c, col in zip(cols, data):
        v = val(col); a = col['a'] if isinstance(col, dict) else {}
        cls = val(a.get('class')) or []
        if 'factor' in cls:
            lv = val(a['levels']); v = [None if k is None else lv[k-1] for k in v]
        elif 'Date' in cls:
            import datetime
            v = [None if k is None else (datetime.date(1970, 1, 1) + datetime.timedelta(days=int(k))).isoformat() for k in v]
        out[c] = v
    n = max(len(v) for v in out.values())
    return [{c: out[c][i] for c in out} for i in range(n)]

b = open_any(sys.argv[1])
assert b[:5] in (b'RDX2\n', b'RDX3\n'), b[:5]
r = R(b); r.i = 7  # 'RDXn\nX\n'
ver = r.int(); r.int(); r.int()
if ver == 3: n = r.int(); r.i += n
top = r.item()
res = {k: frame(v) for k, v in top[1]}
json.dump(res, open(sys.argv[2], 'w'))
for k, v in res.items(): print(k, len(v), v[0])
