const data = window.DIAG_DATA;
const main = document.querySelector('#main');
const modal = document.querySelector('#modal');
const labels = {playback:'逐车回放',simulations:'结果对照',overview:'成本与装载',network:'园区路网',insights:'时段与线路',structure:'货类结构',upstream:'上游信息',directions:'方向概览',capacity:'车型与容量',lanes:'线路分析',replay:'提前拼车反例'};
const navigation = [
 {title:'仿真回放',root:'playback',icon:'replay',pages:['playback','simulations']},
 {title:'业务总览',root:'overview',icon:'grid',pages:['overview','network']},
 {title:'问题诊断',root:'insights',icon:'scan',pages:['insights','structure','upstream']},
 {title:'改进方向',root:'directions',icon:'truck',pages:['directions','capacity']},
 {title:'线路分析',root:'lanes',icon:'lanes',pages:['lanes']}
];
const cls = {repl:'补货',non:'非 RBC 拣货',rbc:'RBC 拣货'};
const bands = ['不足 25%','25%–50%','50%–80%','80%–不足满载'];
const colors = ['#08695d','#36a78b','#99d2b6','#edb46b'];
const deltas = Object.keys(data.deltas).map(Number);
const state = {dt:60,metric:'cost',query:'',cargo:'all',order:'low',page:0,step:0, offline:0};
const size = 12;
const nf = new Intl.NumberFormat('zh-CN');
const fmt = x => nf.format(x);
const wan = x => (x / 10000).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const pct = (x,y,d=1) => (y ? x/y*100 : 0).toFixed(d)+'%';
const icon = (name,small=false) => `<svg class="ic ${small?'small':''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const esc = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const tag = (s,c='') => `<span class="tag ${c}">${s}</span>`;
const link = (t,fn) => `<button type="button" class="textbtn tablelink" data-do="${fn}">${t}</button>`;
const route = (...ids) => `<span class="route">${ids.join('<em>→</em>')}</span>`;
const now = () => data.deltas[state.dt];
const pageName = () => {
 const page=location.hash.slice(1);
 if(page==='sources')return 'overview';
 return Object.hasOwn(labels,page)?page:'playback';
};
function sectionFor(page){
 return navigation.find(section=>section.pages.includes(page))||navigation[2];
}
function chrome(){
 const p=pageName(),current=sectionFor(p);
 document.querySelector('#sidebar').innerHTML=`<div class="brand"><span class="brand-logo"><svg aria-hidden="true"><use href="#i-brand"/></svg></span><div><strong>Freightwise</strong><small>园区转运分析</small></div></div><nav class="nav primary-navigation" aria-label="主导航">${navigation.map(section=>`<a href="#${section.root}" class="${section===current?'active':''}" ${section===current?'aria-current="true"':''}>${icon(section.icon)}${section.title}</a>`).join('')}</nav><div class="sidefoot"><div class="sourcebox"><b>${icon('db',true)}8 月转运数据集</b><small>21 个园区 · 158 条线路</small></div></div>`;
 document.querySelector('#bar').innerHTML=`<div class="bread"><button class="iconbtn mobile" aria-label="打开导航" data-do="menu">${icon('menu')}</button><a href="#${current.root}">${current.title}</a>${current.pages.length>1||p==='replay'?icon('next',true)+'<strong>'+labels[p]+'</strong>':''}</div><div class="barend"><span class="status">历史仿真与分析</span><span class="sep"></span><span class="inline headerdate">${icon('cal',true)}2026 年 8 月</span></div>`;
}
function sectionNavigation(page){
 const section=sectionFor(page);
 if(section.pages.length===1)return '';
 return `<nav class="section-navigation" aria-label="${section.title}子页面">${section.pages.map(id=>`<a href="#${id}" class="${page===id?'active':''}" ${page===id?'aria-current="page"':''}>${labels[id]}</a>`).join('')}${page==='replay'?'<a class="context-return" href="#insights">返回问题诊断</a>':''}</nav>`;
}
function heading(title,subtitle,controls=''){
  return `<div class="heading"><div><h1>${title}</h1><p>${subtitle}</p></div><div class="actions">${controls}</div></div>${timeContext()}`;
}
function select(id,items,selected,label,ico='filter'){
  return `<label class="sel">${icon(ico,true)}<span class="sr">${label}</span><select id="${id}" aria-label="${label}">${items.map(([v,n])=>`<option value="${v}" ${String(v)===String(selected)?'selected':''}>${n}</option>`).join('')}</select></label>`;
}
function waitSelect(){return select('dt',deltas.map(v=>[v,`等待 ${v} 分钟`]),state.dt,'等待上限','clock')}
const exportBtn=`<button class="btn" data-do="export">${icon('download',true)}导出数据</button>`;
function kpi(label,val,unit,footer,ico,col=''){
  return `<article class="card kpi"><div class="klabel"><span class="kicon ${col}">${icon(ico,true)}</span>${label}</div><div class="value">${val}<small>${unit}</small></div><div class="kfoot">${footer}</div></article>`;
}
function curve(){
  const costMode=state.metric==='cost', max=costMode?7000:100;
  const compact=window.matchMedia('(max-width:600px)').matches;
  const width=compact?362:523,left=compact?38:52,right=width-25;
  const X=i=>left+i*(right-left)/8,Y=v=>136-v/max*110;
  const vals=deltas.map(d=>{const v=data.deltas[d].total;return costMode?v[1]/10000:v[2]/v[0]*100});
  const points=vals.map((v,i)=>[X(i),Y(v)]);
  const line=points.map(([x,y],i)=>`${i?'L':'M'}${x} ${y}`).join(' ');
  const idx=deltas.indexOf(state.dt),[x,y]=points[idx];
  const name=costMode?'总运费':'尾车率';
  const txt=costMode?wan(now().total[1])+' 万元':pct(now().total[2],now().total[0]);
  const bx=Math.max(left,Math.min(x-48,width-107)),by=Math.max(0,y-34);
  const ticks=costMode?[0,2000,4000,6000]:[0,25,50,75,100];
  return `<div class="chart-axis"><span>${costMode?'单位：万元':'单位：%'}</span><span class="key">全部直发</span></div><svg class="curve" viewBox="0 0 ${width} 162" preserveAspectRatio="xMidYMid meet" role="group" aria-label="各等待上限的${name}，点击圆点切换档位"><defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#56b599" stop-opacity=".37"/><stop offset="100%" stop-color="#a8dcc4" stop-opacity=".08"/></linearGradient></defs>${ticks.map(v=>`<path d="M${left} ${Y(v)} H${right}" stroke="#dae6e0" stroke-dasharray="3 4"/><text x="${left-7}" y="${Y(v)+4}" text-anchor="end">${fmt(v)}</text>`).join('')}<path d="${line} L${right} 136 H${left} Z" fill="url(#area)"/><path d="${line}" fill="none" stroke="#148371" stroke-width="3" stroke-linejoin="round"/><path d="M${x} ${y} V136" stroke="#5eaa94" stroke-dasharray="3 3"/>${points.map(([xx,yy],i)=>`<g role="button" tabindex="0" data-dt="${deltas[i]}" aria-label="等待 ${deltas[i]} 分钟，${name} ${vals[i].toFixed(2)}"><title>${deltas[i]} 分钟 · ${vals[i].toFixed(2)}${costMode?' 万元':'%'}</title><rect x="${xx-20}" y="14" width="40" height="145" fill="transparent" style="cursor:pointer"/><circle cx="${xx}" cy="${yy}" r="12" fill="transparent"/><circle cx="${xx}" cy="${yy}" r="${idx===i?5:3.6}" fill="${idx===i?'#147f6b':'white'}" stroke="#148371" stroke-width="2"/><text text-anchor="middle" x="${xx}" y="155">${deltas[i]}</text></g>`).join('')}<g pointer-events="none"><rect x="${bx}" y="${by}" width="97" height="22" rx="5" fill="#15574c"/><text class="bubble" x="${bx+48.5}" y="${by+15}" text-anchor="middle">${txt}</text></g></svg>`;
}
function cardCurve(){
  return `<article class="panel"><div class="phead"><div><h2>等待时限与运输成本</h2><p class="sub">同一批货，比较九档等待上限</p></div><div class="segment" aria-label="曲线指标">${[['cost','总运费'],['rate','尾车率']].map(([k,v])=>`<button data-metric="${k}" aria-pressed="${state.metric===k}" class="${state.metric===k?'on':''}">${v}</button>`).join('')}</div></div>${curve()}<div class="chartfoot">${icon('clock',true)}横轴为允许等待的分钟数，选择数据点可切换全页档位。</div></article>`;
}
function cardDonut(){
  const v=now(),total=v.total[2];let offset=0;
  const parts=v.bands.map((n,i)=>{const pct=n/total*100;const res=`<circle cx="70" cy="70" r="56" fill="none" stroke="${colors[i]}" stroke-width="17" pathLength="100" stroke-dasharray="${Math.max(0,pct-.65)} ${100-Math.max(0,pct-.65)}" stroke-dashoffset="${-offset}"/>`;offset+=pct;return res}).join('');
  return `<article class="panel"><div class="phead"><div><h2>尾车装载分布</h2><p class="sub">按每趟车离开发货园区时的装载率统计</p></div>${tag('直发基准','gray')}</div><div class="donutrow"><div class="donut" role="img" aria-label="四档装载率的尾车占比"><svg viewBox="0 0 140 140">${parts}</svg><div><strong>${fmt(total)}</strong><small>尾车总趟数</small></div></div><div class="legend">${v.bands.map((n,i)=>`<button data-band="${i}" class="legrow" aria-label="查看装载${bands[i]}明细"><span><i style="background:${colors[i]}"></i>${bands[i]}</span><b>${pct(n,total)}</b></button>`).join('')}</div></div><div class="chartfoot">${icon('box',true)}不足半载占尾车的 <b>${pct(v.total[4],total)}</b></div></article>`;
}
function overview(){
  const t=now().total,off=data.offline;
  return heading('业务总览','先看运输成本、装载结构和园区货流，再定位具体问题。',waitSelect()+exportBtn)+
    `<section class="kpis" aria-label="全网直发指标">${kpi('全网运输成本',wan(t[1]),'万元','共发出 <b>'+fmt(t[0])+'</b> 趟车','cost')}${kpi('尾车占比',pct(t[2],t[0]).slice(0,-1),'%','未满载发车 <b>'+fmt(t[2])+'</b> 趟','truck','orange')}${kpi('平均装载率',(t[10]*100).toFixed(1),'%','按单车实际箱数与容量计算','box','blue')}${kpi('不足半载运费',wan(t[5]),'万元','占全网运费 <b>'+pct(t[5],t[1])+'</b>','pie','sage')}</section>
    <section class="charts">${cardCurve()}${cardDonut()}</section>
    <section class="panel tablepanel"><div class="phead"><div><h2>低装载运费集中的线路</h2><p class="sub">按线路与货类拆分，优先列出不足半载运费最高的五组</p></div>${link('全部线路','goLanes')}</div>${laneTable([...now().lanes].sort((a,b)=>b[8]-a[8]).slice(0,5))}</section>`;
}
function laneTable(rows){
  return `<div class="tablewrap"><table class="datat"><thead><tr><th>出发 → 目的园区</th><th>货物类型</th><th>直发车次</th><th>尾车占比</th><th>不足半载运费</th><th>查看</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${route(r[0],r[1])}</td><td>${cls[r[2]]}</td><td>${fmt(r[3])}</td><td>${pct(r[5],r[3])}</td><td>¥${fmt(r[8])}</td><td><button class="textbtn" data-lane="${r.slice(0,3).join(',')}">明细</button></td></tr>`).join('')}</tbody></table>${rows.length?'':'<div class="empty">没有匹配的线路，试试园区编号或调整货类。</div>'}</div>`;
}
function filtered(){
  const q=state.query.trim().replace(/(?:号|园区)|\s+/g,'').replace(/(?:->|>|至|到)/g,'→');
  return now().lanes.filter(r=>(state.cargo==='all'||state.cargo===r[2])&&(!q||(q.includes('→')?`${r[0]}→${r[1]}`===q:[String(r[0]),String(r[1])].includes(q)))).sort((a,b)=>state.order==='low'?b[8]-a[8]:state.order==='cost'?b[4]-a[4]:b[5]/b[3]-a[5]/a[3]);
}
function tablePage(){
  const rows=filtered(),pages=Math.max(1,Math.ceil(rows.length/size));state.page=Math.min(state.page,pages-1);
  return laneTable(rows.slice(state.page*size,state.page*size+size))+`<div class="pagination"><span>共 ${rows.length} 组 · 第 ${state.page+1} / ${pages} 页</span><span class="row"><button class="btn" data-do="prev" ${state.page===0?'disabled':''}>上一页</button><button class="btn" data-do="next" ${state.page+1>=pages?'disabled':''}>下一页</button></span></div>`;
}
function lanes(){
  return heading('线路成本明细','按起终点、货类和发车时段，找出低装载运费集中在哪里。',waitSelect()+exportBtn)+
  `<section class="panel"><div class="phead"><div><h2>线路与货类</h2><p class="sub">158 条有向线路 · 选择明细可查看分时段成本及等货情况</p></div>${tag('全部直发')}</div><div class="filters"><label class="searchbox">${icon('search',true)}<input id="search" aria-label="搜索园区或线路" placeholder="园区或线路，如 25→1" value="${esc(state.query)}"></label>
  ${select('cargo',[['all','全部货类'],...Object.entries(cls)],state.cargo,'货物类型','box')}${select('order',[['low','不足半载运费降序'],['cost','总运费降序'],['tail','尾车占比降序']],state.order,'排序')}<button class="textbtn" data-do="reset">重置筛选</button></div><div id="laneRows">${tablePage()}</div></section>`;
}
function smallGrid(items){return `<div class="detailgrid">${items.map(([label,v])=>`<div><span>${label}</span><strong>${v}</strong></div>`).join('')}</div>`}
function replay(){
  const r=data.replay,t=data.deltas[60].lanes.filter(v=>[24,25].includes(v[0])&&v[1]===1).reduce((a,v)=>[a[0]+v[3],a[1]+v[4]],[0,0]);
  const d=r.cost-t[1],start=r.first[25],mid=r.first[24];
  const steps=[['09:54','24 号园区首箱到月台','这批同类货按直达时效，最晚 10:54 从 24 号发车。'],['10:27','25 号园区发车',`本车装 ${start[0]} 箱。绕行多花 28 分钟，首箱从 ${start[1]} 起已等满可用的 32 分钟。`],['10:54','途经 24 号园区',`准时接走已预留的 ${mid[0]} 箱，即到即走。全车 ${start[0]+mid[0]} / 600 箱。`],['13:10','抵达 1 号园区','按 24→1 标准耗时 136 分钟抵达。单趟拼车费用 521 元。']];
  return heading('提前拼车为何增支','仅对照 25→1、24→1 两条线路，查看提前拼车怎样改变后续车次。',tag('60 分钟档')+tag('两条线路局部回放','gray')+'<button class="btn" data-do="caseMap">查看车次路径</button>')+
   `<div class="casegrid"><section class="panel"><div class="phead"><div><h2>一次跨园集货</h2><p class="sub">8 月 1 日 · 非 RBC 拣货 · 模拟车次</p></div>${tag('通过车次校验')}</div>
    <div class="journey"><div class="stop"><b>25</b><small>首发园区</small></div><div class="rail">27 分钟</div><div class="stop"><b>24</b><small>途经园区</small></div><div class="rail">136 分钟</div><div class="stop"><b>1</b><small>目的园区</small></div></div>
    <div class="steplist">${steps.map(([time,title,body],i)=>`<button class="step ${i===state.step?'on':''}" data-step="${i}" aria-expanded="${i===state.step}"><time>${time}</time><span><b>${title}</b>${i===state.step?`<small>${body}</small>`:''}</span></button>`).join('')}</div></section>
    <section class="panel"><div class="phead"><div><h2>两条线路的整月账单</h2><p class="sub">25→1、24→1 · 当月全部货物</p></div></div><div class="metricrows"><div><span>全部直发</span><b>¥${fmt(t[1])} · ${fmt(t[0])} 趟</b></div><div><span>能合就合</span><b>¥${fmt(r.cost)} · ${fmt(r.trips)} 趟</b></div><div><span>其中拼车</span><b>${fmt(r.pools)} 趟</b></div><div><span>运费变化</span><b class="negative">+¥${fmt(d)}（+${pct(d,t[1],2)}）</b></div></div><p class="blurb">两辆分别直发的运费是 927 元，合成一趟是 521 元。只有确实替代了两辆车，这 406 元差额才会兑现。</p><p class="explain">两地各自等待时，后续到货可以继续装车。提前带走现有货物会改变后续装载，整月车次与绕行费用要一起算。</p></section></div>`;
}
function showModal(title,html){
 const existing=modal.open;
 document.querySelector('#modalBody').innerHTML=`<div class="modalhead"><h2 id="modalTitle">${title}</h2><button class="iconbtn" aria-label="关闭" data-do="close">${icon('x')}</button></div>${html}`;
 modal.setAttribute('aria-labelledby','modalTitle');if(!existing)modal.showModal();
}
function laneDetail(key){
 const r=now().lanes.find(v=>v.slice(0,3).join(',')===key);if(!r)return;
 const times=r[14],max=Math.max(1,...times);
 showModal(`${r[0]}→${r[1]} · ${cls[r[2]]}`,tag('等待 '+state.dt+' 分钟')+smallGrid([['直发总运费','¥'+fmt(r[4])],['尾车 / 全部车次',fmt(r[5])+' / '+fmt(r[3])],['不足半载车',fmt(r[7])+' 趟'],['不足半载运费','¥'+fmt(r[8])]])+`<h3>不足半载运费按发车时段分布</h3>${times.map((n,i)=>`<div class="minirow"><span>${String(i*4).padStart(2,'0')}:00–${String((i+1)*4).padStart(2,'0')}:00</span><i><b style="width:${100*n/max}%"></b></i><strong>¥${fmt(n)}</strong></div>`).join('')}<p class="hint">这条线路有 ${fmt(r[7])} 趟不足半载；其中 ${fmt(r[9])} 趟在随后 20 分钟内有足够的同线同类到货补满。</p><button class="btn" style="margin-top:12px" data-do="mapLane" data-key="${r.slice(0,3).join(',')}">在路网上查看</button>`);
}
function opportunities(){
 const o=data.offline;
 const pages=Math.ceil(o.lanes.length/8);
 showModal('同一目的地的跨园配对机会',tag('60 分钟 · 事后离线配对','amber')+smallGrid([['互不重复的配对',fmt(o.pairs)+' 对'],['对应运费差额',wan(o.savings)+' 万元']])+`<p class="explain">保留两辆原直发尾车的装箱清单，筛掉混装、超载、赶不上截止时间或绕行更贵的组合。按价差由高到低选取，每趟原车最多使用一次。</p><div class="tablewrap"><table class="datat"><thead><tr><th>集货路线</th><th>货类</th><th>配对数</th><th>价差 / 元</th></tr></thead><tbody>${o.lanes.slice(state.offline*8,state.offline*8+8).map(([a,b,d,c,n,v])=>`<tr><td>${route(a,b,d)}</td><td>${cls[c]}</td><td>${n}</td><td>${fmt(v)}</td></tr>`).join('')}</tbody></table></div><div class="pagination"><span>第 ${state.offline+1} / ${pages} 页</span><span class="row"><button class="btn" data-do="offPrev" ${!state.offline?'disabled':''}>上一页</button><button class="btn" data-do="offNext" ${state.offline+1>=pages?'disabled':''}>下一页</button></span></div><p class="hint">使用了完整月份的已知车次。这是一组可行机会，不能计作在线排车节约率，也不代表最优配对。</p>`);
}
function method(){
 showModal('数据与计算口径',`<p class="explain"><b>范围</b>　2026 年 8 月，4,866.41 万箱，21 个活跃园区，158 条有向线路。数据来自赛题 F2 资料包。</p><p class="explain"><b>直发基准</b>　按同线路、同货类先到先装，满载即走；最早一箱到等待上限也要发。九档的总成本、车次、尾车数、平均装载率均与官方参考表核对。</p><p class="explain"><b>装载率</b>　实际装车箱数 ÷ 该车容量。小于 100% 计尾车；不足 50% 计低装载。运费按趟计，并非全部低装载运费都可节省。</p><p class="explain"><b>分时统计</b>　线路明细按直发车的发车小时合并全月数据。等待诊断额外观察 20 分钟，只用于解释原因。</p><p class="explain"><b>拼车证据</b>　全网事后配对与两条线路的局部规则回放均为 60 分钟档。前者是已知全月信息下的机会，后者由官方校验程序核对车次可行性。</p>`);
}
function exportCsv(){
 const rows=pageName()==='lanes'?filtered():now().lanes;
 const lines=[['数据开始','数据结束','分析生成UTC','等待分钟','出发园区','目的园区','货类','直发车次','总运费','尾车数','尾车运费','不足半载车数','不足半载运费','不足半载再等20分钟可满车数','八成以上尾车','八成以上再等20分钟可满车数','总箱数','平均装载率'],...rows.map(r=>[sourceInfo.sourceStart,sourceInfo.sourceEnd,sourceInfo.generatedAt,state.dt,...r.slice(0,2),cls[r[2]],...r.slice(3,14)])];
 const blob=new Blob(['\uFEFF',lines.map(r=>r.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`线路诊断_等待${state.dt}分钟.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function render(){
 stopPlayback();
 const page=pageName();
 document.body.classList.toggle('playback-layout',page==='playback');
 if(page!=='playback'){playbackState.expanded=false;document.body.classList.remove('replay-expanded')}
 if(location.hash&&!Object.hasOwn(labels,location.hash.slice(1)))history.replaceState(null,'','#'+page);
 chrome();
 if(page==='playback')for(const link of document.querySelectorAll('#sidebar nav a'))link.title=link.textContent.trim();
 const views={playback:playbackPage,simulations:simulationsPage,overview,network:networkPage,
   insights:insightsPage,structure:structurePage,upstream:structurePage,capacity:structurePage,
   directions:directionsPage,lanes,replay};
 main.innerHTML=(page==='playback'?'':sectionNavigation(page))+views[page]();
 if(page==='playback')loadPlayback();
 if(page==='network')paintNetwork();
 if(['structure','upstream','capacity'].includes(page))loadStructure();
 if(page==='insights')loadDiagnosis();
 if(page==='simulations')loadSimulations();
 if(page==='directions')loadDirections();
 document.title=sectionFor(page).title+' · '+labels[page]+' · Freightwise';
}
function changeDt(v){if(!deltas.includes(v))return;state.dt=v;state.page=0;render()}
document.addEventListener('click',event=>{
 const el=event.target.closest('button,a,[data-dt]');if(!el)return;
 if(el.closest('nav'))document.body.classList.remove('navopen');
 if(el.dataset.dt){changeDt(+el.dataset.dt);return}
 if(el.dataset.metric){state.metric=el.dataset.metric;render();return}
 if(el.dataset.lane){laneDetail(el.dataset.lane);return}
 if(el.dataset.step!==undefined){state.step=+el.dataset.step;render();return}
 if(el.dataset.band!==undefined){const i=+el.dataset.band,n=now().bands[i];showModal('尾车装载 · '+bands[i],tag('等待 '+state.dt+' 分钟')+smallGrid([['车次',fmt(n)+' 趟'],['占全部尾车',pct(n,now().total[2],2)]])+`<p class="explain">各档均包含下界，不含上界。满载车已从分母中剔除。</p>`);return}
 switch(el.dataset.do){
 case 'caseMap':networkState.layer='case';networkState.cargo='non';networkState.focus=null;networkState.stage=1;networkState.zoom=1;networkState.dx=0;networkState.dy=0;location.hash='network';break;
 case 'mapLane':{const [o,d,c]=el.dataset.key.split(',');networkState.layer='flow';networkState.focus=null;networkState.cargo=c;networkState.selected=[+o,+d];modal.close();location.hash='network';break}
 case 'timeDetails':timeDetails();break;case 'goInsights':location.hash='insights';break;case 'method':method();break;case 'opportunities':state.offline=0;opportunities();break;case 'offPrev':state.offline--;opportunities();break;case 'offNext':state.offline++;opportunities();break;
 case 'goLanes':location.hash='lanes';break;case 'goReplay':location.hash='replay';break;
 case 'menu':document.body.classList.toggle('navopen');break;case 'close':modal.close();break;case 'export':exportCsv();break;
 case 'prev':state.page--;document.querySelector('#laneRows').innerHTML=tablePage();break;case 'next':state.page++;document.querySelector('#laneRows').innerHTML=tablePage();break;
 case 'reset':Object.assign(state,{query:'',cargo:'all',order:'low',page:0});render();break;
 }
});
document.addEventListener('change',e=>{if(e.target.id==='dt')changeDt(+e.target.value);if(['cargo','order'].includes(e.target.id)){state[e.target.id]=e.target.value;state.page=0;document.querySelector('#laneRows').innerHTML=tablePage()}});
document.addEventListener('input',e=>{if(e.target.id==='search'){state.query=e.target.value;state.page=0;document.querySelector('#laneRows').innerHTML=tablePage()}});
document.addEventListener('keydown',e=>{const t=e.target.closest('[data-dt]');if(t&&['Enter',' '].includes(e.key)){e.preventDefault();changeDt(+t.dataset.dt)}});
document.querySelector('#shade').onclick=()=>document.body.classList.remove('navopen');
modal.addEventListener('click',e=>{if(e.target===modal){const b=modal.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)modal.close()}});
window.matchMedia('(max-width:600px)').addEventListener('change',()=>{if(pageName()==='overview')render()});
window.addEventListener('hashchange',()=>{document.body.classList.remove('navopen');render();window.scrollTo(0,0)});
render();
