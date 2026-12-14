import json
import numpy as np
from PIL import Image
from datetime import datetime, timedelta, timezone
from extract_base import G, R, masks, runs, GRID, X1, PY0, PY1, VY0, VY1

P = 5.33


def gridlines(a, y0, y1, x0=0, x1=X1):
    rows = []
    for y in range(y0, y1):
        row = a[y, x0:x1]
        n = sum((np.abs(row - gc).sum(-1) <= 3).sum() for gc in GRID[:2])
        if n > (x1 - x0) * 0.35: rows.append(y)
    grp = []
    for y in rows:
        if not grp or y - grp[-1][-1] > 2: grp.append([y])
        else: grp[-1].append(y)
    return [float(np.mean(v)) for v in grp]


def extract(path, hi, lo, pstep, vstep, yref, vref, py0=PY0):
    a, g, r = masks(path)
    g[:258, :900] = False; r[:258, :900] = False   # header text
    g[:py0] = False; r[:py0] = False
    PY0_ = 222
    ai = a
    R_, G_, B_ = ai[..., 0], ai[..., 1], ai[..., 2]
    lg = (G_ - R_ > 35) & (G_ - B_ > 15)
    lr = (R_ - G_ > 60) & (R_ - B_ > 40) & (B_ < 120)
    lg[:258, :900] = False; lr[:258, :900] = False
    pres = (g | r)[PY0_:PY1, :X1].any(0)
    segs = []
    for s, e in runs(pres):
        L = e - s + 1
        n = max(1, int(round((L + 2.33) / P)))
        w = L / n
        for i in range(n):
            ss = int(round(s + i * w)); ee = int(round(s + (i + 1) * w)) - 1
            if i < n - 1: ee = max(ss, ee - 1)  # drop gap pixel(s)
            segs.append((ss, ee))
    cm_ = (g | r)[PY0_:PY1]
    cnt = lambda sg: int(cm_[:, sg[0]:sg[1] + 1].sum())
    flt = []
    for sg in segs:
        if flt and (sg[0] + sg[1]) / 2 - (flt[-1][0] + flt[-1][1]) / 2 < 3.6:
            if cnt(sg) > cnt(flt[-1]): flt[-1] = sg
            continue
        flt.append(sg)
    segs = flt
    VBASE = int(np.where((g | r)[VY0:VY1, :X1].any(1))[0].max()) + VY0
    cands = []
    for ss, ee in segs:
        sg = g[PY0_:PY1, ss:ee + 1]; sr = r[PY0_:PY1, ss:ee + 1]
        ng, nr = sg.sum(), sr.sum()
        green = ng >= nr
        m = sg if green else sr
        lm = (lg if green else lr)[PY0_:PY1, ss:ee + 1]
        ys = np.where((lm | m).any(1))[0]
        # keep only contiguous span around body
        need = min(2, m.shape[1])
        by = np.where(m.sum(1) >= need)[0]
        if len(by) == 0: by = ys
        col = G if green else R
        vm2 = np.zeros_like(g)
        vm2[VY0:VY1, ss:ee + 1] = np.abs(a[VY0:VY1, ss:ee + 1] - col).sum(-1) < 30
        base_ = VBASE
        top = None; other = 0; y = base_
        while y > base_ - 6 and vm2[y, ss:ee + 1].sum() < 1: y -= 1
        while y > VY0:
            row = vm2[y, ss:ee + 1]
            px = a[y, ss:ee + 1]
            isbg = (np.abs(px - np.array([24, 26, 32])).sum(-1) < 30).all() or ((np.abs(px - np.array([32, 36, 43])).sum(-1) < 12) | (np.abs(px - np.array([24, 26, 32])).sum(-1) < 30)).all()
            if row.sum() >= 1:
                top = y; other = 0
            elif isbg:
                break
            else:
                other += 1
                if other > 40: break
            y -= 1
        vys = np.array([top - VY0]) if top is not None else np.array([])
        cands.append(dict(x=(ss + ee) / 2, green=bool(green), wt=ys.min() + PY0_, wb=ys.max() + PY0_ + 1,
                          bt=by.min() + PY0_, bb=by.max() + PY0_ + 1, vtop=(vys.min() + VY0) if len(vys) else None))
    gl = gridlines(a, PY0, PY1)
    sp = np.median(np.diff(gl))
    sp = min(d for d in np.diff(gl) if d > 20) if sp > 80 else sp
    ys_ = []; ps_ = []
    for y in gl:
        k = (y - yref) / sp
        # spacing guess from neighbours
        ys_.append(y); ps_.append(None)
    # assign values using nominal spacing from consecutive minimal gaps
    d = np.diff(gl); unit = np.median([x for x in d if x < 1.5 * min(d)])
    ps_ = [vref - round((y - yref) / unit) * pstep for y in gl]
    A = np.vstack([np.ones(len(gl)), gl]).T
    a1, b1 = np.linalg.lstsq(A, np.array(ps_, float), rcond=None)[0]
    resid = np.array(ps_) - (a1 + b1 * np.array(gl))
    price = lambda y: a1 + b1 * (y - 0.5)
    ytop = min(c['wt'] for c in cands); ybot = max(c['wb'] for c in cands)
    chk = (price(ytop), hi, price(ybot), lo)
    # volume calibration
    vrows = np.where((g | r)[VY0:VY1, :X1].any(1))[0]
    baseline = vrows.max() + VY0 + 1
    vgl = gridlines(a, VY0, baseline - 3)
    spacing = float(np.median(np.diff(vgl)))
    vscale = vstep / spacing
    out = []
    for c in cands:
        top, bot = price(c['bt']), price(c['bb'])
        o, cl = (bot, top) if c['green'] else (top, bot)
        out.append(dict(x=c['x'], o=o, h=price(c['wt']), l=price(c['wb']), c=cl,
                        v=(baseline - c['vtop']) * vscale if c['vtop'] else None))
    info = dict(chk=[round(x) for x in chk], n=len(out), grid_pts=len(gl), resid=float(np.abs(resid).max()), pxval=float(-b1),
                baseline=int(baseline), vspacing=spacing)
    return out, info


if __name__ == '__main__':
    U = '/mnt/user-data/uploads/'
    res = {}
    for name, f, hi, lo, ps, vs, yr, vr in [('img1', '65fa8605', 87385.1, 55126.7, 2000, 20000, 277.0, 90000),
                                    ('img2', '309c6e23', 87385.1, 57758.6, 2000, 20000, 261.0, 90000),
                                    ('img3', 'ee4e71fa', 126208.5, 55126.7, 5000, 100000, 298.5, 120000)]:
        out, info = extract(U + f + '-image.png', hi, lo, ps, vs, yr, vr)
        res[name] = out
        print(name, info)
        for c in out[-3:]: print('   ', {k: (round(v, 1) if v is not None else None) for k, v in c.items()})
    json.dump(res, open('raw2.json', 'w'))
