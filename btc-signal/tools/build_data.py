import json, importlib
import numpy as np
from PIL import Image
from datetime import datetime, timedelta, timezone

ex = importlib.import_module('extract_candles')
U = '/mnt/user-data/uploads/'
TZ = timezone(timedelta(hours=8))
H4 = timedelta(hours=4); D1 = timedelta(days=1)


def labels(f):
    a = np.asarray(Image.open(U + f + '-image.png').convert('RGB')).astype(int)
    on = (a[1362:1382, :3352].sum(-1) > 250).any(0)
    cs = []; i = 0
    while i < len(on):
        if on[i]:
            j = i
            while j < len(on) and (on[j] or (j + 6 < len(on) and on[j:j + 6].any())): j += 1
            cs.append((i + j - 1) / 2); i = j
        else: i += 1
    return cs[1:]  # first is the edge marker


def run(f, hi, lo, ps, vs, yr, vr):
    out, info = ex.extract(U + f + '-image.png', hi, lo, ps, vs, yr, vr)
    xs = np.array([c['x'] for c in out])
    d = np.diff(xs)
    assert d.min() > 3.5 and d.max() < 7.5, (d.min(), d.max())
    return out, xs


# --- image 1: 4H, last candle 2026-11-23 16:00 (UTC+8)
o1, x1 = run('65fa8605', 87385.1, 55126.7, 2000, 20000, 277.0, 90000)
t_last = datetime(2026, 11, 23, 16, 0, tzinfo=TZ)
t1 = [t_last - H4 * (len(o1) - 1 - i) for i in range(len(o1))]
print('img1 first', t1[0], 'n', len(o1))
for lx in labels('65fa8605')[:3] + labels('65fa8605')[-2:]:
    i = int(np.argmin(abs(x1 - lx))); print('   label x', lx, '->', t1[i])

# --- image 2: 4H, align to img1 by best close match
o2, x2 = run('309c6e23', 87385.1, 57758.6, 2000, 20000, 261.0, 90000)
c1 = np.array([c['c'] for c in o1]); c2 = np.array([c['c'] for c in o2])
best = None
for shift in range(0, len(o2)):
    # o2[j] corresponds to o1[j - shift]
    j = np.arange(shift, len(o2)); i = j - shift
    if len(j) < 100: break
    err = np.mean(abs(c2[j] - c1[i]))
    if best is None or err < best[0]: best = (err, shift, len(j))
print('img2 alignment: mean|dClose| = %.1f, shift %d, overlap %d' % best)
shift = best[1]
t2 = [t1[0] + H4 * (j - shift) for j in range(len(o2))]
print('img2 range', t2[0], '->', t2[-1])
for lx in labels('309c6e23')[:2]:
    i = int(np.argmin(abs(x2 - lx))); print('   label x', lx, '->', t2[i])
hv = np.array([c['v'] for c in o1[:best[2]]]); hv2 = np.array([o2[j]['v'] if o2[j]['v'] is not None else np.nan for j in range(shift, len(o2))])
print('   overlap vol mean|d| %.0f' % np.nanmean(abs(hv - hv2)))

merged = {}
for t, c in zip(t2, o2): merged[t] = c
for t, c in zip(t1, o1): merged[t] = c
h4 = [dict(t=int(t.timestamp()), **{k: round(float(c[k]), 1) for k in 'ohlc'}, v=round(float(c['v'] or 0), 0))
      for t, c in sorted(merged.items())]

# --- image 3: daily, last candle 2026-11-23
o3, x3 = run('ee4e71fa', 126208.5, 55126.7, 5000, 100000, 298.5, 120000)
d_last = datetime(2026, 11, 23, 8, 0, tzinfo=TZ)
t3 = [d_last - D1 * (len(o3) - 1 - i) for i in range(len(o3))]
print('img3 first', t3[0], 'n', len(o3))
for lx in labels('ee4e71fa'):
    i = int(np.argmin(abs(x3 - lx))); print('   label', round(lx), '->', t3[i].date())
d1 = [dict(t=int(t.timestamp()), **{k: round(float(c[k]), 1) for k in 'ohlc'}, v=round(float(c['v'] or 0), 0))
      for t, c in zip(t3, o3)]

# continuity cleanup: open = previous close when gap is within 1.5 px (rendering noise)
for series, px in ((h4, 53.2), (d1, 87.2)):
    for i in range(1, len(series)):
        p, c = series[i - 1], series[i]
        if abs(c['o'] - p['c']) <= 1.5 * px:
            c['o'] = p['c']
            c['h'] = max(c['h'], c['o'], c['c']); c['l'] = min(c['l'], c['o'], c['c'])

def ma(s, n):
    cl = [x['c'] for x in s]; return sum(cl[-n:]) / n
for name, s in (('4H', h4), ('1D', d1)):
    vols = [x['v'] for x in s]
    print(name, len(s), 'MA7 %.0f MA25 %.0f MA99 %.0f' % (ma(s, 7), ma(s, 25), ma(s, 99)),
          'VolMA5 %.0f VolMA10 %.0f' % (np.mean(vols[-5:]), np.mean(vols[-10:])), 'last', s[-1])
json.dump(dict(h4=h4, d1=d1), open('data.json', 'w'), separators=(',', ':'))
