'use strict';
const flowState={data:null,group:null,quote:80,sample:0,request:0};
function structurePage(){
 const page=pageName();
 const titles={
   structure:['货类成本结构','比较货类单箱成本、容量利用和线路组合的影响。','60 分钟直发基准'],
   upstream:['上游信息与到货节奏','查看到货变化、完工量的领先关系及短时预测验证。','15 分钟到货预测'],
   capacity:['车型与容量试验','用容量反事实和盈亏平衡报价，寻找适合调整车型的线路。','条件试验']
 };
 const [title,description,badge]=titles[page];
 return heading(title,description,tag(badge)+( '<button class="btn" data-flow="method">'+icon('info',true)+'计算口径</button>'))+
   '<div id="flowBody"><p class="empty">正在读取分析结果…</p></div>';
}
async function loadStructure(){
 const id=++flowState.request,page=pageName();
 try{
   if(!flowState.data){
     const response=await fetch('api/structure');
     if(!response.ok)throw Error('货流结构结果读取失败');
     flowState.data=await response.json();
   }
   if(id!==flowState.request||pageName()!==page)return;
   if(!flowState.group&&flowState.data.upstream.available){
     const first=[...flowState.data.upstream.groups].sort((a,b)=>b.validationBoxes-a.validationBoxes)[0];
     flowState.group=first.origin+','+first.cargo;
   }
   document.querySelector('#flowBody').innerHTML=flowContent(page);
   const meta=flowState.data.meta;
   const time=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short',hour12:false}).format(new Date(meta.generatedAt));
   document.querySelector('.time-context').innerHTML='<span>'+icon('clock',true)+'月台记录 '+esc(meta.sourceStart)+' — '+esc(meta.sourceEnd)+'</span><button data-flow="method">复算生成 '+time+' UTC+8</button>';
 }catch(error){if(id===flowState.request&&pageName()===page)document.querySelector('#flowBody').innerHTML=`<p class="empty">${esc(error.message)} <button class="textbtn" data-flow="retry">重试</button></p>`}
}
function flowContent(page){
 if(page==='capacity')return capacityContent();
 if(page==='upstream')return upstreamPageContent();
 return cargoStructureContent();
}
function cargoStructureContent(){
 const d=flowState.data,c=d.classes,comparison=d.unitCostComparison,shared=d.sharedRoutes;
 const trial=d.capacityTrials.find(v=>v.dt===60);
 return `<section class="kpis">
 ${kpi('非 RBC 单箱成本',c.non.unitCost.toFixed(4),'元',`补货 ${c.repl.unitCost.toFixed(4)} 元 / 箱`,'cost')}
 ${kpi('统一线路权重后差距',((shared.fixedWeightRatio-1)*100).toFixed(2),'%',`两类共同使用的 ${shared.routes} 条线路`,'lanes','blue')}
 ${kpi('空余容量对应费用',wan(d.baseline.unusedCost),'万元','按各车空余比例分摊的诊断指标','box','orange')}
 ${kpi('尾车平均装载率',pct(d.baseline.tailMeanLoad,1,2).slice(0,-1),'%',fmt(d.baseline.tailTrips)+' 趟未满载车','truck','sage')}
 </section>
 <section class="panel flow-section"><div class="phead"><div><h2>三类货物的成本结构</h2><p class="sub">完整 8 月输入，包含月底剩货结清 · 统一 ΔT = 60 分钟</p></div><button class="textbtn" data-flow="emptyCost">分摊口径</button></div>
 <div class="tablewrap"><table class="datat"><thead><tr><th>货类</th><th>箱量 / 万箱</th><th>运费 / 万元</th><th>单箱 / 元</th><th>单趟 / 元</th><th>平均装载率</th><th>尾车比例</th><th>空余分摊 / 万元</th></tr></thead><tbody>${['repl','rbc','non'].map(k=>{const r=c[k];return `<tr><td>${cls[k]}</td><td>${wan(r.boxes)}</td><td>${wan(r.cost)}</td><td>${r.unitCost.toFixed(4)}</td><td>${r.meanPrice.toFixed(2)}</td><td>${pct(r.meanLoad,1,2)}</td><td>${pct(r.tailRate,1,2)}</td><td>${wan(r.unusedCost)}</td></tr>`}).join('')}</tbody></table></div>
 <div class="flow-cost-bars"><div class="flow-key"><span><i></i>已用容量分摊</span><span><i></i>空余容量分摊</span></div>${['repl','rbc','non'].map(k=>{const r=c[k],max=Math.max(...Object.values(c).map(v=>v.cost));return `<div class="flow-stack-row"><b>${cls[k]}</b><div class="flow-stack-space"><div class="flow-stack" style="width:${r.cost/max*100}%"><span style="width:${(1-r.unusedCost/r.cost)*100}%">${wan(r.cost-r.unusedCost)}</span><span style="width:${r.unusedCost/r.cost*100}%">${wan(r.unusedCost)}</span></div></div></div>`}).join('')}</div>
 <p class="chartfoot">单位为万元。单趟费用按线路计，实际节省由车次重排或运价变化决定。</p></section>
 <section class="panel flow-section"><h2>非 RBC 单箱成本高，哪些因素混在一起</h2><p class="sub">全网单箱成本比补货高 ${((comparison.ratio-1)*100).toFixed(2)}%。以下为会计恒等式分解。</p>
 <div class="flow-factors">${[['price','平均每趟运价比'],['capacity','平均容量倒数比'],['utilization','总容量利用率倒数比']].map(([key,label])=>`<div><span>${label}</span><strong>× ${comparison.factors[key].toFixed(4)}</strong></div>`).join('')}<div class="flow-factor-total"><span>三项相乘 · 单箱成本比</span><strong>${comparison.ratio.toFixed(4)}</strong></div></div>
 <p class="explain">单箱成本 = 平均每趟运费 ÷（平均车辆容量 × 总容量利用率）。这些比值用于解释账目构成，因果影响需用受控反事实检验。</p>
 <div class="tablewrap"><table class="datat"><thead><tr><th>比较范围与权重</th><th>补货 / 元每箱</th><th>非 RBC / 元每箱</th><th>差距</th></tr></thead><tbody><tr><td>全网各自货流</td><td>${c.repl.unitCost.toFixed(4)}</td><td>${c.non.unitCost.toFixed(4)}</td><td>${((comparison.ratio-1)*100).toFixed(2)}%</td></tr><tr><td>共同 ${shared.routes} 条线路，各自箱量权重</td><td>${(shared.actual.repl.cost/shared.actual.repl.boxes).toFixed(4)}</td><td>${(shared.actual.non.cost/shared.actual.non.boxes).toFixed(4)}</td><td>${((shared.actualRatio-1)*100).toFixed(2)}%</td></tr><tr><td>共同 ${shared.routes} 条线路，同一箱量权重</td><td>${shared.pooledWeightUnitCost.repl.toFixed(4)}</td><td>${shared.pooledWeightUnitCost.non.toFixed(4)}</td><td>${((shared.fixedWeightRatio-1)*100).toFixed(2)}%</td></tr></tbody></table></div>
 <p class="hint">共同线路覆盖补货箱量的 ${pct(shared.coverage.repl,1)}、非 RBC 的 ${pct(shared.coverage.non,1)}。统一权重使用两类合计箱量；它控制这 46 条线路的占比，仍保留各组到货密度和容量差异。</p></section>
`;
}
function capacityContent(){
 const d=flowState.data,c=d.classes,comparison=d.unitCostComparison,shared=d.sharedRoutes;
 const trial=d.capacityTrials.find(v=>v.dt===60);
 return ` <div class="flow-duo"><section class="panel flow-section"><div class="phead"><div><h2>把车容扩大 20%，会怎样</h2><p class="sub">非 RBC · 600→720 箱 · 67 号起点保持 600 箱</p></div>${tag('约束放宽试验','amber')}</div><div class="detailgrid"><div><span>车次</span><strong>${fmt(trial.baseline.trips)} → ${fmt(trial.capacity720.trips)}</strong></div><div><span>货类成本减少</span><strong>${wan(trial.largeSavings)} 万元</strong></div></div><p class="explain">保持原始到货、每箱时效和单趟运价，60 分钟档成本下降 ${pct(trial.largeSavingsRate,1,3)}%。大量尾车仍会在到点时发出。</p><p class="hint">此试验改变容量参数。真实大车报价和物理装载条件需要业务补充。</p><button class="textbtn" data-flow="capacities">查看九档容量敏感性</button></section>
 <section class="panel flow-section"><h2>小车报价多少才值得换</h2><p class="sub">非 RBC 的非 67 起点改用 300 箱车，按原到货重新排直发</p><p class="explain">全部适用线路一起更换，临界单趟运价为原价的 <b>${pct(trial.smallBreakEvenFareRatio,1,2)}</b>。长期低载线路的报价门槛可能更宽。</p><label class="quote-control">假设小车单趟价格为原价的 <input type="range" id="flowQuote" min="40" max="100" step="1" value="${flowState.quote}"><output id="quoteValue">${flowState.quote}%</output></label><div id="quoteResult">${quoteResult()}</div></section></div>
 <section class="panel flow-section"><h2>24、25、15 发往 5 号的低载货流</h2><p class="sub">非 RBC · 共同目的地 · 原车平均装载不足三分之一</p><div class="tablewrap"><table class="datat"><thead><tr><th>线路</th><th>原车次数</th><th>原车装载率</th><th>300 箱车次数</th><th>当前单价</th><th>300 箱车临界单价</th></tr></thead><tbody>${d.smallVehicleQuotes.filter(r=>r.dest===5&&[24,25,15].includes(r.origin)).map(r=>`<tr><td>${route(r.origin,r.dest)}</td><td>${fmt(r.baselineTrips)}</td><td>${pct(r.meanLoad,1,2)}</td><td>${fmt(r.smallTrips)}</td><td>¥${fmt(r.directFare)}</td><td>¥${r.breakEvenFare.toFixed(2)}</td></tr>`).join('')}</tbody></table></div><p class="chartfoot">临界报价 = 原方案总运费 ÷ 小车方案车次。报价、车型供给及装载可行性属于待补充的业务条件。</p></section>
`;
}
function upstreamPageContent(){
 const d=flowState.data,c=d.classes,comparison=d.unitCostComparison,shared=d.sharedRoutes;
 const trial=d.capacityTrials.find(v=>v.dt===60);
 return ` <section class="panel flow-section"><h2>按发车小时看装载与到货</h2><p class="sub">点击柱子查看该小时的装载、尾车及上下游箱量。原始到货按发生小时统计。</p><div class="flow-hour-bars">${d.hourly.map(h=>`<button data-flow-hour="${h.hour}" title="${h.hour}:00 · 装载率 ${pct(h.meanLoad,1,2)}"><span>${pct(h.meanLoad,1,0)}</span><i style="height:${h.meanLoad*100}px;background:${[11,17,23].includes(h.hour)?'#be772e':'#4c9d87'}"></i><small>${String(h.hour).padStart(2,'0')}</small></button>`).join('')}</div><p class="chartfoot">基准发车包含 9 月 1 日尾货结清。单看发车小时的装载率，尚不能确定上游波动成因。</p></section>
 ${upstreamContent()}
 <p class="flow-foot">参考《${esc(d.meta.referenceTitle)}》${esc(d.meta.referencePages)}的方法。以上统计由原始明细复算；随机场景及随机优化模型属于后续研究方向。</p>`;
}

