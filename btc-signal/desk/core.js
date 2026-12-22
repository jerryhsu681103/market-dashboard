/* Same deterministic rules in the historical runner and the browser. UTC seconds. */
(() => {
'use strict';
const day=86400, hour=3600, mean=(xs)=>xs.reduce((s,x)=>s+x,0)/xs.length;
const ymd=t=>new Date(t*1000).toISOString().slice(0,10);
const early=new Set(['2025-07-03','2025-11-28','2025-12-24','2026-11-27','2026-12-24','2027-11-26','2028-07-03','2028-11-24']);
const symbols=['SOXX','MU','SNDK','NVDA','TSM','SKHY','BE','SPCX','TSLA','GOOG','QQQ','BTCUSDT'];
function flatten(arr) {
 let p=0;
 return arr.map(([t,o,h,l,c,v])=>{
  if(![t,o,h,l,c,v].every(Number.isFinite)||t<=p||l<=0||h<Math.max(o,c)||l>Math.min(o,c)||v<0)throw Error('行情格式或順序異常');
  p=t;return {t,o,h,l,c,v};
 });
}
function trend(a,i) {
 if(i<29)return 0;
 const x=a[i],y=a[i-5];
 return x.c>x.ma&&x.ma>y.ma?1:x.c<x.ma&&x.ma<y.ma?-1:0;
}
function indicators(a) {
 let u=0,v=0,atr=0,fast=0,slow=0,sig=0;
 const volumes={};
 for(let i=0;i<a.length;i++){
  const x=a[i],c=x.c,prev=i?a[i-1].c:c,z=c-prev;
  const tr=Math.max(x.h-x.l,Math.abs(x.h-prev),Math.abs(x.l-prev));
  fast=i?fast+2/13*(c-fast):c;slow=i?slow+2/27*(c-slow):c;
  x.mac=fast-slow;sig+=.2*(x.mac-sig);x.hist=x.mac-sig;x.dea=sig;
  if(i){
   u=(i>14?u*13/14:u)+Math.max(0,z)/14;
   v=(i>14?v*13/14:v)+Math.max(0,-z)/14;
  }
  atr=(i>=14?atr*13/14:atr)+tr/14;
  x.atr=i>=13?atr:null;
  x.rsi=i>=14?(u+v?100*u/(u+v):50):null;
  x.ma=i>=24?mean(a.slice(i-24,i+1).map(b=>b.c)):null;
  x.trend=trend(a,i);
  const q=volumes[x.slot]??=[];
  x.vr=q.length===20&&mean(q)>0?x.v/mean(q):null;
  q.push(x.v);if(q.length>20)q.shift();
 }
 return a;
}
function prepare(j,until=Date.now()/1000){
 const coin=j.sym==='BTCUSDT',at=Math.min(j.at,until);
 if(!Number.isFinite(at)||!symbols.includes(j.sym))throw Error('來源不符');
 const daily=flatten(j.d),intra=flatten(j.h),ends=new Map();
 daily.forEach((x,i)=>{
  x.slot=0;x.e=x.t+(coin?day:(early.has(ymd(x.t))?13:16)*hour);
  ends.set(ymd(x.t),x.e);
  x.done=x.e<=at&&(i<daily.length-1||coin||j.closed===true);
 });
 intra.forEach((x,i)=>{
  const end=ends.get(ymd(x.t));
  if(!coin&&!end)throw Error('缺少當日日線');
  x.slot=coin?Math.floor(x.t%day/(4*hour)):(x.t%day>=17*hour?1:0);
  x.e=coin?x.t+4*hour:Math.min(end,x.t+4*hour);
  x.done=x.e<=at&&(i<intra.length-1||coin||j.closed===true||x.e<end);
 });
 const d=indicators(daily.filter(x=>x.done)),h=indicators(intra.filter(x=>x.done));
 if(d.length<30||h.length<42)throw Error('完整 K 線不足');
 let k=-1;
 for(const [i,x] of h.entries()){
  while(k+1<d.length&&d[k+1].e<=x.e)k++;
  const y=d[k],p=x.trend;
  x.di=k;x.dt=y?.trend||0;x.dv=coin?x.vr:y?.vr;
  const span=h.slice(Math.max(0,i-20),i);
  x.low=i?Math.min(...span.map(z=>z.l)):null;x.high=i?Math.max(...span.map(z=>z.h)):null;
  const both=p&&p===x.dt;
  const s=p===1?x.low:x.high,dist=p*(x.c-s)/x.c;
  x.lev=dist>0?Math.min(10,Math.floor(.8/dist)):0;
  x.base=both&&x.lev>=5?p:0;
  x.stop=s;
  x.checks=[!!both,!!p&&p*x.hist>0,!!p&&p*(x.rsi-50)>0&&p*(x.rsi-50)<=20,x.vr!=null&&x.vr>=1,x.atr>0&&x.c>4*x.atr];
  x.enhanced=x.checks.every(Boolean)?p:0;
  x.filtered=x.enhanced&&x.base?p:0;
  x.guard=x.base;
  x.strong=!!x.enhanced&&dist*x.c>=x.atr;
  const volBar=coin?x:y,ref=coin?h.slice(i-20,i):d.slice(k-20,k);
  x.short=!both&&p&&k>=29&&ref.length===20&&volBar.v>=1.5*mean(ref.map(b=>b.v))&&Math.sign(volBar.c-volBar.o)===p?p:0;
 }
 return {sym:j.sym,at,coin,d,h,partial:intra.at(-1).done?null:intra.at(-1),last:intra.at(-1),q:intra.at(-1).c};
}
function order(sig,mode,entry){
 const side=sig[mode];if(!side||!(entry>0))return null;
 let risk,profit;
 if(mode==='enhanced'){risk=2*sig.atr;profit=2*risk;}
 else if(mode==='short'){risk=.03*entry;profit=.04*entry;}
 else{risk=(entry-sig.stop)*side;profit=entry*1.002/sig.lev;if(risk<=0||risk/entry>.8/sig.lev)return null;}
 const stop=entry-side*risk,target=entry+side*profit;
 if(!(risk>0&&stop>0&&target>0))return null;
 return {signal:sig.e,entry,side,risk,stop,target};
}
function exitAt(pos,b,shortMode=false){
 const {side:s,stop:S,target:T}=pos;
 if(s*(b.o-S)<=0)return [b.o,'跳空停損'];
 if(s*(b.o-T)>=0)return [T,'停利'];
 if(shortMode&&b.t-pos.time>=day)return [b.o,'時間到'];
 const loss=s>0?b.l<=S:b.h>=S,win=s>0?b.h>=T:b.l<=T;
 if(loss)return [S,win?'同根先停損':'停損'];
 if(win)return [T,'停利'];
 if(shortMode&&b.e-pos.time>=day&&b.done)return [b.c,'時間到'];
 return null;
}
// Positions use fixed initial capital, no compounding. Same notional ceiling in all arms.
function run(B,mode,from,until,fee=.0008,live=false){
 const bars=B.h.filter(x=>x.e<=until);
 if(live&&B.partial&&B.partial.t<=until)bars.push(B.partial);
 const trades=[],marks=[];let position=null,net=0,skipped=0;
 for(let i=1;i<bars.length;i++){
  const b=bars[i],sig=bars[i-1];
  if(sig.e<from||sig.e>b.t)continue;
  if(!position&&sig[mode]){
   const p=order(sig,mode,b.o);
   if(p){
    // 1/12 starting equity per symbol. Account-wide risk budget is 0.125%, 0.25% or 0.5%.
    const budget=mode==='guard'?(sig.strong ? .03 : .015):.06;
    position={...p,time:b.t,sym:B.sym,budget:budget/12,size:Math.min(1,budget/(p.risk/p.entry+2*fee))};
   }
   else skipped++;
  }
  if(!position)continue;
  const p=position,hit=exitAt(p,b,mode==='short');
  const at=b.done?b.e:B.at,price=hit?hit[0]:b.c;
  const friction=fee*(1+price/p.entry),r=p.side*(price/p.entry-1)-friction;
  const value=net+p.size*r;
  if(hit){
   trades.push({...p,end:at,price,why:hit[1],r,R:r*p.entry/p.risk,net:p.size*r});
   net=value;position=null;
  }
  marks.push([at,value]);
 }
 return {sym:B.sym,trades,marks,position,skipped};
}
function summarize(group){
 const a=group.flatMap(g=>g.trades).sort((a,b)=>a.end-b.end);
 const n=a.length,win=a.filter(t=>t.r>0),loss=a.filter(t=>t.r<0);
 const w=win.length,l=loss.length,up=win.reduce((z,t)=>z+t.r,0),down=-loss.reduce((z,t)=>z+t.r,0);
 let value=1,peak=1,dd=0;
 const delta=new Map(),curve=[];
 for(const g of group){
  let old=0;
  for(const [t,v] of g.marks){delta.set(t,(delta.get(t)||0)+(v-old)/group.length);old=v;}
 }
 for(const [t,z] of [...delta].sort((a,b)=>a[0]-b[0])){
  value+=z;peak=Math.max(value,peak);dd=Math.min(dd,value/peak-1);curve.push([t,value-1]);
 }
 return {n,w,win:n?w/n:null,pl:w&&l?(up/w)/(down/l):null,pf:l?up/down:null,exp:n?(up-down)/n:null,er:n?mean(a.map(t=>t.R)):null,dd,ret:value-1,open:group.filter(x=>x.position).length,skip:group.reduce((s,g)=>s+g.skipped,0),curve};
}
function join(a,b){
 if(!b||b.at<=a.at)return a;
 const out={...a,at:b.at,closed:b.closed};
 for(const tf of ['h','d']){
  const first=b[tf][0],match=a[tf].find(x=>x[0]===first[0]);
  if(!match||Math.abs(match[4]/first[4]-1)>.01)throw Error('新舊行情未銜接');
  out[tf]=a[tf].filter(r=>r[0]<first[0]).concat(b[tf]);
 }
 return out;
}
// NY calendar controls status only. No prices are inferred for missing bars.
const nyFmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
const holidays=new Set(('2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25 2026-06-19 2026-07-03 2026-09-07 2026-11-26 2026-12-25 2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31 2027-06-18 2027-07-05 2027-09-06 2027-11-25 2027-12-24 2028-01-17 2028-02-21 2028-04-14 2028-05-29 2028-06-19 2028-07-04 2028-09-04 2028-11-23 2028-12-25').split(' '));
function freshness(B,now=Date.now()/1000){
 if(!B||B.at>now+90)return '待更新';
 if(B.coin)return now-B.at<900&&now-B.last.t<4*hour&&B.last.t<=now?'更新中':'待更新';
 const stamp=nyFmt.format(now*1000),date=stamp.slice(0,10),hm=stamp.slice(-5);
 const active=t=>![0,6].includes(new Date(t+'T00:00:00Z').getUTCDay())&&!holidays.has(t);
 if(active(date)&&hm>='09:30'&&hm<(early.has(date)?'13:00':'16:00')){
  return now-B.at<=1200&&ymd(B.last.t)===date&&(hm<'13:30'||B.last.slot===1)?'盤中':'待更新';
 }
 let last=Date.parse(date)/1000;
 if(hm<'09:30')last-=day;
 while(!active(ymd(last)))last-=day;
 return ymd(B.h.at(-1).t)===ymd(last)&&B.d.at(-1).done&&ymd(B.d.at(-1).t)===ymd(last)?'已收盤':'待更新';
}
function review(B){
 const x=B.h.at(-1),r=run(B,'guard',Date.UTC(2026,2,2)/1000,B.at,.0008,true);
 const events=[];
 const put=(p,type,time,price)=>events.push({s:B.sym,type,time,side:p.side,signal:p.signal,entry:p.entry,stop:p.stop,target:p.target,price,budget:p.budget,key:[B.sym,p.signal,type].join('-')});
 for(const p of r.trades){
  put(p,'模擬進場',p.time,p.entry);
  put(p,p.why,p.end,p.price);
  const item=events.at(-1);
  item.key=[B.sym,p.signal,'exit'].join('-');
  item.provisional=!!B.partial&&p.end===B.at;
 }
 if(r.position)put(r.position,'模擬進場',r.position.time,r.position.entry);
 // A signal needs the close. An order requires a subsequent open.
 const next=!r.position&&!B.partial&&x.guard?order(x,'guard',x.c):null;
 if(next)put({...next,budget:x.strong ? .0025 : .00125},'收盤候選',x.e,x.c);
 return {position:r.position,next,events:events.filter(e=>B.at-e.time<=7*day).sort((a,b)=>b.time-a.time)};
}

// Use stable event keys. One approach to a level can span many polling intervals.
function unseen(events,seen,now){
 const ids=new Set();
 return events.filter(e=>{
  if(e.time<=now-hour||e.time>now||Object.hasOwn(seen,e.key)||ids.has(e.key))return false;
  ids.add(e.key);
  return e.type!=='收盤候選'||!events.some(p=>p.s===e.s&&p.signal===e.signal&&p.type==='模擬進場');
 }).sort((a,b)=>a.time-b.time);
}
globalThis.DeskCore={unseen,review,freshness,day,hour,ymd,symbols,prepare,run,order,exitAt,summarize,indicators,join};
})();
