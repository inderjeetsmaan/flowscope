/* FlowScope terminal: real executed trades, market quality, and forward-only research. */
(() => {
'use strict';
const E=window.FlowEngine;
if(!E)throw Error('FlowEngine unavailable');
const $=id=>document.getElementById(id);
const VENUES=['Binance','Coinbase','Kraken','OKX','Bybit','Gate.io','Bitstamp','Bitget'];
const FRAMES=[15,30,60,180,300,900,1800,3600],frameName=s=>s===3600?'1h':s>=60?s/60+'m':s+'s';
const marketQuote=n=>['Coinbase','Kraken','Bitstamp'].includes(n)?'USD':'USDT';
const money=n=>n==null||!Number.isFinite(n)?'—':n>=1e6?'$'+(n/1e6).toFixed(2)+'M':n>=1000?'$'+(n/1e3).toFixed(1)+'K':'$'+n.toFixed(2);
const percent=n=>n==null||!Number.isFinite(n)?'—':n.toFixed(1)+'%';
const fmtPrice=n=>n==null||!Number.isFinite(n)?'—':n.toLocaleString('en-US',{maximumFractionDigits:n<10?5:2});
const fmtLocal=t=>{const n=Math.round(t);return new Date(n).toLocaleTimeString('en-GB',{hour12:false})+'.'+String(((n%1000)+1000)%1000).padStart(3,'0')};
const set=(id,value)=>{const el=$(id);if(el){const next=String(value);if(el.textContent!==next)el.textContent=next}};
const key='flowscope-research-v3',selectedKey='flowscope-asset-v3';
let asset='BTC';try{asset=localStorage.getItem(selectedKey)||'BTC'}catch{}if(!['BTC','ETH','SOL','PAXG'].includes(asset))asset='BTC';
let quote='USDT',feeds={},epoch=0,raw=[],series={USDT:[],USD:[]},buckets={USD:new Map(),USDT:new Map()},total=0,openedAt=Date.now(),lastPrint=null,references={USD:null,USDT:null},results=[],pending=null,lastIssued=0,lastResult=null;
let selected=new Set([15,30,60]),frameStreaks=Object.fromEntries(FRAMES.map(s=>[s,{side:'NONE',candidate:0,since:0}]));
let pressureStates={USD:new Map(),USDT:new Map()};
let quoteEpoch=Date.now(),lastTape=0,lastChart=0,displayVersion=0,forecastVersion=1,lastResize=0;
const PREFS='flowscope-v3-preferences', BROKER='flowscope-v3-broker', JOURNAL='flowscope-v3-journal';
let preferences={mode:'beginner',minPriceMove:0.015,brokerSymbol:'BTCUSD#'};
let broker={bid:null,ask:null,size:0.08,updatedAt:0};
let journal=[],insightLog=[],lastInsightKey='',lastInsightTime=0,lastQualityPaint=0,lastV3Render=0;
const PRICE_RESEARCH='flowscope-v3-price-research';
const HORIZONS=[10,30,60,300], priceResearch=[], researchTickGuard={last:0};
try{const saved=JSON.parse(localStorage.getItem(PRICE_RESEARCH)||'[]');if(Array.isArray(saved))priceResearch.push(...saved.filter(x=>x?.asset&&x?.quote&&x?.issuedAt).slice(-120))}catch{}
function savePriceResearch(){try{localStorage.setItem(PRICE_RESEARCH,JSON.stringify(priceResearch.slice(-120)))}catch{}}
try{const p=JSON.parse(localStorage.getItem(PREFS)||'null');if(p){preferences={...preferences,...p};if(Array.isArray(p.frames))selected=new Set(p.frames.filter(x=>FRAMES.includes(x)));if(['USD','USDT'].includes(p.quote))quote=p.quote;}}catch{}
try{const p=JSON.parse(localStorage.getItem(BROKER)||'null');if(p&&typeof p==='object')broker={...broker,...p};}catch{}
try{const a=JSON.parse(localStorage.getItem(JOURNAL)||'[]');if(Array.isArray(a))journal=a.slice(-150)}catch{}
function storePrefs(){try{localStorage.setItem(PREFS,JSON.stringify({...preferences,frames:[...selected],quote}))}catch{}}
function storeJournal(){try{localStorage.setItem(JOURNAL,JSON.stringify(journal.slice(-150)))}catch{}}
try{const x=JSON.parse(localStorage.getItem(key)||'[]');if(Array.isArray(x))results=x.filter(v=>v&&v.version===forecastVersion).slice(-1200)}catch{}
function save(){try{localStorage.setItem(key,JSON.stringify(results.slice(-1200)))}catch{}}
function correctTime(t){const v=Number(t);if(!Number.isFinite(v))return NaN;return Math.round(v)}
function parseVenue(name,d){
 const a=asset,pair=a+'USDT',out=[];
 const push=(side,p,q,time,id)=>out.push({venue:name,asset:a,quote:marketQuote(name),side:String(side).toUpperCase(),price:p,quantity:q,time:correctTime(time),tradeId:id});
 if(name==='Binance'&&d.e==='trade')push(d.m?'SELL':'BUY',d.p,d.q,d.T,d.t);
 if(name==='Coinbase'&&d.type==='match')push(d.side==='buy'?'SELL':'BUY',d.price,d.size,Date.parse(d.time),d.trade_id);
 if(name==='Kraken'&&d.channel==='trade'&&Array.isArray(d.data))for(const x of d.data)push(x.side,x.price,x.qty,Date.parse(x.timestamp),x.trade_id);
 if(name==='OKX'&&d.arg?.channel==='trades'&&Array.isArray(d.data))for(const x of d.data)push(x.side,x.px,x.sz,x.ts,x.tradeId);
 if(name==='Bybit'&&d.topic?.startsWith('publicTrade.')&&Array.isArray(d.data))for(const x of d.data)push(x.S,x.p,x.v,x.T,x.i);
 if(name==='Gate.io'&&d.channel==='spot.trades'&&d.event==='update'){const rows=Array.isArray(d.result)?d.result:[d.result];for(const x of rows)if(x)push(x.side,x.price,x.amount,x.create_time_ms||Number(x.create_time)*1000,x.id)}
 if(name==='Bitstamp'&&d.event==='trade'&&d.data){const x=d.data;push(Number(x.type)===0?'BUY':Number(x.type)===1?'SELL':'INVALID',x.price,x.amount,x.microtimestamp?Number(x.microtimestamp)/1000:Number(x.timestamp)*1000,x.id)}
 if(name==='Bitget'&&d.arg?.channel==='trade'&&Array.isArray(d.data))for(const x of d.data){if(Array.isArray(x))push(x[3],x[1],x[2],x[0],x[4]);else push(x.side,x.price??x.p,x.size??x.sz,x.ts,x.tradeId??x.id)}
 return out;
}
function config(name){
 const a=asset,b=a+'USDT';
 const shared={Binance:{url:'wss://data-stream.binance.vision/ws/'+b.toLowerCase()+'@trade'},
 Coinbase:{url:'wss://ws-feed.exchange.coinbase.com',sub:{type:'subscribe',product_ids:[a+'-USD'],channels:['matches']}},
 Kraken:{url:'wss://ws.kraken.com/v2',sub:{method:'subscribe',params:{channel:'trade',symbol:[a+'/USD']}}},
 OKX:{url:'wss://ws.okx.com:8443/ws/v5/public',sub:{op:'subscribe',args:[{channel:'trades',instId:a+'-USDT'}]}},
 Bybit:{url:'wss://stream.bybit.com/v5/public/spot',sub:{op:'subscribe',args:['publicTrade.'+b]},ping:'{"op":"ping"}'},
 'Gate.io':{url:'wss://api.gateio.ws/ws/v4/',sub:{time:Math.floor(Date.now()/1000),channel:'spot.trades',event:'subscribe',payload:[a+'_USDT']}},
 Bitstamp:{url:'wss://ws.bitstamp.net',sub:{event:'bts:subscribe',data:{channel:'live_trades_'+a.toLowerCase()+'usd'}}},
 Bitget:{url:'wss://ws.bitget.com/v2/ws/public',sub:{op:'subscribe',args:[{instType:'SPOT',channel:'trade',instId:b}]},ping:'ping'}};
 return shared[name];
}
function put(rawTrade){
 const t=E.normalize(rawTrade),f=feeds[rawTrade.venue];if(!t||!f)return;
 const id=t.tradeId?rawTrade.venue+'/'+asset+'/'+t.tradeId:null;
 if(id){if(f.ids.has(id))return;f.ids.add(id);if(f.ids.size>16000)f.ids.clear()}
 raw.push(t);if(raw.length>7500)raw.splice(0,raw.length-7500);
 const sec=Math.floor(t.time/1000),store=buckets[t.quote];let b=store.get(sec);
 if(!b){b={buy:0,sell:0,count:0,byVenue:new Map()};store.set(sec,b)}
 b[t.side==='BUY'?'buy':'sell']+=t.value;b.count++;
 const v=b.byVenue.get(t.venue)||{buy:0,sell:0,count:0};v[t.side==='BUY'?'buy':'sell']+=t.value;v.count++;b.byVenue.set(t.venue,v);
 total++;f.count++;f.lastTrade=Date.now();f.lastPacket=Date.now();f.status='RECEIVING';
 if(!lastPrint||t.time>=lastPrint.time)lastPrint=t;
 const refVenue=t.quote==='USDT'?'Binance':'Coinbase';
 if(t.venue===refVenue){if(!references[t.quote]||t.time>=references[t.quote].time)references[t.quote]=t;
 const list=series[t.quote];list.push({t:t.time,p:t.price,received:t.receivedAt});if(list.length>6000)list.splice(0,1000)}
}
function close(f){if(!f)return;clearTimeout(f.timer);f.timer=null;if(f.ws){const s=f.ws;f.ws=null;s.onopen=s.onmessage=s.onclose=s.onerror=null;try{s.close()}catch{}}}
function retry(n,reason){const f=feeds[n];if(!f||f.disabled)return;close(f);f.status='RETRYING';f.error=reason;f.retries++;const delay=Math.min(45000,1000*2**Math.min(f.retries,5))+Math.random()*500;f.timer=setTimeout(()=>{f.timer=null;connect(n)},delay)}
function connect(n){const f=feeds[n];if(!f||f.disabled)return;close(f);f.status='CONNECTING';f.since=Date.now();f.lastPacket=f.since;const gen=epoch;try{const s=new WebSocket(f.config.url);f.ws=s;s.onopen=()=>{if(gen!==epoch||f.ws!==s)return;f.status='CONNECTED';f.retries=0;f.lastPacket=Date.now();try{if(f.config.sub)s.send(JSON.stringify(f.config.sub))}catch{retry(n,'SUBSCRIBE_FAILED')}};s.onmessage=e=>{if(gen!==epoch||f.ws!==s)return;f.lastPacket=Date.now();try{const d=JSON.parse(e.data);if(d.event==='error'||d.success===false||(d.code&&String(d.code)!=='0'&&d.msg)){retry(n,'SUBSCRIPTION_REJECTED');return}for(const t of parseVenue(n,d))put(t)}catch(err){f.error='PARSER_ERROR'}};s.onerror=()=>{if(f.ws===s)retry(n,'SOCKET_ERROR')};s.onclose=()=>{if(f.ws===s)retry(n,'CLOSED')}}catch{retry(n,'BLOCKED')}}
function watchdog(){if(document.hidden)return;const now=Date.now();for(const n of VENUES){const f=feeds[n];if(f.disabled)continue;if(f.ws?.readyState===WebSocket.CONNECTING&&now-f.since>18000)retry(n,'CONNECT_TIMEOUT');else if(f.ws?.readyState===WebSocket.OPEN&&now-f.lastPacket>85000)retry(n,'IDLE_TIMEOUT');else if(!f.ws&&!f.timer)retry(n,'DISCONNECTED');else if(f.ws?.readyState===WebSocket.OPEN&&f.config.ping&&now-f.lastPacket>18000){try{f.ws.send(f.config.ping)}catch{retry(n,'PING_ERROR')}}}}
function resetMarket(){epoch++;Object.values(feeds).forEach(close);buckets={USD:new Map(),USDT:new Map()};raw=[];series={USD:[],USDT:[]};references={USD:null,USDT:null};total=0;openedAt=Date.now();quoteEpoch=openedAt;pressureStates={USD:new Map(),USDT:new Map()};lastPrint=null;pending=null;lastIssued=0;frameStreaks=Object.fromEntries(FRAMES.map(s=>[s,{side:'NONE',candidate:0,since:0}]));feeds={};for(const n of VENUES){const disabled=asset==='PAXG'&&['Bybit','Bitstamp','Bitget'].includes(n);feeds[n]={config:config(n),disabled,status:disabled?'UNSUPPORTED':'CONNECTING',ws:null,timer:null,retries:0,count:0,lastTrade:0,lastPacket:0,since:0,error:'',ids:new Set()};if(!disabled)connect(n)}document.querySelectorAll('[data-symbol]').forEach(b=>b.classList.toggle('active',b.dataset.symbol===asset));$('noticeGold').hidden=asset!=='PAXG';render()}
function summarize(sec,now=Date.now()){const end=Math.floor(now/1000)*1000;return E.summaryBins(buckets[quote],end-sec*1000,end)}
function freshVenues(now=Date.now()){return VENUES.filter(n=>marketQuote(n)===quote&&feeds[n]?.lastTrade&&now-feeds[n].lastTrade<15000)}
function windowData(sec,now){const w=summarize(sec,now),complete=now-quoteEpoch>=sec*1000+1000,alive=freshVenues(now);const check=E.qualify(w,alive.length?Math.min(...alive.map(n=>now-feeds[n].lastTrade)):Infinity,now-quoteEpoch,{minTrades:30,minVenues:2,minAge:10000});const concentration=E.concentration(w);const ready=complete&&alive.length>=2&&check.ok&&concentration!==null&&concentration<=.92;return {w,complete,ready,concentration,progress:Math.min(100,Math.floor(100*(now-quoteEpoch)/(sec*1000))),status:!complete?'WARMUP':alive.length<2?'INSUFFICIENT FEEDS':concentration>.92?'VENUE CONCENTRATION':ready?'QUALIFIED':'LOW SAMPLE'} }
function referenceAt(t){const a=series[quote].filter(x=>x.t<=t&&x.t>=t-3500).sort((a,b)=>b.t-a.t);return a[0]||null}
function labels(issued,until){const older=series[quote].filter(x=>x.t<=issued&&x.t>=issued-4500).sort((a,b)=>b.t-a.t)[0],later=series[quote].filter(x=>x.t>=until-1500&&x.t<=until+1500).sort((a,b)=>Math.abs(a.t-until)-Math.abs(b.t-until))[0];if(!older||!later)return {returnPct:null,side:'INVALID'};const change=100*(later.p/older.p-1);return {returnPct:change,side:change>.015?'BUY':change<-.015?'SELL':'FLAT'} }
function research(now){
 // One forecast covers one 10s future interval; never score missing or late data as success.
 if(document.hidden){pending=null;return}
 const end=Math.floor(now/1000)*1000;
 if(pending&&now>=pending.until+1200){const f=pending;pending=null;const future=E.summaryBins(buckets[f.quote],f.start,f.until);
   const quality=E.qualify(future,0,30000,{minTrades:20,minVenues:2,minAge:10000});
   const actual=future.buyPercent==null?'INVALID':future.buyPercent-f.baseline>2?'BUY':future.buyPercent-f.baseline< -2?'SELL':'FLAT';
   const flowResult=!quality.ok||now-f.until>5000?'INVALID':actual==='FLAT'?'FLAT':actual===f.side?'CORRECT':'WRONG';
   const price=labels(f.issuedAt,f.until),priceResult=price.side==='INVALID'?'INVALID':price.side==='FLAT'?'FLAT':price.side===f.side?'CORRECT':'WRONG';
   const record={version:forecastVersion,asset:f.asset,quote:f.quote,issuedAt:f.issuedAt,side:f.side,baseline:f.baseline,flowActual:actual,flowDelta:future.buyPercent==null?null:future.buyPercent-f.baseline,flowResult,priceResult,returnPct:price.returnPct,features:f.features};
   results.push(record);if(results.length>1200)results=results.slice(-1200);lastResult=record;save();
 }
 if(pending||now-lastIssued<11000||now-quoteEpoch<30000)return;
 // Predict pressure of the subsequent *nonoverlapping* 10s window, not price.
 const last=E.summaryBins(buckets[quote],end-10000,end),previous=E.summaryBins(buckets[quote],end-20000,end-10000),main=E.summaryBins(buckets[quote],end-60000,end),qual=windowData(30,now);
 const signal=E.estimate(last,previous,main,E.qualify(last,freshVenues(now).length>=2?0:Infinity,now-quoteEpoch,{minTrades:30,minVenues:2,minAge:30000}));
 if(!qual.ready||signal.side==='ABSTAIN')return;
 lastIssued=now;pending={issuedAt:now,start:end+1000,until:end+11000,asset,quote,side:signal.side,baseline:last.buyPercent,features:signal.features,reason:signal.reason};
}
function setStreak(seconds,state,target,now,valid){
 if(!valid||target==='NONE'){state.side='NONE';state.start=0;state.candidate=0;return}
 if(target===state.side){state.candidate=0;return}
 if(!state.candidate||state.candidate.side!==target)state.candidate={side:target,at:now};
 else if(now-state.candidate.at>=3000){state.side=target;state.start=target==='NONE'?0:state.candidate.at;state.candidate=0}
}
function fmtDuration(n){return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')}
function drawChart(now){if(now-lastChart<2200)return;lastChart=now;const canvas=$('priceCanvas'),ctx=canvas.getContext('2d');if(!ctx)return;const box=canvas.getBoundingClientRect(),w=Math.max(200,box.width),h=Math.max(140,box.height),dpr=Math.min(2,window.devicePixelRatio||1);canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
 const values=series[quote].filter(x=>x.t>=now-180000).sort((a,b)=>a.t-b.t);const points=values.filter((x,i)=>i%Math.max(1,Math.ceil(values.length/700))===0);
 if(points.length<2){ctx.fillStyle='#9aafbb';ctx.font='12px sans-serif';ctx.fillText('Awaiting '+quote+' reference prints',16,h/2);return}
 let lo=Math.min(...points.map(x=>x.p)),hi=Math.max(...points.map(x=>x.p));const pad=(hi-lo)*.1||hi*.0001;lo-=pad;hi+=pad;const start=points[0].t,end=points[points.length-1].t;
 ctx.strokeStyle='#2b4657';ctx.lineWidth=1;for(let i=1;i<5;i++){let y=12+(h-25)*i/5;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke()}
 ctx.beginPath();points.forEach((p,i)=>{const x=12+(w-24)*(p.t-start)/Math.max(1,end-start),y=14+(h-36)*(1-(p.p-lo)/(hi-lo));if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y)});ctx.strokeStyle=points.at(-1).p>=points[0].p?'#3cdda8':'#f9748e';ctx.lineWidth=2;ctx.stroke();ctx.fillStyle='#acc3cc';ctx.font='11px sans-serif';ctx.fillText((quote==='USDT'?'BINANCE':'COINBASE')+' '+asset+'/'+quote+' · 3 MIN',12,13);
}

function filterFrame(sec,window,now){
 const cache=pressureStates[quote],previous=cache.get(sec),second=Math.floor(now/1000);
 if(previous?.second===second)return previous.value;
 const state=E.filterPressure(previous?.value||null,window.w.buyPercent,now,{
   qualified:window.ready,notional:window.w.buy+window.w.sell,venues:window.w.venueCount,
   minimumNotional:asset==='PAXG'?250:1000,tau:sec<=15?6:sec<=30?8:sec<=60?10:sec<=300?15:22
 });
 cache.set(sec,{second,value:state});return state;
}
function referenceNoiseFloor(now){
 const points=series[quote].filter(x=>x.t>=now-30000&&x.t<=now).slice(-120).sort((a,b)=>a.t-b.t);
 const changes=[];
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i];
  if(b.t-a.t<150||b.t-a.t>4000||a.p<=0)continue;
  changes.push(Math.abs(100*(b.p/a.p-1)))
 }
 if(changes.length<5)return .025;
 changes.sort((a,b)=>a-b);return Math.max(.015,Math.min(.12,changes[Math.floor(changes.length/2)]*3));
}

