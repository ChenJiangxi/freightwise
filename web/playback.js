'use strict';
const playbackState={index:null,data:null,dt:60,day:'2026-08-17',time:660,cargo:'all',speed:5,playing:false,
 request:0,frame:0,lastReal:0,lastPaint:0,lastMinute:-1,cache:new Map(),scenes:null,input:null,selected:null,autoFocus:true,focus:true,hits:{},events:[]};
function stopPlayback(){
 playbackState.playing=false;
 if(playbackState.frame)cancelAnimationFrame(playbackState.frame);
 playbackState.frame=0;
}
function playbackPage(){
 const p=playbackState;
 return heading('仿真回放','同一批货、同一个时钟，查看直发与滚动策略如何等待、发车和集货。',
  select('replayDt',deltas.map(n=>[n,`等待 ${n} 分钟`]),p.dt,'回放等待上限','clock')+
  select('replayCargo',[['all','全部货类'],...Object.entries(cls)],p.cargo,'回放货类','box'))+
  `<div class="play-controls"><label>回放日期 <input type="date" id="replayDay" value="${p.day}" min="2026-08-01" max="2026-09-01"></label><button class="btn primary" data-play="toggle" disabled id="playToggle">播放</button>
  ${select('replaySpeed',[1,5,10,30,60].map(n=>[n,n+' 分钟/秒']),p.speed,'播放速度','clock')}
  <button class="btn" data-play="nextPool" id="nextPool" disabled>定位一次拼车</button><label class="focus-toggle"><input type="checkbox" id="replayFocus" ${p.focus?'checked':''}>突出相关线路</label></div>
  <div class="play-timeline"><div><strong id="playClock">${p.day} 11:00</strong><span id="playRule">正在读取逐车计划…</span></div><input id="replayTime" aria-label="回放分钟" type="range" min="0" max="1439" step="1" value="${p.time}"><div class="timeline-ticks"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:59</span></div></div>
  <div id="playStatus" role="status"></div>
  <div class="replay-maps">${['baseline','adaptive'].map((policy,i)=>`<section class="panel replay-map-panel"><div class="phead"><h2>${i?'滚动校准策略':'全部直发'}</h2>${tag(i?'此前一周选规则':'官方基准',i?'':'gray')}</div><div class="scene-metrics" id="metrics-${policy}"></div><canvas id="canvas-${policy}" class="replay-canvas" aria-label="${i?'滚动策略':'直发基准'}车辆和园区库存回放"></canvas><div class="scene-legend"><span><i></i>直发车</span><span><i></i>集货车</span><span>每个移动标记代表一辆车</span></div></section>`).join('')}</div>
  <div class="play-explanation"><span>时效拓扑示意 · 按标准在途时间显示进度 · 月台待装按所选货类汇总各目的地，含已预留货物</span><button class="textbtn" data-play="method">回放口径</button></div>
  <div class="play-bottom"><section class="panel" id="playInspector"><h2>查看一辆车</h2><p class="explain">点击移动的车辆或最近事件，查看路线、装载与时间。</p></section><section class="panel"><div class="phead"><h2>最近事件</h2><a class="textbtn" href="#simulations">查看完整结果</a></div><div id="playEvents"></div></section></div>
  <div class="month-comparison" id="monthComparison"></div>`;
}
async function loadPlayback(){
 const p=playbackState,id=++p.request;
 try{
   const read=async url=>{const response=await fetch(url);if(!response.ok)throw Error('回放数据读取失败');return response.json()};
   if(!p.index)p.index=await read('api/replay/index');
   if(!p.index.dates.includes(p.day))p.day=p.index.dates[0];
   const key=p.dt+'-'+p.day;
   let data=p.cache.get(key);
   if(!data){data=await read('api/replay?dt='+p.dt+'&day='+p.day);p.cache.set(key,data);if(p.cache.size>4)p.cache.delete(p.cache.keys().next().value)}
   if(id!==p.request||pageName()!=='playback')return;
   p.data=data;
   p.events=[];
   for(const policy of ['baseline','adaptive']){
     for(const trip of data[policy].trips){
       const pooled=trip[2]!==-1;
       if(trip[5]>=0&&trip[5]<1440)p.events.push({minute:trip[5],policy,trip,type:pooled?'集货发车':trip[8]===trip[10]?'满载直发':'到期直发'});
       if(pooled&&trip[6]>=0&&trip[6]<1440)p.events.push({minute:trip[6],policy,trip,type:'途经装货'});
       if(trip[7]>=0&&trip[7]<1440)p.events.push({minute:trip[7],policy,trip,type:'抵达目的地'});
     }
   }
   p.events.sort((a,b)=>a.minute-b.minute||a.trip[0]-b.trip[0]);
   if(p.selected&&!data[p.selected.policy].trips.some(t=>t[0]===p.selected.id))p.selected=null;
   if(!p.selected){
     const active=data.adaptive.trips.find(t=>t[2]!==-1&&t[5]<=p.time&&t[7]>p.time&&matchesCargo(t));
     if(active)p.selected={policy:'adaptive',id:active[0]};
     else if(p.autoFocus){
       const choices=data.adaptive.trips.filter(t=>t[2]!==-1&&t[5]>=0&&t[5]<1440&&matchesCargo(t)).sort((a,b)=>a[5]-b[5]);
       const choice=choices.find(t=>t[5]>=p.time)||choices[0];
       if(choice){p.selected={policy:'adaptive',id:choice[0]};p.time=choice[5]}
     }
   }
   p.autoFocus=false;
   resetScene();
   document.querySelector('#playToggle').disabled=false;
   document.querySelector('#playStatus').textContent='';
   document.querySelector('#replayDay').min=p.index.dates[0];
   document.querySelector('#replayDay').max=p.index.dates.at(-1);
   document.querySelector('.time-context').innerHTML='<span>'+icon('clock',true)+'输入记录 '+p.index.inputStart+' — '+p.index.inputEnd+'</span><button data-play="method">逐车记录与回放口径</button>';
   updateMonthComparison();
   paintPlayback(true);
 }catch(error){if(id===p.request&&pageName()==='playback')document.querySelector('#playStatus').innerHTML=esc(error.message)+' <button class="textbtn" data-play="retry">重试</button>'}
}
function resetScene(){
 const p=playbackState;
 p.scenes={};
 for(const key of ['baseline','adaptive']){
   const initial=p.data[key].initial;
   p.scenes[key]={stock:initial.stock.slice(),totals:initial.totals.map(a=>a.slice()),stockIndex:0,statsIndex:0};
 }
 p.input={values:p.data.inputInitial.slice(),index:0};
 p.lastMinute=-1;p.applied=-1;
}
function applyTime(){
 const p=playbackState,t=Math.floor(p.time);
 if(t<p.applied)resetScene();
 for(const key of ['baseline','adaptive']){
   const scene=p.scenes[key],data=p.data[key];
   while(scene.stockIndex<data.stock.length&&data.stock[scene.stockIndex][0]<=t){
     const [minute,park,cargo,change]=data.stock[scene.stockIndex++];scene.stock[park*3+cargo]+=change;
   }
   while(scene.statsIndex<data.stats.length&&data.stats[scene.statsIndex][0]<=t){
     const [minute,cargo,departures,cost,delivered]=data.stats[scene.statsIndex++];
     scene.totals[cargo][0]+=departures;scene.totals[cargo][1]+=cost;scene.totals[cargo][2]+=delivered;
   }
 }
 while(p.input.index<p.data.inputEvents.length&&p.data.inputEvents[p.input.index][0]<=t){
   const [minute,cargo,amount]=p.data.inputEvents[p.input.index++];p.input.values[cargo]+=amount;
 }
 p.applied=t;
}
function matchesCargo(trip){return playbackState.cargo==='all'||playbackState.data.classes[trip[4]]===playbackState.cargo}
function selectedTrip(){
 const p=playbackState;
 return p.selected?p.data[p.selected.policy].trips.find(t=>t[0]===p.selected.id):null;
}
function sameContext(trip,selected){
 return !selected||(trip[3]===selected[3]&&trip[4]===selected[4]&&[trip[1],trip[2]].some(o=>o!==-1&&[selected[1],selected[2]].includes(o)));
}
function clockText(minute,full=false){
 const d=new Date(Date.parse(playbackState.day+'T00:00:00Z')+Math.floor(minute)*60000).toISOString();
 return full?d.slice(0,16).replace('T',' '):d.slice(11,16);
}
function routeText(t){return t[1]+(t[2]===-1?'':' → '+t[2])+' → '+t[3]}
function totalsFor(scene){
 const p=playbackState,indices=p.cargo==='all'?[0,1,2]:[p.data.classes.indexOf(p.cargo)];
 return {cost:indices.reduce((n,c)=>n+scene.totals[c][1],0),delivered:indices.reduce((n,c)=>n+scene.totals[c][2],0),
   stock:p.data.parks.reduce((n,id,i)=>n+indices.reduce((a,c)=>a+scene.stock[i*3+c],0),0)};
}
function curvedLeg(a,b){
 const dx=b.x-a.x,dy=b.y-a.y,length=Math.max(1,Math.hypot(dx,dy));
 const control={x:(a.x+b.x)/2-dy*.10,y:(a.y+b.y)/2+dx*.10};
 const beginLength=Math.max(1,Math.hypot(control.x-a.x,control.y-a.y)),endLength=Math.max(1,Math.hypot(b.x-control.x,b.y-control.y));
 return [{x:a.x+(control.x-a.x)*17/beginLength,y:a.y+(control.y-a.y)*17/beginLength},control,
   {x:b.x-(b.x-control.x)*17/endLength,y:b.y-(b.y-control.y)*17/endLength}];
}
function curvePoint(curve,progress){
 const [a,c,b]=curve,u=Math.max(0,Math.min(1,progress)),v=1-u;
 return {x:v*v*a.x+2*v*u*c.x+u*u*b.x,y:v*v*a.y+2*v*u*c.y+u*u*b.y};
}
function paintScene(policy){
 const p=playbackState,canvas=document.querySelector('#canvas-'+policy);
 if(!canvas)return;
 const width=canvas.clientWidth,height=330,pixelRatio=Math.min(2,window.devicePixelRatio||1);
 if(canvas.width!==Math.round(width*pixelRatio)||canvas.height!==Math.round(height*pixelRatio)){canvas.width=Math.round(width*pixelRatio);canvas.height=Math.round(height*pixelRatio)}
 const context=canvas.getContext('2d');context.setTransform(pixelRatio,0,0,pixelRatio,0,0);
 context.clearRect(0,0,width,height);context.fillStyle='#103137';context.fillRect(0,0,width,height);
 context.strokeStyle='#c1e8db0c';context.lineWidth=1;
 for(let x=15;x<width;x+=25){context.beginPath();context.moveTo(x,0);context.lineTo(x,height);context.stroke()}
 for(let y=15;y<height;y+=25){context.beginPath();context.moveTo(0,y);context.lineTo(width,y);context.stroke()}
 const nodes=window.INITIAL_NETWORK.nodes.map(n=>({id:n.id,x:30+(n.x-39)/726*(width-60),y:36+(n.y-46)/321*(height-76)}));
 const positions=new Map(nodes.map(n=>[n.id,n]));
 const current=p.data[policy].trips.filter(t=>matchesCargo(t)&&t[5]<=p.time&&t[7]>p.time);
 const selected=selectedTrip(),highlight=p.focus&&selected;
 const legs=new Map();
 for(const t of current){
   const nodes=t[2]===-1?[t[1],t[3]]:[t[1],t[2],t[3]];
   for(let i=0;i<nodes.length-1;i++)legs.set(nodes[i]+','+nodes[i+1],[nodes[i],nodes[i+1],sameContext(t,selected)]);
 }
 if(highlight){
   const path=policy==='baseline'?[[selected[1],selected[3]],...(selected[2]===-1?[]:[[selected[2],selected[3]]])]:
     selected[2]===-1?[[selected[1],selected[3]]]:[[selected[1],selected[2]],[selected[2],selected[3]]];
   for(const [a,b] of path)legs.set(a+','+b,[a,b,true]);
 }
 for(const [a,b,related] of legs.values()){
   const curve=curvedLeg(positions.get(a),positions.get(b));
   context.globalAlpha=highlight?(related?.8:.12):.35;
   context.strokeStyle=highlight&&related?'#f1be77':'#72aba8';context.lineWidth=highlight&&related?1.7:1;
   context.beginPath();context.moveTo(curve[0].x,curve[0].y);context.quadraticCurveTo(curve[1].x,curve[1].y,curve[2].x,curve[2].y);context.stroke();
   if(highlight&&related){
     const tip=curvePoint(curve,.82),prior=curvePoint(curve,.78),angle=Math.atan2(tip.y-prior.y,tip.x-prior.x);
     context.fillStyle='#f1be77';context.beginPath();context.moveTo(tip.x,tip.y);
     context.lineTo(tip.x-7*Math.cos(angle-.5),tip.y-7*Math.sin(angle-.5));
     context.lineTo(tip.x-7*Math.cos(angle+.5),tip.y-7*Math.sin(angle+.5));context.closePath();context.fill();
   }
 }
 const hits=[];
 for(const n of nodes){
   const index=p.data.parks.indexOf(n.id);
   const stock=p.cargo==='all'?p.scenes[policy].stock.slice(index*3,index*3+3).reduce((a,b)=>a+b,0):p.scenes[policy].stock[index*3+p.data.classes.indexOf(p.cargo)];
   const chosen=selected&&[selected[1],selected[2],selected[3]].includes(n.id);
   context.globalAlpha=highlight&&!chosen?.38:1;
   const radius=11;
   context.beginPath();context.arc(n.x,n.y,radius,0,Math.PI*2);context.fillStyle=chosen?'#715535':'#28565a';context.fill();
   context.strokeStyle=chosen?'#f0bc76':'#7baeb1';context.lineWidth=chosen?2:1;context.stroke();
   context.fillStyle='#f0fbf4';context.font='600 11px Inter,Arial';context.textAlign='center';context.textBaseline='middle';context.fillText(String(n.id),n.x,n.y);
   hits.push({x:n.x,y:n.y,node:n.id,stock});
 }
 for(const t of current){
   const second=t[2]!==-1&&p.time>=t[6];
   const a=second?t[2]:t[1],b=second?t[3]:(t[2]===-1?t[3]:t[2]);
   const begin=second?t[6]:t[5],end=second?t[7]:(t[2]===-1?t[7]:t[6]);
   const point=curvePoint(curvedLeg(positions.get(a),positions.get(b)),(p.time-begin)/Math.max(1,end-begin));
   const picked=p.selected?.policy===policy&&p.selected.id===t[0];
   context.globalAlpha=highlight&&!sameContext(t,selected)?.12:1;
   context.fillStyle=t[2]===-1?'#91d5ec':'#ffba64';context.strokeStyle=picked?'#ffffff':'#0c3034';context.lineWidth=picked?2:1;
   if(picked){
     const next=curvePoint(curvedLeg(positions.get(a),positions.get(b)),(p.time-begin)/Math.max(1,end-begin)+.01);
     context.save();context.translate(point.x,point.y);context.rotate(Math.atan2(next.y-point.y,next.x-point.x));
     context.beginPath();context.roundRect(-7,-4,10,8,1.5);context.rect(3,-3,5,6);context.fill();context.stroke();
     context.fillStyle='#132c2e';context.fillRect(-5,-5,3,2);context.fillRect(-5,3,3,2);context.fillRect(4,-4,2,2);context.fillRect(4,2,2,2);context.restore();
   }else{context.beginPath();context.roundRect(point.x-3.5,point.y-2.7,7,5.4,1.4);context.fill();context.stroke();}
   hits.push({...point,trip:t});
 }
 context.globalAlpha=1;p.hits[policy]=hits;
 const v=totalsFor(p.scenes[policy]);
 document.querySelector('#metrics-'+policy).innerHTML=`<div><small>在途车辆</small><b>${fmt(current.length)}<em>辆</em></b></div><div><small>月台待装</small><b>${fmt(v.stock)}<em>箱</em></b></div><div><small>累计已送达</small><b>${wan(v.delivered)}<em>万箱</em></b></div><div><small>累计承诺运费</small><b>${wan(v.cost)}<em>万元</em></b></div>`;
}
function paintPlayback(force=false){
 const p=playbackState;if(!p.data||p.data.dt!==p.dt||p.data.date!==p.day||pageName()!=='playback')return;
 applyTime();paintScene('baseline');paintScene('adaptive');
 const minute=Math.floor(p.time);
 document.querySelector('#playClock').textContent=clockText(p.time,true);
 document.querySelector('#replayTime').value=minute;
 document.querySelector('#playToggle').textContent=p.playing?'暂停':'播放';
 const absolute=Date.parse(p.day+'T00:00:00Z')+minute*60000;
 const schedules=p.index.results[String(p.dt)].adaptive.parameters.calibration;
 const rule=[...schedules].reverse().find(r=>Date.parse(r.activeAt.replace(' ','T')+':00Z')<=absolute);
 document.querySelector('#playRule').textContent=rule?.margin==null?(rule?.selection==='warmup_direct'?'初始观察期 · 全部直发':'历史比较选择 · 全部直发'):'本期规则 · '+Math.round(rule.margin*100)+'% 缓冲保护';
 const pools=p.data.adaptive.trips.filter(t=>t[2]!==-1&&t[5]>=0&&t[5]<1440&&matchesCargo(t));
 document.querySelector('#nextPool').disabled=!pools.length;
 document.querySelector('#nextPool').textContent=pools.length?(p.selected?.policy==='adaptive'&&selectedTrip()?.[2]!==-1?'下一次拼车':'定位一次拼车'):'该日该货类无拼车';
 if(force||minute!==p.lastMinute){paintEvents();paintInspector();p.lastMinute=minute}
}
function paintEvents(){
 const p=playbackState;
 const list=p.events.filter(e=>e.minute<=p.time&&matchesCargo(e.trip)).slice(-7).reverse();
 document.querySelector('#playEvents').innerHTML=list.map(e=>`<button class="replay-event" data-replay-trip="${e.policy},${e.trip[0]}"><time>${clockText(e.minute)}</time><span><b>${e.type} · ${routeText(e.trip)}</b><small>${e.policy==='baseline'?'全部直发':'滚动策略'} · ${cls[p.data.classes[e.trip[4]]]} · ${e.type==='途经装货'?'本次装 '+e.trip[9]:e.type==='抵达目的地'?'交付 '+(e.trip[8]+e.trip[9]):'出发实载 '+e.trip[8]} 箱</small></span></button>`).join('')||'<p class="empty">当前时刻之前没有事件，播放或拖动时间轴查看。</p>';
}
function paintInspector(){
 const p=playbackState,t=selectedTrip();if(!t){document.querySelector('#playInspector').innerHTML='<h2>查看一辆车</h2><p class="explain">点击移动的车辆、最近事件，或使用“定位一次拼车”。</p>';return}
 const pooled=t[2]!==-1,loaded=p.time<t[5]?0:t[8]+(pooled&&p.time>=t[6]?t[9]:0);
 const status=p.time<t[5]?'尚未出发':p.time>=t[7]?'已抵达目的园区':pooled&&p.time<t[6]?'前往途经园区':'前往目的园区';
 document.querySelector('#playInspector').innerHTML=`<div class="phead"><h2>${routeText(t)}</h2>${tag(p.selected.policy==='baseline'?'全部直发':'滚动策略',pooled?'amber':'gray')}</div><p class="sub">${cls[p.data.classes[t[4]]]} · ${status} · 车次 ${p.selected.policy}-${String(p.dt).padStart(3,'0')}-${t[0]}</p>
 <div class="vehicle-load"><span style="width:${loaded/t[10]*100}%"></span><b>当前装载 ${loaded} / ${t[10]} 箱</b></div>
 <div class="journey-times"><button data-replay-step="${t[12]}"><small>${t[1]} 号园区首箱入月台</small><strong>${clockText(t[12],true)}</strong><span>本趟在此园区等待 ${t[5]-t[12]} 分钟后发车</span></button><button data-replay-step="${t[5]}"><small>${t[1]} 号园区发车</small><strong>${clockText(t[5],true)}</strong><span>装 ${t[8]} 箱 · 首箱 ${clockText(t[12],true)} 到月台</span></button>${pooled?`<button data-replay-step="${t[6]}"><small>${t[2]} 号园区装货</small><strong>${clockText(t[6],true)}</strong><span>装 ${t[9]} 箱 · 首箱 ${clockText(t[13],true)} 到月台</span></button>`:''}<button data-replay-step="${t[7]}"><small>${t[3]} 号园区抵达</small><strong>${clockText(t[7],true)}</strong><span>本趟承诺运费 ¥${fmt(t[11])}</span></button></div><p class="chartfoot">点击时间可跳转。图中突出同目的地、同货类的相关线路；各项指标按所选货类全网累计。</p>`;
}
function updateMonthComparison(){
 const p=playbackState,r=p.index.results[String(p.dt)];
 const cost=policy=>p.cargo==='all'?r[policy].cost:r[policy].groups.filter(g=>g.cargo===p.cargo).reduce((n,g)=>n+g.cost,0);
 const base=cost('baseline'),save=base-cost('adaptive');
 document.querySelector('#monthComparison').innerHTML=`<div><b>完整月同档结果</b><span>${p.dt} 分钟 · ${p.cargo==='all'?'全部货类':cls[p.cargo]}</span></div><strong class="${simTone(save)}">净节省 ${signedMoney(save)} 万元 · ${signedRate(base?save/base:0)}</strong><a class="textbtn" href="#simulations">查看全网九档结果</a><small>回放跟踪的是当时已承诺费用与在途状态，最终节约率按同一批完整输入及尾货结清计算。</small>`;
}
function seekPlayback(value){
 stopPlayback();playbackState.time=Math.max(0,Math.min(1439,Number(value)));paintPlayback(true);
}
function jumpPlayback(minute){
 const p=playbackState;
 const target=new Date(Date.parse(p.day+'T00:00:00Z')+minute*60000);
 const day=target.toISOString().slice(0,10),value=target.getUTCHours()*60+target.getUTCMinutes();
 if(day===p.day)return seekPlayback(value);
 if(!p.index.dates.includes(day))return;
 p.day=day;p.time=value;render();
}
function playTick(now){
 const p=playbackState;if(!p.playing||pageName()!=='playback')return;
 const elapsed=Math.min(250,now-p.lastReal);p.lastReal=now;
 p.time=Math.min(1439,p.time+elapsed*p.speed/1000);
 if(now-p.lastPaint>=70){paintPlayback();p.lastPaint=now}
 if(p.time>=1439){stopPlayback();paintPlayback(true);return}
 p.frame=requestAnimationFrame(playTick);
}
document.addEventListener('click',event=>{
 const link=event.target.closest('a');
 if(link?.getAttribute('href')==='#simulations'&&pageName()==='playback')simState.dt=playbackState.dt;
 if(link?.getAttribute('href')==='#playback'&&pageName()==='simulations'&&playbackState.dt!==simState.dt){
   playbackState.dt=simState.dt;playbackState.selected=null;playbackState.autoFocus=true;
 }
 const button=event.target.closest('[data-play],[data-replay-trip],[data-replay-step]');
 if(button){
   const p=playbackState;
   if(button.dataset.replayTrip){const [policy,id]=button.dataset.replayTrip.split(',');p.selected={policy,id:+id};stopPlayback();paintPlayback(true);return}
   if(button.dataset.replayStep!==undefined)return jumpPlayback(+button.dataset.replayStep);
   switch(button.dataset.play){
     case 'toggle':if(p.playing){stopPlayback();paintPlayback(true)}else{if(p.time>=1439)seekPlayback(0);p.playing=true;p.lastReal=performance.now();p.frame=requestAnimationFrame(playTick);paintPlayback(true)}break;
     case 'nextPool':{const pools=p.data.adaptive.trips.filter(t=>t[2]!==-1&&t[5]>=0&&t[5]<1440&&matchesCargo(t)).sort((a,b)=>a[5]-b[5]);const next=pools.find(t=>t[5]>p.time)||pools[0];if(next){p.selected={policy:'adaptive',id:next[0]};seekPlayback(next[5])}break}
     case 'retry':loadPlayback();break;
     case 'method':showModal('回放如何还原仿真', '<p class="explain">车辆来自全部直发参考实现和已通过官方校验的滚动策略逐车明细。时间轴按原始分钟记录推进，月台库存由累计到货减去实际装车量得到，包含正在等待集货车的已预留货物。</p><p class="explain">车辆移动进度按各段标准耗时插值，园区位置采用时效拓扑示意。途经装货按赛题规则即到即走。</p><p class="hint">这里回放已计算的车次。共享时钟下两边的承诺费用和已送达箱数会因发车先后而不同，完整月结果用于比较最终节约。</p>');break;
   }
 }
 if(event.target.matches('.replay-canvas')){
   const p=playbackState,policy=event.target.id.replace('canvas-',''),rect=event.target.getBoundingClientRect();
   const x=event.clientX-rect.left,y=event.clientY-rect.top;
   const hit=(p.hits[policy]||[]).map(h=>({...h,distance:Math.hypot(h.x-x,h.y-y)})).filter(h=>h.distance<(h.trip?9:16)).sort((a,b)=>a.distance-b.distance)[0];
   if(!hit)return;
   stopPlayback();
   if(hit.trip){p.selected={policy,id:hit.trip[0]};paintPlayback(true)}
   else{paintPlayback(true);showModal('园区 '+hit.node+' · '+clockText(p.time,true),'<p class="explain">'+(policy==='baseline'?'全部直发':'滚动策略')+'，当前月台待装 '+fmt(hit.stock)+' 箱，汇总各目的地，包含已预留的货物。</p>')}
 }
});
document.addEventListener('change',event=>{
 const p=playbackState,{id,value}=event.target;
 if(id==='replayDt'){p.dt=+value;p.selected=null;p.autoFocus=true;render()}
 if(id==='replayDay'){if(!p.index?.dates.includes(value)){event.target.value=p.day;document.querySelector('#playStatus').textContent='请选择回放日期范围内的一天。';return}p.day=value;p.selected=null;p.autoFocus=true;p.time=value>p.index.inputEnd.slice(0,10)?0:660;render()}
 if(id==='replayCargo'){p.cargo=value;p.selected=null;if(p.data&&p.data.dt===p.dt&&p.data.date===p.day){updateMonthComparison();paintPlayback(true)}}
 if(id==='replaySpeed')p.speed=+value;
 if(id==='replayFocus'){p.focus=event.target.checked;paintPlayback(true)}
});
document.addEventListener('input',event=>{if(event.target.id==='replayTime')seekPlayback(event.target.value)});
window.addEventListener('resize',()=>{if(typeof pageName==='function'&&pageName()==='playback')paintPlayback(true)});
