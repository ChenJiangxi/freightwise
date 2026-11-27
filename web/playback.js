'use strict';
const playbackState={index:null,data:null,dt:60,day:'2026-08-17',time:660,cargo:'all',policy:'baseline',speed:5,
 playing:false,request:0,frame:0,lastReal:0,lastPaint:0,lastMinute:-1,cache:new Map(),scenes:null,input:null,
 selected:null,park:null,hits:[],events:[],view:{scale:1,x:0,y:0},drag:null,dragged:false,expanded:false};
const replayPolicies={baseline:'全部直发',adaptive:'滚动校准策略'};
function stopPlayback(){playbackState.playing=false;if(playbackState.frame)cancelAnimationFrame(playbackState.frame);playbackState.frame=0}
function replayOptions(items,value){return items.map(([k,v])=>`<option value="${k}" ${String(value)===String(k)?'selected':''}>${v}</option>`).join('')}
function playbackPage(){
 const p=playbackState;
 return `<section class="simulation-stage ${p.expanded?'expanded':''}" id="simulationStage" aria-label="园区运输仿真">
 <header class="stage-header"><div class="stage-title"><button class="iconbtn mobile" aria-label="打开导航" data-do="menu">${icon('menu')}</button><div><div class="stage-eyebrow">FREIGHTWISE <span>/</span> TRANSPORT SIMULATION</div><h1>运输仿真<span>历史数据回放</span></h1></div></div>
 <div class="stage-settings"><label class="stage-setting"><span>回放场景</span><select id="replayPolicy" aria-label="回放场景">${replayOptions(Object.entries(replayPolicies),p.policy)}</select></label>
 <label class="stage-setting"><span>回放日期</span><input type="date" id="replayDay" aria-label="回放日期" value="${p.day}" min="2026-08-01" max="2026-09-01"></label>
 <label class="stage-setting"><span>回放时间</span><input type="time" id="replayClockInput" aria-label="回放时分" value="${clockText(p.time)}" min="00:00" max="23:59" step="60" required></label>
 <label class="stage-setting"><span>时效档位</span><select id="replayDt" aria-label="回放时效档位">${replayOptions(deltas.map(n=>[n,n+' 分钟']),p.dt)}</select></label>
 <label class="stage-setting"><span>货物类型</span><select id="replayCargo" aria-label="回放货类">${replayOptions([['all','全部货类'],...Object.entries(cls)],p.cargo)}</select></label>
 <button class="stage-expand" data-play="fullscreen" aria-label="${p.expanded?'退出展开':'展开演示'}" title="${p.expanded?'退出展开':'展开演示'}" aria-pressed="${p.expanded}">${icon('scan')}</button></div></header>
 <div id="playStatus" role="status" aria-live="polite"></div><div class="stage-stats" id="stageMetrics" aria-label="截至回放时刻的运输状态"><p class="stage-loading">正在读取逐车计划…</p></div>
 <div class="stage-workspace"><div class="stage-map" id="stageMap"><canvas id="replayCanvas" aria-label="园区时效拓扑，移动标记代表在途车辆；可拖动平移，通过右侧园区和事件按钮查看明细"></canvas>
 <div class="stage-map-caption"><span class="stage-state" id="sceneState">已暂停</span><span id="mapScope">全网运输</span></div>
 <div class="stage-map-actions"><button data-play="nextPool" id="nextPool" disabled>查看集货场景 ${icon('next',true)}</button><button data-play="clear" id="clearSelection" hidden>取消选择 ${icon('x',true)}</button></div>
 <div class="stage-map-tooltip" id="mapTooltip" hidden></div><div class="stage-map-help">点园区查看月台 · 点车辆查看旅程 · 拖动平移</div>
 <div class="stage-map-tools"><button data-play="zoomIn" aria-label="放大地图">＋</button><button data-play="zoomOut" aria-label="缩小地图">−</button><button data-play="resetView" aria-label="复位地图">◎</button></div>
 <div class="stage-map-key"><span><i class="direct"></i>直发车辆</span><span><i class="pool"></i>集货车辆</span><span>圆环大小表示月台库存</span><small>时效拓扑示意 · 非地理坐标</small></div></div>
 <section class="stage-inspector" aria-label="仿真详情"><div class="stage-inspector-head"><span id="inspectorLabel">现场动态</span><button class="textbtn" data-play="clear" id="inspectorBack" hidden>返回动态</button></div><div id="playInspector" class="stage-inspector-content"><p class="stage-loading">正在还原月台与车辆…</p></div></section></div>
 <footer class="stage-timeline"><div class="stage-transport"><div class="stage-clock"><time id="playClock">${clockText(p.time)}</time><span id="playDate">${p.day}</span></div>
 <div class="stage-play-buttons"><button class="stage-step" data-play="back" aria-label="后退一分钟" title="后退一分钟">−1′</button><button class="stage-play" data-play="toggle" id="playToggle" disabled aria-label="播放仿真"><span class="play-glyph"></span><span id="playToggleText">播放</span></button><button class="stage-step" data-play="forward" aria-label="前进一分钟" title="前进一分钟">+1′</button><button class="stage-next" data-play="nextEvent" id="nextEvent" disabled>下一事件 ${icon('next',true)}</button></div>
 <label class="stage-speed"><span>播放速度</span><select id="replaySpeed" aria-label="播放速度">${replayOptions([1,5,10,30,60].map(n=>[n,n+' 分钟 / 秒']),p.speed)}</select></label><span class="stage-rule" id="playRule"></span></div>
 <div class="stage-scrubber"><div class="stage-activity" id="replayActivity" aria-hidden="true"></div><input id="replayTime" aria-label="拖动回放时间轴" aria-valuetext="${clockText(p.time)}" type="range" min="0" max="1439" step="1" value="${Math.floor(p.time)}"><div id="journeyMarkers" class="stage-journey-markers"></div><div class="timeline-ticks"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:59</span></div></div>
 <div class="stage-bottom-note"><span id="playSource">输入记录 2026-08-01 — 08-31 · 按实际车次回放</span><span>柱高：每 15 分钟发车数 <button class="textbtn" data-play="method">回放说明</button></span></div></footer></section>`;
}
async function loadPlayback(){
 const p=playbackState,id=++p.request;
 try{
  const read=async url=>{const response=await fetch(url);if(!response.ok)throw Error('回放数据读取失败');return response.json()};
  if(!p.index)p.index=await read('api/replay/index');
  if(!p.index.dates.includes(p.day))p.day=p.index.dates[0];
  const key=p.dt+'-'+p.day;let data=p.cache.get(key);
  if(!data){data=await read('api/replay?dt='+p.dt+'&day='+p.day);p.cache.set(key,data);if(p.cache.size>4)p.cache.delete(p.cache.keys().next().value)}
  if(id!==p.request||pageName()!=='playback')return;
  p.data=data;p.events=[];
  for(const policy of Object.keys(replayPolicies))for(const trip of data[policy].trips){
   const pooled=trip[2]!==-1;
   if(trip[5]>=0&&trip[5]<1440)p.events.push({minute:trip[5],policy,trip,type:pooled?'集货发车':trip[8]===trip[10]?'满载直发':'直发出车',kind:'depart'});
   if(pooled&&trip[6]>=0&&trip[6]<1440)p.events.push({minute:trip[6],policy,trip,type:'途经装货',kind:'pickup'});
   if(trip[7]>=0&&trip[7]<1440)p.events.push({minute:trip[7],policy,trip,type:'送达目的地',kind:'arrival'});
  }
  p.events.sort((a,b)=>a.minute-b.minute||a.trip[0]-b.trip[0]);resetScene();
  document.querySelector('#playToggle').disabled=false;document.querySelector('#playStatus').textContent='';
  Object.assign(document.querySelector('#replayDay'),{min:p.index.dates[0],max:p.index.dates.at(-1),value:p.day});
  document.querySelector('#playSource').textContent=`输入记录 ${p.index.inputStart.slice(0,10)} — ${p.index.inputEnd.slice(0,10)} · 指标从月初累计`;
  paintActivity();paintPlayback(true);
 }catch(error){if(id===p.request&&pageName()==='playback')document.querySelector('#playStatus').innerHTML=esc(error.message)+' <button class="textbtn" data-play="retry">重试</button>'}
}
function resetScene(){
 const p=playbackState;p.scenes={};
 for(const key of Object.keys(replayPolicies)){const initial=p.data[key].initial;p.scenes[key]={stock:initial.stock.slice(),totals:initial.totals.map(a=>a.slice()),stockIndex:0,statsIndex:0}}
 p.input={values:p.data.inputInitial.slice(),index:0};p.lastMinute=-1;p.applied=-1;
}
function applyTime(){
 const p=playbackState,t=Math.floor(p.time);if(t<p.applied)resetScene();
 for(const key of Object.keys(replayPolicies)){
  const scene=p.scenes[key],data=p.data[key];
  while(scene.stockIndex<data.stock.length&&data.stock[scene.stockIndex][0]<=t){const [,park,cargo,change]=data.stock[scene.stockIndex++];scene.stock[park*3+cargo]+=change}
  while(scene.statsIndex<data.stats.length&&data.stats[scene.statsIndex][0]<=t){const [,cargo,departures,cost,delivered]=data.stats[scene.statsIndex++];scene.totals[cargo][0]+=departures;scene.totals[cargo][1]+=cost;scene.totals[cargo][2]+=delivered}
 }
 while(p.input.index<p.data.inputEvents.length&&p.data.inputEvents[p.input.index][0]<=t){const [,cargo,amount]=p.data.inputEvents[p.input.index++];p.input.values[cargo]+=amount}
 p.applied=t;
}
function matchesCargo(trip){return playbackState.cargo==='all'||playbackState.data.classes[trip[4]]===playbackState.cargo}
function selectReplayTrip(policy,trip){const p=playbackState;p.policy=policy;p.park=null;p.selected={policy,id:trip[0],day:p.day,trip:trip.slice()};const picker=document.querySelector('#replayPolicy');if(picker)picker.value=policy}
function selectedTrip(){
 const p=playbackState;if(!p.selected||!p.data)return null;
 const current=p.data[p.selected.policy].trips.find(t=>t[0]===p.selected.id);if(current)return current;
 if(!p.selected.trip)return null;
 const t=p.selected.trip.slice(),offset=(Date.parse(p.selected.day+'T00:00:00Z')-Date.parse(p.day+'T00:00:00Z'))/60000;
 for(const i of [5,7,12])t[i]+=offset;if(t[2]!==-1)for(const i of [6,13])t[i]+=offset;return t;
}
function clockText(minute,full=false){const d=new Date(Date.parse(playbackState.day+'T00:00:00Z')+Math.floor(minute)*60000).toISOString();return full?d.slice(0,16).replace('T',' '):d.slice(11,16)}
function routeText(t){return t[1]+(t[2]===-1?'':' → '+t[2])+' → '+t[3]}
function replayCargoIndices(){const p=playbackState;return p.cargo==='all'?[0,1,2]:[p.data.classes.indexOf(p.cargo)]}
function parkStock(park){const p=playbackState,index=p.data.parks.indexOf(park);return index<0?0:replayCargoIndices().reduce((sum,c)=>sum+p.scenes[p.policy].stock[index*3+c],0)}
function tripLoad(t,time=playbackState.time){return time<t[5]||time>=t[7]?0:t[8]+(t[2]!==-1&&time>=t[6]?t[9]:0)}
function replayTotals(){
 const p=playbackState,indices=replayCargoIndices(),scene=p.scenes[p.policy],current=p.data[p.policy].trips.filter(t=>matchesCargo(t)&&t[5]<=p.time&&t[7]>p.time);
 return {current,input:indices.reduce((n,c)=>n+p.input.values[c],0),stock:p.data.parks.reduce((n,id)=>n+parkStock(id),0),cost:indices.reduce((n,c)=>n+scene.totals[c][1],0),delivered:indices.reduce((n,c)=>n+scene.totals[c][2],0),inTransit:current.reduce((n,t)=>n+tripLoad(t),0),departures:indices.reduce((n,c)=>n+scene.totals[c][0],0)};
}
function curvedLeg(a,b){const dx=b.x-a.x,dy=b.y-a.y,c={x:(a.x+b.x)/2-dy*.1,y:(a.y+b.y)/2+dx*.1},f=Math.max(1,Math.hypot(c.x-a.x,c.y-a.y)),e=Math.max(1,Math.hypot(b.x-c.x,b.y-c.y));return [{x:a.x+(c.x-a.x)*21/f,y:a.y+(c.y-a.y)*21/f},c,{x:b.x-(b.x-c.x)*21/e,y:b.y-(b.y-c.y)*21/e}]}
function curvePoint(curve,progress){const [a,c,b]=curve,u=Math.max(0,Math.min(1,progress)),v=1-u;return {x:v*v*a.x+2*v*u*c.x+u*u*b.x,y:v*v*a.y+2*v*u*c.y+u*u*b.y}}
function relatedTrip(t,s=selectedTrip()){const p=playbackState;if(p.park!==null)return [t[1],t[2],t[3]].includes(p.park);return !s||(t[3]===s[3]&&t[4]===s[4]&&[t[1],t[2]].some(o=>o!==-1&&[s[1],s[2]].includes(o)))}
function paintScene(totals){
 const p=playbackState,canvas=document.querySelector('#replayCanvas');if(!canvas)return;
 const width=canvas.clientWidth,height=canvas.clientHeight,dpr=Math.min(2,window.devicePixelRatio||1);if(!width||!height)return;
 if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)){canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr)}
 const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
 const background=ctx.createRadialGradient(width*.48,height*.45,0,width*.5,height*.5,width*.8);background.addColorStop(0,'#153e43');background.addColorStop(1,'#0c272d');ctx.fillStyle=background;ctx.fillRect(0,0,width,height);
 ctx.fillStyle='#72b8ad18';for(let x=18;x<width;x+=28)for(let y=18;y<height;y+=28){ctx.beginPath();ctx.arc(x,y,.8,0,Math.PI*2);ctx.fill()}
 const fit=Math.min((width-110)/726,(height-160)/321),scale=fit*p.view.scale;
 const nodes=window.INITIAL_NETWORK.nodes.map(n=>({id:n.id,x:width/2+(n.x-402)*scale+p.view.x,y:height/2+(n.y-202)*scale+p.view.y,stock:parkStock(n.id)}));
 const positions=new Map(nodes.map(n=>[n.id,n])),selected=selectedTrip(),focused=Boolean(selected||p.park!==null),legs=new Map();
 for(const t of totals.current){const path=t[2]===-1?[t[1],t[3]]:[t[1],t[2],t[3]];for(let i=0;i<path.length-1;i++){const key=path[i]+','+path[i+1],old=legs.get(key);legs.set(key,{a:path[i],b:path[i+1],related:relatedTrip(t,selected)||old?.related,chosen:old?.chosen||false})}}
 if(selected){const path=selected[2]===-1?[selected[1],selected[3]]:[selected[1],selected[2],selected[3]];for(let i=0;i<path.length-1;i++)legs.set(path[i]+','+path[i+1],{a:path[i],b:path[i+1],related:true,chosen:true})}
 for(const leg of legs.values()){
  const a=positions.get(leg.a),b=positions.get(leg.b);if(!a||!b)continue;const curve=curvedLeg(a,b);ctx.globalAlpha=leg.chosen?1:focused?(leg.related?.55:.08):.22;
  ctx.strokeStyle=leg.chosen?'#ffc67d':'#85b9b7';ctx.lineWidth=leg.chosen?2.5:1;ctx.beginPath();ctx.moveTo(curve[0].x,curve[0].y);ctx.quadraticCurveTo(curve[1].x,curve[1].y,curve[2].x,curve[2].y);ctx.stroke();
  if(leg.chosen){const tip=curvePoint(curve,.78),prior=curvePoint(curve,.75),angle=Math.atan2(tip.y-prior.y,tip.x-prior.x);ctx.fillStyle='#ffc67d';ctx.beginPath();ctx.moveTo(tip.x,tip.y);ctx.lineTo(tip.x-9*Math.cos(angle-.45),tip.y-9*Math.sin(angle-.45));ctx.lineTo(tip.x-9*Math.cos(angle+.45),tip.y-9*Math.sin(angle+.45));ctx.closePath();ctx.fill()}
 }
 const hits=[];
 for(const t of totals.current){
  const second=t[2]!==-1&&p.time>=t[6],a=positions.get(second?t[2]:t[1]),b=positions.get(second?t[3]:t[2]===-1?t[3]:t[2]);if(!a||!b)continue;
  const begin=second?t[6]:t[5],end=second?t[7]:t[2]===-1?t[7]:t[6],curve=curvedLeg(a,b),progress=(p.time-begin)/Math.max(1,end-begin),point=curvePoint(curve,progress),picked=p.selected?.id===t[0]&&p.selected.policy===p.policy;
  ctx.globalAlpha=focused&&!relatedTrip(t,selected)?.16:picked?1:.9;ctx.fillStyle=t[2]===-1?'#8fcee8':'#ffc174';ctx.strokeStyle=picked?'#ffffff':'#0c272d';ctx.lineWidth=picked?2:1;
  if(picked){const next=curvePoint(curve,progress+.01);ctx.save();ctx.translate(point.x,point.y);ctx.rotate(Math.atan2(next.y-point.y,next.x-point.x));ctx.shadowColor='#ffcf80';ctx.shadowBlur=12;ctx.beginPath();ctx.roundRect(-8,-5,11,10,2);ctx.rect(3,-4,6,8);ctx.fill();ctx.stroke();ctx.shadowBlur=0;ctx.restore()}
  else{ctx.beginPath();ctx.roundRect(point.x-3.5,point.y-2.5,7,5,1);ctx.fill();ctx.stroke()}hits.push({...point,trip:t,picked});
 }
 const maxStock=Math.max(1,...nodes.map(n=>n.stock)),nodeRadius=width<520?10:width<750?13:16;
 for(const n of nodes){
  const chosen=p.park===n.id||(selected&&[selected[1],selected[2],selected[3]].includes(n.id));ctx.globalAlpha=focused&&!chosen?.5:1;const ring=nodeRadius+4+Math.sqrt(n.stock/maxStock)*(width<520?8:13);
  ctx.beginPath();ctx.arc(n.x,n.y,ring,0,Math.PI*2);ctx.fillStyle=chosen?'#efb76c16':'#73d1ba12';ctx.fill();ctx.strokeStyle=chosen?'#d7ab6b55':'#6bb6a233';ctx.lineWidth=1;ctx.stroke();
  ctx.beginPath();ctx.arc(n.x,n.y,nodeRadius,0,Math.PI*2);ctx.fillStyle=chosen?'#71573b':'#244e54';ctx.fill();ctx.strokeStyle=chosen?'#ffcc8e':'#7bb7b0';ctx.lineWidth=chosen?2:1.2;ctx.stroke();
  ctx.fillStyle='#effaf7';ctx.font=`600 ${width<520?10:12}px Inter,Arial`;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(n.id),n.x,n.y);
  if(chosen||(width>800&&n.stock>maxStock*.58)){const label=fmt(n.stock)+' 箱';ctx.font='11px Inter,Arial';const size=ctx.measureText(label).width;ctx.fillStyle='#0c272dd9';ctx.fillRect(n.x-size/2-5,n.y+23,size+10,18);ctx.fillStyle=chosen?'#ffdaaa':'#b5d5ca';ctx.fillText(label,n.x,n.y+32)}hits.push({...n,node:n.id});
 }
 ctx.globalAlpha=1;p.hits=hits;document.querySelector('#mapScope').textContent=`${totals.current.length} 辆在途 · ${p.park!==null?'园区 '+p.park:selected?'已选 '+routeText(selected):'全网 '+p.data.parks.length+' 个园区'}`;
}
function paintMetrics(t){
 const metrics=[['累计到货',fmt(t.input),'箱','自 8 月 1 日起'],['月台待装',fmt(t.stock),'箱','包括已预留货物'],['在途货物',fmt(t.inTransit),'箱',fmt(t.current.length)+' 辆正在运输'],['累计送达',fmt(t.delivered),'箱','已到达目的园区'],['已承诺运费',wan(t.cost),'万元','发车时计入整趟费用']];
 document.querySelector('#stageMetrics').innerHTML=metrics.map(([label,value,unit,note],i)=>`<div class="stage-stat ${i===1?'stock-stat':''}"><span>${label}</span><strong>${value}<small>${unit}</small></strong><p>${note}</p></div>`).join('');
}
function visibleEvents(){const p=playbackState;return p.events.filter(e=>e.policy===p.policy&&matchesCargo(e.trip))}
function paintActivity(){const p=playbackState,counts=Array(96).fill(0);for(const t of p.data[p.policy].trips)if(matchesCargo(t)&&t[5]>=0&&t[5]<1440)counts[Math.floor(t[5]/15)]++;const max=Math.max(1,...counts);document.querySelector('#replayActivity').innerHTML=counts.map((n,i)=>`<i style="height:${n?Math.max(2,n/max*100):0}%" data-bin="${i}"></i>`).join('')}
function paintPlayback(force=false){
 const p=playbackState;if(!p.data||p.data.dt!==p.dt||p.data.date!==p.day||pageName()!=='playback')return;applyTime();const totals=replayTotals();paintScene(totals);const minute=Math.floor(p.time);
 document.querySelector('#playClock').textContent=clockText(p.time);document.querySelector('#playDate').textContent=p.day;
 const timeInput=document.querySelector('#replayClockInput');if(document.activeElement!==timeInput)timeInput.value=clockText(p.time);
 const slider=document.querySelector('#replayTime');slider.value=minute;slider.setAttribute('aria-valuetext',clockText(p.time));slider.style.setProperty('--progress',`${minute/1439*100}%`);
 document.querySelector('#playToggleText').textContent=p.playing?'暂停':'播放';document.querySelector('#playToggle').classList.toggle('playing',p.playing);document.querySelector('#playToggle').setAttribute('aria-label',p.playing?'暂停仿真':'播放仿真');
 const state=document.querySelector('#sceneState');state.textContent=p.playing?'回放中':minute===1439?'本日回放结束':'已暂停';state.classList.toggle('running',p.playing);
 const absolute=Date.parse(p.day+'T00:00:00Z')+minute*60000,rule=[...p.index.results[String(p.dt)].adaptive.parameters.calibration].reverse().find(r=>Date.parse(r.activeAt.replace(' ','T')+':00Z')<=absolute);
 document.querySelector('#playRule').textContent=p.policy==='baseline'?'满载即发 · 到期发尾车':rule?.margin==null?'当前规则：直发':`当前规则：${Math.round(rule.margin*100)}% 费用缓冲保护`;
 const pools=p.data.adaptive.trips.some(t=>t[2]!==-1&&t[5]>=0&&t[5]<1440&&matchesCargo(t));document.querySelector('#nextPool').disabled=!pools;document.querySelector('#nextPool').title=pools?'跳转到滚动策略的一趟集货车':'该日所选货类没有集货车次';
 document.querySelector('#nextEvent').disabled=!visibleEvents().some(e=>e.minute>p.time);document.querySelector('#clearSelection').hidden=!(p.selected||p.park!==null);
 if(force||minute!==p.lastMinute){paintMetrics(totals);paintInspector();paintJourneyMarkers();for(const bar of document.querySelectorAll('#replayActivity i'))bar.classList.toggle('elapsed',Number(bar.dataset.bin)*15<=minute);p.lastMinute=minute}
}
function eventRows(list){const p=playbackState;return list.map(e=>`<button class="stage-event" data-replay-event="${e.policy},${e.trip[0]},${e.minute}"><time>${clockText(e.minute)}</time><span><b>${e.type}</b><span>${routeText(e.trip)}</span><small>${cls[p.data.classes[e.trip[4]]]} · ${e.kind==='pickup'?'装入 '+e.trip[9]:e.kind==='arrival'?'送达 '+(e.trip[8]+e.trip[9]):'装载 '+e.trip[8]} 箱</small></span><i class="event-kind ${e.kind}"></i></button>`).join('')}
function paintInspector(){
 const p=playbackState,t=selectedTrip(),content=document.querySelector('#playInspector');document.querySelector('#inspectorBack').hidden=!(t||p.park!==null);document.querySelector('#inspectorLabel').textContent=t?'车辆旅程':p.park!==null?'园区月台':'现场动态';
 if(t){content.innerHTML=tripInspector(t);return}if(p.park!==null){content.innerHTML=parkInspector(p.park);return}
 const list=visibleEvents().filter(e=>e.minute<=p.time).slice(-6).reverse(),ranked=p.data.parks.map(id=>[id,parkStock(id)]).sort((a,b)=>b[1]-a[1]).slice(0,4);
 content.innerHTML=`<p class="stage-panel-intro">观察货物等待、车辆发出和抵达的过程。点选地图或事件查看详情。</p><div class="stage-section-title"><h2>月台待装</h2><span>箱量最多的园区</span></div><div class="stage-park-list">${ranked.map(([id,q])=>`<button data-replay-park="${id}"><span class="park-number">${id}</span><span>园区 ${id}<small>${p.cargo==='all'?'全部货类':cls[p.cargo]}</small></span><b>${fmt(q)}<small>箱</small></b></button>`).join('')}</div><div class="stage-section-title"><h2>最近事件</h2><span>点击回到发生时刻</span></div><div class="stage-event-list">${eventRows(list)||'<p class="stage-panel-intro">这个时刻之前暂无车辆事件，可点击“下一事件”。</p>'}</div>`;
}
function parkInspector(park){
 const p=playbackState,index=p.data.parks.indexOf(park),stock=p.scenes[p.policy].stock,next=p.data[p.policy].trips.filter(t=>t[1]===park&&t[5]>=p.time&&t[5]<1440&&matchesCargo(t)).slice(0,5),incoming=p.data[p.policy].trips.filter(t=>t[3]===park&&t[5]<=p.time&&t[7]>p.time&&matchesCargo(t));
 return `<div class="stage-object-title"><span class="park-number large">${park}</span><div><h2>园区 ${park}</h2><p>${clockText(p.time,true)}</p></div></div><div class="stage-stock-total"><span>当前月台待装</span><strong>${fmt(parkStock(park))}<small>箱</small></strong></div><div class="stage-cargo-stock">${replayCargoIndices().map(c=>`<div><span>${cls[p.data.classes[c]]}</span><b>${fmt(stock[index*3+c])} 箱</b></div>`).join('')}</div><p class="stage-panel-intro">月台待装汇总各目的地，包含已预留等待集货车的货物。</p><div class="stage-section-title"><h3>正在送往这里</h3><span>${incoming.length} 辆</span></div><p class="stage-panel-intro">当前在途实载 ${fmt(incoming.reduce((n,t)=>n+tripLoad(t),0))} 箱。</p><div class="stage-section-title"><h3>本日后续出发</h3><span>回放计划</span></div>${next.map(t=>`<button class="stage-planned-trip" data-replay-trip="${p.policy},${t[0]}"><time>${clockText(t[5])}</time><span>${routeText(t)}<small>${cls[p.data.classes[t[4]]]} · 首发 ${fmt(t[8])} 箱</small></span>${icon('next',true)}</button>`).join('')||'<p class="stage-panel-intro">本日所选货类没有后续出发计划。</p>'}`;
}
function tripDeadline(t){const p=playbackState,direct=o=>window.INITIAL_NETWORK.links.find(r=>r.o===o&&r.d===t[3])?.minutes,first=direct(t[1]),second=t[2]===-1?null:direct(t[2]);if(first==null||(t[2]!==-1&&second==null))return null;return Math.min(t[12]+p.dt+first,t[2]===-1?Infinity:t[13]+p.dt+second)}
function tripInspector(t){
 const p=playbackState,pooled=t[2]!==-1,loaded=tripLoad(t),delivered=p.time>=t[7],total=t[8]+t[9],deadline=tripDeadline(t),status=p.time<t[12]?'首批货尚未到月台':p.time<t[5]?'月台等候':delivered?'已送达':pooled&&p.time<t[6]?'前往集货园区':'前往目的园区';
 const reason=pooled?`首发装入 ${t[8]} 箱，途经园区 ${t[2]} 再装 ${t[9]} 箱，同货类送往园区 ${t[3]}。`:t[8]===t[10]?`货物已装满 ${t[10]} 箱，执行满载直发。`:t[5]===t[12]+p.dt?`首批货已等 ${p.dt} 分钟，执行到期直发，实际装载 ${t[8]} 箱。`:`本车按计划直发，实际装载 ${t[8]} 箱，首批货等待 ${t[5]-t[12]} 分钟。`;
 const stops=[{time:t[12],name:'首批货进入月台',detail:`园区 ${t[1]} · 此后等待 ${t[5]-t[12]} 分钟`},{time:t[5],name:`从园区 ${t[1]} 出发`,detail:`装入 ${t[8]} 箱`},...(pooled?[{time:t[6],name:`途经园区 ${t[2]} 装货`,detail:`再装 ${t[9]} 箱 · 即到即走`}]:[]),{time:t[7],name:`送达园区 ${t[3]}`,detail:`交付 ${total} 箱`}];
 return `<div class="stage-trip-heading"><span class="stage-trip-type ${pooled?'pooled':''}">${pooled?'集货车辆':'直发车辆'}</span><span class="stage-trip-status">${status}</span><h2>${routeText(t)}</h2><p>${cls[p.data.classes[t[4]]]} · 车次 ${p.selected.policy}-${String(p.dt).padStart(3,'0')}-${t[0]}</p></div><div class="stage-load"><div><span>${delivered?'已交付箱数':'当前车上实载'}</span><strong>${fmt(delivered?total:loaded)}<small> / ${t[10]} 箱</small></strong></div><div class="stage-load-track"><i style="width:${(delivered?total:loaded)/t[10]*100}%"></i></div>${pooled&&p.time<t[6]?`<p>途经装货后：${total} / ${t[10]} 箱</p>`:''}</div><div class="stage-decision"><h3>${pooled?'集货安排':'发车依据'}</h3><p>${reason}</p></div><div class="stage-section-title"><h3>运输过程</h3><span>点时间逐步查看</span></div><div class="stage-journey">${stops.map((s,i)=>`<button class="${p.time>=s.time?'done':''} ${p.time>=s.time&&(i===stops.length-1||p.time<stops[i+1].time)?'current':''}" data-replay-step="${s.time}"><i></i><span><b>${s.name}</b><small>${s.detail}</small></span><time>${clockText(s.time)}<small>${clockText(s.time,true).slice(5,10)}</small></time></button>`).join('')}</div><div class="stage-trip-facts"><div><span>整趟运费</span><strong>¥ ${fmt(t[11])}</strong></div>${deadline!==null?`<div><span>最早到达截止</span><strong>${clockText(deadline,true).slice(5)}</strong></div><div><span>${delivered?'送达时限余量':'计划送达时限余量'}</span><strong>${deadline-t[7]} 分钟</strong></div>`:''}</div><p class="stage-panel-intro">时限取本车所装各批货的最早截止；车辆位置按标准在途时间推进。</p>`;
}
function paintJourneyMarkers(){const t=selectedTrip(),points=t?[[t[5],'出发'],...(t[2]!==-1?[[t[6],'装货']]:[]),[t[7],'送达']]:[];document.querySelector('#journeyMarkers').innerHTML=points.filter(([m])=>m>=0&&m<1440).map(([m,name])=>`<button style="left:${m/1439*100}%" data-replay-step="${m}" aria-label="跳转到${name} ${clockText(m)}" title="${name} ${clockText(m)}"></button>`).join('')}
function seekPlayback(value){stopPlayback();playbackState.time=Math.max(0,Math.min(1439,Number(value)));paintPlayback(true)}
function selectReplayClock(input){
 if(!input.value||!input.validity.valid){input.reportValidity();return}
 const [hour,minute]=input.value.split(':').map(Number);seekPlayback(hour*60+minute);
}
function jumpPlayback(minute){const p=playbackState,target=new Date(Date.parse(p.day+'T00:00:00Z')+minute*60000),day=target.toISOString().slice(0,10),value=target.getUTCHours()*60+target.getUTCMinutes();if(day===p.day)return seekPlayback(value);if(!p.index.dates.includes(day))return;p.day=day;p.time=value;render()}
function playTick(now){const p=playbackState;if(!p.playing||pageName()!=='playback')return;const elapsed=Math.min(250,now-p.lastReal);p.lastReal=now;p.time=Math.min(1439,p.time+elapsed*p.speed/1000);if(now-p.lastPaint>=70){paintPlayback();p.lastPaint=now}if(p.time>=1439){stopPlayback();paintPlayback(true);return}p.frame=requestAnimationFrame(playTick)}
function togglePlayback(){const p=playbackState;if(!p.data)return;if(p.playing){stopPlayback();paintPlayback(true)}else{if(p.time>=1439)seekPlayback(0);p.playing=true;p.lastReal=performance.now();p.frame=requestAnimationFrame(playTick);paintPlayback(true)}}
function replayHit(event){const p=playbackState,rect=event.target.getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top;return p.hits.map(h=>({...h,distance:Math.hypot(h.x-x,h.y-y)})).filter(h=>h.distance<(h.trip?10:22)).sort((a,b)=>a.distance-b.distance)[0]}
function clearReplaySelection(){playbackState.selected=null;playbackState.park=null;paintPlayback(true)}
function setReplayPolicy(policy){const p=playbackState;stopPlayback();p.policy=policy;p.selected=null;p.park=null;if(p.data&&p.data.dt===p.dt&&p.data.date===p.day){paintActivity();paintPlayback(true)}}
function updateStageExpansion(){
 const p=playbackState,stage=document.querySelector('#simulationStage');if(!stage)return;
 stage.classList.toggle('expanded',p.expanded);document.body.classList.toggle('replay-expanded',p.expanded);
 const active=p.expanded||Boolean(document.fullscreenElement),button=stage.querySelector('[data-play="fullscreen"]');
 button.setAttribute('aria-pressed',String(active));button.setAttribute('aria-label',active?'退出展开':'展开演示');button.title=active?'退出展开':'展开演示';paintPlayback(true);
}
async function expandReplayStage(){
 if(document.fullscreenElement)await document.exitFullscreen();
 else if(playbackState.expanded)playbackState.expanded=false;
 else try{await document.querySelector('#simulationStage').requestFullscreen()}catch{playbackState.expanded=true}
 updateStageExpansion();
}