function renderFrames(now){
 const frames=FRAMES.map(sec=>{const d=windowData(sec,now),filtered=filterFrame(sec,d,now),direction=!d.ready?'UNKNOWN':filtered.side==='NONE'?'NEUTRAL':filtered.side+'_DOMINANT',state=frameStreaks[sec],target=filtered.side;setStreak(sec,state,target,now,d.ready);
 const recent=summarize(10,now),older=E.summaryBins(buckets[quote],Math.floor(now/1000)*1000-20000,Math.floor(now/1000)*1000-10000);
 const estimate=d.ready?E.estimate(recent,older,d.w,E.qualify(recent,0,now-quoteEpoch,{minTrades:30,minVenues:2,minAge:30000})):{side:'ABSTAIN'};const outlook=d.ready&&filtered.side!=='NONE'&&estimate.side===filtered.side?estimate:{side:'ABSTAIN',reason:'Filtered pressure has not confirmed this direction'};
 const boundary=Math.floor(now/1000)*1000,half=Math.floor(sec/2)*1000;
 const first=E.summaryBins(buckets[quote],boundary-sec*1000,boundary-half),second=E.summaryBins(buckets[quote],boundary-half,boundary);
 const momentum=d.ready&&first.count>=5&&second.count>=5&&first.venueCount>=2&&second.venueCount>=2&&first.buyPercent!=null&&second.buyPercent!=null?second.buyPercent-first.buyPercent:null;
 return {sec,...d,filtered,direction,state,outlook,momentum}});
 const map=new Map(frames.map(x=>[x.sec,x])),p=map.get(+$('pressureFrame').value),s=map.get(+$('streakFrame').value),o=map.get(+$('outlookFrame').value);
 set('buyPercent',p.ready?percent(p.filtered.share):'—');set('sellPercent',p.ready?percent(100-p.filtered.share):'—');set('pressureRawBuy',p.ready?percent(p.w.buyPercent):'—');set('pressureRawSell',p.ready?percent(100-p.w.buyPercent):'—');set('pressureFilterState',!p.ready?p.status:p.filtered.side==='NONE'?'WAIT / NO CONFIRMED DIRECTION':p.filtered.side+' PERSISTENT');set('pressureFilterThreshold',p.filtered.threshold==null?'—':'±'+p.filtered.threshold.toFixed(1)+' pp');
 $('pressureFill').style.width=(p.ready?p.filtered.share:0)+'%';$('pressureBar').classList.toggle('empty',!p.ready);
 set('dominance',p.ready?p.direction.replace('_',' '):p.status);
 $('dominance').className=p.ready&&p.direction==='BUY_DOMINANT'?'positive':p.ready&&p.direction==='SELL_DOMINANT'?'negative':'neutral';
 set('momentum',p.momentum==null?'—':(p.momentum>=0?'+':'')+p.momentum.toFixed(1)+'pp');
 set('trendExplanation',p.ready?'Full '+frameName(p.sec)+' window · '+p.w.count+' trades · '+p.w.venueCount+' '+quote+' venues':'No complete/healthy '+frameName(p.sec)+' window. Partial values withheld.');
 set('quality',p.status+(p.ready?' · '+p.w.count.toLocaleString()+' prints':' · '+p.progress+'% elapsed'));
 for(const side of ['BUY','SELL']){const id=side==='BUY'?'buy':'sell',t=s.ready&&s.state.side===side?Math.floor((now-s.state.start)/1000):0;set(id+'Streak',fmtDuration(t));set(id+'Strength',t?'DOMINANCE HELD':'NO STREAK');set(id+'StreakDetail',t?'Observed dominance '+fmtDuration(t)+' ('+frameName(s.sec)+')':'No confirmed dominance');$(id+'Meter').style.width=Math.min(100,t/180*100)+'%';$(id+'Tile').dataset.level=t>=180?4:t>=60?3:t>=25?2:t>0?1:0}
 set('forecastDirection',o.ready?(o.outlook.side==='ABSTAIN'?'WAIT / NO EDGE':o.outlook.side+' PRESSURE POSSIBLE'):'WAIT · '+o.status);
 $('forecastDirection').className=o.ready&&o.outlook.side==='BUY'?'positive':o.ready&&o.outlook.side==='SELL'?'negative':'neutral';
 set('forecastReason',o.ready?o.outlook.reason:'Awaiting sufficient '+frameName(o.sec)+' observations');
 set('forecastTrack',frameName(o.sec)+' / '+quote+' context');
 if(!$('framePicks').children.length)$('framePicks').innerHTML=FRAMES.map(sec=>'<label class="frame-chip"><input type="checkbox" data-frame="'+sec+'" '+(selected.has(sec)?'checked':'')+'>'+frameName(sec)+'</label>').join('');
 else for(const input of $('framePicks').querySelectorAll('[data-frame]'))input.checked=selected.has(+input.dataset.frame);
 const chosen=[...selected].sort((a,b)=>a-b).map(sec=>map.get(sec));
 $('frameRows').innerHTML=chosen.map(x=>{
 const streak=x.ready&&x.state.side!=='NONE'&&x.direction===x.state.side+'_DOMINANT'?x.state.side+' '+fmtDuration(Math.max(0,Math.floor((now-x.state.start)/1000))):'—',momentum=x.ready&&x.momentum!=null?(x.momentum>=0?'+':'')+x.momentum.toFixed(1)+'pp':'—';
 return '<div class="upgrade-row"><b>'+frameName(x.sec)+'</b><div><span class="positive">'+(x.ready?percent(x.filtered.share):'—')+'</span> <span class="negative">'+(x.ready?percent(100-x.filtered.share):'—')+'</span><small class="filter-raw-row">Raw buy '+(x.ready?percent(x.w.buyPercent):'—')+'</small><div class="upbar"><i style="width:'+(x.ready?x.filtered.share:0)+'%"></i></div></div><div>'+(!x.ready?'—':x.direction.replace('_',' '))+'</div><div>'+momentum+'</div><div>'+streak+'</div><div>'+(!x.ready?'WAIT':x.outlook.side==='ABSTAIN'?'NO EDGE':x.outlook.side+'?')+'</div><small>'+(x.ready?'QUALIFIED':x.status+' '+x.progress+'%')+'</small></div>'
 }).join('')||'<p class="empty">Select at least one timeframe</p>';
 const c=E.consensus(chosen.map(x=>({ready:x.ready,share:x.filtered.share,direction:x.direction})));const rawShares=chosen.filter(x=>x.ready).map(x=>x.w.buyPercent);const rawMean=rawShares.length?rawShares.reduce((a,b)=>a+b,0)/rawShares.length:null;
 const aligned=c.status==='ALIGNED',direction=c.status==='CONFLICT'?'CONFLICT · WITHHOLD SIGNAL':c.status==='WARMUP'?'WAIT / MORE HISTORY':aligned?c.leader+' EXECUTION FLOW DOMINANT':'MIXED / NEUTRAL';
  const refPoints=series[quote].filter(x=>x.t<=now&&x.t>=now-32000).sort((a,b)=>a.t-b.t),refNewest=refPoints.at(-1),refOld=refPoints[0];
  const priceFresh=!!refNewest&&now-refNewest.received<6000;
  const priceReturn=priceFresh&&refOld&&refNewest.t-refOld.t>=22000?100*(refNewest.p/refOld.p-1):null;
  const response=priceReturn===null?'PRICE DATA INCOMPLETE':Math.abs(priceReturn)<.015?'PRICE FLAT':priceReturn>0?'PRICE RISING':'PRICE FALLING';
  const minPrice=referenceNoiseFloor(now);const confirmed=aligned&&priceReturn!==null&&((c.leader==='BUY'&&priceReturn>minPrice)||(c.leader==='SELL'&&priceReturn< -minPrice));set('bossTickFloor',minPrice.toFixed(3)+'% adaptive minimum price move');
  set('bossPriceResponse',response+(priceReturn==null?'':' · '+(priceReturn>=0?'+':'')+priceReturn.toFixed(3)+'% / 30s'));
  set('bossPriceStatus',!aligned?'No directional flow consensus':!priceFresh?'Reference price stale':confirmed?'Flow and reference-price movement aligned':'Flow is NOT confirmed by reference-price movement');
 set('bossRegime',direction);set('bossDominance',direction);$('bossRegime').className=$('bossDominance').className=aligned?(c.leader==='BUY'?'positive':'negative'):'neutral';
 const observed=c.qualified>0&&Number.isFinite(c.mean);set('bossBuyPct',observed?percent(c.mean):'—');set('bossSellPct',observed?percent(100-c.mean):'—');$('bossPressureFill').style.width=(observed?c.mean:0)+'%';
 set('bossPressureStatus',c.status);set('bossAgreement',c.alignment==null?'—':Math.round(c.alignment)+'%');set('bossCoverage',c.qualified+' / '+c.selected);set('bossReliability',c.status);set('bossWindowCount',c.qualified+' / '+c.selected+' qualified');set('bossConflict',c.alignment==null?'Unverified':Math.round(c.alignment)+'% aligned');
 set('bossRawMean','Filtered mean '+(c.mean==null?'—':percent(c.mean))+' · raw buy mean '+(rawMean==null?'—':percent(rawMean)));
 const explanation=c.status==='CONFLICT'?'Timeframes disagree; no directional master reading.':c.status==='WARMUP'?'Need two complete qualified windows.':aligned?(confirmed?'Execution flow and same-venue price movement agree; broker price remains unverified.':'Execution flow dominates but price response does not confirm the same direction. No confirmed entry signal.'):'Weak or mixed directional agreement.';
 set('bossReason',explanation);set('bossPressureExplain',explanation);set('bossBuy',c.buys+' BUY');set('bossSell',c.sells+' SELL');$('bossFill').style.width=(observed?c.mean:0)+'%';
 const votes=chosen.filter(x=>x.ready&&x.outlook.side!=='ABSTAIN'),vb=votes.filter(x=>x.outlook.side==='BUY').length,vs=votes.filter(x=>x.outlook.side==='SELL').length;
 const good=confirmed&&votes.length>=2&&Math.max(vb,vs)>=2&&!(vb&&vs)&&Math.max(vb,vs)/votes.length>=.7&&(vb>vs?c.leader==='BUY':c.leader==='SELL');
 set('bossOutlook',good?(vb>vs?'BUY':'SELL')+' PRESSURE POSSIBLE':'WAIT / NO EDGE');
 $('bossOutlook').className=good?(vb>vs?'positive':'negative'):'neutral';
 set('bossForecastReason',good?'Flow and reference-price movement align; not a broker execution or calibrated price forecast.':'No verified aligned flow and price response; abstaining.');
 return {chosen,p,c};
}