function quoteResult(){
 const t=flowState.data.capacityTrials.find(r=>r.dt===60);
 const actual=t.capacity300.unchanged67Cost+(t.capacity300.cost-t.capacity300.unchanged67Cost)*flowState.quote/100;
 const saving=t.baseline.cost-actual;
 return smallGrid([['假设报价下的非 RBC 成本',wan(actual)+' 万元'],['相对原车的净节省',signedMoney(saving)+' 万元']])+`<p class="explain">运价按输入比例假设，67 号起点费用维持原值；车辆数由 300 箱容量重新回放得到。</p>`;
}
function upstreamContent(){
 const u=flowState.data.upstream;
 if(!u.available)return '<section class="panel flow-section"><h2>上游信息验证</h2><p class="explain">当前输入不足以完成该验证窗口。</p></section>';
 const a=u.aggregate;
 return `<section class="panel flow-section"><div class="phead"><div><h2>上游完工量能否改善短时预测</h2><p class="sub">预测对象为起点园区×货类的下一 15 分钟到货量</p></div>${tag('时间留出验证')}</div><div class="forecast-period"><span>训练 ${u.trainStart} — ${u.trainedThrough}</span><span>验证目标 ${u.testStart} — ${u.testEnd}</span></div>
 <div class="upstream-kpis"><div><small>月台历史预测 WMAPE</small><strong>${pct(a.baselineWmape,1,2)}</strong></div><div><small>加入上游后的 WMAPE</small><strong>${pct(a.upstreamWmape,1,2)}</strong></div><div><small>绝对误差总量相对下降</small><strong>${pct(a.relativeErrorReduction,1,2)}</strong></div></div><p class="explain">${u.groups.length} 组、${fmt(a.calls)} 个预测窗口，其中 ${u.groups.filter(g=>g.upstreamWmape!==null&&g.upstreamWmape<g.baselineWmape).length} 组误差下降。两组模型均使用训练期估计的日内均值和相同岭回归设置，加入上游时仅增加已知完工量特征。</p>
 <button class="textbtn" data-flow="groups">查看所有预测组的改善与变差</button><div class="phead flow-predict-head"><div><h3>按园区与货类查证据</h3><p class="sub">默认展示验证期箱量最多的组，样例曲线取验证期最后一天。</p></div>${select('flowGroup',u.groups.map(g=>[g.origin+','+g.cargo,`园区 ${g.origin} · ${cls[g.cargo]}`]),flowState.group,'上游预测组','location')}</div><div id="upstreamDetail">${upstreamDetail()}</div>
 <p class="hint">月度上游完工比月台到货多 ${wan(flowState.data.upstreamTotal-flowState.data.stagingTotal)} 万箱。两表缺共同货物 ID，上游也缺目的园区字段；这里以起点×货类聚合验证。</p><p class="explain">预测精度的变化已测算。将上游模型接入同一排车规则、计算其运费价值，是后续可检验的实验。</p></section>`;
}
function chosenUpstream(){
 return flowState.data.upstream.groups.find(g=>g.origin+','+g.cargo===flowState.group);
}
function upstreamDetail(){
 const g=chosenUpstream();if(!g)return '';
 flowState.sample=Math.min(flowState.sample,g.sample.length-1);
 return `<div class="detailgrid"><div><span>本组月台模型 WMAPE</span><strong>${g.baselineWmape===null?'—':pct(g.baselineWmape,1,2)}</strong></div><div><span>本组加入上游的 WMAPE</span><strong>${g.upstreamWmape===null?'—':pct(g.upstreamWmape,1,2)}</strong></div></div>
 <div class="flow-line-legend"><span><i></i>实际到货</span><span><i></i>月台历史预测</span><span><i></i>加入上游预测</span></div>${forecastPlot(g)}
 <div class="forecast-point-controls">${select('flowSample',g.sample.map((p,i)=>[i,p.targetStart]),flowState.sample,'预测目标时段','clock')}<div id="forecastPoint">${forecastPoint()}</div></div>
 <div class="flow-lag"><h3>领先关系是否只是共同日内周期</h3><p class="sub">相关性在训练期选择间隔，再在验证期复核；日内均值由训练期估计。</p><div class="tablewrap"><table class="datat"><thead><tr><th>候选领先间隔</th><th>训练原始相关</th><th>去日内均值后的相关</th></tr></thead><tbody>${g.lagProfile.map(l=>`<tr class="${l.minutes===g.selectedLag?'flow-selected-lag':''}"><td>${l.minutes} 分钟</td><td>${l.trainingRaw===null?'—':l.trainingRaw.toFixed(3)}</td><td>${l.trainingResidual===null?'—':l.trainingResidual.toFixed(3)}</td></tr>`).join('')}</tbody></table></div><p class="explain">训练期选中的正向间隔为 ${g.selectedLag??'—'} 分钟，验证期去日内均值后的相关系数为 ${g.validationResidual===null?'—':g.validationResidual.toFixed(3)}。该值描述汇总信号关联，逐批流转时长需要共同货物 ID 进一步识别。</p></div>`;
}
function forecastPlot(group){
 const points=group.sample,maximum=Math.max(1,...points.flatMap(p=>[p.actual,p.baseline,p.upstream]));
 const x=i=>45+i/Math.max(1,points.length-1)*655,y=v=>154-v/maximum*125;
 const line=key=>points.map((p,i)=>(i?'L':'M')+x(i)+' '+y(p[key])).join(' ');
 return `<svg class="flow-forecast-chart" viewBox="0 0 725 183" role="img" aria-label="验证期最后一天的实际到货与两种预测，单位箱"><path d="M45 154H700" stroke="#cadbd0"/>${[0,.5,1].map(v=>`<path d="M45 ${y(v*maximum)}H700" stroke="#e0e8de" stroke-dasharray="3 4"/><text x="37" y="${y(v*maximum)+4}" text-anchor="end">${fmt(Math.round(v*maximum))}</text>`).join('')}<path d="${line('actual')}" fill="none" stroke="#147864" stroke-width="2.2"/><path d="${line('baseline')}" fill="none" stroke="#87979e" stroke-width="1.5" stroke-dasharray="5 3"/><path d="${line('upstream')}" fill="none" stroke="#cf7b28" stroke-width="2"/>${[0,.25,.5,.75,1].map(f=>Math.round(f*(points.length-1))).map(i=>`<text x="${x(i)}" y="176" text-anchor="middle">${points[i].targetStart.slice(11)}</text>`).join('')}</svg>`;
}
function forecastPoint(){
 const g=chosenUpstream(),p=g.sample[flowState.sample];
 return `<p><b>${p.targetStart}—${p.targetEnd.slice(11)}</b> · 实际 ${fmt(p.actual)} 箱 · 月台预测 ${p.baseline.toFixed(1)} 箱 · 加上游 ${p.upstream.toFixed(1)} 箱</p><small>预测时点 ${p.forecastTime}。当时已完成的上一桶月台量 ${fmt(p.observedArrival)} 箱，上游量 ${fmt(p.observedUpstream)} 箱。</small>`;
}
function flowAction(action){
 const d=flowState.data;if(!d&&action!=='retry')return;
 if(action==='retry'){flowState.data=null;return loadStructure()}
 if(action==='emptyCost')return showModal('空余容量对应费用',`<p class="explain">逐车计算“单趟运费 ×（1 − 实载箱数 ÷ 车辆容量）”再加总。它按空余比例拆分已经发生的基准运费。</p><p class="explain">尾车费用覆盖整趟运输，空余分摊只对应其中的容量比例。单趟价格按线路确定，实际降本需改变车次或运价。</p><p class="hint">边界口径也会影响计数。不足 50% 为 ${fmt(d.halfLoadBoundary.strict)} 趟；不超过 50% 为 ${fmt(d.halfLoadBoundary.inclusive)} 趟。平台采用“不足半载”，参考稿的相应数字采用“不超过半载”。</p>`);
 if(action==='capacities')return showModal('非 RBC 扩容的九档敏感性',`<p class="explain">原价、原始到货和各档时效不变。非 67 起点容量改为 720；67 起点保持 600。属于容量参数反事实。</p><div class="tablewrap"><table class="datat"><thead><tr><th>等待上限</th><th>原成本 / 万元</th><th>扩容后 / 万元</th><th>下降比例</th></tr></thead><tbody>${d.capacityTrials.map(t=>`<tr><td>${t.dt} 分钟</td><td>${wan(t.baseline.cost)}</td><td>${wan(t.capacity720.cost)}</td><td>${pct(t.largeSavingsRate,1,3)}</td></tr>`).join('')}</tbody></table></div>`);
 if(action==='groups')return showModal('各园区货类的预测验证',`<p class="explain">目标为验证期下一 15 分钟到货量，按验证箱量降序。负的改善比例表示预测误差增加。</p><div class="tablewrap"><table class="datat"><thead><tr><th>园区 / 货类</th><th>验证箱量</th><th>月台 WMAPE</th><th>加上游 WMAPE</th><th>误差改善</th></tr></thead><tbody>${[...d.upstream.groups].sort((a,b)=>b.validationBoxes-a.validationBoxes).map(g=>`<tr><td>${g.origin} · ${cls[g.cargo]}</td><td>${fmt(g.validationBoxes)}</td><td>${g.baselineWmape===null?'—':pct(g.baselineWmape,1,2)}</td><td>${g.upstreamWmape===null?'—':pct(g.upstreamWmape,1,2)}</td><td>${g.baselineWmape?((1-g.upstreamWmape/g.baselineWmape)*100).toFixed(2)+'%':'—'}</td></tr>`).join('')}</tbody></table></div>`);
 if(action==='method')return showModal('分析口径与参考方法',`<p class="explain">参考附件《${esc(d.meta.referenceTitle)}》${esc(d.meta.referencePages)}。货类成本、空余分摊和扩容结果均由原始明细重新回放得到。</p><p class="explain">共同线路比较增加了统一箱量权重。上游验证使用前 21 天训练，后续完整时间桶检验下一 15 分钟到货；岭回归惩罚参数固定为 10，日内均值与标准化都只由训练期估计。</p><p class="explain">报告的随机场景、场景树求解和多站随机优化为拟开发方法。当前仿真对照提供可复跑的库存与历史规则。</p>`);
}
document.addEventListener('click',event=>{
 const el=event.target.closest('[data-flow],[data-flow-hour]');if(!el)return;
 if(el.dataset.flow)return flowAction(el.dataset.flow);
 if(el.dataset.flowHour!==undefined){
   const h=flowState.data.hourly[+el.dataset.flowHour];
   showModal(`发车小时 ${String(h.hour).padStart(2,'0')}:00—${String(h.hour+1).padStart(2,'0')}:00`,
    tag('60 分钟直发基准')+smallGrid([['平均单车装载率',pct(h.meanLoad,1,2)],['尾车比例',pct(h.tailRate,1,2)],['按该小时发生的月台到货',wan(h.stagingBoxes)+' 万箱'],['按该小时发生的上游完工',wan(h.upstreamBoxes)+' 万箱']])+`<p class="explain">该发车小时共 ${fmt(h.trips)} 趟、运费 ${wan(h.cost)} 万元。上下游量分别按原始发生时间聚合，两表缺少逐批关联 ID。</p>`);
 }
});
document.addEventListener('change',e=>{
 if(e.target.id==='flowGroup'){flowState.group=e.target.value;flowState.sample=0;document.querySelector('#upstreamDetail').innerHTML=upstreamDetail()}
 if(e.target.id==='flowSample'){flowState.sample=Number(e.target.value);document.querySelector('#forecastPoint').innerHTML=forecastPoint()}
});
document.addEventListener('input',e=>{
 if(e.target.id==='flowQuote'){flowState.quote=Number(e.target.value);document.querySelector('#quoteValue').textContent=flowState.quote+'%';document.querySelector('#quoteResult').innerHTML=quoteResult()}
});

