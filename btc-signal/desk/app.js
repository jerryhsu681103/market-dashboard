(function deskUI(){
'use strict';
const C=DeskCore,S=C.symbols,H=HIST,$=id=>document.getElementById(id);
const offline=document.body.classList.contains('offline');
const storeRead=k=>{try{return localStorage.getItem('tr3.'+k)}catch{}};
const storeWrite=(k,x)=>{try{localStorage.setItem('tr3.'+k,x)}catch{}};
const signed=(x,n=2)=>x==null||!isFinite(x)?'—':(x>0?'+':'')+x.toFixed(n);
const pct=(x,n=2)=>x==null?'—':signed(100*x,n)+'%';
const price=(x,n=2)=>x==null||!isFinite(x)?'—':x.toLocaleString('en-US',{maximumFractionDigits:n,minimumFractionDigits:n});
const colors=x=>x>0?'up':x<0?'dn':'muted',dir=x=>x>0?'偏多':x<0?'偏空':'中性';
const tag=(txt,x=0)=>`<span class="tag ${colors(x)}">${txt}</span>`;
const fmtDate=t=>new Date(t*1000).toLocaleString('sv-SE',{hourCycle:'h23',timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).slice(5).replace('-','/');
const sym=s=>s==='BTCUSDT'?'BTC':s;
const names=['半導體 ETF','美光科技','SanDisk','輝達','台積電 ADR','SK 海力士','Bloom Energy','SpaceX','特斯拉','Alphabet C','那斯達克 100 ETF','幣安永續合約'];
const modeNames={guard:'風控版',base:'中線基準',filtered:'指標過濾',enhanced:'ATR 實驗',short:'短線對照'};
const modes=Object.keys(modeNames);
const tabs=['market','test','alerts','rules'];
const hist=Object.fromEntries(S.map(s=>[s,C.prepare(H.data[s],H.data[s].at)]));
const feed={},bad={},watchCache={};
let selected=S.includes(storeRead('symbol'))?storeRead('symbol'):'SOXX',tf='h',len=72,screen='market',loading=false,loaded=false,last=0,allTrades=[],points=[],cursor=-1;
function theme(light){
 document.documentElement.classList.toggle('light',light);
 $('theme').innerHTML=`<svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" fill="none" stroke-width="1.7">${light?'<path d="M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z"/>':'<circle cx="12" cy="12" r="4"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4M4 4l3 3M17 17l3 3M4 20l3-3M17 7l3-3"/>'}</svg>`;
}
theme(storeRead('theme')==='light');
$('theme').onclick=()=>{const l=!document.documentElement.classList.contains('light');theme(l);storeWrite('theme',l?'light':'dark')};
const option=(value,label)=>`<option value="${value}">${label}</option>`;
$('scope').innerHTML+=S.map(s=>option(s,sym(s))).join('');
$('model').innerHTML=modes.map(m=>option(m,modeNames[m])).join('');
const mobile=document.createElement('select');mobile.id='mobile';mobile.setAttribute('aria-label','切換商品');document.querySelector('.layout').before(mobile);
mobile.onchange=()=>choose(mobile.value);
const valid=s=>feed[s]&&!bad[s]&&C.freshness(feed[s])!=='待更新';
const ref=s=>valid(s)?feed[s]:null;
const liveState=s=>!valid(s)?null:(watchCache[s]??=C.review(feed[s]));
const change=b=>b.q/previous(b).c-1;
const previous=b=>b.d.at(-1).e<b.h.at(-1).e||b.partial?b.d.at(-1):b.d.at(-2);
function spark(b){
 const a=b.d.slice(-20).map(t=>t.c),lo=Math.min(...a),hi=Math.max(...a),pts=a.map((v,i)=>`${i*4},${25-22*(v-lo)/(hi-lo||1)}`).join(' '),c=a.at(-1)>=a[0]?'var(--mint)':'var(--rose)';
 return `<svg viewBox="0 0 76 28" class="spark" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,28 ${pts} 76,28" fill="${c}" opacity=".08"/><polyline points="${pts}" stroke="${c}" stroke-width="1.5" fill="none" stroke-linejoin="round"/></svg>`;
}
function choose(s){
 if(!S.includes(s))return;
 selected=s;storeWrite('symbol',s);cursor=-1;
 if(screen!=='market')location.hash='market';else market();
 if(innerWidth<=900)$('mobile').scrollIntoView({block:'start',behavior:'smooth'});
}
const symbolLink=s=>`<button class="pick" data-s="${s}">${sym(s)}</button>`;
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 const k=b.dataset;
 if(k.s)choose(k.s);
 if(k.tf||k.n){tf=k.tf||tf;len=Number(k.n)||len;cursor=-1;detail()}
 if(k.scope){$('scope').value=k.scope;test();scrollTo({top:0,behavior:'smooth'})}
 if(k.model){$('model').value=k.model;test()}
});
function market(){
 const ok=S.filter(valid),long=ok.filter(s=>feed[s].h.at(-1).guard>0).length,short=ok.filter(s=>feed[s].h.at(-1).guard<0).length;
 $('summary').innerHTML=`12 檔監控　<span class="up">偏多 ${long}</span>　<span class="dn">偏空 ${short}</span>　觀望 ${ok.length-long-short}　${ok.length<12?`<span class="gold">${loading?'載入中':'待更新'} ${12-ok.length}</span>`:''}`;
 $('stamp').textContent=loading?'正在核對行情…':last?'台北 '+fmtDate(last)+' 檢查 · 每 5 分鐘':'尚未連線';
 $('refresh').disabled=loading;
 const f=$('filter').value;
 mobile.innerHTML=S.map((s,i)=>option(s,`${sym(s)}　${names[i]}　${valid(s)?pct(change(feed[s])):'待更新'}`)).join('');mobile.value=selected;
 $('watch').innerHTML=S.map(s=>{
  const b=ref(s),ch=b?change(b):null,u=b?.h.at(-1).guard;
  if(f==='up'&&u!==1||f==='dn'&&u!==-1||f==='bad'&&b||f==='pos'&&!liveState(s)?.position)return '';
  return `<button data-s="${s}" class="listrow ${selected===s?'selected':''}" aria-pressed="${selected===s}"><span>${sym(s)}</span><span>${b?spark(b):'—'}</span><span>${b?price(b.q,s==='BTCUSDT'?0:2):'—'}</span><span class="${colors(ch)}">${b?pct(ch):loading?'…':'待更新'}</span></button>`;
 }).join('')||'<div class="empty">沒有符合的商品</div>';
 detail();
}
$('filter').onchange=market;
function tile(label,val,subtitle='',cls='',bar=null){
 return `<div><small>${label}</small><b class="${cls}">${val}</b>${bar==null?'':`<span class="bar ${cls}"><i style="width:${Math.min(100,Math.max(0,bar))}%"></i></span>`}<em>${subtitle}</em></div>`;
}
function detail(){
 const s=selected,b=ref(s),a=b||feed[s]||hist[s],x=a.h.at(-1),z=a.d.at(-1),ch=b?change(b):null,v=liveState(s);
 $('quote').innerHTML=`<div class="row"><span class="ticker">${sym(s)}</span><span class="quoteName">${names[S.indexOf(s)]} · ${a.coin?'USDT':'USD'}</span></div><div class="row quoteInfo"><span class="big">${b?price(b.q):'—'}</span>${b?`<b class="${colors(ch)}">${signed(b.q-previous(b).c)}　${pct(ch)}</b>${tag(C.freshness(b))}`:tag(loading?'核對中':'暫停訊號')}</div>`;
 $('notice').textContent=b?'':(loading?'載入中，先顯示歷史圖表。':'資料延遲或暫時無法取得。已隱藏報價與交易訊號，僅顯示歷史圖表。');
 document.querySelectorAll('[data-tf]').forEach(n=>n.classList.toggle('on',n.dataset.tf===tf));
 document.querySelectorAll('[data-n]').forEach(n=>n.classList.toggle('on',+n.dataset.n===len));
 const t=a[tf].at(-1);
 $('legend').innerHTML=`<span><i></i>MA25　${price(t.ma)}</span><span>成交量 ${vol(t.v)}</span>`;
 $('end').textContent=(b?'行情 ':'歷史 ')+fmtDate(a.at)+' · 台北';
 const why=[];
 if(!x.trend)why.push('4 小時方向不明');
 if(!x.dt)why.push('日線方向不明');
 if(x.dt*x.trend<0)why.push('兩個週期方向相反');
 if(x.trend&&x.dt===x.trend&&!x.base)why.push('停損距離不合規');
 if(x.base&&!x.strong)why.push('量能、動能或波動條件未全數成立，降低模擬部位');
 const label=x.guard?`中線${dir(x.guard)}`:'觀望';
 const stance=x.guard?(x.strong?'符合較高風險預算':'採較低風險預算'):'等待方向與停損條件一致';
 $('readout').innerHTML=`<div class="row between"><div class="row"><h2>收盤訊號</h2>${tag(b?label:'歷史資料',b?x.guard:0)}</div><span class="muted sm">4 小時截至 ${fmtDate(x.e)} · 台北</span></div>
 <div class="tiles">${tile('日線 / 4 小時',dir(x.dt)+' / '+dir(x.trend),'MA25 方向',colors(x.dt===x.trend?x.dt:0))}${tile('MACD 柱',signed(x.hist,3),'12 / 26 / 9',colors(x.hist))}${tile('RSI 14',price(x.rsi,1),x.rsi>70?'高於 70':x.rsi<30?'低於 30':'30 至 70 之間',colors(x.rsi-50),x.rsi)}${tile('同時段量比',x.vr==null?'—':price(x.vr)+'×','前 20 期均量',x.vr>=1?'up':'muted',x.vr*50)}${tile('ATR 14',price(x.atr),'占收盤 '+price(100*x.atr/x.c)+'%')}</div>
 <p>${b?`${why.join('，')||stance}。${x.guard?'':'暫無新進場條件。'}${v.position?'已有模擬部位，依原停損及停利追蹤。':''}`:'等待行情恢復後再評估。'} 圖表只畫已收盤 K 線，盤中報價可能不同。</p>`;
 const p=v?.position||v?.next;
 $('risk').innerHTML=`<div class="row between"><h2>${v?.position?'模擬持倉':v?.next?'收盤候選':'風險檢查'}</h2><a class="sm" href="#alerts">查看訊號紀錄</a></div>`+
 (p?`<div class="tiles">${tile('方向',p.side>0?'多方':'空方',v.position?'模型追蹤':'等待開盤',colors(p.side))}${tile(v.position?'進場價':'參考收盤',price(p.entry))}${tile('停損參考',price(p.stop),'','dn')}${tile('停利參考',price(p.target),'','up')}${tile('單筆預算',price((p.budget||(x.strong ? .0025 : .00125))*100,3)+'%','占初始組合')}</div><p>${v.position?'此為歷史訊號重建的模擬交易，與個人實際持倉分開。':'需依次根開盤價重算，跳空可能使計畫失效。'}</p>`:
 `<p>${b?'目前沒有模擬持倉。前 20 根區間為 '+price(x.low)+' 至 '+price(x.high)+'。':'來源恢復前暫停產生新事件。'}</p>`)+`<p><a href="trade-desk-v2.html#${s}" target="_blank" rel="noopener">開啟 ${sym(s)} 原版計畫、持倉與日誌</a></p>`;
 draw();
}
const vol=n=>n>1e6?price(n/1e6,1)+'M':n>1e3?price(n/1e3,1)+'K':price(n,0);
const line=(x1,y1,x2,y2,stroke='var(--line)',w=1,dash='')=>`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${w}" ${dash?'stroke-dasharray="'+dash+'"':''}/>`;
const textAt=(x,y,t,c='var(--mut)',anchor='middle')=>`<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="Arial,sans-serif" font-size="12" fill="${c}">${t}</text>`;
function draw(){
 const el=$('chart'),w=el.clientWidth,h=el.clientHeight;if(!w||!h)return;
 const a=(ref(selected)||feed[selected]||hist[selected])[tf].slice(-len);
 const high=Math.max(...a.map(x=>Math.max(x.h,x.ma||0))),low=Math.min(...a.map(x=>Math.min(x.l,x.ma||Infinity))),range=high-low||1;
 const right=w-(high>9999?72:57),bottom=h-24,base=bottom-h*.2,height=base-24,step=right/a.length;
 const y=v=>10+height*(high-v)/range,vm=Math.max(1,...a.map(x=>x.v));
 const lastBar=a.at(-1);let content='',ma=[],lastY=y(lastBar.c);
 for(let k=0;k<=4;k++){
  const v=low+k*range/4,yy=y(v);
  content+=line(0,yy,right,yy)+ (Math.abs(yy-lastY)>16?textAt(w-2,yy+4,price(v,high>9999?0:2),'var(--mut)','end'):'');
 }
 const ticks=w<520?4:7;
 for(let j=0;j<ticks;j++){
  const i=Math.round(j*(a.length-1)/(ticks-1)),xx=(i+.5)*step;
  content+=line(xx,5,xx,bottom,'var(--line)',.65,'3 4')+textAt(Math.max(21,Math.min(right-19,xx)),h-4,C.ymd(a[i].t).slice(5).replace('-','/'));
 }
 points=a.map((b,i)=>{
  const x=(i+.5)*step,c=b.c>=b.o?'var(--mint)':'var(--rose)',width=Math.max(1,step*.69),v=(bottom-base-4)*b.v/vm;
  content+=line(x,y(b.h),x,y(b.l),c,1.15)+`<rect x="${x-width/2}" y="${y(Math.max(b.o,b.c))}" width="${width}" height="${Math.max(1,Math.abs(y(b.o)-y(b.c)))}" fill="${c}"/><rect x="${x-width/2}" y="${bottom-v}" width="${width}" height="${v}" fill="${c}" opacity=".47"/>`;
  if(b.ma)ma.push(x+','+y(b.ma));return {x,y:y(b.c),b};
 });
 const lc=lastBar.c>=lastBar.o?'var(--mint)':'var(--rose)';
 content+=`<polyline points="${ma.join(' ')}" fill="none" stroke="var(--amber)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`+line(0,lastY,right,lastY,lc,1,'4 4')+`<rect x="${right}" y="${lastY-10}" width="${w-right}" height="20" rx="3" fill="${lc}"/>`+textAt((right+w)/2,lastY+4,price(lastBar.c,high>9999?0:2),'var(--bg)');
 el.innerHTML=`<svg viewBox="0 0 ${w} ${h}">${content}<g id="cross"></g></svg>`;showCross(cursor);
}
function showCross(i){
 const u=points[i]||points.at(-1);if(!u||!$('cross'))return;
 const {x,y,b}=u;
 $('cross').innerHTML=i>=0?line(x,0,x,$('chart').clientHeight-19,'var(--txt)',1,'3 3')+`<circle cx="${x}" cy="${y}" r="4" stroke="var(--bg)" fill="var(--txt)"/>`:'';
 $('ohlc').textContent=(i>=0?fmtDate(b.e)+'　':'')+`開 ${price(b.o)}　高 ${price(b.h)}　低 ${price(b.l)}　收 ${price(b.c)}`;
 $('legend').innerHTML=`<span><i></i>MA25　${price(b.ma)}</span><span>成交量 ${vol(b.v)}</span>`;
}
$('chart').onpointermove=e=>{
 if(points.length<2)return;
 const left=e.clientX-$('chart').getBoundingClientRect().left;
 cursor=Math.max(0,Math.min(points.length-1,Math.floor(left/(points[1].x-points[0].x))));showCross(cursor);
};
$('chart').onpointerleave=()=>{cursor=-1;showCross(-1)};
$('chart').onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();cursor=Math.max(0,Math.min(points.length-1,(cursor<0?points.length-1:cursor)+(e.key==='ArrowLeft'?-1:1)));showCross(cursor)}};