/* FlowScope 3.0: research-only market intelligence.
   No broker connection, account credentials, orders, or invented market data. */
const $v=id=>document.getElementById(id);
const safeNumber=x=>{const n=Number(x);return Number.isFinite(n)&&n>0?n:null};
const priceFmt=n=>n==null||!Number.isFinite(n)?'—':(n>=100?n.toFixed(2):n.toFixed(5));
function referenceReturn(seconds,now=Date.now()){
 const latest=references[quote];
 if(!latest||now-latest.receivedAt>6500)return {valid:false,reason:'Reference feed stale'};
 const samples=series[quote],cutoff=now-seconds*1000;
 let before=null;
 for(let i=samples.length-1;i>=0;i--){
  const p=samples[i];if(p.t>now||p.t<now-(seconds+8)*1000)continue;
  if(p.t<=cutoff+1500){before=p;break}
 }
 if(!before||Math.abs(before.t-cutoff)>4500)return {valid:false,reason:'Missing synchronized price history'};
 return {valid:true,pct:100*(latest.price/before.p-1),from:before.p,to:latest.price,age:now-latest.receivedAt,venue:latest.venue,seconds};
}
function analyzeV3(now=Date.now()){
 const w=windowData(60,now),ret=referenceReturn(30,now),half=referenceReturn(15,now);
 const filtered=filterFrame(60,w,now),direction=!w.ready?'UNKNOWN':filtered.side==='NONE'?'NEUTRAL':filtered.side+'_DOMINANT';
 const buy=w.ready?filtered.share:null;
 const opposition=filtered.side!=='NONE'&&buy!=null&&ret.valid&&((filtered.side==='BUY'&&ret.pct<-.015)||(filtered.side==='SELL'&&ret.pct>.015));
 const absorption=filtered.side!=='NONE'&&buy!=null&&ret.valid&&Math.abs(ret.pct)<.012&&Math.abs(buy-50)>=13;
 const aligned=filtered.side!=='NONE'&&buy!=null&&ret.valid&&((filtered.side==='BUY'&&ret.pct>.015)||(filtered.side==='SELL'&&ret.pct<-.015));
 const regime=!w.ready||!ret.valid?'UNVERIFIED':Math.abs(ret.pct)<.015?'RANGING / LOW RESPONSE':Math.abs(ret.pct)>=.10?'HIGH MOMENTUM':aligned?'DIRECTIONAL FLOW':'PRICE / FLOW DIVERGENCE';
 const live=freshVenues(now).length>=2&&ret.valid;
 const label=!live?'DATA NOT READY':absorption?'POSSIBLE ABSORPTION':opposition?'FLOW / PRICE DIVERGENCE':aligned?'FLOW + PRICE ALIGNED':'NO CONFIRMED EDGE';
 const evidence=label==='POSSIBLE ABSORPTION'?'Aggressive taker flow has weak reference-price response. Passive-liquidity absorption is possible, not proven.':
 label==='FLOW / PRICE DIVERGENCE'?'Taker pressure and the same-venue price movement disagree; no directional entry confirmation.':
 label==='FLOW + PRICE ALIGNED'?'Observed flow and reference-price movement align. This is not a broker-entry signal.':
 !live?'Waiting for fresh exchange prices and qualified executed volume.':'Conditions are mixed or below the minimum detectable price change.';
 const age=references[quote]?Math.max(0,now-references[quote].receivedAt):Infinity;
 return {w,ret,half,regime,label,evidence,age,live,absorption,opposition,aligned,direction};
}

