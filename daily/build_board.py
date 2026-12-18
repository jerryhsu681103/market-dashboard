#!/usr/bin/env python3
"""每日市場看板 — 資料抓取程式（GitHub Actions 每天執行）

輸出 daily/data/board.json，包含：
  1. 全球股市與美國 AI 股（Yahoo Finance）
  2. 恐慌進場燈號各項指標（讀取 jerryhsu681103/fear-signal 的 daily.csv / signal.json）
  3. 經濟日曆：TradingView、金十數據、富途（moomoo）三個來源合併
  4. 新聞頭條（Google News RSS，供當日分析未更新時備用）

任何一個來源失敗都不會中斷，只會在 board.json 的 status 欄位標示。
"""
from __future__ import annotations

import csv
import io
import json
import math
import os
import re
import sys
import time
import traceback
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from xml.etree import ElementTree as ET

import requests

TPE = timezone(timedelta(hours=8))
NOW = datetime.now(TPE)
ROOT = Path(__file__).resolve().parent
OUT = ROOT / "data" / "board.json"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"}
FEAR_RAW = "https://raw.githubusercontent.com/jerryhsu681103/fear-signal/main/data/"

STATUS: dict[str, str] = {}

try:
    from opencc import OpenCC
    _s2t = OpenCC("s2twp").convert
except Exception:  # opencc 不在時直接輸出原字
    def _s2t(s):
        return s


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def get(url, **kw):
    kw.setdefault("timeout", 25)
    h = dict(UA)
    h.update(kw.pop("headers", {}) or {})
    r = requests.get(url, headers=h, **kw)
    r.raise_for_status()
    return r


def rnd(x, n=2):
    try:
        if x is None or (isinstance(x, float) and math.isnan(x)):
            return None
        return round(float(x), n)
    except Exception:
        return None


# ───────────────────────────── 1. 行情 ─────────────────────────────
WORLD = [  # (代碼, 名稱)
    ("^GSPC", "S&P 500"), ("^IXIC", "那斯達克"), ("^SOX", "費城半導體"), ("^N225", "日經 225"),
    ("^KS11", "韓國 KOSPI"), ("^HSI", "香港恒生"), ("000001.SS", "上證"),
    ("^GDAXI", "德國 DAX"), ("^FTSE", "英國富時"), ("^NSEI", "印度 Nifty"),
]
AI9 = [("NVDA", "NVIDIA"), ("TSM", "台積電 ADR"), ("MSFT", "微軟"), ("GOOGL", "Google"),
       ("META", "Meta"), ("AMZN", "亞馬遜"), ("AAPL", "蘋果"), ("AVGO", "博通"), ("AMD", "AMD")]
MACRO = [("GC=F", "黃金", "USD/oz"), ("BZ=F", "布蘭特原油", "USD"), ("DX-Y.NYB", "美元指數", ""),
         ("^TNX", "美10年期殖利率", "%"), ("TWD=X", "美元/台幣", ""), ("JPY=X", "美元/日圓", ""),
         ("BTC-USD", "比特幣", "USD"), ("^SOX", "費城半導體", "")]
TAIEX = ("^TWII", "台股加權指數")