const table=(headers,rows,tall=false)=>`<div class="scroll ${tall?'tall':''}"><table><thead><tr>${headers.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
const row=(v,sel=false)=>`<tr${sel?' class="sel"':''}>${v.map(x=>`<td>${x}</td>`).join('')}</tr>`;
const signCell=(v,n=2)=>`<span class="${colors(v)}">${pct(v,n)}</span>`;
const pctAbs=v=>v==null?'—':price(v*100,1)+'%';
const statHead=['已平倉','勝率','盈虧比','獲利因子','平均每筆','最大回撤','組合報酬','未平倉'];
const cells=a=>[a.n,pctAbs(a.win),price(a.pl),price(a.pf),signCell(a.exp,3),a.n||a.open?pct(a.dd):'—',a.n||a.open?signCell(a.ret):'—',a.open];
const records=(g,until)=>g.flatMap(r=>r.trades.concat(r.position?[{...r.position,end:null,why:'未平倉'}]:[])).sort((a,b)=>b.time-a.time);
function showCurves(series,start,end){
 const w=$('curves').clientWidth||800,h=242;
 const vals=series.flatMap(s=>s.stats.curve.map(x=>x[1]));
 const hi=Math.max(0.005,...vals),lo=Math.min(-.005,...vals),r=w-54,l=8;
 const X=t=>l+(r-l)*(t-start)/(end-start),Y=y=>10+202*(hi-y)/(hi-lo);
 let html='';
 for(let i=0;i<=4;i++){const v=lo+(hi-lo)*i/4;html+=line(l,Y(v),r,Y(v))+textAt(w-1,Y(v)+4,price(100*v,1)+'%','var(--mut)','end');}
 html+=line(l,Y(0),r,Y(0),'var(--mut)',1,'5 5');
 const count=w<600?4:7;
 for(let i=0;i<count;i++){
  const t=start+(end-start-1)*i/(count-1);
  html+=textAt(Math.max(21,X(t)),235,C.ymd(t).slice(5).replace('-','/'));
 }
 for(const s of series){
  const points=[[start,0],...s.stats.curve,[end,s.stats.ret]].map(([t,v])=>X(t).toFixed(2)+','+Y(v).toFixed(2)).join(' ');
  html+=`<polyline points="${points}" stroke="${s.color}" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
 }
 $('curves').innerHTML=`<div class="curveKey"><b>累積損益率</b><div>${series.map(s=>`<span style="color:${s.color}">● ${modeNames[s.m]} ${pct(s.stats.ret)}</span>`).join('　')}</div></div><div class="chart"><svg role="img" aria-label="固定本金下的累積損益率" viewBox="0 0 ${w} ${h}">${html}</svg></div>`;
}
function test(){
 const scope=$('scope').value,period=$('period').value,fee=Number($('cost').value)/10000,m=$('model').value;
 const a=scope==='all'?S:scope==='stocks'?S.slice(0,-1):[scope];
 const start=Date.parse(period==='late'?'2026-09-01':'2026-03-02')/1000,until=Date.parse(period==='early'?'2026-09-01':'2026-12-22')/1000;
 const groups={},summaries={};
 for(const k of modes){groups[k]=a.map(s=>C.run(hist[s],k,start,until,fee));summaries[k]=C.summarize(groups[k]);}
 const v=summaries[m],g=groups[m];
 $('stats').innerHTML=`<div class="tiles">${tile('組合報酬',pct(v.ret),'含期末估值',colors(v.ret))}${tile('最大回撤',pct(v.dd),'按收盤估值','dn')}${tile('已平倉',v.n+' 筆','另有 '+v.open+' 筆未平倉')}${tile('勝率',pctAbs(v.win),v.w+' 筆獲利')}${tile('盈虧比',price(v.pl),'均賺 ÷ 均賠')}${tile('平均每筆',pct(v.exp,3),'扣成本後名目報酬',colors(v.exp))}</div>`;
 const other=m==='base'?'guard':'base';showCurves([{m:other,stats:summaries[other],color:'var(--sky)'},{m,stats:v,color:'var(--lime)'}],start,until);
 $('metrics').innerHTML=table(['模型',...statHead],modes.map(k=>row([`<button class="pick" data-model="${k}">${modeNames[k]}</button>`,...cells(summaries[k])],k===m)));
 $('explain').innerHTML=`<b>${modeNames[m]}</b>　${v.skip} 次候選因開盤風險不符而跳過。${v.n<30?'樣本少於 30 筆，統計不穩定。':''}各段從空手開始。逐筆均值不含未平倉，組合績效包含浮動損益及部位權重。獲利因子為獲利總額除以虧損絕對總額，依等額名目報酬加總。<a href="#rules">查看完整假設與限制</a>`;
 $('bySym').innerHTML=table(['代號',...statHead.map(x=>x==='組合報酬'?'單檔報酬':x)],g.map(x=>row([`<button class="pick" data-scope="${x.sym}">${sym(x.sym)}</button>`,...cells(C.summarize([x]))])));
 allTrades=records(g,until);
 $('trades').innerHTML=allTrades.length?table(['代號','方向','進場時間（台北）','進場','停損','停利','出場時間（台北）','出場','原因','淨報酬','報酬 R'],allTrades.map(t=>row([sym(t.sym),t.side>0?'多':'空',fmtDate(t.time),price(t.entry),price(t.stop),price(t.target),t.end?fmtDate(t.end):'—',price(t.price),t.why,signCell(t.r),price(t.R)])),true):'<div class="empty">此區間沒有交易</div>';
 $('csv').disabled=!allTrades.length;
}
$('csv').onclick=()=>{
 const m=$('model').value;
 const lines=[['策略','單邊成本bp','代號','方向','訊號UTC','進場UTC','進場價','停損','停利','出場確認UTC','出場價','原因','名目淨報酬%','報酬R','分配本金使用%','單檔已實現貢獻%'],...allTrades.map(t=>[modeNames[m],$('cost').value,t.sym,t.side>0?'多':'空',new Date(t.signal*1000).toISOString(),new Date(t.time*1000).toISOString(),t.entry,t.stop,t.target,t.end?new Date(t.end*1000).toISOString():'',t.price??'',t.why,t.end?t.r*100:'',t.R??'',100*t.size,t.end?t.net*100:''])];
 const a=document.createElement('a');a.download=`交易明細_${m}_${$('scope').value}_${$('period').value}.csv`;
 a.href=URL.createObjectURL(new Blob(['\uFEFF'+lines.map(r=>r.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
};
['model','cost','period','scope'].forEach(k=>$(k).onchange=test);
function rules(){
 $('legacy').innerHTML=table(['代號','原始回測首日','平倉筆數','勝筆','勝率','單份平均報酬'],S.map(s=>{const x=H.orig[s];return row([sym(s),C.ymd(x.from/1000),x.n,x.win,pctAbs(x.win/x.n),signCell(x.avg/100)])}));
 const diffs=S.flatMap(s=>H.obs[s].map(([d,p,q])=>row([sym(s),d,price(p,4),price(q,4),signCell(q/p-1)])));
 $('mismatches').textContent=diffs.length;
 $('quality').innerHTML=table(['代號','市場日','分段收價','日線收價','差異'],diffs);
}
function alerts(){
 const ok=S.filter(valid),events=ok.flatMap(s=>liveState(s).events).sort((a,b)=>b.time-a.time);
 $('check').disabled=loading;
 $('eventStatus').textContent=(loading?'檢查中，請等候。':'已檢查 '+fmtDate(last)+'，')+`可用 ${ok.length}/12 檔。`+(ok.length<12?'暫停 '+S.filter(s=>!valid(s)).map(sym).join('、')+'。':'')+'交易均為模擬。';
 $('events').innerHTML=events.length?table(['代號','確認時間（台北）','方向','事件','參考價','停損','停利','識別碼'],events.map(t=>row([symbolLink(t.s),fmtDate(t.time),t.side>0?'多':'空',(t.provisional?'盤中觸價 · ':'')+t.type,price(t.price),price(t.stop),price(t.target),t.key]))):`<div class="empty">${loading?'行情核對中':ok.length?'可用標的近 7 天沒有新事件':'資料尚未就緒'}</div>`;
 $('positions').innerHTML=table(['代號','行情時間（台北）','收盤方向','模型狀態','參考進場','停損','停利','報價'],S.map(s=>{
  const b=ref(s),v=liveState(s),p=v?.position||v?.next,x=b?.h.at(-1);
  return row([symbolLink(s),b?fmtDate(b.at):'—',x?tag(x.guard?dir(x.guard):'觀望',x.guard):'—',!b?'待更新':p?(v.position?'模擬持有':'收盤候選')+(p.side>0?'多方':'空方'):'空手',price(p?.entry),price(p?.stop),price(p?.target),price(b?.q)]);
 }));
}
function render(){
 if(screen==='market')market();if(screen==='alerts')alerts();if(screen==='test')test();if(screen==='rules')rules();
}
const base='https://raw.githubusercontent.com/jerryhsu681103/market-dashboard/';
async function get(url,headers={}){
 const r=await fetch(url,{headers,signal:AbortSignal.timeout(12500),cache:'no-store'});
 if(!r.ok)throw Error('HTTP '+r.status);return r.json();
}
async function tail(){
 try{const j=await get('https://api.github.com/repos/jerryhsu681103/market-dashboard/contents/live.json?ref=live',{Accept:'application/vnd.github.raw+json'});if(j.tail)return j.tail;}catch{}
 try{return (await get(base+'live/live.json?t='+Math.floor(Date.now()/60000))).tail||{}}catch{return {}}
}
async function btc(){
 const k=async(tf,n)=>{const rows=await get('https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval='+tf+'&limit='+n);return rows.map(a=>[a[0]/1000,...a.slice(1,6).map(Number)])};
 const [h,d]=await Promise.all([k('4h',1500),k('1d',400)]);
 if(h.at(-1)[0]+14400<=Date.now()/1000||d.at(-1)[0]+86400<=Date.now()/1000)throw Error('延遲');
 return {sym:'BTCUSDT',at:Math.floor(Date.now()/1000),closed:false,h,d};
}
const noticeSetting=()=>'Notification' in window&&Notification.permission==='granted'&&storeRead('desktop')==='on';
function displaySetting(){
 const btn=$('desktop');
 const support=('Notification' in window)&&window.isSecureContext;
 btn.disabled=!support||Notification.permission==='denied';
 btn.textContent=!support?'瀏覽器不支援系統通知':Notification.permission==='denied'?'系統通知已封鎖':noticeSetting()?'關閉系統通知':'開啟系統通知';
 btn.setAttribute('aria-pressed',String(noticeSetting()));
}
$('desktop').onclick=async()=>{
 try{
  if(noticeSetting())storeWrite('desktop','off');
  else if(await Notification.requestPermission()==='granted')storeWrite('desktop','on');
  displaySetting();
 }catch{$('desktop').textContent='無法授權，仍可看站內提醒'}
};
$('dismiss').onclick=()=>{$('newEvents').hidden=true;document.title='交易紀律台 · 行情與策略回測'};
function publishEvents(){
 const now=Math.floor(Date.now()/1000);
 let seen={};
 try{seen=JSON.parse(storeRead('seen')||'{}')||{}}catch{}
 const all=S.filter(valid).flatMap(s=>liveState(s).events);
 const fresh=C.unseen(all,seen,now);
 for(const e of all)if(!seen[e.key])seen[e.key]=now;
 storeWrite('seen',JSON.stringify(Object.fromEntries(Object.entries(seen).filter(([,t])=>t>=now-8*86400))));
 if(!fresh.length)return;
 const title='交易紀律台 · '+fresh.length+' 筆模擬事件';
 const body=fresh.map(e=>`${sym(e.s)} ${e.side===1?'多':'空'}方 ${e.provisional?'盤中觸價 · ':''}${e.type} ${price(e.price)}（${fmtDate(e.time)}）`).join('　');
 $('newText').textContent=body;
 $('newEvents').hidden=false;
 document.title=title;
 if(noticeSetting())try{
  const n=new Notification(title,{body,tag:'tr3-'+fresh[0].key});
  n.onclick=()=>{window.focus();location.hash='alerts';n.close()};
 }catch{$('desktop').textContent='此裝置僅支援站內提醒'}
}
displaySetting();

async function refresh(){
 if(offline||loading)return;
 loading=true;render();
 const tails=tail(),t=Math.floor(Date.now()/300000);
 await Promise.all(S.map(async s=>{
  try{
   let j;
   if(s==='BTCUSDT')j=await btc();
   else{const raw=await get(base+'kdata/'+s+'.json?t='+t);j=C.join(raw,(await tails)[s])}
   if(j.sym!==s)throw Error('商品不符');
   const data=C.prepare(j);
   if(!feed[s]||data.at>=feed[s].at)feed[s]=data;
   bad[s]=false;delete watchCache[s];
  }catch{bad[s]=true}
 }));
 loading=false;loaded=true;last=Date.now()/1000;render();publishEvents();
}
$('refresh').onclick=$('check').onclick=refresh;
function route(){
 let r=location.hash.slice(1);const ticker=r.toUpperCase()==='BTC'?'BTCUSDT':r.toUpperCase();
 if(S.includes(ticker)){selected=ticker;r='market'}
 if(!tabs.includes(r))r='market';
 if(offline&&['market','alerts'].includes(r))r='test';
 screen=r;
 tabs.forEach(k=>$(k).hidden=k!==r);
 document.querySelectorAll('nav a').forEach(a=>{a.classList.toggle('active',a.hash==='#'+r);if(a.hash==='#'+r)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')});
 scrollTo(0,0);
 if(!offline&&!loaded&&!loading)refresh();else render();
}
window.addEventListener('hashchange',route);
let resize;
window.addEventListener('resize',()=>{clearTimeout(resize);resize=setTimeout(()=>{if(screen==='market')draw();if(screen==='test')test()},150)});
if(!offline){
 setInterval(()=>{if((!document.hidden||noticeSetting())&&Date.now()/1000-last>=295)refresh()},15000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){if(Date.now()/1000-last>=295)refresh();else render()}});
}
route();
})();
