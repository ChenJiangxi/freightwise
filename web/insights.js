'use strict';
const insightState={start:'',end:'',cargo:'all',dt:60,request:0,result:null,metric:'low_cost',evidence:null,events:[]};
function formatBuildTime(){
 if(!sourceInfo.generatedAt)return '尚未记录';
 return new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(sourceInfo.generatedAt))+' UTC+8';
}
function timeContext(){
 return `<div class="time-context"><span>${icon('clock',true)}月台记录 ${esc(sourceInfo.sourceStart||sourceInfo.start)} — ${esc(sourceInfo.sourceEnd||sourceInfo.end)}</span><button data-do="timeDetails">分析生成 ${formatBuildTime()}</button></div>`;
}
function timeDetails(){
 showModal('数据时间与回放时间',`<p class="explain"><b>原始到货时间</b><br>${esc(sourceInfo.sourceStart)} 至 ${esc(sourceInfo.sourceEnd)}。按资料包分钟记录展示，原文件没有时区字段。</p><p class="explain"><b>模拟发车范围</b><br>${esc(sourceInfo.departuresStart)} 至 ${esc(sourceInfo.departuresEnd)}。月底进入月台的部分货物在次日发出。</p><p class="explain"><b>分析生成时间</b><br>${formatBuildTime()}。来自数据库构建记录，不随页面刷新变化。</p><p class="hint">“痛点证据”的日期筛选按模拟发车时间。全月基准和九档成本对比包含月底剩货结清；原始记录和模拟车次均可查看具体时间。</p>`);
}
function insightsPage(){
 const s=insightState;
 if(!s.start){s.start=sourceInfo.departuresStart;s.end=sourceInfo.departuresEnd}
 return heading('时段与线路诊断','用发车日期、具体车次和成本对照，定位值得改的业务环节。')+
 `<section class="panel diagnostic-filters"><label>发车起日<input type="date" id="diagStart" min="${sourceInfo.departuresStart}" max="${sourceInfo.departuresEnd}" value="${s.start}"></label><label>发车止日<input type="date" id="diagEnd" min="${sourceInfo.departuresStart}" max="${sourceInfo.departuresEnd}" value="${s.end}"></label>${select('diagCargo',[['all','全部货类'],...Object.entries(cls)],s.cargo,'诊断货类','box')}${select('diagDt',deltas.map(d=>[d,`等待 ${d} 分钟`]),s.dt,'诊断等待上限','clock')}<button class="btn primary" data-diag="apply">查询</button><button class="textbtn" data-diag="august">只看 8 月内发车</button><button class="textbtn" data-diag="reset">含跨月结清</button><p id="diagError" role="status"></p></section><div id="diagnosticBody"><p class="empty">正在按时间核对成本与车次…</p></div>`;
}
async function loadDiagnosis(){
 const s=insightState,id=++s.request;
 const error=document.querySelector('#diagError');if(!error)return;
 if(s.start>s.end){error.textContent='结束日期不能早于开始日期。';return}
 error.textContent='';document.querySelector('#diagnosticBody').setAttribute('aria-busy','true');
 try{
   const query=new URLSearchParams({from:s.start,to:s.end,cargo:s.cargo,dt:s.dt});
   const response=await fetch('api/diagnosis?'+query);const result=await response.json();
   if(id!==s.request||pageName()!=='insights')return;
   if(!response.ok)throw Error(result.error||'数据读取失败');
   s.result=result;document.querySelector('#diagnosticBody').innerHTML=diagnosticContent(result);
 }catch(e){if(id===s.request&&pageName()==='insights'){error.textContent=e.message;document.querySelector('#diagnosticBody').innerHTML='<p class="empty">查询未完成，请调整范围或重试。</p>'}}
 finally{document.querySelector('#diagnosticBody')?.removeAttribute('aria-busy')}
}
function diagnosticContent(r){
 const s=r.summary,top=r.lanes[0],topRate=pct(r.top10Cost,r.lowCostTotal);
 const series=r.stability.series,first=series[0],last=series.at(-1);
 const change=first?last.fixedCostPer1000/first.fixedCostPer1000-1:0;
 const cur=r.curves.findIndex(c=>c.dt===r.dt),from=r.curves[cur===r.curves.length-1?cur-1:cur],to=r.curves[cur===r.curves.length-1?cur:cur+1];
 const delta=from&&to?from.cost-to.cost:0;
 const spill=r.meta.boundary.find(b=>b.dt===r.dt);
 const costs=s.boxes?fmt(Math.round(s.costPer1000)):'—';
 const byHour=new Map();
 for(const h of r.hourly){const old=byHour.get(h.hour)||{hour:h.hour,cost:0,low_cost:0};old.cost+=h.cost;old.low_cost+=h.low_cost;byHour.set(h.hour,old)}
 const busyHour=[...byHour.values()].sort((a,b)=>b.low_cost-a.low_cost)[0];
 const explanatory=[
 ['低装载费用分布有多广',r.lanes.length?`按当前范围，前 10 组线路×货类占不足半载运费的 ${topRate}，金额 ${wan(r.top10Cost)} 万元。`:'当前范围无发车记录。','集中度与持续性','concentration'],
 ['哪些线路持续低装载',top?`${top.o}→${top.d} · ${cls[top.cargo]}，${fmt(top.low)} / ${fmt(top.trips)} 趟不足半载。在 ${top.lowMajorityDays} / ${top.activeDays} 个发车日，低装载车达到一半。`:'当前范围无发车记录。','查看这条线的车次','topEvidence'],
 ['每千箱成本在怎样变化',first?`完整四周按首周货量占比固定线路结构，单位运费从 ${first.fixedCostPer1000.toFixed(2)} 到 ${last.fixedCostPer1000.toFixed(2)} 元/千箱，${change>=0?'增加':'减少'} ${(Math.abs(change)*100).toFixed(1)}%。`:'完整四周缺少可比线路。','查看四周对比','stability']
 ];
 return `<div class="diagnostic-scope">当前查询为 ${r.start} 至 ${r.end} 发出的直发车 · ${r.cargo==='all'?'全部货类':cls[r.cargo]} · ΔT = ${r.dt} 分钟</div>
 <section class="kpis">${kpi('不足半载运费',wan(s.low_cost),'万元',`占该范围总运费 <b>${pct(s.low_cost,s.cost)}</b>`,'cost','orange')}${kpi('每千箱运费',costs,'元',`发运 ${wan(s.boxes)} 万箱 · 运费 ${wan(s.cost)} 万元`,'box')}${kpi('平均实际等待',s.waitMean===null?'—':s.waitMean.toFixed(2),'分钟','按箱数加权，计入满载提前出发的车','clock','blue')}${kpi('95% 的箱子等待不超过',s.waitP95??'—','分钟',`上限 ${r.dt} 分钟 · 覆盖 ${fmt(s.trips)} 趟`,'truck','sage')}</section>
 <section class="insights evidence-findings">${explanatory.map(([title,body,cta,key],i)=>`<button class="card finding" data-diag="${key}"><span class="insicon ${i===0?'orange':''}">${icon(['pie','lanes','scan'][i],true)}</span><h3>${title}</h3><p>${body}</p><span class="flink">${cta}</span></button>`).join('')}</section>
 <section class="panel evidence-section"><div class="phead"><div><h2>低装载成本发生在什么时候</h2><p class="sub">每格是一个发车小时，点击查看准确时间和车次证据</p></div><div class="segment"><button class="${insightState.metric==='low_cost'?'on':''}" data-heat="low_cost">运费</button><button class="${insightState.metric==='rate'?'on':''}" data-heat="rate">成本占比</button></div></div><p class="heat-summary">${busyHour?'所选日期累计低装载运费最多的小时为 '+String(busyHour.hour).padStart(2,'0')+':00—'+String(busyHour.hour+1).padStart(2,'0')+':00，共 '+wan(busyHour.low_cost)+' 万元，占该小时全部运费的 '+pct(busyHour.low_cost,busyHour.cost)+'。':''}</p><div id="timeHeatmap">${heatmap(r)}</div><p class="chartfoot">${icon('info',true)}“—”为该时段无发车；低装载定义为不足半载。逐车证据当前覆盖 60 分钟档。</p></section>
 <section class="panel evidence-section" id="concentration"><div class="phead"><div><h2>集中度与持续性</h2><p class="sub">按不足半载运费降序 · 发车日含所选范围内的跨月结清日</p></div>${tag('前 12 组','gray')}</div><div class="tablewrap"><table class="datat"><thead><tr><th>线路 / 货类</th><th>不足半载车</th><th>不足半载运费</th><th>累计占比</th><th>低装载过半日 / 发车日</th><th>证据</th></tr></thead><tbody>${concentrationRows(r)}</tbody></table></div></section>
 <div class="diagnostic-duo"><section class="panel evidence-section" id="stability"><div class="phead"><div><h2>固定线路结构后的四周变化</h2><p class="sub">${r.stability.start} 至 ${r.stability.end} · ${r.dt} 分钟档</p></div><button class="textbtn" data-diag="standardizeInfo">计算口径</button></div>${stabilityTable(r)}<p class="chartfoot">可比线路×货类 ${r.stability.groups} 组，覆盖首周 ${pct(r.stability.firstWeekCoverage,1)} 的箱量。</p></section>
 <section class="panel evidence-section"><div class="phead"><div><h2>再多等 20 分钟，代价是多少</h2><p class="sub">完整 8 月输入及月底结清 · 与日期筛选独立</p></div></div>${from&&to?`<div class="tradeoff-main"><b>${from.dt}<em>→</em>${to.dt}<small>分钟上限</small></b><span>同一批货直发少花 <strong>${wan(delta)} 万元</strong></span></div><div class="detailgrid"><div><span>每箱平均多等</span><strong>${(to.waitMean-from.waitMean).toFixed(2)} 分钟</strong></div><div><span>95% 箱子的等待门槛</span><strong>${from.waitP95} → ${to.waitP95} 分钟</strong></div></div>`:''}<button class="textbtn" data-diag="tradeoffTable">查看全部九档</button><p class="explain">这笔节省来自放宽等待上限。是否接受延迟，需要补货与拣货各自的业务时效要求。</p></section></div>
 <section class="panel evidence-section"><div class="phead"><div><h2>事后等货诊断</h2><p class="sub">60 分钟档 · 当前日期和货类 · 已剔除观察窗不完整的车次</p></div></div>${waitingEvidence(r)}<p class="explain">在每趟发出后，再观察同线同类 20 分钟的到货能否补满。该诊断使用未来到货，不能当作当时调度可知的信息；相邻观察窗可能重叠。</p></section>
 <section class="panel evidence-section"><h2>时间边界与尚待验证的分析</h2><p class="hint">${r.dt} 分钟档的完整输入中，${spill.trips} 趟、${fmt(spill.boxes)} 箱在 9 月 1 日结清，成本 ${fmt(spill.cost)} 元。仅筛 8 月内发车时会排除这些车次。</p><div class="gap-grid"><div><b>上游完工能提前预报多少货</b><p>需按园区、货类检验时滞，并在留出日期比较预测误差。当前分析还未使用上游信号预测到货。</p></div><div><b>全网在线策略的适用边界</b><p>仿真对照已比较当前库存、关闭预测和历史速率保护等规则，支持九档逐车验证。多站集货、更准确预测及新月份独立评估仍有研究空间。</p></div><div><b>等待增加的业务代价</b><p>已计算按箱等待分布，库存缺货、下游作业截止和现场装卸时长需要业务补充。</p></div><div><b>放宽车型与混装约束</b><p>新车型价格、容量和现场混装规则尚未提供，收益需在这些参数确定后测算。</p></div></div></section>`;
}
function heatScale(result) {
 const isRate=insightState.metric==='rate';
 const value=item=>isRate ? (item.cost ? item.low_cost/item.cost : 0) : item.low_cost;
 const maximum=Math.max(0,...result.hourly.map(value));
 let step=.2;
 if(!isRate) {
   const target=Math.max(1,maximum/6);
   const magnitude=10**Math.floor(Math.log10(target));
   const factor=[1,2,2.5,5,10].find(n=>n*magnitude>=target);
   step=factor*magnitude;
 }
 const palette=isRate
   ? ['#fff7bc','#fec44f','#fe9929','#d95f0e','#8c2d04']
   : ['#fff7bc','#fee391','#fec44f','#fe9929','#d95f0e','#8c2d04'];
 const level=n=>Math.min(palette.length-1,Math.floor(n/step));
 const rangeValue=n=>isRate ? Math.round(n*100)+'%' : fmt(n/1000);
 return {
   isRate,value,palette,step,level,
   cellValue:n=>isRate ? Math.round(n*100)+'%' : (n/1000).toFixed(n>0&&n<1000?2:1),
   legend:index=>rangeValue(index*step)+'–'+rangeValue((index+1)*step),
   title:isRate?'不足半载运费占比':'不足半载运费 / 千元'
 };
}
function heatmap(result) {
 const scale=heatScale(result);
 const dates=[];
 let date=new Date(result.start+'T00:00:00Z');
 const last=new Date(result.end+'T00:00:00Z');
 while(date<=last) {
   dates.push(date.toISOString().slice(0,10));
   date.setUTCDate(date.getUTCDate()+1);
 }
 const entries=new Map(result.hourly.map(item=>[item.day+'-'+item.hour,item]));
 const hourLabel=hour=>String(hour).padStart(2,'0')+':00';
 const rank=[...result.hourly].sort((a,b)=>scale.value(b)-scale.value(a)||b.low_cost-a.low_cost).slice(0,5);
 const tableRows=dates.map(day=>{
   const cells=Array.from({length:24},(_,hour)=>{
     const item=entries.get(day+'-'+hour);
     const value=item?scale.value(item):0;
     const level=scale.level(value);
     const ink=level===scale.palette.length-1?'#ffffff':'#1e1308';
     const description=item
       ? `不足半载运费 ${fmt(item.low_cost)} 元，占该小时运费 ${pct(item.low_cost,item.cost)}，共 ${fmt(item.trips)} 趟车`
       : '无发车记录';
     return `<button class="heat-cell" data-cell="${day},${hour}" ${item?'':'disabled'} style="--cell-color:${scale.palette[level]};--cell-ink:${ink}" title="${day} ${hourLabel(hour)} · ${description}" aria-label="${day} ${hourLabel(hour)}，${description}">${item?scale.cellValue(value):'—'}</button>`;
   }).join('');
   return `<span class="heat-date">${day.slice(5)}</span>${cells}`;
 }).join('');
 const ranges=scale.palette.map((color,index)=>`<span><i style="background:${color}"></i>${scale.legend(index)}</span>`).join('');
 const rankedHours=rank.map(item=>{
   const key=item.day+','+item.hour;
   const value=scale.value(item);
   return `<button class="heat-rank-row" data-cell="${key}"><span>${item.day.slice(5)} <b>${hourLabel(item.hour)}—${hourLabel(item.hour+1)}</b></span><strong>${scale.isRate?pct(item.low_cost,item.cost):'¥'+fmt(item.low_cost)}</strong><small>${fmt(item.trips)} 趟 · 不足半载运费占比 ${pct(item.low_cost,item.cost)}</small></button>`;
 }).join('');
 return `<div class="heat-scale"><strong>${scale.title}</strong><div class="heat-swatches">${ranges}<span><i class="no-trips"></i>无发车</span></div></div>
 <div class="heat-layout"><div class="heat-scroll"><div class="heat-grid"><div></div>${Array.from({length:24},(_,hour)=>`<span class="heat-hour">${String(hour).padStart(2,'0')}</span>`).join('')}${tableRows}</div></div>
 <div class="heat-rank"><h3>${scale.isRate?'占比最高的 5 个时段':'费用最高的 5 个时段'}</h3><p>按当前日期与货类筛选</p>${rankedHours||'<p>所选范围无发车。</p>'}</div></div>
 <p class="heat-reading">${scale.isRate?'格内显示百分比，分档固定为每 20 个百分点。':'格内显示千元，图例为当前筛选下的金额档位。跨范围比较请核对金额和图例。'} 点击格子或时段排名可查看证据。可节省金额需要排车对照验证。</p>`;
}
function concentrationRows(r){
 let cumulative=0;
 return r.lanes.slice(0,12).map(l=>{
 cumulative+=l.low_cost;
 return `<tr><td>${route(l.o,l.d)}<small class="cell-sub">${cls[l.cargo]}</small></td><td>${fmt(l.low)} / ${fmt(l.trips)}</td><td>¥${fmt(l.low_cost)}</td><td>${pct(cumulative,r.lowCostTotal)}</td><td>${l.lowMajorityDays} / ${l.activeDays}</td><td><button class="textbtn" data-diagnosis-lane="${l.o},${l.d},${l.cargo}">车次</button></td></tr>`;
 }).join('')||'<tr><td colspan="6">所选范围无发车记录。</td></tr>';
}
function stabilityTable(r){
 return `<div class="tablewrap"><table class="datat"><thead><tr><th>发车周</th><th>实际元 / 千箱</th><th>固定结构元 / 千箱</th></tr></thead><tbody>${r.stability.series.map(w=>`<tr><td>${w.fromDate.slice(5)}—${w.toDate.slice(5)}</td><td>${w.actualCostPer1000.toFixed(2)}</td><td>${w.fixedCostPer1000.toFixed(2)}</td></tr>`).join('')}</tbody></table></div>`;
}
function waitingEvidence(r){
 return `<div class="waiting-cohorts">${['low','near'].map(b=>{
 const row=r.waiting60.find(x=>x.band===b)||{eligible:0,filled:0,censored:0};
 return `<div><small>${b==='low'?'不足半载尾车':'已装八成以上的尾车'}</small><b>${row.eligible?pct(row.filled,row.eligible,2):'—'}</b><span>${fmt(row.filled)} / ${fmt(row.eligible)} 趟可补满</span><small>观察不完整排除 ${fmt(row.censored)} 趟</small><small>本趟末箱到货后平均再等 ${row.idleMean==null?'—':row.idleMean.toFixed(2)} 分钟</small><small>发车前至少 20 分钟无新货的有 ${fmt(row.idle20||0)} 趟</small></div>`;
 }).join('')}</div>`;
}
async function showEvidence(params){
 const s=insightState,query={from:s.start,to:s.end,cargo:s.cargo,page:0,...params};
 s.evidence=query;
 showModal('60 分钟档 · 低装载车次证据','<p class="empty">读取具体发车时间…</p>');
 try{
 const res=await fetch('api/evidence?'+new URLSearchParams(query));const body=await res.json();if(s.evidence!==query||!modal.open)return;if(!res.ok)throw Error(body.error);
 s.events=body.trips;
 showModal('60 分钟档 · 低装载车次证据',`<p class="explain">${body.start} 至 ${body.end}，按模拟发车时间筛选。以下为按官方直发规则生成的车次。</p><div class="tablewrap"><table class="datat"><thead><tr><th>发车时间 / 线路</th><th>首箱到月台</th><th>装载箱数</th><th>核对</th></tr></thead><tbody>${body.trips.map((t,i)=>`<tr><td>${t.depart}<small class="cell-sub">${t.o}→${t.d} · ${cls[t.cargo]}</small></td><td>${t.first_arrival}</td><td>${t.boxes} / ${t.cap}</td><td><button class="textbtn" data-evidence-index="${i}">明细</button></td></tr>`).join('')||'<tr><td colspan="4">所选范围没有不足半载车。</td></tr>'}</tbody></table></div><div class="pagination"><span>共 ${fmt(body.total)} 趟 · 第 ${body.page+1} 页</span><div class="row"><button class="btn" data-evidence-page="${body.page-1}" ${body.page?'':'disabled'}>上一页</button><button class="btn" data-evidence-page="${body.page+1}" ${(body.page+1)*20>=body.total?'disabled':''}>下一页</button></div></div>`);
 }catch(e){showModal('证据读取失败',`<p class="explain">${esc(e.message)}</p>`)}
}
function tripEvidence(index){
 const t=insightState.events[index];if(!t)return;
 showModal(`${t.o}→${t.d} · ${t.depart} 发车`,tag('60 分钟直发回放')+
 `<div class="metricrows"><div><span>首箱进入月台</span><b>${t.first_arrival}</b></div><div><span>末箱进入月台</span><b>${t.last_arrival}</b></div><div><span>发车</span><b>${t.depart}</b></div><div><span>按标准耗时抵达</span><b>${t.arrival}</b></div><div><span>实际装载 / 容量</span><b>${t.boxes} / ${t.cap} 箱</b></div><div><span>本趟运费</span><b>¥${t.cost}</b></div><div><span>随后 20 分钟同线同类到货</span><b>${t.follow20===null?'观察窗不完整':fmt(t.follow20)+' 箱'}</b></div></div><p class="explain">首条源记录 ${esc(t.first_ref)}<br>末条源记录 ${esc(t.last_ref)}。文件名后的数字是原始 CSV 行号，表头为第 1 行。</p><p class="hint">${esc(t.id)} · 最早一箱等到上限后触发未满载直发。末箱与首箱间隔可用于判断到货是否集中。</p><div class="row"><button class="btn" data-diag="backEvidence">返回车次</button><button class="btn" data-evidence-map="${t.o},${t.d},${t.cargo}">在路网上查看</button></div>`);
}
function heatCell(key){
 const [day,hour]=key.split(','),r=insightState.result,h=r.hourly.find(v=>v.day===day&&v.hour===Number(hour));if(!h)return;
 if(r.dt===60)return showEvidence({from:day,to:day,hour});
 showModal(`${day} ${String(hour).padStart(2,'0')}:00—${String(Number(hour)+1).padStart(2,'0')}:00`,
 tag('等待 '+r.dt+' 分钟')+smallGrid([['发车',fmt(h.trips)+' 趟'],['不足半载运费',fmt(h.low_cost)+' 元'],['尾车',fmt(h.tails)+' 趟'],['装运箱数',fmt(h.boxes)+' 箱']])+`<p class="hint">该档提供按小时的回放汇总。可逐车核对的详细证据覆盖 60 分钟档。</p>`);
}
function diagnosisAction(key){
 const s=insightState,r=s.result;
 if(key==='apply'){s.start=document.querySelector('#diagStart').value;s.end=document.querySelector('#diagEnd').value;s.cargo=document.querySelector('#diagCargo').value;s.dt=Number(document.querySelector('#diagDt').value);return loadDiagnosis()}
 if(key==='august'||key==='reset'){s.start=sourceInfo.departuresStart;s.end=key==='august'?sourceInfo.sourceEnd.slice(0,10):sourceInfo.departuresEnd;return render()}
 if(key==='concentration'||key==='stability')return document.getElementById(key)?.scrollIntoView({block:'start'});
 if(key==='topEvidence'){const l=r.lanes[0];if(l)return showEvidence({o:l.o,d:l.d,cargo:l.cargo})}
 if(key==='backEvidence')return showEvidence(s.evidence);
 if(key==='standardizeInfo')return showModal('固定结构单位运费如何计算',`<p class="explain">选取前四个完整七天区间都有货的线路×货类。固定第一周各组箱量作为权重，将各周同组的“运费 ÷ 箱数”加权求和，再换算为每千箱。</p><p class="explain">它用于检查线路组合改变是否掩盖了同组单位运费的变化。当前可比 ${r.stability.groups} 组，首周箱量覆盖率 ${pct(r.stability.firstWeekCoverage,1)}。</p><p class="hint">固定结构值是分析指标。它不等于该周实际支出，也没有证明变化由某个调度原因造成。</p>`);
 if(key==='tradeoffTable')return showModal('同一批货的九档成本与实际等待',`<p class="explain">完整 8 月输入，包含最后一箱按时结清；按当前货类计算，与日期筛选独立。</p><div class="tablewrap"><table class="datat"><thead><tr><th>等待上限</th><th>成本 / 万元</th><th>平均等待 / 分钟</th><th>P95 / 分钟</th></tr></thead><tbody>${r.curves.map(c=>`<tr><td>${c.dt}</td><td>${wan(c.cost)}</td><td>${c.waitMean===null?'—':c.waitMean.toFixed(2)}</td><td>${c.waitP95??'—'}</td></tr>`).join('')}</tbody></table></div>`);
}
document.addEventListener('click',e=>{
 const t=e.target.closest('[data-diag],[data-cell],[data-diagnosis-lane],[data-evidence-index],[data-evidence-page],[data-evidence-map],[data-heat]');if(!t)return;const d=t.dataset;
 if(d.diag)return diagnosisAction(d.diag);
 if(d.cell)return heatCell(d.cell);
 if(d.diagnosisLane){const [o,dest,cargo]=d.diagnosisLane.split(',');return showEvidence({o,d:dest,cargo})}
 if(d.evidenceIndex!==undefined)return tripEvidence(Number(d.evidenceIndex));
 if(d.evidencePage!==undefined)return showEvidence({...insightState.evidence,page:Number(d.evidencePage)});
 if(d.evidenceMap){const [o,dest,cargo]=d.evidenceMap.split(',');Object.assign(networkState,{selected:[+o,+dest],cargo,focus:null,layer:'flow'});state.dt=60;modal.close();location.hash='network'}
 if(d.heat){insightState.metric=d.heat;document.querySelector('#diagnosticBody').innerHTML=diagnosticContent(insightState.result)}
});
