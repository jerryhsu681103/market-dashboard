"""檢查 daily/data/ai_finance.json：結構、日期、加總、曲線方向。有錯就以代碼 1 結束。"""
import json, os, sys, datetime as dt
base = os.path.dirname(os.path.abspath(__file__))
d = json.load(open(os.path.join(base, "data", "ai_finance.json"), encoding="utf-8"))
err = []
def ok(c, m):
    if not c: err.append(m)
today = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=8)).date()
for k in ("as_of checked_at check_result headline kpis cumulative forecast forecast_note mix_as_of mix_total instruments borrowers takeaways updates files sources").split():
    ok(d.get(k), f"缺少或空白：{k}")
if err: print("\n".join(err)); sys.exit(1)
D = lambda s: dt.date.fromisoformat(s[:10])
ok(D(d["as_of"]) <= today and D(d["checked_at"]) <= today, "日期在未來")
ok(len(d["kpis"]) == 4, "kpis 必須 4 項")
ids = {s["id"] for s in d["sources"]}
for x in d["kpis"] + d["updates"]: ok(x.get("src") in ids, f"來源編號不存在：{x}")
for c in d["cumulative"]:
    p = c["points"]
    ok(p, f'{c["year"]} 沒有資料點')
    ok(all(D(a["date"]).year == c["year"] for a in p), f'{c["year"]} 資料點年份不符')
    ok(all(a["date"] < b["date"] and a["value"] <= b["value"] for a, b in zip(p, p[1:])), f'{c["year"]} 累計曲線日期或數值倒退')
last = d["cumulative"][-1]["points"][-1]
ok(last["date"] == d["as_of"], "as_of 與最新資料點日期不同")
ok(f'{last["value"]:,}' in d["kpis"][0]["value"], "第一張 KPI 與最新累計值不同")
mt = d["mix_total"]
ok(D(d["mix_as_of"]) <= D(d["as_of"]), "mix_as_of 晚於 as_of")
ok(d["mix_as_of"] != d["as_of"] or mt == last["value"], "同一統計日的 mix_total 應等於累計值")
tot = sum(x["value"] for x in d["instruments"])
ok(abs(tot - mt) <= mt * .01, f'融資工具加總 {tot} 與 mix_total {mt} 差逾 1%')
bt = sum(x["value"] for x in d["borrowers"])
ok(abs(bt - mt) <= mt * .01, f'借款人加總 {bt} 與 mix_total {mt} 差逾 1%')
fy = [f["year"] for f in d["forecast"]]
ok(fy == list(range(fy[0], fy[0] + len(fy))) and fy[-1] >= 2030, "預估年份不連續或未到 2030")
for f in d["forecast"]: ok(f["low"] <= f["base"] <= f["high"], f'{f["year"]} 低、基準、高順序錯誤')
u = [x["date"] for x in d["updates"]]
ok(u == sorted(u, reverse=True) and len(u) <= 8 and D(u[0]) <= today, "updates 須新到舊、最多 8 則")
for f in d["files"]: ok(f["url"].startswith("https://") or os.path.exists(os.path.join(base, f["url"])), f'檔案不存在：{f["url"]}')
print("\n".join(err) if err else f'OK：累計 {last["value"]:,} 億（{last["date"]}），查核 {d["checked_at"]}')
sys.exit(1 if err else 0)