/* An explicitly uncalibrated 30-second-price-momentum baseline.
   Each issued observation is timestamped before its outcome is known.
   Missing future prices are INVALID, never silently counted as winning trades. */
function priceAtTarget(series,at,tolerance=3300){
 let best=null,distance=Infinity;
 for(let i=series.length-1;i>=0;i--){
  const p=series[i],gap=Math.abs(p.t-at);
  if(gap<distance&&gap<=tolerance){best=p;distance=gap}
  if(p.t<at-tolerance)break;
 }
 return best;
}
function updatePriceResearch(now){
 let dirty=false;
 for(const r of priceResearch){
  if(r.asset!==asset||r.quote!==quote||!r.horizons)continue;
  for(const seconds of HORIZONS){
   const key=String(seconds),h=r.horizons[key];
   if(h!==null&&h!==undefined)continue;
   const due=r.issuedAt+seconds*1000;
   if(now<due+3500)continue;
   const v=priceAtTarget(series[quote],due,3300);
   if(!v||v.t<=r.issuedAt||v.t>due+3300||v.t<due-3300){r.horizons[key]={state:'INVALID',move:null};dirty=true;continue}
   const change=100*(v.p/r.startPrice-1);
   const actual=change>.015?'UP':change<-.015?'DOWN':'FLAT';
   r.horizons[key]={state:actual===r.prediction?'CORRECT':actual==='FLAT'?'FLAT':'WRONG',actual,move:change};
   dirty=true
  }
 }
 const reference=referenceReturn(30,now),w=windowData(60,now);
 if(w.ready&&reference.valid&&Math.abs(reference.pct)>=.025&&now-researchTickGuard.last>=60000){
  const p=references[quote],pred=reference.pct>0?'UP':'DOWN';
  if(p&&now-p.receivedAt<3000){
   priceResearch.push({asset,quote,venue:p.venue,issuedAt:now,startPrice:p.price,prediction:pred,method:'30s trailing price-momentum baseline; NOT a trained forecast',horizons:{'10':null,'30':null,'60':null,'300':null}});
   if(priceResearch.length>120)priceResearch.shift();
   researchTickGuard.last=now;dirty=true
  }
 }
 if(dirty)savePriceResearch();
}
function paintPriceResearch(){
 const rows=priceResearch.filter(r=>r.asset===asset&&r.quote===quote);
 set('v3PriceSamples',rows.length);
 for(const sec of HORIZONS){
  const done=rows.map(r=>r.horizons?.[String(sec)]).filter(h=>h&&['CORRECT','WRONG','FLAT'].includes(h.state));
  const decisive=done.filter(h=>h.state!=='FLAT'),wins=decisive.filter(h=>h.state==='CORRECT').length,ci=E.wilson(wins,decisive.length);
  set('v3PriceHit'+sec,decisive.length>=30?ci.rate.toFixed(1)+'%':'UNVERIFIED');
  set('v3PriceCount'+sec,decisive.length+' decisive / '+done.length+' scored');
 }
}

