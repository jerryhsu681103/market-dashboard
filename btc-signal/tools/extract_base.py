import json, sys
import numpy as np
from PIL import Image
from datetime import datetime, timedelta, timezone

G = np.array([46, 189, 133]); R = np.array([246, 70, 93])
GRID = [np.array(c) for c in [(32, 36, 43), (29, 33, 40), (27, 29, 36), (34, 40, 47)]]
X1 = 3352
PY0, PY1 = 255, 1066       # price panel rows
VY0, VY1 = 1080, 1356      # volume panel rows


def masks(path):
    a = np.asarray(Image.open(path).convert('RGB')).astype(int)
    dg = np.sqrt(((a - G) ** 2).sum(-1)); dr = np.sqrt(((a - R) ** 2).sum(-1))
    return a, dg < 70, dr < 70


def runs(on):
    out = []; i = 0; n = len(on)
    while i < n:
        if on[i]:
            j = i
            while j < n and on[j]: j += 1
            out.append((i, j - 1)); i = j
        else:
            i += 1
    return out


def fit_grid(pres):
    rs = [(a + b) / 2 for a, b in runs(pres) if b - a + 1 == 3]
    p = 5.33
    c0 = rs[0]
    for _ in range(3):
        ks = np.round((np.array(rs) - c0) / p)
        A = np.vstack([np.ones_like(ks), ks]).T
        c0, p = np.linalg.lstsq(A, np.array(rs), rcond=None)[0]
    return c0, p


def extract(path, hi, lo, vol_step):
    a, g, r = masks(path)
    cm = g | r
    pres = cm[PY0:PY1, :X1].any(0)
    c0, p = fit_grid(pres)
    # extend grid to cover full range
    kmin = int(np.floor(-c0 / p)); kmax = int(np.ceil((X1 - c0) / p))
    cands = []
    for k in range(kmin, kmax + 1):
        c = c0 + k * p
        xc = int(round(c))
        if xc - 1 < 0 or xc + 1 >= X1: continue
        cols = range(xc - 1, xc + 2)
        sub_g = g[PY0:PY1, xc - 1:xc + 2]; sub_r = r[PY0:PY1, xc - 1:xc + 2]
        ng, nr = sub_g.sum(), sub_r.sum()
        if ng + nr == 0: continue
        green = ng >= nr
        m = sub_g if green else sub_r
        ys = np.where(m.any(1))[0]
        wick_top, wick_bot = ys.min(), ys.max()
        # body = rows where >=2 of 3 columns coloured
        by = np.where(m.sum(1) >= 2)[0]
        if len(by) == 0: by = np.array([int(np.median(ys))])
        body_top, body_bot = by.min(), by.max() + 1  # +1 to give pixel thickness
        # volume
        vg = g[VY0:VY1, xc - 1:xc + 2]; vr = r[VY0:VY1, xc - 1:xc + 2]
        vm = vg | vr
        vys = np.where(vm.sum(1) >= 2)[0]
        vtop = vys.min() + VY0 if len(vys) else None
        cands.append(dict(k=k, x=c, green=bool(green), wt=wick_top + PY0, wb=wick_bot + PY0,
                          bt=body_top + PY0, bb=body_bot + PY0, vtop=vtop))
    # y->price calibration from extremes
    ytop = min(c['wt'] for c in cands); ybot = max(c['wb'] for c in cands) + 1
    b = (hi - lo) / (ytop - ybot)
    price = lambda y: lo + (y - ybot) * b
    # volume calibration: baseline = lowest coloured row; gridline spacing
    base = max(c['vtop'] is not None and 0 or 0 for c in cands)
    vcol = (g | r)[VY0:VY1, :X1]
    rows_any = np.where(vcol.any(1))[0]
    baseline = rows_any.max() + VY0 + 1
    # gridlines in volume panel: rows where many pixels are gridline colours
    gl = []
    for y in range(VY0, baseline - 3):
        row = a[y, :X1]
        n = sum((np.abs(row - gc).sum(-1) <= 3).sum() for gc in GRID[:2])
        if n > X1 * 0.35: gl.append(y)
    # collapse adjacent
    gls = []
    for y in gl:
        if not gls or y - gls[-1][-1] > 2: gls.append([y])
        else: gls[-1].append(y)
    glc = [np.mean(v) for v in gls]
    spacing = np.median(np.diff(glc)) if len(glc) > 1 else None
    vscale = vol_step / spacing
    out = []
    for c in cands:
        hi_ = price(c['wt']); lo_ = price(c['wb'] + 1)
        top = price(c['bt']); bot = price(c['bb'])
        o, cl = (bot, top) if c['green'] else (top, bot)
        vol = (baseline - c['vtop']) * vscale if c['vtop'] else 0
        out.append(dict(k=c['k'], x=c['x'], o=o, h=hi_, l=lo_, c=cl, v=max(vol, 0), up=c['green']))
    return out, dict(c0=c0, p=p, gridlines=glc, spacing=spacing, baseline=baseline, n=len(out))


if __name__ == '__main__':
    U = '/mnt/user-data/uploads/'
    res = {}
    for name, f, hi, lo, vs in [('img1', '65fa8605', 87385.1, 55126.7, 20000),
                                ('img2', '309c6e23', 87385.1, 57758.6, 20000),
                                ('img3', 'ee4e71fa', 126208.5, 55126.7, 100000)]:
        out, info = extract(U + f + '-image.png', hi, lo, vs)
        res[name] = out
        print(name, info['n'], 'p=%.4f' % info['p'], 'spacing', info['spacing'], 'base', info['baseline'], [round(x) for x in info['gridlines']])
        print('  last:', {k: round(v, 1) if isinstance(v, float) else v for k, v in out[-1].items()})
        print('  first:', {k: round(v, 1) if isinstance(v, float) else v for k, v in out[0].items()})
    json.dump(res, open('raw.json', 'w'))
