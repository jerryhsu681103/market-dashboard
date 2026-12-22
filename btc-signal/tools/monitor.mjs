// 用法：node monitor.mjs <K線資料夾> <狀態檔> [live.json]。每輪把 12 檔的判斷與型態寫進 live.json 給網頁用；出現新的做多／做空訊號就開一則 GitHub Issue，由 GitHub 寄信或推播。
import fs from 'node:fs';
import '../desk/core.js';
const V3=globalThis.DeskCore;
import {load, stock} from './engine.mjs';
const [dir, stateFile, liveFile] = process.argv.slice(2), here = new URL('..', import.meta.url).pathname;
const X = load(here + 'trade-desk-v2.html'), {REPO, OWNER, TOKEN, DRY, STOCKS} = process.env;
const PAGE = `https://${OWNER}.github.io/market-dashboard/btc-signal/trade-desk-v2.html`, QUIET = 12 * 36e5;     // 同一訊號 12 小時內不重複通知
const list = fs.readFileSync(here + 'monitor.txt', 'utf8').split('\n').map(s => s.split('#')[0].trim().toUpperCase()).filter(Boolean);
let st = {}; try { st = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch {}
const first = !st.sym; st.sym ??= {};
const tw = t => new Date(t).toLocaleString('zh-TW', {timeZone: 'Asia/Taipei', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'});

async function crypto(s) {
  const k = async (iv, n) => { const r = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${s}&interval=${iv}&limit=${n}`, {signal: AbortSignal.timeout(15000)}); if (!r.ok) throw new Error('Binance HTTP ' + r.status); return (await r.json()).map(x => ({t: x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[5]})); };
  const [d, h] = await Promise.all([k('1d', 400), k('4h', 1500)]); return {d, h, closed: false, stat: 'c', vol: h.slice(0, -1), volName: ' 4 小時 K '};
}
async function issue(title, body) {
  if (DRY) { console.log(`\n### ${title}\n${body}\n`); return true; }
  const r = await fetch(`https://api.github.com/repos/${REPO}/issues`, {method: 'POST', headers: {Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json'}, body: JSON.stringify({title, body: body + `\n\n@${OWNER}`, assignees: [OWNER], labels: ['交易訊號']})});
  if (!r.ok) console.log('通知失敗', r.status, await r.text()); return r.ok;
}
function plan(A) {
  const {E, dir: d} = A; if (A.type === 'short') return {S: E * (1 - d * .03), T: E * (1 + d * .04), L: 10};
  const p = X.midPlan(E, A.lo, A.hi, d); return {S: p.s, T: E * (1 + d * 1.002 / p.lev), L: p.lev};
}
const board = [];
let live = {rows: [], tail: {}}; try { live = JSON.parse(fs.readFileSync(liveFile, 'utf8')); } catch {}      // 這輪沒檢查到的代號，沿用上一次的結果
live.rows = live.rows.filter(x => list.includes(x.s)); live.tail = Object.fromEntries(Object.entries(live.tail ?? {}).filter(([k]) => list.includes(k)));
live.review = Object.fromEntries(Object.entries(live.review||{}).filter(([s])=>list.includes(s)));
for (const s of list) {
  const coin = /USDT$/.test(s); if (!coin && STOCKS === '0') continue;
  let A, j, B; try { B = coin ? await crypto(s) : stock(j = JSON.parse(fs.readFileSync(`${dir}/${s}.json`, 'utf8'))); if (B.d.length < 35 || B.h.length < 35) throw new Error('K 線太少'); A = X.study(coin ? {...B,h:B.h.slice(-1000)} : B); }
  catch (e) { delete live.review[s]; board.push(`| ${s} | — | 讀不到數據 | ${e.code === 'ENOENT' ? '來源沒有回應' : e.message} |`); console.log(s, e.message); continue; }
  // Public model events only. Never copy any browser-local positions or balances.
  live.review ??= {};
  if (V3.symbols.includes(s)) try {
    const compact = a => a.map(x => [x.t/1000,x.o,x.h,x.l,x.c,x.v]);
    const sample = V3.prepare(j ?? {sym:s,at:Math.floor(Date.now()/1000),closed:false,h:compact(B.h),d:compact(B.d)});
    const status = V3.freshness(sample);
    live.review[s] = {at:sample.at, status, quote:sample.q, asof:sample.h.at(-1).e, ...(status==='待更新'?{events:[]}:V3.review(sample))};
  } catch (e) { delete live.review[s]; console.log('V3', s, e.message); }
  live.rows = live.rows.filter(x => x.s !== s).concat({s, at: j ? j.at * 1000 : Date.now(), c: X.round(A.E), title: A.title, act: A.act, dir: A.dir, type: A.type, d: X.k8Sum(A.B, 'd'), h: X.k8Sum(A.B, 'h')});
  if (j) live.tail[s] = {at: j.at, closed: j.closed, d: j.d.slice(-6), h: j.h.slice(-12)};
  const sig = A.act ? `${A.type}:${A.dir}` : '', o = st.sym[s] ?? {sig: '', sent: {}}, H = A.hist;
  board.push(`| ${s} | ${X.P(A.E)} | **${A.title}** | ${A.say} |`); console.log(s, X.P(A.E), A.title);
  if (sig && sig !== o.sig && !(Date.now() - o.sent[sig] < QUIET)) {
    const p = plan(A), pf = v => X.P(X.round(v)), kt = (n, x) => `${n}${x.name}（${x.pos}，下一根上漲 ${x.up}%，${X.k8Way(x.bias)}）`, kh = X.k8Sum(A.B, 'h');
    const ok = await issue(`${A.dir > 0 ? '做多' : '做空'}訊號：${s} ${A.type === 'mid' ? '中線' : '短線'}，現價 ${X.P(A.E)}`,
`**${A.title}**：${A.say}

| 進場 | 止損 | 止盈 | 槓桿 |
|---|---|---|---|
| ${pf(A.E)} | ${pf(p.S)} | ${pf(p.T)} | ${p.L} 倍 |

- 日線${X.word(A.dD)}、4 小時${X.word(A.d4)}，RSI ${A.rsi.toFixed(0)}，近 3 日最大振幅 ${X.pc(A.amp)}
- K 線型態：${kt('4 小時', kh)}、${kt('日線', X.k8Sum(A.B, 'd'))}
- 往後 5 根 4 小時約三分之二機率落在 ${X.P(kh.lo)}–${X.P(kh.hi)}${X.k8In(A.B, p.S) ? '，**止損在這個範圍內，較容易先被掃到**' : ''}
- 過去驗證：${A.type === 'short' ? '短線規則在 35 檔股票測試 134 次，平均每次虧一份的 1.7%，**沒有優勢**' : H.n ? `這檔過去 ${H.n} 次，先到止盈 ${H.win} 次，平均每次 ${H.avg > 0 ? '+' : ''}${X.pc(H.avg, 0)}${H.n < 20 ? '，次數太少，只能參考' : ''}` : '這檔沒有足夠的歷史訊號'}
- 判斷時間：台北 ${tw(Date.now())}，最後一根 4 小時 K 從 ${tw(A.B.h.at(-1).t)} 開始

[打開交易紀律台檢查](${PAGE}#${s})。由固定規則產生，不是預測；下單前請核對現價。`);
    if (!ok) continue; o.sent[sig] = Date.now();
  }
  o.sig = sig; st.sym[s] = o;
}
if (first && board.length) await issue('監控已啟動', `之後只有新出現「做多」或「做空」時才會通知。啟動時的狀態：\n\n| 代號 | 現價 | 判斷 | 說明 |\n|---|---|---|---|\n${board.join('\n')}\n\n要增減代號，請編輯 [monitor.txt](https://github.com/${REPO}/edit/main/btc-signal/monitor.txt)。`);
fs.writeFileSync(stateFile, JSON.stringify(st));
if (liveFile && live.rows.length) fs.writeFileSync(liveFile, JSON.stringify({...live, at: Date.now(), rows: list.map(s => live.rows.find(x => x.s === s)).filter(Boolean)}));
