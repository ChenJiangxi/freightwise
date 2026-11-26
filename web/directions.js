'use strict';
const directionState={request:0};
function directionsPage(){
 return heading('改进方向','从已经发现的问题出发，查看可行方案、验证结果和还需确认的条件。')+
 '<div id="directionBody"><p class="empty">正在整理诊断与仿真证据…</p></div>';
}
async function loadDirections(){
 const request=++directionState.request;
 try{
   const read=async url=>{const response=await fetch(url);if(!response.ok)throw Error('改进方向的数据读取失败');return response.json()};
   const [sim,flow]=await Promise.all([simState.data||read('api/simulations'),flowState.data||read('api/structure')]);
   simState.data=sim;flowState.data=flow;
   if(request!==directionState.request||pageName()!=='directions')return;
   document.querySelector('#directionBody').innerHTML=directionContent();
   const updated=new Date(Math.max(Date.parse(sim.meta.assembledAt),Date.parse(flow.meta.generatedAt)));
   const time=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short',hour12:false}).format(updated);
   document.querySelector('.time-context').innerHTML='<span>'+icon('clock',true)+'输入记录 '+esc(flow.meta.sourceStart)+' — '+esc(flow.meta.sourceEnd)+'</span><span>最近证据快照 '+time+' UTC+8</span>';

 }catch(error){if(pageName()==='directions')document.querySelector('#directionBody').innerHTML=`<p class="empty">${esc(error.message)} <button class="textbtn" data-direction="retry">重试</button></p>`}
}
function directionContent(){
 const s=simState.data,f=flowState.data;
 const get=(policy,dt)=>s.runs.find(r=>r.policy===policy&&r.dt===dt);
 const a=get('baseline',60),b=get('baseline',80),online=get('adaptive',60),blind=get('current',60);
 const small=f.smallVehicleQuotes.filter(r=>r.dest===5&&[24,25,15].includes(r.origin));
 const extra=small.reduce((n,r)=>n+r.smallTrips-r.baselineTrips,0),u=f.upstream.aggregate;
 return `<div class="direction-cards">
 <article class="panel direction-card"><div class="phead">${tag('同档仿真已验证')}${icon('truck')}</div><h2>让跨园集货按历史成本选择规则</h2><div class="direction-value">${(s.comparisons.adaptive.meanSavingsRate*100).toFixed(3)}<small>% 九档平均净节约率</small></div><p>只看当前库存的拼车，在 60 分钟档增加 ${pct(blind.cost-a.cost,a.cost,2)} 的运费。滚动校准该档节省 ${wan(online.savings)} 万元。</p><dl><dt>具体做法</dt><dd>按目的地与货类核对整组成本，保留直发兜底，并追查仍然亏损的组合。</dd><dt>适用边界</dt><dd>当前验证覆盖一站集货和已到货预留，新月份仍需检验。</dd></dl><div class="direction-actions"><button class="btn primary" data-direction="simulation">看策略仿真</button><button class="textbtn" data-do="opportunities">查事后配对机会</button><button class="textbtn" data-do="goReplay">看提前拼车反例</button></div></article>
 <article class="panel direction-card"><div class="phead">${tag('服务时限待确认','amber')}${icon('clock')}</div><h2>按成本与延迟选择等待上限</h2><div class="direction-value">${wan(a.cost-b.cost)}<small>万元 · 直发 60→80 分钟</small></div><p>同一批货平均多等 ${(b.meanWait-a.meanWait).toFixed(2)} 分钟，95% 箱子的等待门槛由 ${a.p95Wait} 增至 ${b.p95Wait} 分钟。</p><dl><dt>具体做法</dt><dd>结合补货与拣货的下游截止时间，讨论各类货物可接受的等待预算。</dd><dt>适用边界</dt><dd>这项节省来自放宽时效，业务需要确认延迟带来的履约代价。</dd></dl><div class="direction-actions"><button class="btn" data-direction="waiting">看九档成本与等待</button></div></article>
 <article class="panel direction-card"><div class="phead">${tag('条件试验 · 报价待补','amber')}${icon('box')}</div><h2>向长期低载线路核算小车型报价</h2><div class="direction-value">+${extra}<small>趟 · 三条线路改用 300 箱车</small></div><p>24、25、15→5 的非 RBC 货流，原车平均装载约 27%–30%。300 箱车的临界单价约为原价的 99%。</p><dl><dt>具体做法</dt><dd>将这组线路作为询价清单，按各自的车次变化核算盈亏平衡报价。</dd><dt>适用边界</dt><dd>需要真实车型、报价、物理装载条件和可用运力。</dd></dl><div class="direction-actions"><a class="btn" href="#capacity">看车型与容量试验</a></div></article>
 <article class="panel direction-card"><div class="phead">${tag('预测已验证 · 成本待测','gray')}${icon('scan')}</div><h2>将上游完工量用于到货预测</h2><div class="direction-value compact">${pct(u.baselineWmape,1,2)} → ${pct(u.upstreamWmape,1,2)}</div><small class="direction-caption">验证期 WMAPE · 园区×货类 · 下一 15 分钟</small><p>49 组中有 47 组误差下降。上游缺少目的地字段，接入调度前还需要映射到具体线路。</p><dl><dt>具体做法</dt><dd>结合历史流向分配预测货量，在同一套排车规则下比较运费变化。</dd><dt>适用边界</dt><dd>当前验证了到货预测精度，运输收益还需接入排车做消融实验。</dd></dl><div class="direction-actions"><a class="btn" href="#upstream">看上游预测验证</a></div></article>
 </div>`;
}
document.addEventListener('click',event=>{
 const el=event.target.closest('[data-direction]');if(!el)return;
 const action=el.dataset.direction;
 if(action==='retry')return loadDirections();
 if(action==='simulation'){simState.dt=60;simState.policy='adaptive';location.hash='simulations';return}
 if(action==='waiting'){
   const rows=simState.data.runs.filter(r=>r.policy==='baseline').sort((a,b)=>a.dt-b.dt);
   showModal('同一批货的成本与实际等待',`<p class="explain">完整 8 月输入及尾货结清，全部直发，各档分别满足对应的时效上限。</p><div class="tablewrap"><table class="datat"><thead><tr><th>等待上限</th><th>成本 / 万元</th><th>平均等待 / 分钟</th><th>P95 / 分钟</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${r.dt}</td><td>${wan(r.cost)}</td><td>${r.meanWait.toFixed(2)}</td><td>${r.p95Wait}</td></tr>`).join('')}</tbody></table></div>`);
 }
});

