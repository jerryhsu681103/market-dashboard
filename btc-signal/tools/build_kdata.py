"""抓清單內股票的日 K 與小時 K（Yahoo），小時 K 併成約 4 小時一根，每檔輸出一個 JSON。"""
import json, pathlib, sys, time
import pandas as pd
import yfinance as yf

HERE = pathlib.Path(__file__).resolve().parent.parent
OUT = pathlib.Path(sys.argv[1]); OUT.mkdir(parents=True, exist_ok=True)
CLOSE = {"HK": 16.2, "TW": 13.6, "TWO": 13.6, "SS": 15.1, "SZ": 15.1}   # 當地收盤時間，其餘視為美股 16:00


def rows(df):
    return [[int(t.timestamp()), *(round(float(r[k]), 4) for k in ("Open", "High", "Low", "Close")), int(r["Volume"])]
            for t, r in df.iterrows()]


def four_hour(h):
    """每個交易日由開盤起，每 4 根小時 K 併成一根。"""
    g = [h.index.date, h.groupby(h.index.date).cumcount() // 4]
    f = h.groupby(g).agg({"Open": "first", "High": "max", "Low": "min", "Close": "last", "Volume": "sum"})
    f.index = pd.DatetimeIndex(h.index.to_series().groupby(g).first().values, tz="UTC")
    return f


def one(sym):
    t = yf.Ticker(sym); kw = dict(auto_adjust=False, actions=False)     # 價格已還原分割，不還原股息
    d = t.history(period="2y", interval="1d", **kw).dropna(subset=["Close"])
    h = t.history(period="1y", interval="60m", prepost=False, **kw).dropna(subset=["Close"])
    if len(d) < 35 or len(h) < 140:
        raise ValueError(f"資料不足 d={len(d)} h={len(h)}")
    now = pd.Timestamp.now(tz=d.index.tz)
    end = CLOSE.get(sym.rsplit(".", 1)[-1] if "." in sym else "", 16.0)
    closed = now.date() > d.index[-1].date() or now.hour + now.minute / 60 >= end
    return {"sym": sym, "at": int(time.time()), "closed": bool(closed), "d": rows(d.tail(400)), "h": rows(four_hour(h).tail(600))}


syms = [s.split("#")[0].strip().upper() for s in (pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / "watchlist.txt").read_text("utf-8").splitlines()]
syms = list(dict.fromkeys(s for s in syms if s)); ok = []
for s in syms:
    for k in range(3):
        try:
            (OUT / f"{s}.json").write_text(json.dumps(one(s), separators=(",", ":")), "utf-8"); ok.append(s); break
        except Exception as e:
            print(s, type(e).__name__, e, flush=True); time.sleep(3 * (k + 1))
    time.sleep(.5)
(OUT / "index.json").write_text(json.dumps({"at": int(time.time()), "ok": ok}), "utf-8")
print(f"完成 {len(ok)}/{len(syms)}")
if len(ok) < len(syms) / 2:
    sys.exit("過半失敗，保留上一版數據")
