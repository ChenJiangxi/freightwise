'use strict';
const networkState = {
  payload:window.INITIAL_NETWORK,cargo:'all',layer:'flow',measure:'boxes',scope:'main', geo:false,
  focus:null, selected:[25,1],candidate:0, zoom:1,dx:0,dy:0, version:0,details:0, loading:null,
  stage:1,grain:'daily', selectedDay:null, currentDetail:null
};
const sourceInfo=window.DATA_SOURCE;
const SOURCE_COLORS={repl:'#16877b',non:'#63a6d5',rbc:'#e5a759'};
function networkPage(){
  const s=networkState;
  return heading('园区运输路网','查看园区间货流、直发成本，以及可沿途集货的线路。',(s.layer==='case'?tag('非 RBC 拣货'):select('netCargo',[['all','全部货类'],...Object.entries(cls)],s.cargo,'路网货类','box'))+
    (s.layer!=='flow'?tag('60 分钟档','amber'):select('netDt',deltas.map(n=>[n,`等待 ${n} 分钟`]),state.dt,'路网等待上限','clock')))+
    `<div id="netKpis" class="atlas-kpis"></div><div class="atlas-work"><section class="atlas-panel">
    <div class="atlas-toolbar"><div class="atlas-tabs"><button data-layer="flow" class="${s.layer==='flow'?'chosen':''}">${icon('lanes',true)}直发货流</button><button data-layer="pool" class="${s.layer==='pool'?'chosen':''}">${icon('truck',true)}集货机会</button><button data-layer="case" class="${s.layer==='case'?'chosen':''}">${icon('replay',true)}车次路径</button></div><button class="textbtn" data-map="layoutInfo">布局说明</button></div>
    <div id="mapSurface" class="map-surface"><div class="map-title"><strong>${s.geo?'园区经纬度视图':'园区时效拓扑图'}</strong><small>${s.geo?'按导入坐标投影 · WGS84':'节点按标准耗时布局 · 非地理位置'}</small></div>
    <svg id="routeMap" viewBox="0 0 810 412" role="group" aria-label="园区与有向运输线路，可选择节点或线路，拖动平移"></svg><div class="map-pad"><button data-map="plus" aria-label="放大路网">＋</button><button data-map="minus" aria-label="缩小路网">−</button><button data-map="reset" aria-label="复位地图">◎</button></div><div class="map-key"><span><i></i>发运线路</span><span><i></i>选中路线</span></div></div>
    <div id="atlasFilters" class="atlas-filters"></div></section><section id="inspector" class="inspector"></section></div>
    <div class="atlas-lower"><section class="panel" id="trafficChart"></section><section class="panel" id="routeRanking"></section></div>`;
}
function nOption(id,opts,current,title){
 return `<label class="npick"><span>${title}</span><select id="${id}" aria-label="${title}">${opts.map(([v,n])=>`<option value="${v}" ${String(v)===String(current)?'selected':''}>${n}</option>`).join('')}</select></label>`;
}
function amount(v){return v>=10000?wan(v)+' 万':fmt(v)}
function candidates(){
 const s=networkState;return data.offline.lanes.filter(a=>s.cargo==='all'||a[3]===s.cargo);
}
function linksInView(){
 const s=networkState;return s.payload.links.filter(r=>s.focus===null||r.o===s.focus||r.d===s.focus);
}
function selectedLink(){
 const s=networkState;return s.payload.links.find(r=>r.o===s.selected[0]&&r.d===s.selected[1]);
}
function resetSelection(){
 const s=networkState,links=linksInView();
 if(!links.some(r=>r.o===s.selected[0]&&r.d===s.selected[1]))s.selected=links.length?[links[0].o,links[0].d]:[];
}
function networkKpis(){
 const s=networkState,links=linksInView(),ids=new Set(links.flatMap(l=>[l.o,l.d]));
 const sum=k=>links.reduce((a,l)=>a+l[k],0);
 const title=s.focus===null?'全网':'所选园区';
 return [[icon('location'),'活跃园区',ids.size,'个'],[icon('lanes'),'有货线路',links.length,'条'],[icon('box'),title+'月台货量',wan(sum('boxes')),'万箱'],[icon('cost'),title+'直发运费',wan(sum('cost')),'万元']].map(([i,l,v,u])=>`<div class="atlas-kpi"><span class="atlas-symbol">${i}</span><div><small>${l}</small><b>${v}<em>${u}</em></b></div></div>`).join('');
}
function filtersHTML(){
 const s=networkState;
 if(s.layer==='case')return nOption('netStage',[['0','10:27 · 25 号发车'],['1','10:54 · 24 号接货'],['2','13:10 · 1 号到达']],s.stage,'车次节点')+'<span class="mapnote">8 月 1 日 · 按标准时效回放</span>';
 const opts=s.payload.nodes.map(n=>[n.id,'园区 '+n.id]);
 if(s.layer==='pool'){
   const list=candidates();
   return nOption('netCandidate',list.map(([a,b,d,c,n],i)=>[i,`${a} → ${b} → ${d} · ${cls[c]} · ${n} 对`]),s.candidate,'配对线路')+`<span class="mapnote">事后配对 · 仅 60 分钟档</span>`;
 }
 return nOption('netFocus',[['all','全网'],...opts],s.focus??'all','聚焦园区')+nOption('netMeasure',[['boxes','月台箱量'],['cost','直发运费'],['low_cost','低装载运费']],s.measure,'线宽指标')+nOption('netScope',[['main','重点 18 条'],['all','全部线路']],s.scope,'显示线路')+
 (sourceInfo.geography?nOption('netGeo',[['no','时效布局'],['yes','经纬度布局']],s.geo?'yes':'no','坐标'):'');
}
function geographyProjector(nodes){
 const merc=lat=>Math.log(Math.tan(Math.PI/4+lat*Math.PI/360));
 const xs=nodes.map(n=>n.lon*Math.PI/180),ys=nodes.map(n=>merc(n.lat));
 const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
 const z=Math.min(710/Math.max(.000001,x1-x0),300/Math.max(.000001,y1-y0));
 return (lon,lat)=>[405+(lon*Math.PI/180-(x0+x1)/2)*z,206-(merc(lat)-(y0+y1)/2)*z];
}
function projectedNodes(){
 const s=networkState,nodes=s.payload.nodes;
 if(!s.geo)return nodes;
 const project=geographyProjector(nodes);
 return nodes.map(n=>{const [x,y]=project(n.lon,n.lat);return {...n,x,y}});
}
function geographicBackground(){
 if(!networkState.geo||!window.LOCAL_MAP.length)return '';
 const project=geographyProjector(networkState.payload.nodes);
 const line=points=>points.map(([lon,lat],i)=>(i?'L':'M')+project(lon,lat).map(v=>v.toFixed(2)).join(',')).join(' ');
 return window.LOCAL_MAP.map(shape=>{
   const polygon=shape.type.endsWith('Polygon');
   const lines=shape.type==='LineString'?[shape.coordinates]:shape.type==='MultiPolygon'?shape.coordinates.flat():shape.coordinates;
   const path=lines.map(p=>line(p)+(polygon?'Z':'')).join(' ');
   return `<path d="${path}" fill="${polygon?'#30565a':'none'}" fill-opacity=".52" fill-rule="evenodd" stroke="#628081" stroke-opacity=".65" stroke-width=".8" pointer-events="none"/>`;
 }).join('');
}
function road(a,b,ra,rb){
 const dx=b.x-a.x,dy=b.y-a.y,len=Math.max(1,Math.hypot(dx,dy)),ox=-dy/len,oy=dx/len;
 const bend=Math.min(36,len*.11),mx=(a.x+b.x)/2+ox*bend,my=(a.y+b.y)/2+oy*bend;
 const f=Math.max(1,Math.hypot(mx-a.x,my-a.y)),e=Math.max(1,Math.hypot(b.x-mx,b.y-my));
 return `M${a.x+ra*(mx-a.x)/f},${a.y+ra*(my-a.y)/f} Q${mx},${my} ${b.x-rb*(b.x-mx)/e},${b.y-rb*(b.y-my)/e}`;
}
function drawMap(){
 const s=networkState,svg=document.getElementById('routeMap');if(!svg)return;
 const ranked=linksInView().sort((a,b)=>b[s.measure]-a[s.measure]);
 const links=s.scope==='all'||s.focus!==null?ranked:ranked.slice(0,18);
 const pick=selectedLink();if(pick&&!links.includes(pick)&&s.layer==='flow')links.push(pick);
 const nodes=projectedNodes(),byId=new Map(nodes.map(n=>[n.id,n]));
 const weights=new Map();
 for(const r of s.payload.links)for(const i of [r.o,r.d])weights.set(i,(weights.get(i)||0)+r.boxes);
 const topWeight=Math.max(1,...weights.values()),rad=id=>8+Math.sqrt((weights.get(id)||0)/topWeight)*8;
 const candid=candidates()[s.candidate],path=s.layer==='case'?[25,24,1]:s.layer==='pool'&&candid?candid.slice(0,3):s.selected;
 const activeNodes=new Set(links.flatMap(r=>[r.o,r.d]));
 const activeCol='#ffbc70',mainCol='#72dbcc',baseCol='#588f93';
 const marker=(id,color)=>`<marker id="${id}" viewBox="0 0 8 8" refX="6.7" refY="4" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L8 4L0 8Z" fill="${color}"/></marker>`;
 const svgEdges=[];
 function edge(o,d,col,width,opacity,selected=false,dash=false,clickable=true){
   const a=byId.get(o),b=byId.get(d);if(!a||!b)return;
   const geometry=road(a,b,rad(o)+4,rad(d)+6),mark=selected?'arrowHot':col===baseCol?'arrowDim':'arrowMain';
   svgEdges.push(`<g opacity="${opacity}" ${clickable?`class="wire" data-edge="${o},${d}"`:''}><path d="${geometry}" fill="none" stroke="${col}" stroke-width="${width}" ${dash?'stroke-dasharray="5 5"':''} marker-end="url(#${mark})"/>${clickable?`<path d="${geometry}" fill="none" stroke="transparent" stroke-width="10"><title>园区 ${o} → ${d}</title></path>`:''}</g>`);
 }
 if(s.layer==='flow'){
   const max=Math.max(1,...links.map(r=>r[s.measure]));
   for(const r of [...links].reverse()){if(pick===r)continue;const w=r[s.measure]/max;edge(r.o,r.d,w>.43?mainCol:baseCol,.85+2.2*Math.sqrt(w),s.scope==='all'&&s.focus===null?.48:.8)}
   if(pick)edge(pick.o,pick.d,activeCol,3.4,1,true);
 }else if(s.layer==='case'){
   edge(25,1,mainCol,1.5,.7,false,true,false);edge(25,24,activeCol,3,s.stage>=1?1:.65,true,false,false);edge(24,1,activeCol,3,s.stage===2?1:.65,true,false,false);
 }else if(candid){
   for(const r of s.payload.links.slice(0,14))edge(r.o,r.d,baseCol,.8,.2,false,false,false);
   edge(path[0],path[2],mainCol,1.6,.9,false,true,false);
   edge(path[0],path[1],activeCol,3.5,1,true,false,false);edge(path[1],path[2],activeCol,3.5,1,true,false,false);
 }
 const pins=nodes.map(n=>{
   const chosen=path.includes(n.id),focus=s.focus===n.id;
   const relevant=s.layer!=='flow'?chosen:activeNodes.has(n.id);
   const r=rad(n.id);
   return `<g class="park-pin" data-park="${n.id}" role="button" tabindex="0" aria-label="查看园区 ${n.id}" transform="translate(${n.x} ${n.y})" opacity="${relevant||s.focus===null&&s.layer==='flow'?1:.37}"><title>园区 ${n.id} · 点击聚焦</title>${s.layer==='case'&&[25,24,1][s.stage]===n.id?`<circle r="${r+11}" stroke="#ffce83" stroke-width="2" fill="none" stroke-dasharray="3 3"/>`:''}
   ${chosen||focus?`<circle r="${r+5}" fill="#e6ae62" fill-opacity=".13" stroke="#e0ac6b" stroke-opacity=".65" stroke-width=".8"/>`:''}<circle r="${r}" stroke="${chosen?activeCol:'#74c9bb'}" stroke-width="${chosen?2:1}" fill="${chosen?'#765737':relevant?'#255454':'#1b3b41'}"/><text text-anchor="middle" dominant-baseline="central" fill="${chosen?'#fff4de':'#e3f9f2'}">${n.id}</text></g>`;
 }).join('');
 svg.innerHTML=`<defs>${marker('arrowHot',activeCol)}${marker('arrowMain',mainCol)}${marker('arrowDim',baseCol)}</defs><g id="mapDrawing" transform="translate(${s.dx} ${s.dy}) translate(405 206) scale(${s.zoom}) translate(-405 -206)">${geographicBackground()}${svgEdges.join('')}${pins}</g>`;
}
function ranking(){
 const s=networkState,panel=document.querySelector('#routeRanking');
 const ranks=linksInView().sort((a,b)=>b[s.measure]-a[s.measure]).slice(0,6);
 const label={cost:'直发运费',boxes:'月台货量',low_cost:'不足半载运费'}[s.measure];
 panel.innerHTML=`<div class="phead"><div><h2>${label}排名</h2><p class="sub">按当前货类及园区范围 · 前六条线路</p></div>${icon('filter',true)}</div><div class="ranklist">${ranks.map((r,i)=>`<button class="rankrow" data-route="${r.o},${r.d}"><small>${String(i+1).padStart(2,'0')}</small><span>${route(r.o,r.d)}</span><i><b style="width:${100*r[s.measure]/Math.max(1,ranks[0][s.measure])}%"></b></i><strong>${amount(r[s.measure])}${s.measure==='boxes'?'箱':'元'}</strong></button>`).join('')||'<p class="empty">该园区无所选货类的月台记录。</p>'}</div>`;
}
function routeCard(r){
 const s=networkState,choices=linksInView().sort((a,b)=>a.o-b.o||a.d-b.d);
 const metrics=[['月台箱量',amount(r.boxes)+'箱'],['直发运费',wan(r.cost)+' 万元'],['基准车次',fmt(r.trips)+' 趟'],['尾车占比',pct(r.tails,r.trips)]];
 return `<div class="inspect-in"><div class="inspect-head">${icon('lanes',true)} 选中线路</div><h2 class="route-big">${r.o}<em>→</em>${r.d}</h2><div class="route-params"><span>${icon('clock',true)}${r.minutes} 分钟</span><span>¥${fmt(r.price)} / 趟</span></div>
  <div class="inspect-grid">${metrics.map(([k,v])=>`<div><small>${k}</small><strong>${v}</strong></div>`).join('')}</div>
  ${nOption('netRoute',choices.map(l=>[l.o+','+l.d,`园区 ${l.o} → ${l.d}`]),r.o+','+r.d,'切换线路')}
  <div class="inspect-source">${icon('db',true)}箱量来自月台明细，车次与成本为直发回放。</div></div>`;
}
function poolCard(row){
 const [a,b,d,c,n,v]=row;
 return `<div class="inspect-in"><div class="inspect-head">${icon('truck',true)} 事后配对机会</div><h2 class="route-big compact">${a}<em>→</em>${b}<em>→</em>${d}</h2>${tag(cls[c],'amber')}<div class="inspect-grid"><div><small>可合并配对</small><strong>${fmt(n)} 对</strong></div><div><small>对应运费差额</small><strong>¥${fmt(v)}</strong></div></div><p class="explain">两地同类货一起送往园区 ${d}。按原装箱清单核对容量、到货与截止时间，每辆原车只配一次。</p><div class="inspect-source">${icon('info',true)}使用全月已知车次，价差不计入在线节约。</div></div>`;
}
function dayPlot(rows,hourly){
 const s=networkState,lookup=new Map(rows.map(r=>[hourly?r.hour:r.day,r]));
 const names=hourly?Array.from({length:24},(_,i)=>i):Array.from({length:31},(_,i)=>'2026-08-'+String(i+1).padStart(2,'0'));
 const vs=names.map(k=>lookup.get(k)?.boxes||0), max=Math.max(1,...vs);
 return `<div class="histogram" aria-label="${hourly?'小时':'每日'}月台箱量">${vs.map((v,i)=>{
   const key=names[i],label=hourly?String(i).padStart(2,'0')+':00':key;
   return `<button class="hist-bar ${s.selectedDay===label?'active':''}" data-bin="${label}" data-value="${v}" title="${label} · ${fmt(v)} 箱" aria-label="${label}，${fmt(v)} 箱"><i style="height:${v?Math.max(2,100*v/max):0}%"></i></button>`;
 }).join('')}</div><div class="hist-axis"><span>${hourly?'00:00':'08/01'}</span><span>${hourly?'06:00':'08/08'}</span><span>${hourly?'12:00':'08/16'}</span><span>${hourly?'18:00':'08/24'}</span><span>${hourly?'23:00':'08/31'}</span></div>`;
}
function chartDetail(info){
 const e=document.querySelector('#trafficChart');if(!e)return;
 const s=networkState,r=info.parameters,h=s.grain==='hourly',rows=h?info.hourly:info.daily;
 const peak=[...rows].sort((a,b)=>b.boxes-a.boxes)[0];
 e.innerHTML=`<div class="phead"><div><h2>${r.o} → ${r.d} 到货节奏</h2><p class="sub">按进入月台时间汇总 · ${h?'全月各小时累计箱数':'8 月各日箱数'}</p></div><div class="segment"><button data-grain="daily" class="${h?'':'on'}">按日</button><button data-grain="hourly" class="${h?'on':''}">按小时</button></div></div>${dayPlot(rows,h)}<div class="hist-foot"><span id="binText">${peak?'峰值 '+(h?String(peak.hour).padStart(2,'0')+':00':peak.day)+' · '+fmt(peak.boxes)+' 箱':'该范围无到货'}</span><button data-map="samples" class="textbtn">查看原始记录</button></div>`;
}
async function updateDetail(){
 const s=networkState, request=++s.details;
 const pool=s.layer==='pool',c=candidates()[s.candidate],r=selectedLink();
 const inspector=document.querySelector('#inspector'),chart=document.querySelector('#trafficChart');
 if(!inspector)return;
 const isCase=s.layer==='case';
 if(isCase){
   const texts=['25 号园区装上 201 箱，10:27 发车。','车行 27 分钟，10:54 在 24 号接上 333 箱。整车 534 / 600 箱，即到即走。','再行 136 分钟，13:10 按标准时效到达 1 号园区。'];
   inspector.innerHTML=`<div class="inspect-in"><div class="inspect-head">${icon('truck',true)} 8 月 1 日模拟车次</div><h2 class="route-big compact">25<em>→</em>24<em>→</em>1</h2>${tag('两条线路局部回放')}<div class="inspect-grid"><div><small>最终装载</small><strong>534 / 600 箱</strong></div><div><small>两段运费合计</small><strong>521 元</strong></div></div><p class="explain">${texts[s.stage]}</p><button class="textbtn" data-do="goReplay">查看整月对比账单</button></div>`;
 }else if(pool&&c)inspector.innerHTML=poolCard(c);
 else if(r)inspector.innerHTML=routeCard(r);
 else{inspector.innerHTML='<div class="empty">所选范围没有有货线路。</div>';chart.innerHTML='<p class="empty">没有可汇总的到货记录。</p>';return}
 const [o,d]=isCase?[25,1]:pool&&c?[c[0],c[2]]:[r.o,r.d];
 s.currentDetail=null;chart.innerHTML='<p class="empty">正在读取线路到货记录…</p>';
 const cargo=isCase?'non':pool&&c?c[3]:s.cargo;
 try{
   const response=await fetch(`api/route/${o}/${d}?dt=${s.layer!=='flow'?60:state.dt}&cargo=${cargo}`);
   if(!response.ok)throw Error();const info=await response.json();
   if(s.details===request&&pageName()==='network'){s.currentDetail=info;s.selectedDay=null;chartDetail(info)}
 }catch{if(s.details===request&&pageName()==='network')chart.innerHTML='<p class="empty">线路记录读取失败。<button class="textbtn" data-map="reload">重试</button></p>'}
}
async function paintNetwork(){
 const s=networkState,dt=s.layer!=='flow'?60:state.dt;
 if(s.payload.dt!==dt||s.payload.cargo!==s.cargo){
   const id=++s.version;
   document.querySelector('#inspector').innerHTML='<div class="empty">正在读取筛选结果…</div>';
   try{
     const res=await fetch(`api/network?dt=${dt}&cargo=${s.cargo}`);if(!res.ok)throw Error();
     const obj=await res.json();if(id!==s.version||pageName()!=='network')return;s.payload=obj;
   }catch{if(id===s.version&&pageName()==='network')document.querySelector('#inspector').innerHTML='<p class="empty">网络数据未载入。<button class="textbtn" data-map="reload">重试</button></p>';return}
 }else{s.version++}
 resetSelection();
 document.querySelector('#netKpis').innerHTML=networkKpis();
 document.querySelector('#atlasFilters').innerHTML=filtersHTML();
 drawMap();ranking();updateDetail();
}
function chooseRoute(value){
 const s=networkState;s.selected=value.split(',').map(Number);
 s.layer='flow';s.grain='daily';s.selectedDay=null;
 if(s.focus!==null&&!s.selected.includes(s.focus))s.focus=null;
 render();
}
function sourcesPage(){
 const m=sourceInfo;
 const facts=[['资料包记录','月台到货、箱数、起终园区、上游完工量、标准耗时及线路运价。','可定位到文件和行号。附件未说明这些记录与企业生产系统的一一对应关系。'],
 ['官方基准回放','全部直发的车次、成本、满载率、尾车占比。','九档汇总逐档与 baseline_8月.csv 对账；它们是按赛题规则生成的车次。'],
 ['离线分析与局部试验','随后 20 分钟能否装满、跨园配对及 25→24→1 的局部回放。','事后配对使用了完整月份信息。局部回放只覆盖两条线路，均不能当成全网已实现节省。'],
 ['园区位置',m.geography?'园区坐标来自另行导入的 '+esc(m.coordinateFile||'WGS84 CSV')+'。'+(m.basemapFile?'本地底图来自 '+esc(m.basemapFile)+'。':''):'附件没有园区经纬度、地址或道路轨迹。','时效图用园区间标准耗时推算二维相对位置；图上方向与距离不代表地理方位、距离。']];
 return heading('数据溯源','核对资料包中的记录、模拟结果和地图位置的来源。')+
 `<div class="source-cards">${facts.map(([k,v,b])=>`<section class="panel"><h2>${k}</h2><p class="explain">${v}</p><p class="sub">${b}</p></section>`).join('')}</div><section class="panel tablepanel"><div class="phead"><div><h2>数据文件清单</h2><p class="sub">月台 ${fmt(m.rows)} 行 · 上游 ${fmt(m.upstreamRows)} 行 · 线路参数 ${fmt(m.parameters)} 条</p></div>${tag('SHA-256')}</div><div class="tablewrap"><table class="datat source-table"><thead><tr><th>资料包中的文件</th><th>明细行数</th><th>文件校验值</th></tr></thead><tbody>${m.files.map((f,i)=>`<tr><td>${esc(f.file)}</td><td>${f.rows==null?'—':fmt(f.rows)}</td><td><button class="textbtn hashbtn" data-source="${i}">${f.sha256.slice(0,12)}…</button></td></tr>`).join('')}</tbody></table></div></section>`;
}
function mapAction(type){
 const s=networkState;
 if(type==='reload')return paintNetwork();
 if(type==='layoutInfo')return showModal('园区位置如何确定',`<p class="explain">地图覆盖 21 个有货园区。先用有向线路标准耗时求最短耗时，再将两个方向取平均，使用多维尺度分析排成二维示意图。相近的点表示运输耗时结构相似。相邻节点为方便阅读做了少量避让。</p><p class="hint">路线方向、运价和耗时来自资料包；园区图没有企业地址或 GPS。部署时可导入 WGS84 园区坐标，切换到经纬度视图。</p>`);
 if(type==='samples'&&s.currentDetail){
   const v=s.currentDetail;return showModal(`${v.parameters.o} → ${v.parameters.d} · 原始记录样本`,`<p class="explain">表头为第 1 行。每条记录可在资料包 data/transfer_detail 对应文件中按行核对。</p><div class="tablewrap"><table class="datat"><thead><tr><th>源文件 / 行</th><th>进入月台</th><th>货类</th><th>箱数</th></tr></thead><tbody>${v.samples.map(r=>`<tr><td>${esc(r.file)} · ${r.line}</td><td>${esc(r.time)}</td><td>${cls[r.cargo]}</td><td>${fmt(r.boxes)}</td></tr>`).join('')}</tbody></table></div>`);
 }
 if(type==='reset'){s.zoom=1;s.dx=0;s.dy=0}
 if(type==='plus'||type==='minus')s.zoom=Math.max(.7,Math.min(3,s.zoom*(type==='plus'?1.25:.8)));
 drawMap();
}
function pickPark(id){
 const s=networkState;
 s.layer='flow';s.focus=s.focus===id?null:id;resetSelection();render();
}
document.addEventListener('change',e=>{
 const {id,value}=e.target,s=networkState;
 if(id==='netRoute')return chooseRoute(value);
 switch(id){
 case 'netDt':state.dt=Number(value);break;
 case 'netCargo':s.cargo=value;s.candidate=0;break;
 case 'netFocus':s.focus=value==='all'?null:Number(value);break;
 case 'netScope':s.scope=value;break;
 case 'netMeasure':s.measure=value;break;
 case 'netCandidate':s.candidate=Number(value);break;
 case 'netStage':s.stage=Number(value);break;
 case 'netGeo':s.geo=value==='yes';break;
 default:return;
 }render();
});
document.addEventListener('click',e=>{
 const t=e.target.closest('[data-route],[data-park],[data-edge],[data-map],[data-layer],[data-grain],[data-bin],[data-source]');if(!t)return;
 if(networkState.suppressClick&&t.closest('#routeMap'))return;
 const ds=t.dataset,s=networkState;
 if(ds.route||ds.edge)return chooseRoute(ds.route||ds.edge);
 if(ds.park)return pickPark(Number(ds.park));
 if(ds.map)return mapAction(ds.map);
 if(ds.layer){s.layer=ds.layer;if(s.layer==='case')s.cargo='non';s.focus=null;s.dx=0;s.dy=0;s.zoom=1;render();return}
 if(ds.grain&&s.currentDetail){s.grain=ds.grain;s.selectedDay=null;chartDetail(s.currentDetail);return}
 if(ds.bin){s.selectedDay=ds.bin;document.querySelectorAll('.hist-bar').forEach(b=>b.classList.toggle('active',b===t));document.querySelector('#binText').textContent=ds.bin+' · '+fmt(Number(ds.value))+' 箱';return}
 if(ds.source!==undefined){const f=sourceInfo.files[+ds.source];showModal(f.file,`<p class="explain">${esc(f.path)}</p><p>文件大小 ${fmt(f.bytes)} 字节</p><p class="hint hex">SHA-256<br>${f.sha256}</p>`)}
});
document.addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key)&&e.target.matches('[data-park]')){e.preventDefault();pickPark(+e.target.dataset.park)}});
let drag=null;
document.addEventListener('pointerdown',e=>{
 const svg=e.target.closest('#routeMap');if(!svg||e.button!==0)return;
 drag={x:e.clientX,y:e.clientY,dx:networkState.dx,dy:networkState.dy,id:e.pointerId,svg};
 networkState.suppressClick=false;
});
document.addEventListener('pointermove',e=>{
 if(!drag||e.pointerId!==drag.id)return;
 const x=e.clientX-drag.x,y=e.clientY-drag.y;
 if(!networkState.suppressClick&&Math.hypot(x,y)<5)return;
 networkState.suppressClick=true;
 if(!drag.svg.hasPointerCapture(e.pointerId))drag.svg.setPointerCapture(e.pointerId);
 const scale=1/(drag.svg.getScreenCTM()?.a||1);
 networkState.dx=Math.max(-600,Math.min(600,drag.dx+x*scale));networkState.dy=Math.max(-300,Math.min(300,drag.dy+y*scale));
 document.querySelector('#mapDrawing')?.setAttribute('transform',`translate(${networkState.dx} ${networkState.dy}) translate(405 206) scale(${networkState.zoom}) translate(-405 -206)`);
});
function endDrag(){drag=null;setTimeout(()=>networkState.suppressClick=false,0)}
document.addEventListener('pointerup',endDrag);document.addEventListener('pointercancel',endDrag);
