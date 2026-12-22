// Run with node btc-signal/tools/test-desk.mjs. No network or secrets.
import assert from 'node:assert/strict';
import '../desk/core.js';
import '../desk/sample.js';
import {load,stock} from './engine.mjs';
const C=globalThis.DeskCore,H=globalThis.HIST;
const from=Date.parse('2026-03-02')/1000,until=Date.parse('2026-12-22')/1000;
const bars=C.symbols.map(s=>C.prepare(H.data[s],until));
const V2=load(new URL('../trade-desk-v2.html',import.meta.url));
assert.deepEqual([H.orig.SOXX.win,H.orig.SOXX.n],[5,6]);
assert.equal(V2.study(stock(H.data.SOXX)).hist.n,6);
assert.equal(bars.length,12);
assert.deepEqual(C.exitAt({side:1,stop:90,target:110},{o:88,h:120,l:86}),[88,'跳空停損']);
assert.deepEqual(C.exitAt({side:-1,stop:110,target:90},{o:112,h:120,l:86}),[112,'跳空停損']);
assert.deepEqual(C.exitAt({side:1,stop:90,target:110},{o:100,h:120,l:86}),[90,'同根先停損']);
assert.deepEqual(C.exitAt({side:-1,stop:110,target:90},{o:85,h:120,l:81}),[90,'停利']);
assert.throws(()=>C.prepare({...H.data.MU,h:H.data.MU.h.slice().reverse()}));
for(const B of bars){
 const j=H.data[B.sym];
 for(const [i,b] of B.h.entries()){
  if(b.di>=0)assert.ok(B.d[b.di].e<=b.e);
  if(i>0)assert.ok(B.h[i-1].e<=b.t);
 }
 // A future quote must not affect any already closed candle.
 const end=B.h.at(-2).e,before=C.prepare(j,end),copy=structuredClone(j);
 copy.h.at(-1)[2]*=1.5;
 assert.deepEqual(before.h,C.prepare(copy,end).h);
 assert.equal(C.freshness(B,until+10*C.day),'待更新');
 const a=C.review(B);assert.equal(new Set(a.events.map(x=>x.key)).size,a.events.length);
}
const stats={};
for(const m of ['guard','base','filtered','enhanced','short']){
 const group=bars.map(b=>C.run(b,m,from,until));
 for(const g of group){
  let prev=0;
  for(const p of g.trades){
   assert.ok(p.time>=p.signal&&p.time>=prev&&p.end>p.time&&p.size>0&&p.size<=1);
   assert.ok(p.risk>0&&p.entry>0&&p.end<=until);
   assert.ok(Math.abs(p.r-((p.price-p.entry)*p.side-.0008*(p.entry+p.price))/p.entry)<1e-10);
   prev=p.end;
  }
 }
 const q=C.summarize(group);stats[m]=q;
 console.log(m,q.n,q.w,q.exp,q.ret,q.dd);
}
assert.equal(stats.guard.n,89);assert.equal(stats.guard.w,39);assert.equal(stats.guard.exp,stats.base.exp);
assert.equal(stats.guard.dd.toFixed(5),'-0.03350');assert.equal(stats.base.dd.toFixed(5),'-0.10001');
assert.ok(stats.enhanced.exp<0);
const candidate={key:'a',signal:9000,time:9100,s:'MU',type:'收盤候選'};
const entered={...candidate,key:'b',type:'模擬進場'};
const stop={...candidate,key:'c',time:9800,type:'停損'};
assert.deepEqual(C.unseen([candidate,entered,entered,stop],{},10000),[entered,stop]);
assert.deepEqual(C.unseen([entered,stop],{b:9200},10000),[stop]);
assert.deepEqual(C.unseen([candidate],{},15000),[]);
assert.deepEqual(C.unseen([stop],{},9500),[]);
console.log('OK');