function paintV3(now=Date.now()){
 if(now-lastV3Render<1300)return;lastV3Render=now;
 const x=analyzeV3(now);updatePriceResearch(now);paintPriceResearch();
 set('v3Regime',x.regime);set('v3Opportunity',x.label);set('v3Explanation',x.evidence);
 set('v3Freshness',Number.isFinite(x.age)?Math.round(x.age)+'ms':'NO EXECUTIONS');
 set('v3VenueCount',freshVenues(now).length+' receiving · '+quote);
 set('v3Quality',x.w.ready?'QUALIFIED FLOW':x.w.status);
 const tf=[10,30,60,300];
 for(const s of tf){
  const v=referenceReturn(s,now),el=$v('v3Return'+s);
  if(el)el.textContent=v.valid?(v.pct>=0?'+':'')+v.pct.toFixed(3)+'%':'—';
 }
 const key=asset+'/'+quote+'/'+x.label;
 if(x.live&&x.w.ready&&(x.absorption||x.opposition||x.aligned)&&key!==lastInsightKey&&now-lastInsightTime>=12000){
  lastInsightKey=key;lastInsightTime=now;
  insightLog.unshift({time:now,asset,quote,label:x.label,flow:x.w.w.buyPercent,change:x.ret.pct});
  if(insightLog.length>25)insightLog.length=25;
  paintInsightLog();
 }
 const bid=broker.bid,ask=broker.ask,qty=broker.size;
 const valid=Number.isFinite(bid)&&Number.isFinite(ask)&&ask>=bid&&bid>0&&Number.isFinite(qty)&&qty>0;
 const spread=valid?ask-bid:null;
 set('v3BrokerState',valid?'MANUAL SNAPSHOT · NOT LIVE':'NOT CONNECTED');
 set('v3Spread',valid?spread.toFixed(2)+' USD':'—');
 set('v3SpreadCost',valid?'≈ '+(spread*qty).toFixed(2)+' USD (assumes BTC-sized units)':'—');
 set('v3QuoteAge',broker.updatedAt?Math.floor((now-broker.updatedAt)/1000)+'s since manual entry':'No broker quote available');
 const edge=valid&&x.ret.valid?Math.max(0,Math.abs(x.ret.to-x.ret.from)-spread):null;
 set('v3CostContext',edge==null?'A current authorized broker feed is required for live execution validation.':'Descriptive spot 30s movement less entered broker spread: '+edge.toFixed(2)+' USD. NOT a forecast or executable profit.');
 const eligible=results.filter(r=>r.asset===asset&&r.quote===quote&&['CORRECT','WRONG'].includes(r.flowResult));
 const hits=eligible.filter(r=>r.flowResult==='CORRECT').length;
 const interval=E.wilson(hits,eligible.length);
 set('v3SampleCount',eligible.length.toLocaleString());
 set('v3HitRate',interval?interval.rate.toFixed(1)+'%':'—');
 set('v3Interval',interval?interval.low.toFixed(1)+'–'+interval.high.toFixed(1)+'% (95% interval)':'—');
 set('v3Validation',eligible.length<100?'RESEARCH ONLY · <100 SAMPLES':'RESEARCH ONLY · NEED CHRONOLOGICAL HOLDOUT');
}
function paintInsightLog(){
 const el=$v('v3InsightLog');if(!el)return;
 el.replaceChildren();
 if(!insightLog.length){el.textContent='Awaiting qualified changes in real market observations.';return}
 for(const e of insightLog.slice(0,7)){
  const row=document.createElement('div');row.className='v3-event';
  const time=document.createElement('time');time.textContent=fmtLocal(e.time);
  const name=document.createElement('b');name.textContent=e.label;
  const detail=document.createElement('small');detail.textContent=percent(e.flow)+' buy · '+(e.change>=0?'+':'')+e.change.toFixed(3)+'% reference move';
  row.append(time,name,detail);el.append(row)
 }
}
function downloadV3(name,lines){
 const csv=lines.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
 const blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob);
 const link=document.createElement('a');link.href=url;link.download=name;document.body.append(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function bindV3(){
 for(const id of ['v3Bid','v3Ask','v3Size']){
  const el=$v(id);if(!el)continue;
  el.value=({v3Bid:broker.bid,v3Ask:broker.ask,v3Size:broker.size})[id]??'';
  el.addEventListener('input',()=>{
   broker.bid=safeNumber($v('v3Bid').value);broker.ask=safeNumber($v('v3Ask').value);
   broker.size=safeNumber($v('v3Size').value)||.08;broker.updatedAt=Date.now();
   try{localStorage.setItem(BROKER,JSON.stringify(broker))}catch{}
   lastV3Render=0;paintV3()
  })
 }
 $v('v3Mode').value=preferences.mode;
 $v('v3Mode').addEventListener('change',e=>{
  preferences.mode=e.target.value;storePrefs();
  document.body.classList.toggle('v3-beginner',preferences.mode==='beginner')
 });
 document.body.classList.toggle('v3-beginner',preferences.mode==='beginner');
 $v('v3Export').addEventListener('click',()=>{
  const arr=[['Asset','Quote','Issued UTC','Forecast flow','Observed flow','Flow result','Price result','Price movement %','Flow change pp']];
  for(const r of results)arr.push([r.asset,r.quote,new Date(r.issuedAt).toISOString(),r.side,r.flowActual||'',r.flowResult,r.priceResult||'',r.returnPct,r.flowDelta]);
  downloadV3('flowscope-forecast-research.csv',arr)
 });
 $v('v3JournalSave').addEventListener('click',()=>{
  const note=$v('v3JournalNote').value.trim().slice(0,400);if(!note)return;
  journal.push({at:Date.now(),asset,quote,note});journal=journal.slice(-150);storeJournal();
  $v('v3JournalNote').value='';paintJournal()
 });
 $v('v3JournalExport').addEventListener('click',()=>{
  downloadV3('flowscope-trade-journal.csv',[['UTC time','asset','spot quote','note'],...journal.map(x=>[new Date(x.at).toISOString(),x.asset,x.quote,x.note])])
 });
 $v('v3PriceExport').addEventListener('click',()=>{
   const head=['Asset','Quote','Venue','Issued UTC','Price at issue','Baseline prediction','Horizon','Outcome','Observed price change %'];
   const arr=[head];for(const r of priceResearch)for(const sec of HORIZONS){
    const o=r.horizons?.[String(sec)];if(!o)continue;
    arr.push([r.asset,r.quote,r.venue,new Date(r.issuedAt).toISOString(),r.startPrice,r.prediction,sec,o.state,o.move]);
   }downloadV3('flowscope-price-baseline-study.csv',arr)
 });
 paintJournal();paintInsightLog()
}
function paintJournal(){
 const el=$v('v3JournalItems');if(!el)return;el.replaceChildren();
 if(!journal.length){el.textContent='No journal notes saved on this device.';return}
 for(const x of journal.slice(-5).reverse()){
  const row=document.createElement('p');row.className='v3-journal-item';
  const mark=document.createElement('b');mark.textContent=fmtLocal(x.at)+' '+x.asset+' '+x.quote+' · ';
  row.append(mark,document.createTextNode(x.note));el.append(row)
 }
}

function render(){
 if(document.hidden)return;const now=Date.now();
 for(const side of ['USD','USDT'])for(const sec of buckets[side].keys())if(sec<Math.floor((now-3660000)/1000))buckets[side].delete(sec);
 research(now);
 const w=windowData(60,now).w,ref=references[quote],venue=quote==='USDT'?'Binance':'Coinbase',fresh=ref&&now-ref.receivedAt<9000;
 const active=VENUES.filter(n=>feeds[n]?.lastTrade&&now-feeds[n].lastTrade<15000).length,connected=VENUES.filter(n=>feeds[n]?.ws?.readyState===WebSocket.OPEN).length;
 $('statusLed').classList.toggle('active',active>0);set('connectionState',active+' RECEIVING · '+connected+' CONNECTED');
 set('referencePrice',fresh?fmtPrice(ref.price)+' '+quote:'—');set('referenceLabel',venue+' · '+asset+'/'+quote+' spot, not consolidated');set('referenceAge',fresh?'Trade '+fmtLocal(ref.time)+' · '+Math.round((now-ref.receivedAt)/1000)+'s ago':'No fresh '+venue+' reference price');
 set('referenceLatency',fresh?Math.max(0,Math.round(ref.receivedAt-ref.time))+'ms':'—');
 set('referenceSkew',fresh&&ref.receivedAt<ref.time?' · negative clock skew':'');
 set('buyNotional',money(w.buy));set('sellNotional',money(w.sell));set('netDelta',w.count?(w.buy>=w.sell?'+':'−')+money(Math.abs(w.buy-w.sell)):'—');
 set('sampleInfo',w.count.toLocaleString()+' prints / '+w.venueCount+' '+quote+' venues · 60s');
 set('timezone',Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
 set('symbolCode',asset+'/'+quote+' · '+venue+' spot');
 const f=renderFrames(now);
 const last=summarize(10,now),before=E.summaryBins(buckets[quote],Math.floor(now/1000)*1000-20000,Math.floor(now/1000)*1000-10000);
 set('trend30',percent(summarize(30,now).buyPercent));set('trend60',percent(w.buyPercent));
 set('forecastCountdown',pending?Math.max(0,Math.ceil((pending.until-now)/1000))+'s':'—');
 const valid=results.filter(x=>x.asset===asset&&x.quote===quote),flow=E.benchmark(valid),priceRecords=valid.filter(x=>x.priceResult==='CORRECT'||x.priceResult==='WRONG'),priceHits=priceRecords.filter(x=>x.priceResult==='CORRECT').length;
 const priceCI=E.wilson(priceHits,priceRecords.length);set('empiricalRate',flow.total>=30?flow.interval.rate.toFixed(1)+'% · '+flow.total+' forward samples':'UNVERIFIED · '+flow.total+'/30 samples');
 set('forecastStatus',flow.total+' scored future windows');set('flowHitRate',flow.total?flow.interval.rate.toFixed(1)+'% ('+flow.total+') · CI '+flow.interval.low.toFixed(0)+'–'+flow.interval.high.toFixed(0)+'%':'—');
 set('priceHitRate',priceCI?priceCI.rate.toFixed(1)+'% ('+priceRecords.length+')':'—');
 set('benchmarkRate',flow.baseline==null?'—':'Always-majority baseline '+flow.baseline.toFixed(1)+'%');set('priceAccuracy',priceCI&&priceRecords.length>=30?priceCI.rate.toFixed(1)+'% / '+priceRecords.length:'Unverified · '+priceRecords.length+'/30');
 set('validationCount',flow.total>=100?'Research sample only · not an out-of-sample guarantee':flow.total+' / 100 desired checks (collecting)');
 set('lastOutcome',lastResult?lastResult.side+' PRESSURE: '+lastResult.flowResult:'No completed check');set('outcomeDetails',lastResult?'Δ flow '+(lastResult.flowDelta==null?'—':lastResult.flowDelta.toFixed(2)+'pp')+' · price '+(lastResult.returnPct==null?'—':lastResult.returnPct.toFixed(3)+'%'):'Waiting for future execution');
 set('observations',valid.length+' verified or invalid labels');
 set('totalReceived',total.toLocaleString()+' received');set('bufferSize',raw.length+' stored · newest 75 displayed');
 set('lastVenue',lastPrint?lastPrint.venue+' '+lastPrint.asset+'/'+lastPrint.quote+' · '+fmtLocal(lastPrint.time):'No verified trade');
 const refSeries=series[quote].filter(x=>x.t>=now-30000).sort((a,b)=>a.t-b.t),old=refSeries[0],latest=refSeries.at(-1);
 const ret=old&&latest?100*(latest.p/old.p-1):null;
 set('priceReturn',ret==null?'—':(ret>=0?'+':'')+ret.toFixed(3)+'%');
 const delta=last.buyPercent==null||before.buyPercent==null?null:last.buyPercent-before.buyPercent;
 const resp=ret==null||w.count<40?'INSUFFICIENT DATA':Math.abs(ret)<.015&&Math.abs(delta||0)>5?'POSSIBLE ABSORPTION':ret>0&&w.buyPercent>=55?'BUY PRESSURE CONFIRMED':ret<0&&w.buyPercent<=45?'SELL PRESSURE CONFIRMED':'FLOW / PRICE DIVERGENCE';
 set('priceResponse',resp);
 set('responseDescription','Pressure '+percent(w.buyPercent)+' vs same-venue 30s price change '+(ret==null?'—':ret.toFixed(3)+'%')+'. No causality inferred.');
 set('activeVenues',freshVenues(now).length+' / '+VENUES.filter(n=>marketQuote(n)===quote).length);
 const conc=E.concentration(w);set('venueConcentration',conc==null?'—':percent(100*conc));
 const venueList=[...w.byVenue.entries()].sort((a,b)=>(b[1].buy+b[1].sell)-(a[1].buy+a[1].sell));
 $('venueAttribution').innerHTML=venueList.length?venueList.map(([name,v])=>'<div class="attribution-row"><strong>'+name+'</strong><span>'+money(v.buy)+' buy</span><span>'+money(v.sell)+' sell</span><span>'+percent(100*(v.buy+v.sell)/Math.max(1,w.buy+w.sell))+' share</span></div>').join(''):'<p class="muted">Awaiting observations from '+quote+' markets.</p>';
 $('venueRows').innerHTML=VENUES.map(n=>{const v=feeds[n],age=v.lastTrade?Math.floor((now-v.lastTrade)/1000)+'s':'never',fresh=v.lastTrade&&now-v.lastTrade<15000;
 return '<div class="venue-row"><span><i class="led-small '+(fresh?'good':'')+'"></i><b>'+n+'</b><small>'+asset+'/'+marketQuote(n)+'</small></span><span class="venue-right">'+(v.disabled?'UNSUPPORTED':fresh?'RECEIVING':v.status)+'<small>'+v.count.toLocaleString()+' prints · '+age+' · '+(v.error||'')+'</small></span></div>'}).join('');
 const filter=$('filterVenue').value,side=$('filterSide').value,min=Math.max(0,Number($('minTrade').value)||0);
 if(now-lastTape>=2200||displayVersion!==total){lastTape=now;displayVersion=total;
 const matches=raw.filter(t=>(filter==='ALL'||filter===t.venue)&&(side==='ALL'||side===t.side)&&t.value>=min).slice(-260).sort((a,b)=>b.time-a.time).slice(0,75);
 $('tapeRows').innerHTML=matches.length?matches.map(t=>'<tr><td>'+fmtLocal(t.time)+'</td><td>'+t.venue+'<small>'+t.quote+'</small></td><td class="'+(t.side==='BUY'?'positive':'negative')+'">'+t.side+'</td><td>'+fmtPrice(t.price)+' '+t.quote+'</td><td>'+money(t.value)+'</td></tr>').join(''):'<tr><td colspan="5" class="empty">No matching genuine executions received</td></tr>'; }
 $('historyRows').innerHTML=valid.slice(-12).reverse().map(x=>'<tr><td>'+fmtLocal(x.issuedAt)+'</td><td>'+x.side+'</td><td>'+x.flowResult+'</td><td>'+(x.flowDelta==null?'—':x.flowDelta.toFixed(1)+'pp')+' / '+(x.returnPct==null?'—':x.returnPct.toFixed(3)+'%')+'</td></tr>').join('')||'<tr><td colspan="4" class="empty">No scored forward samples yet</td></tr>';
 drawChart(now);paintV3(now);
}
document.querySelectorAll('[data-symbol]').forEach(b=>b.addEventListener('click',()=>{asset=b.dataset.symbol;try{localStorage.setItem(selectedKey,asset)}catch{}resetMarket()}));
$('quoteSelect').addEventListener('change',e=>{quote=e.target.value;storePrefs();quoteEpoch=Date.now();pressureStates[quote]=new Map();pending=null;lastIssued=0;frameStreaks=Object.fromEntries(FRAMES.map(s=>[s,{side:'NONE',candidate:0,since:0}]));render()});
for(const id of ['pressureFrame','streakFrame','outlookFrame'])$(id).addEventListener('change',render);
$('framePicks').addEventListener('change',e=>{if(!e.target.matches('[data-frame]'))return;const s=Number(e.target.dataset.frame);if(e.target.checked)selected.add(s);else selected.delete(s);storePrefs();render()});
$('selectAllFrames').addEventListener('click',()=>{selected=new Set(FRAMES);storePrefs();render()});
$('focusFrames').addEventListener('click',()=>{selected=new Set([30,60,300]);storePrefs();render()});
$('reconnect').addEventListener('click',()=>{for(const n of VENUES)if(!feeds[n].disabled)connect(n);render()});
['filterVenue','filterSide','minTrade'].forEach(id=>$(id).addEventListener('input',()=>{lastTape=0;displayVersion=-1;render()}));
$('clearOutcomes').addEventListener('click',()=>{results=results.filter(x=>x.asset!==asset||x.quote!==quote);save();render()});
document.querySelectorAll('.section-nav a').forEach(el=>el.addEventListener('click',()=>{document.querySelectorAll('.section-nav a').forEach(a=>a.classList.toggle('nav-active',a===el))}));
window.addEventListener('resize',()=>{lastChart=0;drawChart(Date.now())});
document.addEventListener('visibilitychange',()=>{if(document.hidden){pending=null;return}const now=Date.now();if(freshVenues(now).length<2){quoteEpoch=now;frameStreaks=Object.fromEntries(FRAMES.map(s=>[s,{side:'NONE',candidate:0,since:0}]));}watchdog();render()});
window.addEventListener('online',watchdog);
set('timezone',Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
bindV3();$('quoteSelect').value=quote;resetMarket();setInterval(()=>{if(!document.hidden)render()},1000);setInterval(watchdog,7500);
})();