document.addEventListener('click',async event=>{
 const p=playbackState,button=event.target.closest('[data-play],[data-replay-trip],[data-replay-event],[data-replay-step],[data-replay-park]');
 if(button){
  if(button.dataset.replayPark!==undefined){stopPlayback();p.selected=null;p.park=+button.dataset.replayPark;paintPlayback(true);return}
  if(button.dataset.replayTrip||button.dataset.replayEvent){const [policy,id,minute]=(button.dataset.replayTrip||button.dataset.replayEvent).split(','),trip=p.data[policy].trips.find(t=>t[0]===+id);if(!trip)return;selectReplayTrip(policy,trip);if(minute!==undefined)seekPlayback(+minute);else{stopPlayback();paintPlayback(true)}return}
  if(button.dataset.replayStep!==undefined)return jumpPlayback(+button.dataset.replayStep);
  switch(button.dataset.play){
   case 'toggle':togglePlayback();break;
   case 'back':seekPlayback(Math.floor(p.time)-1);break;
   case 'forward':seekPlayback(Math.floor(p.time)+1);break;
   case 'nextEvent':{const next=visibleEvents().find(e=>e.minute>p.time);if(next){selectReplayTrip(next.policy,next.trip);seekPlayback(next.minute)}break}
   case 'nextPool':{const pools=p.data.adaptive.trips.filter(t=>t[2]!==-1&&t[5]>=0&&t[5]<1440&&matchesCargo(t)).sort((a,b)=>a[5]-b[5]),next=pools.find(t=>t[5]>p.time)||pools[0];if(next){selectReplayTrip('adaptive',next);paintActivity();seekPlayback(next[5])}break}
   case 'clear':clearReplaySelection();break;
   case 'zoomIn':p.view.scale=Math.min(3,p.view.scale*1.2);paintPlayback();break;
   case 'zoomOut':p.view.scale=Math.max(.65,p.view.scale/1.2);paintPlayback();break;
   case 'resetView':p.view={scale:1,x:0,y:0};paintPlayback();break;
   case 'fullscreen':await expandReplayStage();break;
   case 'retry':loadPlayback();break;
   case 'method':showModal('回放说明','<p class="explain">本页回放资料包历史货物与已计算的车次。可选择全部直发或已通过官方逐车校验的滚动校准策略。</p><p class="explain">顶部指标自 8 月 1 日累计至回放时刻，切换日期不会清零。到货箱数 = 月台待装 + 在途实载 + 已送达。月台待装含已预留货物；车辆到达目的地后不再计入在途。</p><p class="explain">圆环大小表示各园区月台库存。园区采用标准时效拓扑布局，不代表真实地理坐标；车辆位置按标准在途时间插值，途经装货即到即走。</p><p class="explain">发车时计入整趟运费。本页可查看计划中的后续车次，这属于历史回放，不表示算法在决策时已知未来实际到货。</p>');break;
  }
 }
 if(event.target.id==='replayCanvas'){if(p.dragged){p.dragged=false;return}const hit=replayHit(event);if(!hit)return;stopPlayback();if(hit.trip)selectReplayTrip(p.policy,hit.trip);else{p.selected=null;p.park=hit.node}paintPlayback(true)}
});
document.addEventListener('change',event=>{
 const p=playbackState,{id,value}=event.target;
 if(id==='replayPolicy')setReplayPolicy(value);
 if(id==='replayClockInput')selectReplayClock(event.target);
 if(id==='replayDt'){p.dt=+value;p.selected=null;p.park=null;render()}
 if(id==='replayDay'){if(!p.index?.dates.includes(value)){event.target.value=p.day;document.querySelector('#playStatus').textContent='请选择回放日期范围内的一天。';return}p.day=value;p.selected=null;p.park=null;if(value>p.index.inputEnd.slice(0,10))p.time=0;render()}
 if(id==='replayCargo'){stopPlayback();p.cargo=value;p.selected=null;p.park=null;if(p.data&&p.data.dt===p.dt&&p.data.date===p.day){paintActivity();paintPlayback(true)}}
 if(id==='replaySpeed')p.speed=+value;
});
document.addEventListener('input',event=>{if(event.target.id==='replayTime')seekPlayback(event.target.value)});
document.addEventListener('focusin',event=>{if(event.target.id==='replayClockInput'){stopPlayback();paintPlayback(true)}});
document.addEventListener('keydown',event=>{if(event.target.id==='replayClockInput'&&event.key==='Enter'){event.preventDefault();selectReplayClock(event.target);event.target.blur();paintPlayback(true)}});
document.addEventListener('pointerdown',event=>{if(event.target.id!=='replayCanvas'||event.button!==0)return;playbackState.drag={x:event.clientX,y:event.clientY,viewX:playbackState.view.x,viewY:playbackState.view.y};playbackState.dragged=false;event.target.setPointerCapture(event.pointerId)});
document.addEventListener('pointermove',event=>{
 if(event.target.id!=='replayCanvas')return;const p=playbackState,tooltip=document.querySelector('#mapTooltip');
 if(p.drag){const dx=event.clientX-p.drag.x,dy=event.clientY-p.drag.y;if(Math.hypot(dx,dy)>4)p.dragged=true;if(p.dragged){p.view.x=p.drag.viewX+dx;p.view.y=p.drag.viewY+dy;tooltip.hidden=true;paintPlayback()}return}
 const hit=replayHit(event);event.target.style.cursor=hit?'pointer':'grab';if(!hit){tooltip.hidden=true;return}
 tooltip.textContent=hit.trip?`${routeText(hit.trip)} · 实载 ${fmt(tripLoad(hit.trip))} 箱`:`园区 ${hit.node} · 月台待装 ${fmt(hit.stock)} 箱`;const rect=event.target.getBoundingClientRect();tooltip.hidden=false;
 tooltip.style.left=Math.max(8,Math.min(rect.width-tooltip.offsetWidth-8,event.clientX-rect.left+14))+'px';tooltip.style.top=Math.max(48,Math.min(rect.height-80,event.clientY-rect.top-38))+'px';
});
document.addEventListener('pointerup',event=>{if(event.target.id==='replayCanvas')playbackState.drag=null});
document.addEventListener('pointercancel',()=>{playbackState.drag=null});
document.addEventListener('pointerout',event=>{if(event.target.id==='replayCanvas'){const tooltip=document.querySelector('#mapTooltip');if(tooltip)tooltip.hidden=true}});
window.addEventListener('resize',()=>{if(typeof pageName==='function'&&pageName()==='playback')paintPlayback(true)});
document.addEventListener('fullscreenchange',()=>{if(pageName()==='playback')updateStageExpansion()});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&playbackState.expanded&&!document.querySelector('#modal').open){playbackState.expanded=false;updateStageExpansion()}});
