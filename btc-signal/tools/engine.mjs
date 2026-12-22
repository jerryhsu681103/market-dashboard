// 直接取用 trade-desk-v2.html 裡的分析程式，確保通知和網頁的判斷完全一致
import fs from 'node:fs';
export function load(html) {
  const s = fs.readFileSync(html, 'utf8'), cut = (a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); if (i < 0 || j < 0) throw new Error('找不到分析程式：' + a); return s.slice(i, j); };
  const line = p => { const l = s.split('\n').find(x => x.trimStart().startsWith(p)); if (!l) throw new Error('找不到：' + p); return l; };
  const src = [line('const P ='), line('const round ='), line('const FEE ='), line('const word ='), 'let AN = null;', cut('/* ---------- 分析 ---------- */', 'function anHTML()')].join('\n');
  return new Function(src + '\nreturn {study, trend, midPlan, range, avg, P, round, pc, word, FEE, k8Sum, k8In, k8Way};')();
}
export const rows = a => a.map(x => ({t: x[0] * 1000, o: x[1], h: x[2], l: x[3], c: x[4], v: x[5]}));
export const stock = j => { const d = rows(j.d); return {d, h: rows(j.h), closed: j.closed, stat: 's', vol: j.closed ? d : d.slice(0, -1), volName: '日 K '}; };