def stats(s):
    """s: pandas Series of closes (date index)."""
    s = s.dropna()
    if len(s) < 3:
        return None
    last = float(s.iloc[-1])

    def chg(n):
        if len(s) > n:
            return rnd((last / float(s.iloc[-1 - n]) - 1) * 100)
        return None

    yr = s.iloc[-252:] if len(s) >= 252 else s
    lo, hi = float(yr.min()), float(yr.max())
    pos = rnd((last - lo) / (hi - lo) * 100, 0) if hi > lo else None
    step = max(1, len(yr) // 80)
    series = [rnd(v, 2) for v in yr.iloc[::step].tolist()]
    if series[-1] != rnd(last, 2):
        series.append(rnd(last, 2))
    return {
        "last": rnd(last, 2), "date": s.index[-1].strftime("%Y-%m-%d"),
        "chg1d": chg(1), "chg5d": chg(5), "chg1m": chg(21), "chg1y": chg(min(251, len(s) - 1)),
        "lo52": rnd(lo, 2), "hi52": rnd(hi, 2), "pos52": pos,
        "from_high": rnd((last / hi - 1) * 100), "series": series,
    }


def pos_label(p):
    if p is None:
        return "—"
    return "高檔" if p >= 80 else "偏高" if p >= 60 else "中間" if p >= 40 else "偏低" if p >= 20 else "低檔"


def fetch_markets():
    import yfinance as yf
    syms = list(dict.fromkeys([TAIEX[0]] + [s for s, _ in WORLD] + [s for s, _ in AI9] + [m[0] for m in MACRO]))
    df = yf.download(syms, period="13mo", interval="1d", group_by="ticker",
                     auto_adjust=False, progress=False, threads=True)
    out = {"world": [], "ai": [], "macro": []}

    def one(sym):
        try:
            return stats(df[sym]["Close"])
        except Exception:
            return None

    t = one(TAIEX[0])
    if t:
        t.update(name=TAIEX[1], sym=TAIEX[0], pos_label=pos_label(t["pos52"]))
    out["taiex"] = t
    for sym, name in WORLD:
        st = one(sym)
        if st:
            st.update(name=name, sym=sym, pos_label=pos_label(st["pos52"]))
            st["series"] = st["series"][-30:]  # 小圖只畫近 30 點（約 4 個月）
            out["world"].append(st)
    for sym, name in AI9:
        st = one(sym)
        if st:
            st.update(name=name, sym=sym)
            st.pop("series", None)
            out["ai"].append(st)
    for sym, name, unit in MACRO:
        st = one(sym)
        if st:
            st.update(name=name, sym=sym, unit=unit)
            if sym != "^SOX":
                st.pop("series", None)
            out["macro"].append(st)
    if not out["world"] and not out["taiex"]:
        raise RuntimeError("Yahoo Finance 沒有回傳任何行情")

    # 費半 vs AI 九強等權（一年，起點 = 100）
    try:
        sox = df["^SOX"]["Close"].dropna().iloc[-252:]
        closes = [df[s]["Close"].reindex(sox.index).ffill() for s, _ in AI9]
        import pandas as pd
        basket = pd.concat([c / c.dropna().iloc[0] for c in closes], axis=1).mean(axis=1) * 100
        soxn = sox / sox.iloc[0] * 100
        step = max(1, len(sox) // 90)
        out["ai_compare"] = {
            "dates": [d.strftime("%m/%d") for d in sox.index[::step]],
            "sox": [rnd(v, 1) for v in soxn.iloc[::step]],
            "ai9": [rnd(v, 1) for v in basket.iloc[::step]],
            "ai9_5d": rnd((basket.iloc[-1] / basket.iloc[-6] - 1) * 100),
            "ai9_pos": pos_label(rnd((basket.iloc[-1] - basket.min()) / (basket.max() - basket.min()) * 100, 0)),
        }
    except Exception as e:
        log("ai_compare", e)
    return out


# ───────────────────────────── 2. 恐慌燈號 ─────────────────────────────
def fetch_fear():
    sig = get(FEAR_RAW + "signal.json").json()
    txt = get(FEAR_RAW + "daily.csv").text
    rows = list(csv.DictReader(io.StringIO(txt)))
    rows = [r for r in rows if r.get("date")]
    win = rows[-252:]

    def f(r, k):
        try:
            v = r.get(k, "")
            return float(v) if v not in ("", None) else None
        except Exception:
            return None

    last, prev = rows[-1], rows[-2]

    def pct(k):
        v = f(last, k)
        vals = [f(r, k) for r in win if f(r, k) is not None]
        if v is None or not vals:
            return None
        return round(sum(1 for x in vals if x <= v) / len(vals) * 100)

    def d(k, n=1):
        a, b = f(last, k), f(rows[-1 - n], k)
        return None if a is None or b is None else round(a - b, 2)

    inv_days = 0
    for r in reversed(rows):
        t = f(r, "ts")
        if t is not None and t > 1:
            inv_days += 1
        else:
            break

    tiles = [
        {"key": "panic", "name": "綜合恐慌分數", "value": rnd(f(last, "panic_score"), 1), "d1": d("panic_score"),
         "pct": None, "note": "0–100，越高越恐慌", "worse": "up"},
        {"key": "fg", "name": "恐懼貪婪 F&G", "value": rnd(f(last, "fg"), 0), "d1": d("fg"),
         "pct": pct("fg"), "note": "越低越恐慌", "worse": "down"},
        {"key": "vix", "name": "VIX", "value": rnd(f(last, "vix")), "d1": d("vix"), "pct": pct("vix"), "worse": "up"},
        {"key": "move", "name": "MOVE", "value": rnd(f(last, "move"), 1), "d1": d("move"), "pct": pct("move"), "worse": "up"},
        {"key": "vxn", "name": "VXN", "value": rnd(f(last, "vxn")), "d1": d("vxn"), "pct": pct("vxn"), "worse": "up"},
        {"key": "ts", "name": "VIX÷VIX3M", "value": rnd(f(last, "ts"), 3), "d1": d("ts"), "pct": pct("ts"),
         "note": (f"連續倒掛 {inv_days} 日" if inv_days else "期限結構正常"), "worse": "up"},
        {"key": "hy", "name": "高收益債利差 %", "value": rnd(f(last, "hy")), "d1": d("hy"), "pct": pct("hy"),
         "note": f"5 日 {f(last, 'hy_5d'):+.2f}" if f(last, "hy_5d") is not None else "", "worse": "up"},
        {"key": "rr", "name": "10 年實質利率 %", "value": rnd(f(last, "rr")), "d1": d("rr"), "pct": pct("rr"),
         "note": f"20 日 {f(last, 'rr_20d'):+.2f}" if f(last, "rr_20d") is not None else "", "worse": "up"},
    ]
    hist = []
    for r in rows[-60:]:
        hist.append({"d": r["date"][5:], "s": rnd(f(r, "panic_score"), 1), "l": r.get("light", "")})
    h = sig.get("hist_when_same_light", {}) or {}
    return {
        "date": sig.get("date"), "generated_at": sig.get("generated_at"),
        "light": sig.get("light"), "light_zh": sig.get("light_zh"), "prev_light": sig.get("prev_light"),
        "changed": sig.get("changed"), "panic_score": sig.get("panic_score"),
        "entry": sig.get("entry"), "advice": sig.get("advice"), "stale": sig.get("stale"),
        "events": sig.get("events", [])[:6], "tiles": tiles, "hist": hist,
        "same_light": {
            "days": h.get("天數"),
            "spx_1m_mean": h.get("S&P 500_1m_平均"), "spx_1m_win": h.get("S&P 500_1m_勝率"),
            "ndx_1m_mean": h.get("納指100_1m_平均"), "ndx_1m_win": h.get("納指100_1m_勝率"),
            "sox_1m_mean": h.get("費城半導體_1m_平均"), "sox_1m_win": h.get("費城半導體_1m_勝率"),
            "spx_3m_mean": h.get("S&P 500_3m_平均"), "spx_3m_win": h.get("S&P 500_3m_勝率"),
        },
        "page": "https://jerryhsu681103.github.io/fear-signal/",
    }


# ───────────────────────────── 3. 經濟日曆 ─────────────────────────────
CTRY = {  # 統一國家代碼 → 中文
    "US": "美國", "CN": "中國", "JP": "日本", "EU": "歐元區", "DE": "德國", "GB": "英國", "TW": "台灣",
    "KR": "南韓", "HK": "香港", "FR": "法國", "AU": "澳洲", "CA": "加拿大", "CH": "瑞士", "IN": "印度",
}
ZH2CODE = {"美国": "US", "美國": "US", "中国": "CN", "中國": "CN", "日本": "JP", "欧元区": "EU", "歐元區": "EU",
           "德国": "DE", "德國": "DE", "英国": "GB", "英國": "GB", "中国台湾": "TW", "台灣": "TW", "台湾": "TW",
           "韩国": "KR", "韓國": "KR", "南韓": "KR", "中国香港": "HK", "香港": "HK", "法国": "FR", "法國": "FR",
           "澳大利亚": "AU", "澳洲": "AU", "加拿大": "CA", "瑞士": "CH", "印度": "IN",
           "United States": "US", "China": "CN", "Japan": "JP", "Euro Zone": "EU", "Eurozone": "EU",
           "Germany": "DE", "United Kingdom": "GB", "Taiwan": "TW", "South Korea": "KR", "Hong Kong": "HK",
           "France": "FR", "Australia": "AU", "Canada": "CA", "Switzerland": "CH", "India": "IN"}
KEEP = set(CTRY)
CAL_FROM = (NOW - timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
CAL_TO = (NOW + timedelta(days=8)).replace(hour=0, minute=0, second=0, microsecond=0)


def _fmt_val(v, unit=""):
    if v in (None, "", "--"):
        return ""
    s = str(v).strip()
    if unit and not s.endswith(unit) and unit in ("%", "K", "M", "B", "T"):
        s += unit
    return s


# TradingView 標題中文化（常見指標；沒對到的保留英文）
TV_ZH = [
    (r"^Core PCE Price Index (MoM|YoY)", r"核心 PCE 物價指數 \1"), (r"^PCE Price Index (MoM|YoY)", r"PCE 物價指數 \1"),
    (r"^Core Inflation Rate (MoM|YoY)", r"核心 CPI \1"), (r"^Inflation Rate (MoM|YoY)", r"CPI 通膨率 \1"),
    (r"^Core PPI (MoM|YoY)", r"核心 PPI \1"), (r"^PPI Ex Food.*(MoM|YoY)", r"PPI（不含食品能源貿易）\1"), (r"^PPI (MoM|YoY)", r"PPI \1"),
    (r"^Non Farm Payrolls", "非農就業人數"), (r"^Unemployment Rate", "失業率"), (r"^Initial Jobless Claims", "初領失業金人數"),
    (r"^Continuing Jobless Claims", "續領失業金人數"), (r"^Average Hourly Earnings (MoM|YoY)", r"平均時薪 \1"),
    (r"^Retail Sales Ex Autos (MoM|YoY)", r"零售銷售（不含汽車）\1"), (r"^Retail Sales (MoM|YoY)", r"零售銷售 \1"),
    (r"^Industrial Production (MoM|YoY)", r"工業生產 \1"), (r"^Capacity Utilization", "產能利用率"),
    (r"^S&P Global Manufacturing PMI Flash", "S&P 全球製造業 PMI 初值"), (r"^S&P Global Services PMI Flash", "S&P 全球服務業 PMI 初值"),
    (r"^S&P Global Composite PMI Flash", "S&P 全球綜合 PMI 初值"), (r"^HCOB Manufacturing PMI Flash", "HCOB 製造業 PMI 初值"),
    (r"^HCOB Services PMI Flash", "HCOB 服務業 PMI 初值"), (r"^Manufacturing PMI", "製造業 PMI"), (r"^Services PMI", "服務業 PMI"),
    (r"^ISM Manufacturing PMI", "ISM 製造業 PMI"), (r"^ISM Services PMI", "ISM 服務業 PMI"), (r"^NBS Manufacturing PMI", "國家統計局製造業 PMI"),
    (r"^GDP Growth Rate (QoQ|YoY).*", r"GDP 成長率 \1"), (r"^GDP Growth Annualized", "GDP 年化季增率"),
    (r"^Fed Interest Rate Decision", "Fed 利率決議"), (r"^ECB Interest Rate Decision", "歐洲央行利率決議"), (r"^Deposit Facility Rate", "歐洲央行存款利率"),
    (r"^Main Refinancing Rate", "歐洲央行主要再融資利率"), (r"^BoE Interest Rate Decision", "英國央行利率決議"), (r"^BoJ Interest Rate Decision", "日銀利率決議"),
    (r"^Interest Rate Decision", "利率決議"), (r"^Interest Rate$", "利率決議"), (r"^Retail Sales Control Group", "零售銷售 控制組"),
    (r"^CPI Common YoY", "CPI 共同核心 年增"), (r"^CPI Index ex All Food and Energy", "CPI（不含生鮮食品與能源）"),
    (r"^Core CPI (MoM|YoY)", r"核心 CPI \1"), (r"^CPI (MoM|YoY)", r"CPI \1"), (r"^GfK Consumer Confidence", "GfK 消費者信心"), (r"^Loan Prime Rate 1Y", "LPR 1 年期"), (r"^Loan Prime Rate 5Y", "LPR 5 年期"),
    (r"^ECB Press Conference", "歐洲央行記者會"), (r"^BoJ Press Conference", "日銀記者會"), (r"^Fed Press Conference", "Fed 記者會"),
    (r"^FOMC Minutes", "FOMC 會議紀要"), (r"^Fed Chair .* Speech", "Fed 主席談話"), (r"^ECB President .* Speech", "歐洲央行總裁談話"),
    (r"^Michigan Consumer Sentiment.*", "密大消費者信心"), (r"^Michigan 5 Year Inflation Expectations.*", "密大 5 年通膨預期"),
    (r"^Michigan Inflation Expectations.*", "密大 1 年通膨預期"), (r"^CB Consumer Confidence", "經濟諮商會消費者信心"),
    (r"^NY Empire State Manufacturing Index", "紐約州製造業指數"), (r"^Philadelphia Fed Manufacturing Index", "費城 Fed 製造業指數"),
    (r"^Housing Starts", "新屋開工"), (r"^Building Permits.*", "營建許可"), (r"^Existing Home Sales", "成屋銷售"), (r"^New Home Sales", "新屋銷售"),
    (r"^Pending Home Sales (MoM|YoY)", r"成屋待完成銷售 \1"), (r"^NAHB Housing Market Index", "NAHB 房市指數"),
    (r"^Durable Goods Orders (MoM|YoY)", r"耐久財訂單 \1"), (r"^JOLTs Job Openings", "JOLTS 職缺"), (r"^ADP Employment Change", "ADP 就業人數"),
    (r"^Balance of Trade", "貿易帳"), (r"^Exports (MoM|YoY)", r"出口 \1"), (r"^Imports (MoM|YoY)", r"進口 \1"),
    (r"^Import Prices (MoM|YoY)", r"進口物價 \1"), (r"^Export Prices (MoM|YoY)", r"出口物價 \1"),
    (r"^Tankan Large Manufacturers Index", "日銀短觀 大型製造業"), (r"^Tankan Large Non-Manufacturers Index", "日銀短觀 大型非製造業"),
    (r"^ZEW Economic Sentiment Index", "ZEW 經濟景氣指數"), (r"^Ifo Business Climate", "Ifo 商業景氣"),
    (r"^Fixed Asset Investment \(YTD\) YoY", "固定資產投資（年初至今）年增"), (r"^Foreign Direct Investment \(YTD\) YoY", "外人直接投資（年初至今）年增"),
    (r"^House Price Index YoY", "房價指數 年增"), (r"^Business Inventories MoM", "企業庫存 月增"), (r"^CB Leading Index MoM", "領先指標 月增"),
    (r"^Kansas Fed Manufacturing Index", "堪薩斯 Fed 製造業指數"), (r"^Current Account", "經常帳"), (r"^Unemployment Change", "失業人數變化"),
    (r"^Employment Change", "就業人數變化"), (r"^Average Earnings incl\. Bonus.*", "平均薪資（含獎金）"),
]


def zh_title(t):
    for rx, zh in TV_ZH:
        if re.search(rx, t, re.I):
            return re.sub(rx + ".*", zh, t, flags=re.I).replace("MoM", "月增").replace("YoY", "年增").replace("QoQ", "季增")
    return t


def cal_tradingview():
    url = "https://economic-calendar.tradingview.com/events"
    p = {"from": CAL_FROM.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
         "to": CAL_TO.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
         "countries": ",".join(sorted(KEEP))}
    r = get(url, params=p, headers={"Origin": "https://www.tradingview.com",
                                    "Referer": "https://www.tradingview.com/"})
    res = r.json().get("result", [])
    out = []
    for e in res:
        imp = {1: 3, 0: 2, -1: 1}.get(e.get("importance"), 1)
        dt = datetime.fromisoformat(e["date"].replace("Z", "+00:00")).astimezone(TPE)
        unit = e.get("unit") or ""
        out.append({"dt": dt.isoformat(), "c": e.get("country", "").upper(),
                    "title": zh_title(e.get("title", "")), "title_en": e.get("title", ""), "period": e.get("period") or "",
                    "imp": imp, "actual": _fmt_val(e.get("actual"), unit),
                    "forecast": _fmt_val(e.get("forecast"), unit), "previous": _fmt_val(e.get("previous"), unit),
                    "src": "TV"})
    return out


def _jin10_time(s):
    s = str(s)
    if re.match(r"^\d{10}$", s):
        return datetime.fromtimestamp(int(s), TPE)
    s = s.replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        dt = datetime.strptime(s[:19], "%Y-%m-%d %H:%M:%S")
    if dt.tzinfo is None:  # 金十時間為北京時間（與台北相同）
        dt = dt.replace(tzinfo=TPE)
    return dt.astimezone(TPE)


JERR: list[str] = []
FERR: list[str] = []


def cal_jin10():
    out = []
    hdr = {"Referer": "https://rili.jin10.com/", "Origin": "https://rili.jin10.com",
           "x-app-id": "bVBF4FyRTn5NJF5n", "x-version": "1.0.0"}
    d = CAL_FROM
    ok = 0
    while d < CAL_TO:
        urls = [f"https://cdn-rili.jin10.com/web_data/{d:%Y}/daily/{d:%m}/{d:%d}/economics.json",
                f"https://e0430d16720e4211b5e072c26205c890.z3c.jin10.com/get/data?date={d:%Y-%m-%d}&category=cj"]
        rows = None
        for u in urls:
            try:
                j = get(u, headers=hdr, timeout=15).json()
                rows = j.get("data", j) if isinstance(j, dict) else j
                if isinstance(rows, list):
                    break
            except Exception as e:
                log("jin10", u, e)
                JERR.append(f"{u.split('/')[2][:20]} {getattr(getattr(e, 'response', None), 'status_code', type(e).__name__)}")
                rows = None
        if isinstance(rows, list):
            ok += 1
            for e in rows:
                try:
                    star = int(e.get("star") or 1)
                    ctry = e.get("country", "")
                    code = ZH2CODE.get(ctry, "")
                    if code not in KEEP:
                        continue
                    name = (e.get("time_period") or "") + (e.get("name") or e.get("indicator_name") or "")
                    unit = e.get("unit") or ""
                    out.append({"dt": _jin10_time(e.get("pub_time") or e.get("time")).isoformat(), "c": code,
                                "title": _s2t(name), "period": "",
                                "imp": 3 if star >= 4 else 2 if star == 3 else 1,
                                "actual": _fmt_val(e.get("actual"), unit), "forecast": _fmt_val(e.get("consensus"), unit),
                                "previous": _fmt_val(e.get("previous") or e.get("revised"), unit), "src": "金十"})
                except Exception as ex:
                    log("jin10 row", ex)
        d += timedelta(days=1)
    if not ok:
        raise RuntimeError("金十無法連線：" + "；".join(sorted(set(JERR))[:3]))
    return out


def cal_futu():
    out = []
    tok = os.environ.get("MOOMOO_TOKEN", "").strip()
    hdr = {"Authorization": f"Bearer {tok}"} if tok else {}
    d = CAL_FROM
    ok = 0
    while d < CAL_TO:
        nk = ""
        for _ in range(3):
            try:
                j = get("https://webapi.moomoo.com/api/v1.0/quote/economic-calendar/hot",
                        params={"limit": 20, "date": d.strftime("%Y%m%d"), "timezone": "Asia/Taipei",
                                "next_key": nk}, headers=hdr, timeout=15).json()
            except Exception as e:
                log("futu", d.date(), e)
                FERR.append(str(getattr(getattr(e, 'response', None), 'status_code', type(e).__name__)))
                break
            if j.get("ret_code") != 0:
                log("futu ret", j.get("ret_code"), j.get("ret_msg"))
                FERR.append(f"ret {j.get('ret_code')} {j.get('ret_msg')}")
                break
            ok += 1
            for e in j.get("data") or []:
                code = ZH2CODE.get(e.get("country") or "", "") or ZH2CODE.get(e.get("currency") or "", "")
                if code and code not in KEEP:
                    continue
                star = int(e.get("star") or 1)
                unit = e.get("unit") or ""
                ts = e.get("event_time")
                if not ts:
                    continue
                out.append({"dt": datetime.fromtimestamp(int(ts), TPE).isoformat(), "c": code or "",
                            "title": _s2t(e.get("event_text") or ""), "period": "",
                            "imp": 3 if star >= 4 else 2 if star == 3 else 1,
                            "actual": _fmt_val(e.get("announce"), unit), "forecast": _fmt_val(e.get("predictive"), unit),
                            "previous": _fmt_val(e.get("previous"), unit), "src": "富途",
                            "url": e.get("detail_url") or ""})
            pg = j.get("pagination") or {}
            if not pg.get("has_more"):
                break
            nk = pg.get("next_key") or ""
        d += timedelta(days=1)
    if not ok:
        raise RuntimeError("富途 API 無回應（" + "；".join(sorted(set(FERR))[:3]) + "，可設定 MOOMOO_TOKEN）")
    return out


# 同一事件跨來源合併：用「國家 + 時間(±20 分) + 關鍵字」判斷
KEYS = [("CPI", r"CPI|消費者物價|消費物價"), ("PPI", r"PPI|生產者物價|生產物價"),
        ("NFP", r"非農|Nonfarm|Non Farm|Payroll"), ("UNEMP", r"失業率|Unemployment Rate"),
        ("CLAIMS", r"初請|Jobless Claims|Initial Claims"), ("RETAIL", r"零售銷售|Retail Sales"),
        ("GDP", r"GDP|國內生產總值|國內生產毛額"), ("PMI", r"PMI|採購經理"), ("RATE", r"利率決議|Interest Rate Decision|Rate Decision|政策利率|基準利率"),
        ("PCE", r"PCE"), ("IP", r"工業生產|Industrial Production"), ("HOUSING", r"新屋開工|Housing Starts|營建許可|Building Permits"),
        ("UMICH", r"密西根|Michigan"), ("PHILLY", r"費城|Philadelphia|Philly"), ("EMPIRE", r"紐約州|Empire|NY Empire"),
        ("TRADE", r"貿易帳|Trade Balance|出口|Exports"), ("CONF", r"記者會|Press Conference")]


def ekey(title):
    for k, rx in KEYS:
        if re.search(rx, title, re.I):
            return k
    return None


def merge_calendar(lists):
    events = []
    for lst in lists:
        for e in lst:
            if not e.get("dt"):
                continue
            dt = datetime.fromisoformat(e["dt"])
            k = ekey(e["title"])
            hit = None
            for m in events:
                if m["c"] != e["c"] or not k or m.get("_k") != k:
                    continue
                if abs((datetime.fromisoformat(m["dt"]) - dt).total_seconds()) <= 1200:
                    hit = m
                    break
            if hit:
                if e["src"] not in hit["src"]:
                    hit["src"].append(e["src"])
                hit["imp"] = max(hit["imp"], e["imp"])
                for f in ("actual", "forecast", "previous"):
                    if not hit.get(f) and e.get(f):
                        hit[f] = e[f]
                if e["src"] in ("金十", "富途") and re.search(r"[一-鿿]", e["title"]) and \
                        not re.search(r"[一-鿿]", hit["title"]):
                    hit["title_en"], hit["title"] = hit["title"], e["title"]
            else:
                n = dict(e)
                n["src"] = [e["src"]]
                n["_k"] = k
                events.append(n)
    for e in events:
        e.pop("_k", None)
        e["cn"] = CTRY.get(e["c"], e["c"])
    events.sort(key=lambda x: (x["dt"], -x["imp"]))
    return events


def fear_calendar_rows(fear):
    out = []
    for ev in (fear or {}).get("events", []):
        try:
            dt = datetime.fromisoformat(ev["date"]).replace(hour=21, minute=30, tzinfo=TPE)
        except Exception:
            continue
        if not (CAL_FROM <= dt < CAL_TO):
            continue
        out.append({"dt": dt.isoformat(), "c": "US", "title": ev["event"], "period": "",
                    "imp": 3 if ev.get("importance") == "高" else 2, "actual": "", "forecast": "", "previous": "",
                    "src": "燈號行事曆", "time_tbc": True})
    return out


# ───────────────────────────── 4. 新聞（備用）─────────────────────────────
def gnews(q):
    u = "https://news.google.com/rss/search"
    r = get(u, params={"q": q, "hl": "zh-TW", "gl": "TW", "ceid": "TW:zh-Hant"})
    root = ET.fromstring(r.content)
    out = []
    for it in root.iter("item"):
        t = it.findtext("title") or ""
        src = it.findtext("source") or ""
        t = re.sub(r"\s+-\s+[^-]+$", "", t)
        try:
            pub = parsedate_to_datetime(it.findtext("pubDate")).astimezone(TPE).strftime("%m/%d %H:%M")
        except Exception:
            pub = ""
        out.append({"title": t, "src": src, "time": pub, "url": it.findtext("link") or ""})
        if len(out) >= 8:
            break
    return out


def fetch_news():
    groups = {"geo": "戰爭 OR 攻擊 OR 衝突 OR 制裁 when:1d", "fin": "聯準會 OR 央行 OR 通膨 OR 殖利率 when:1d",
              "ai": "AI 晶片 OR 輝達 OR 台積電 OR 資料中心 when:1d", "tw": "台股 when:1d"}
    out = {}
    for k, q in groups.items():
        try:
            out[k] = gnews(q)
        except Exception as e:
            log("news", k, e)
            out[k] = []
    return out


# ───────────────────────────── 主程式 ─────────────────────────────
def safe(name, fn, *a):
    t0 = time.time()
    try:
        v = fn(*a)
        n = len(v) if isinstance(v, (list, dict)) else 1
        STATUS[name] = f"ok ({n})"
        log(f"[{name}] ok {time.time() - t0:.1f}s")
        return v
    except Exception as e:
        STATUS[name] = f"失敗：{type(e).__name__} {str(e)[:120]}"
        log(f"[{name}] FAIL", e)
        traceback.print_exc()
        return None


def keep_newer(new, old):
    """Yahoo 偶爾少回傳最後一天或漏掉整個代碼：新資料日期比上一版舊、或缺項時，保留上一版。"""
    if not new or not old:
        return new or old
    kept = []
    ot, nt = old.get("taiex"), new.get("taiex")
    if ot and (not nt or ot.get("date", "") > nt.get("date", "")):
        new["taiex"] = ot
        kept.append(ot.get("name", "taiex"))
    cfg = {"world": {s for s, _ in WORLD}, "ai": {s for s, _ in AI9}, "macro": {m[0] for m in MACRO}}
    for g in ("world", "ai", "macro"):
        prev = {x.get("sym"): x for x in old.get(g) or [] if x.get("sym") in cfg[g]}
        cur = {x.get("sym"): x for x in new.get(g) or []}
        out = []
        for sym in list(prev) + [s for s in cur if s not in prev]:
            n, o = cur.get(sym), prev.get(sym)
            if o and (not n or o.get("date", "") > n.get("date", "")):
                out.append(o)
                kept.append(o.get("name", sym))
            else:
                out.append(n)
        new[g] = out
    if kept:
        log("keep_newer：沿用上一版較新資料", kept)
        new["kept_prev"] = kept
    return new


def main():
    old = {}
    if OUT.exists():
        try:
            old = json.loads(OUT.read_text("utf-8"))
        except Exception:
            old = {}
    markets = keep_newer(safe("markets", fetch_markets), old.get("markets"))
    fear = safe("fear", fetch_fear) or old.get("fear")
    tv = safe("cal_tradingview", cal_tradingview) or []
    j10 = safe("cal_jin10", cal_jin10) or []
    fu = safe("cal_futu", cal_futu) or []
    calendar = merge_calendar([tv, j10, fu, fear_calendar_rows(fear)])
    if not calendar and old.get("calendar"):
        calendar = old["calendar"]
    news = safe("news", fetch_news) or old.get("news", {})
    board = {
        "generated_at": NOW.strftime("%Y-%m-%d %H:%M"),
        "status": STATUS,
        "markets": markets, "fear": fear, "calendar": calendar, "news": news,
        "cal_counts": {"TradingView": len(tv), "金十": len(j10), "富途": len(fu)},
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(board, ensure_ascii=False, separators=(",", ":")), "utf-8")
    log("wrote", OUT, OUT.stat().st_size, "bytes", json.dumps(STATUS, ensure_ascii=False))


if __name__ == "__main__":
    main()
