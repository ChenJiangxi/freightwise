'use strict';
const simState={data:null,bounds:null,dt:60,policy:'adaptive',version:0};
const boundPercent=value=>(Math.ceil(value*10000)/100).toFixed(2)+'%';
const signedMoney=value=>(value>0?'+':value<0?'−':'')+wan(Math.abs(value));
const signedRate=value=>(value>0?'+':value<0?'−':'')+(Math.abs(value)*100).toFixed(3)+'%';
const simTone=value=>value<0?'sim-loss':'sim-gain';
function simRun(policy,dt=simState.dt){return simState.data.runs.find(r=>r.policy===policy&&r.dt===dt)}
function simulationsPage(){
 return heading('仿真对照','同一批货、同样时限，核对不同发车规则的整月成本与优化空间。',
   select('simDt',deltas.map(n=>[n,`等待 ${n} 分钟`]),simState.dt,'仿真等待上限','clock')+
   `<button class="btn" data-sim="download">${icon('download',true)}下载结果</button>`)+
   '<div id="simBody"><p class="empty">正在读取仿真结果与校验记录…</p></div>';
}
async function loadSimulations(){
 const version=++simState.version;
 try{
   if(!simState.data){
     const response=await fetch('api/simulations');
     if(!response.ok)throw Error('仿真结果未读取成功。');
     simState.data=await response.json();
   }
   if(!simState.bounds){
     const response=await fetch('api/bounds');
     if(!response.ok)throw Error('优化边界未读取成功。');
     simState.bounds=await response.json();
   }
   if(version===simState.version&&pageName()==='simulations'){
     document.querySelector('#simBody').innerHTML=simulationContent();
     const meta=simState.data.meta;
     const time=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short',hour12:false}).format(new Date(meta.assembledAt));
     document.querySelector('.time-context').innerHTML='<span>'+icon('clock',true)+'月台记录 '+esc(meta.sourceStart)+' — '+esc(meta.sourceEnd)+'</span><button data-sim="validation">仿真校验快照 '+time+' UTC+8</button>';

   }
 }catch(error){
   if(pageName()==='simulations')document.querySelector('#simBody').innerHTML=`<p class="empty">${esc(error.message)} <button class="textbtn" data-sim="retry">重试</button></p>`;
 }
}
function simulationContent(){
 const data=simState.data;
 const direct=simRun('baseline'),guard=simRun('adaptive'),fixed=simRun('guarded'),off=simRun('offline'),zero=simRun('buffered');
 const policies=Object.entries(data.policies);
 const checked=Object.values(data.validation).reduce((a,items)=>a+items.length,0);
 const average=data.comparisons.adaptive.meanSavingsRate;
 const best=data.runs.filter(r=>r.policy==='adaptive').sort((a,b)=>b.savingsRate-a.savingsRate)[0];
 const value=zero.cost-fixed.cost;
 const created=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short',hour12:false}).format(new Date(data.meta.assembledAt));
 return `<div class="sim-verification"><span>${icon('db',true)}${fmt(data.meta.inputRows)} 行 · ${wan(data.meta.boxes)} 万箱 · 完整 8 月输入及尾货结清</span><button class="textbtn" data-sim="validation">官方校验 ${checked}/${Object.keys(data.validation).length*9} · 截断检查 ${data.truncation.passed?'通过':'待完成'}</button></div>
 <section class="kpis">
 ${kpi('滚动校准 · 当前档节省',signedMoney(guard.savings),'万元',`相对全部直发 <b>${signedRate(guard.savingsRate)}</b>`,'cost')}
 ${kpi('九档平均净节约率',(average*100).toFixed(3),'%','九档节约率的算术平均','scan','blue')}
 ${kpi('事后合法配对价差',wan(off.savings),'万元',`当前档 ${pct(off.savings,direct.cost,3)} · 全月已知信息`,'lanes','orange')}
 ${kpi('滚动校准 · 当前档拼车',fmt(guard.pools),'趟',`平均装载 ${(guard.avgLoad*100).toFixed(2)}%`,'truck','sage')}
 </section>
 <section class="panel sim-section"><div class="phead"><div><h2>同一等待上限下，各方案怎样变化</h2><p class="sub">负节省表示费用增加；晚到时间相对每箱货一到月台就直发计算</p></div>${tag('ΔT = '+simState.dt+' 分钟')}</div>
 <div class="tablewrap"><table class="datat sim-table"><thead><tr><th>方案与信息</th><th>总运费 / 万元</th><th>净节省 / 万元</th><th>节约率</th><th>车次</th><th>平均晚到 / 分钟</th><th>可行性</th></tr></thead><tbody>
 ${policies.map(([key,definition])=>{const r=simRun(key);return `<tr class="${key==='adaptive'?'sim-highlight':''}"><td><button class="textbtn" data-sim-policy-info="${key}">${definition.name}</button><small class="cell-sub">${definition.information}</small></td><td>${wan(r.cost)}</td><td class="${simTone(r.savings)}">${key==='baseline'?'—':signedMoney(r.savings)}</td><td class="${simTone(r.savings)}">${key==='baseline'?'—':signedRate(r.savingsRate)}</td><td>${fmt(r.trips)}</td><td>${r.meanDelay.toFixed(2)}</td><td>${key==='baseline'?tag('基准已对账','gray'):r.verification.official?tag('逐车通过'):tag('待校验','amber')}</td></tr>`}).join('')}
 </tbody></table></div></section>
 <div class="sim-duo"><section class="panel sim-section"><div class="phead"><div><h2>九档中哪些省钱，哪些增支</h2><p class="sub">相对同档全部直发的净节约率</p></div></div>${simulationCurve()}
 <p class="hint">滚动校准在 ${data.runs.filter(r=>r.policy==='adaptive'&&r.savings>0).length}/9 档节省。滚动策略最高为 ${best.dt} 分钟档的 ${(best.savingsRate*100).toFixed(3)}%。</p><button class="textbtn" data-sim="allDeltas">查看九档数字</button></section>
 <section class="panel sim-section"><h2>在相同规则下，预测贡献了多少</h2><p class="sub">固定门槛试算 · 当前档 · 同样的 10% 门槛，仅开关预测</p><div class="forecast-value"><span>开启预测后少花</span><strong>${wan(value)}<small>万元</small></strong></div><div class="metricrows"><div><span>关闭预测的总运费</span><b>${wan(zero.cost)} 万元</b></div><div><span>开启预测的总运费</span><b>${wan(fixed.cost)} 万元</b></div><div><span>预测 WMAPE</span><b>${fixed.forecast?.wmape!=null?(fixed.forecast.wmape*100).toFixed(2)+'%':'—'}</b></div></div><p class="explain">预测采用最近 60 分钟的同线同类到货速率。本项测量该规则内预测的作用，策略相对直发的收益见上表。</p><button class="textbtn" data-sim="forecast">查看预测与决策规则</button></section></div>
 <section class="panel sim-section"><div class="phead"><div><h2>收益落在哪些目的地和货类</h2><p class="sub">按共同目的地与货类记总账，每辆拼车计费一次，覆盖该组全部出发园区</p></div>${select('simPolicy',policies.filter(([k])=>k!=='baseline').map(([k,v])=>[k,v.name]),simState.policy,'盈亏分析方案','filter')}</div><div class="tablewrap"><table class="datat"><thead><tr><th>目的园区 / 货类</th><th>直发成本 / 万元</th><th>本方案成本 / 万元</th><th>净节省 / 元</th><th>拼车 / 全部车次</th><th>案例</th></tr></thead><tbody>${simulationGroups()}</tbody></table></div></section>
 <div class="sim-duo"><section class="panel sim-section"><h2>候选组合在哪一步被排除</h2><p class="sub">滚动校准策略 · 当前档 · 启用拼车期间的候选检查次数</p><div class="sim-gates">${gateRows(guard)}</div><p class="explain">同一园区可在不同时间参与多次评估，这里的计数对应候选组合检查。</p></section>
 <section class="panel sim-section"><h2>四个独立周回放是否稳定</h2><p class="sub">固定 10% 门槛 · 60 分钟档 · 每周空月台开始并结清尾货</p><div class="tablewrap"><table class="datat"><thead><tr><th>输入日期</th><th>历史保护净节省 / 元</th><th>节约率</th></tr></thead><tbody>${data.weeks.map(w=>{
 const b=w.results.find(r=>r.policy==='baseline'),g=w.results.find(r=>r.policy==='guarded'),save=b.cost-g.cost;
 return `<tr><td>${w.start.slice(5)}—${w.end.slice(5)}</td><td class="${simTone(save)}">${save>0?'+':''}${fmt(save)}</td><td>${signedRate(save/b.cost)}</td></tr>`;
 }).join('')}</tbody></table></div><p class="explain">${esc(data.meta.parameterSelection)}</p></section></div>
 <section class="panel sim-section"><h2>滚动校准每次用了哪些历史</h2><p class="sub">首周直接发车；此后只用此前七天选择后续规则。历史窗口模拟会结清窗口内的尾货。</p><div class="tablewrap"><table class="datat"><thead><tr><th>生效时间</th><th>历史输入起止</th><th>选定规则</th><th>历史最低成本 / 元</th></tr></thead><tbody>${(guard.parameters.calibration||[]).map(c=>`<tr><td>${c.activeAt}</td><td>${c.trainingStart?c.trainingStart+' — '+c.trainingEnd:'初始观察期'}</td><td>${c.margin===null?'全部直发':Math.round(c.margin*100)+'% 缓冲保护'}</td><td>${Object.keys(c.costs).length?fmt(Math.min(...Object.values(c.costs))):'—'}</td></tr>`).join('')}</tbody></table></div></section>
 ${simulationBoundaries()}
 <p class="sim-foot">结果快照 ${created} UTC+8 · 原始时间按资料包值 · 校验状态 ${data.complete?'全部完成':'进行中'}</p>`;
}
function simulationBoundaries(){
 const data=simState.bounds,r=data.runs.find(x=>x.dt===simState.dt),max=Math.max(...data.runs.map(x=>x.savingsUpperRate))*1.06;
 const dated=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short',hour12:false}).format(new Date(data.meta.verifiedAt));
 return `<section class="panel sim-section" id="optimization-bound"><div class="phead"><div><h2>最多能省多少，已经证明到哪一步</h2><p class="sub">当前 ${r.dt} 分钟档 · 离线最优尚未求出 · 上限向上保留两位小数</p></div><button class="textbtn" data-sim="bound">推导与计算证书</button></div>
 <div class="sim-boundaries"><div><small>在线规则实测节省</small><strong>${((1-r.onlineCost/r.baselineCost)*100).toFixed(3)}%</strong><p>已通过逐车校验的滚动策略。只使用此前数据。</p></div><div><small>事后可行方案已节省</small><strong>${(r.offlineSavingsRate*100).toFixed(3)}%</strong><p>${wan(r.baselineCost-r.offlineCost)} 万元。已知全月到货的合法配对，证明存在这些离线机会。</p></div><div><small>有计算证书的节省上限</small><strong>≤ ${boundPercent(r.savingsUpperRate)}</strong><p>任何合法方案成本不低于 ${wan(r.costLowerBound)} 万元。这个上限不是收益预测。</p></div></div>
 <p class="explain">已验证方案与成本下界之间仍相差 <b>${wan(r.unlocatedCost)} 万元</b>。这部分既可能包含可实现的改善，也包含数学模型放宽约束造成的差距，不能当作待兑现收益。</p>
 <div class="bound-range-heading"><span>等待上限</span><span>已找到的事后节省</span><span>最优值尚未确定的范围</span><span>数学上限</span></div>
 ${data.runs.map(x=>`<button class="bound-range-row ${x.dt===r.dt?'selected':''}" data-sim-dt="${x.dt}" aria-label="${x.dt} 分钟，事后方案节省 ${(x.offlineSavingsRate*100).toFixed(3)}%，节省上限 ${boundPercent(x.savingsUpperRate)}"><span>${x.dt} 分钟</span><b>${(x.offlineSavingsRate*100).toFixed(3)}%</b><span class="bound-track"><i style="left:${x.offlineSavingsRate/max*100}%;width:${(x.savingsUpperRate-x.offlineSavingsRate)/max*100}%"></i><em style="left:${x.offlineSavingsRate/max*100}%"></em><em class="upper" style="left:${x.savingsUpperRate/max*100}%"></em></span><strong>≤ ${boundPercent(x.savingsUpperRate)}</strong></button>`).join('')}
 <p class="hint">点选行可切换档位。线段左端是已找到的离线可行方案，右端是节省上限；同档成本对照，不代表把等待时间改长的收益。</p>
 <div class="phead"><div><h3>哪些组的最优值还没定位清楚</h3><p class="sub">按“事后方案成本 − 成本下界”排列，仅表示证明缺口大小</p></div></div><div class="tablewrap"><table class="datat"><thead><tr><th>目的园区 / 货类</th><th>事后方案 / 万元</th><th>成本下界 / 万元</th><th>尚未定位 / 万元</th></tr></thead><tbody>${[...r.groups].sort((a,b)=>b.unlocatedCost-a.unlocatedCost).slice(0,5).map(g=>`<tr><td>${g.dest} · ${cls[g.cargo]}</td><td>${wan(g.offlineCost)}</td><td>${wan(g.costLowerBound)}</td><td>${wan(g.unlocatedCost)}</td></tr>`).join('')}</tbody></table></div>
 <p class="sim-foot">边界复核 ${dated} UTC+8 · ${data.meta.groups} 个分组结果 · ${fmt(data.meta.walks)} 条路径检查通过</p></section>`;
}
function setSimulationDelta(dt){
 simState.dt=dt;
 const picker=document.querySelector('#simDt');if(picker)picker.value=String(dt);
 const body=document.querySelector('#simBody');
 if(body&&simState.data&&simState.bounds)body.innerHTML=simulationContent();
 else render();
}
function simulationCurve(){
 const d=simState.data;
 const all=d.runs.filter(r=>r.policy==='adaptive'||r.policy==='offline');
 const low=Math.min(-.2,...all.map(r=>r.savingsRate*100)),high=Math.max(.5,...all.map(r=>r.savingsRate*100))*1.12;
 const x=i=>44+i*54,y=v=>152-(v-low)/(high-low)*120;
 const ticks=[0,1,2,3].filter(v=>v<=high);
 const line=policy=>deltas.map((dt,i)=>{const r=simRun(policy,dt);return (i?'L':'M')+x(i)+' '+y(r.savingsRate*100)}).join(' ');
 return `<div class="sim-legend"><span><i></i>滚动校准策略</span><span><i></i>事后合法配对</span></div><svg class="sim-curve" viewBox="0 0 510 182" role="group" aria-label="两种方案的九档节约率"><path d="M44 ${y(0)}H476" stroke="#80958c" stroke-width="1"/>${ticks.map(v=>`<path d="M44 ${y(v)}H476" stroke="#d9e5df" stroke-dasharray="3 4"/><text x="35" y="${y(v)+4}" text-anchor="end">${v}%</text>`).join('')}<path d="${line('offline')}" stroke="#d18c3a" stroke-width="2.5" stroke-dasharray="5 4" fill="none"/><path d="${line('adaptive')}" stroke="#16846c" stroke-width="3" fill="none"/>
 ${deltas.map((dt,i)=>{const a=simRun('adaptive',dt),b=simRun('offline',dt);return `<g data-sim-dt="${dt}" tabindex="0" role="button" aria-label="等待 ${dt} 分钟，滚动校准 ${signedRate(a.savingsRate)}"><title>${dt} 分钟 · 滚动校准 ${signedRate(a.savingsRate)} · 事后配对 ${signedRate(b.savingsRate)}</title><rect x="${x(i)-20}" y="18" width="40" height="154" fill="transparent"/><circle cx="${x(i)}" cy="${y(b.savingsRate*100)}" r="3" fill="#d18c3a"/><circle cx="${x(i)}" cy="${y(a.savingsRate*100)}" r="${dt===simState.dt?5:3.5}" stroke="#16846c" stroke-width="1.5" fill="${dt===simState.dt?'#16846c':'white'}"/><text x="${x(i)}" y="173" text-anchor="middle">${dt}</text></g>`}).join('')}</svg>`;
}
function simulationGroups(){
 const run=simRun(simState.policy);
 return [...run.groups].sort((a,b)=>b.savings-a.savings).map(g=>`<tr><td>园区 ${g.dest}<small class="cell-sub">${cls[g.cargo]}</small></td><td>${wan(g.baselineCost)}</td><td>${wan(g.cost)}</td><td class="${simTone(g.savings)}">${g.savings>0?'+':''}${fmt(g.savings)}</td><td>${fmt(g.pools)} / ${fmt(g.trips)}</td><td><button class="textbtn" data-sim-group="${g.dest},${g.cargo}">查看</button></td></tr>`).join('');
}
function gateRows(run){
 const labels={no_stock:'邻园当前无可拼货',pickup_too_late:'到邻园时已超过货物时限',over_capacity:'两地库存合计超容量',predicted_full:'预测单独等待可装满',predicted_cost_risk:'预测费用优势未通过当期门槛',conflicting_selection:'已被其他拼车组合占用'};
 const values=Object.entries(labels).map(([key,label])=>[label,run.gates[key]||0]).concat([['选中并发出的拼车',run.pools]]);
 const max=Math.max(1,...values.map(v=>v[1]));
 return values.map(([label,n])=>`<div><span>${label}</span><i><b style="width:${n/max*100}%"></b></i><strong>${fmt(n)}</strong></div>`).join('');
}
function simulationGroup(key){
 const [dest,cargo]=key.split(','),run=simRun(simState.policy);
 const g=run.groups.find(x=>x.dest===+dest&&x.cargo===cargo);
 const sample=run.examples.find(x=>x.cargo===cargo&&x.route.split('>').at(-1)===dest);
 showModal(`园区 ${dest} · ${cls[cargo]}`,tag(simState.data.policies[simState.policy].name)+smallGrid([['该组整月净节省',(g.savings>0?'+':'')+fmt(g.savings)+' 元'],['拼车 / 全部车次',fmt(g.pools)+' / '+fmt(g.trips)]])+
 (sample?`<h3>一趟已分配的集货车</h3><div class="metricrows"><div><span>路线</span><b>${esc(sample.route.replaceAll('>',' → '))}</b></div><div><span>首发</span><b>${sample.depart}</b></div><div><span>到达目的园区</span><b>${sample.arrival}</b></div><div><span>装载 / 容量</span><b>${sample.boxes} / ${sample.capacity} 箱</b></div><div><span>单趟费用</span><b>¥${fmt(sample.cost)}</b></div></div><div class="tablewrap"><table class="datat"><thead><tr><th>源记录 / 园区</th><th>进入月台</th><th>装车</th><th>箱数</th></tr></thead><tbody>${sample.manifest.map(m=>`<tr><td>${esc(m.file)} · ${m.line}<small class="cell-sub">园区 ${m.origin}</small></td><td>${m.staging}</td><td>${m.pickup}</td><td>${m.boxes}</td></tr>`).join('')}</tbody></table></div><p class="explain">该车用于展示发车与装载过程；收益按该目的地货类组的整月总账核对。</p>`:'<p class="explain">该组本档全部直发，没有集货车次。</p>'));
}
function simulationAction(action){
 const d=simState.data;
 if(action==='retry'){simState.data=null;simState.bounds=null;return loadSimulations()}
 if(!d)return;
 if(action==='download'){
   const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({...d,optimizationBounds:simState.bounds},null,2)],{type:'application/json'}));a.download='freightwise-simulation-results.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);return;
 }
 if(action==='allDeltas'){
   return showModal('九档净节约率',`<div class="tablewrap"><table class="datat"><thead><tr><th>等待上限</th><th>当前库存拼车</th><th>同规则关闭预测</th><th>固定10%保护</th><th>滚动校准</th><th>事后配对</th></tr></thead><tbody>${deltas.map(dt=>`<tr><td>${dt} 分钟</td>${['current','buffered','guarded','adaptive','offline'].map(p=>`<td class="${simTone(simRun(p,dt).savings)}">${signedRate(simRun(p,dt).savingsRate)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="explain">各档分别与同档全部直发比较，九档平均按节约率算术平均。负值表示增支。</p>`);
 }
 if(action==='forecast'){
   const r=simRun('guarded'),f=r.forecast;
   return showModal('历史速率保护怎样作决定',`<p class="explain">每条线路在当前时刻回看最近 60 分钟的已到箱量，按每分钟速率外推到该批货截止时刻。冷启动期按实际已观察分钟数计算。</p><p class="explain">若预计本园区或邻园可以自然装满，就继续等。其余候选还需满足费用条件：拼车费用小于两地当前货物预测直发分摊费用之和的 90%。预测分摊费用按当前箱量 ÷ 预测直发装载量 × 单趟直发价计算。</p><p class="hint">装载只预留首发时已经进入月台的货。预测用于筛选候选，逐车明细包含实际可用货物。</p><p class="explain">本档记录 ${fmt(f?.calls||0)} 次预测调用，可完整评估 ${fmt(f?.evaluated||0)} 次，月末观察窗不完整排除 ${fmt(f?.censored||0)} 次。WMAPE 按调用记录计算。</p><p class="explain">${esc(d.meta.parameterSelection)}</p>`);
 }
 if(action==='bound'){
   const b=simState.bounds,r=b.runs.find(x=>x.dt===simState.dt);
   return showModal('优化上限的计算依据',`<p class="explain">先从每批货的到货时间和截止时间，求出各起点至少需要多少辆车；再按路线剩余耗时，限制一辆车能合装多少批不同时间到达的货。路径允许多站集货，覆盖线路表中的全部园区，不固定原直发装箱清单。</p><p class="explain">对每个目的地与货类求一组费用分摊权重，使任意合法路径上分摊的费用都不超过实际运费。全月必需费用相加，得到 ${wan(r.costLowerBound)} 万元的成本下界。节省上限 = 1 − 成本下界 ÷ 同档全部直发成本。</p><p class="explain">原来的 ${wan(b.meta.oldFractionalLowerBound)} 万元下界忽略时间窗。当前 ${r.dt} 分钟档的上限从 ${boundPercent(1-b.meta.oldFractionalLowerBound/r.baselineCost)} 收紧到 ${boundPercent(r.savingsUpperRate)}。</p><h3>还放宽了哪些条件</h3><ul>${b.meta.relaxations.map(x=>`<li>${esc(x)}</li>`).join('')}</ul><p class="hint">独立程序用整数算术穷举检查 ${fmt(b.meta.walks)} 条路径，并核对 ${b.meta.groups} 个分组。数学证书校验与官方逐车校验分开：这里没有生成可执行车次，不能把上限作为方案收益。</p><a class="btn" href="api/bounds/certificate" download="freightwise-bound-certificates.json">下载计算证书</a> <a class="textbtn" href="https://github.com/ChenJiangxi/freightwise/blob/main/docs/optimization-bound.md" target="_blank" rel="noopener">完整推导与复算命令</a>`);
 }
 if(action==='validation'){
   return showModal('仿真校验记录',`<p class="explain">官方工具按原始箱数守恒、线路、容量、货类、到货可用时间和逐箱截止时间重算成本。</p><div class="metricrows">${Object.keys(d.validation).map(p=>`<div><span>${d.policies[p].name}</span><b>${d.validation[p].filter(r=>r.passed).length}/9 档通过</b></div>`).join('')}</div><p class="explain">滚动校准策略在 ${d.truncation.cut} 截断，比较窗口余量为 0 分钟。共核对 ${fmt(d.truncation.comparedTrips)} 趟，${d.truncation.passed?'九档结果一致':'检查尚未完成'}。该检查覆盖此截断点，信息边界同时依赖代码审阅。</p><p class="hint">结果下载文件中保留分配明细 SHA-256 和官方校验程序 SHA-256。逐车分配可用仓库 run.py 重跑生成。</p>`);
 }
}
document.addEventListener('change',e=>{
 if(e.target.id==='simDt')setSimulationDelta(Number(e.target.value));
 if(e.target.id==='simPolicy'){simState.policy=e.target.value;document.querySelector('#simBody').innerHTML=simulationContent()}
});
document.addEventListener('click',e=>{
 const el=e.target.closest('[data-sim],[data-sim-dt],[data-sim-group],[data-sim-policy-info]');if(!el)return;
 if(el.dataset.sim)return simulationAction(el.dataset.sim);
 if(el.dataset.simDt){setSimulationDelta(Number(el.dataset.simDt));return}
 if(el.dataset.simGroup)return simulationGroup(el.dataset.simGroup);
 if(el.dataset.simPolicyInfo){const p=simState.data.policies[el.dataset.simPolicyInfo];showModal(p.name,tag(p.information)+`<p class="explain">${p.description}</p>`)}
});
document.addEventListener('keydown',e=>{
 const el=e.target.closest('[data-sim-dt]');
 if(el&&['Enter',' '].includes(e.key)){e.preventDefault();setSimulationDelta(Number(el.dataset.simDt))}
});

