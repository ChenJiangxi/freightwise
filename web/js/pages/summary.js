// 一页结论 (#summary, home page): the answer for the business in one page — what to do,
// how much it saves and how that was checked, how long to wait, forecasting, limits,
// pilot, and findings. Every figure is computed from the published snapshots.

import { getJSON, loadBounds, loadHeuristics, loadSimulations, loadStructure, loadWindows } from '../core/api.js';
import { app, baseline, CARGO_NAMES } from '../core/context.js';
import { on } from '../core/events.js';
import { beijingTime, fmt, pct, signedMoney, wan } from '../core/format.js';
import { currentId } from '../core/nav.js';
import { pageHeader } from '../core/shell.js';
import { failure, icon, loading, panelHead, table, tag } from '../core/ui.js';
import { corridorTo5 } from './flow.js';
import { forWait, groupChanges, uniform } from './windows-model.js';

const BASE = 60;
const state = { request: 0 };

async function load() {
  const request = ++state.request;
  const s = app.source;
  try {
    const [sim, flow, bounds, windows, diagnosis, heuristics] = await Promise.all([
      loadSimulations(),
      loadStructure(),
      loadBounds(),
      loadWindows(),
      getJSON(`api/diagnosis?dt=${BASE}&cargo=all&from=${s.departuresStart}&to=${s.departuresEnd}`, '诊断数据读取失败'),
      loadHeuristics(),
    ]);
    if (request !== state.request || currentId() !== 'summary') return;
    document.querySelector('#summaryBody').innerHTML = content({ sim, flow, bounds, windows, diagnosis, heuristics });
    document.querySelector('#pageMeta').innerHTML = `<span>${icon('clock', true)}月台记录 ${heuristics.meta.sourceStart} — ${heuristics.meta.sourceEnd}</span><span>启发式验证 ${beijingTime(heuristics.meta.generatedAt)}</span>`;
  } catch (error) {
    if (request === state.request && currentId() === 'summary') {
      document.querySelector('#summaryBody').innerHTML = failure(error.message, 'data-summary-retry');
    }
  }
}

const link = (hash, label) => `<a class="textbtn" href="#${hash}">${label} ${icon('next', true)}</a>`;
const rate = (value, digits = 2) => (value < 0 ? '−' : '') + (Math.abs(value) * 100).toFixed(digits) + '%';

function content({ sim, flow, bounds, windows, diagnosis, heuristics }) {
  const run = (policy, dt = BASE) => sim.runs.find(r => r.policy === policy && r.dt === dt);
  const direct = run('baseline');
  const totals = baseline(BASE).total;
  const direct80 = run('baseline', 80);
  const online = run('adaptive');
  const naive = run('current');
  const hindsight = run('offline');
  const fixed = run('guarded');
  const blind = run('buffered');
  const meanOnline = sim.comparisons.adaptive.meanSavingsRate;
  const bestOnline = sim.runs.filter(r => r.policy === 'adaptive').sort((a, b) => b.savingsRate - a.savingsRate)[0];
  const bound = bounds.runs.find(r => r.dt === BASE);
  const search = heuristics.windows;
  const holdout = search.holdout;
  const rollout = heuristics.runs.find(r => r.policy === 'rollout' && r.dt === BASE);
  const rolloutBlind = heuristics.runs.find(r => r.policy === 'rollout_blind' && r.dt === BASE);
  const newMean = heuristics.comparisons.rolloutMeanSavingsRate;
  const waitBreaches = search.weekly.filter(w => !w.testWaitBudgetSatisfied);

  const policy = windows.policies[windows.meta.recommended];
  const levels = policy.levels;
  const tiered = forWait(windows, levels, uniform(windows, BASE).meanWait);
  const changes = groupChanges(windows, tiered.assignment);
  const boxes = tiered.boxes;
  const shareAt = dt => changes.filter(g => g.dt === dt).reduce((n, g) => n + g.boxes, 0);
  const weekly = policy.weekly.map(w => w.savingsRate);

  const relax = direct.cost - direct80.cost;
  const extraWait = direct80.meanWait - direct.meanWait;
  const marginal = windows.uniform
    .slice(1)
    .map((u, i) => [windows.uniform[i].dt, u.dt, (windows.uniform[i].cost - u.cost) / (u.meanWait - windows.uniform[i].meanWait)]);

  // Half of the 60 → 80 saving: how few boxes carry it.
  const lanes60 = baseline(BASE).lanes;
  const lanes80 = new Map(baseline(80).lanes.map(r => [r.slice(0, 3).join(','), r]));
  const perBox = lanes60
    .map(r => ({ save: r[4] - lanes80.get(r.slice(0, 3).join(','))[4], boxes: r[12] }))
    .sort((a, b) => b.save / b.boxes - a.save / a.boxes);
  const totalSave = perBox.reduce((n, r) => n + r.save, 0);
  const totalBoxes = perBox.reduce((n, r) => n + r.boxes, 0);
  let running = 0;
  let halfBoxes = 0;
  let halfGroups = 0;
  for (const r of perBox) {
    if (running >= totalSave / 2) break;
    running += r.save;
    halfBoxes += r.boxes;
    halfGroups++;
  }

  const lowLane = diagnosis.lanes[0];
  const series = diagnosis.stability.series;
  const unitChange = series.length ? series.at(-1).fixedCostPer1000 / series[0].fixedCostPer1000 - 1 : null;
  const corridor = corridorTo5(flow);
  const minBreakEven = Math.min(...corridor.map(r => r.breakEvenRatio));
  const upstream = flow.upstream;
  const improved = upstream.groups.filter(g => g.upstreamWmape !== null && g.upstreamWmape < g.baselineWmape).length;

  const lengthened = changes.filter(g => g.dt > BASE).sort((a, b) => a.costChange - b.costChange).slice(0, 5);
  // Shortening pilots: the groups whose boxes gain the most total waiting time back.
  const shortened = changes.filter(g => g.dt < BASE).sort((a, b) => a.waitChange * a.boxes - b.waitChange * b.boxes).slice(0, 3);
  const laneName = g => `${g.o}→${g.d} ${CARGO_NAMES[g.cargo]}`;

  const options = [
    [`三档时限 · 换档搜索（${levels.join(' / ')} 分钟）`, signedMoney(-(direct.cost - tiered.cost)), rate((direct.cost - tiered.cost) / direct.cost), tiered.meanWait.toFixed(2), `按入月台时间留出检验 ${rate(holdout.savingsRate)}；三档全月参考整数规划解一致`, tag('调整时效 · 单独报告', 'amber'), 'windows'],
    ['三档时限 · 原价格法起点', signedMoney(-(direct.cost - search.full.lagrangian.cost)), rate(1-search.full.lagrangian.cost/direct.cost), search.full.lagrangian.meanWait.toFixed(2), '同一全月货物与同一等待预算，用于核对搜索增量', tag('全月诊断', 'gray'), 'windows'],
    ['全网统一放宽到 80 分钟', signedMoney(-relax), rate(relax / direct.cost), direct80.meanWait.toFixed(2), '官方直发规则，九档成本与参考表一致', tag('选择 ΔT', 'amber'), 'overview'],
    [`滚动校准拼车（${BASE} 分钟档）`, signedMoney(-online.savings), rate(online.savingsRate, 3), online.meanWait.toFixed(2), `官方逐车校验 + 截断重跑；九档平均 ${rate(meanOnline, 3)}`, tag('计入同档节省'), 'simulations'],
    [`前瞻启发式（${BASE} 分钟档）`, signedMoney(-rollout.savings), rate(rollout.savingsRate, 3), rollout.meanWait.toFixed(2), `九档官方校验；截断 ${fmt(heuristics.truncation.comparedTrips)} 趟一致；九档平均 ${rate(newMean,3)}`, tag('同档试验 · 暂不替换','gray'), 'simulations'],
    ['前瞻启发式 · 关闭预测', signedMoney(-rolloutBlind.savings), rate(rolloutBlind.savingsRate), rolloutBlind.meanWait.toFixed(2), '同一规则、同一冷启动，仅将未来预测设为零；九档官方校验', tag('消融对照','gray'), 'simulations'],
    ['事后合法配对（参照）', signedMoney(-hindsight.savings), rate(hindsight.savingsRate, 3), hindsight.meanWait.toFixed(2), '已知全月到货，只作分析参照', tag('不可上线', 'gray'), 'simulations'],
    ['有货就拼', signedMoney(-naive.savings), rate(naive.savingsRate), naive.meanWait.toFixed(2), '官方逐车校验', tag('不建议', 'gray'), 'replay'],
  ]
    .map(([name, money, share, wait, check, scope, hash]) => `<tr><td>${name.startsWith('前瞻启发式')?`<button type="button" class="textbtn" data-heuristic-results>${name}</button>`:`<a href="#${hash}">${name}</a>`}</td><td>${money}</td><td>${share}</td><td>${wait}</td><td>${check}</td><td>${scope}</td></tr>`)
    .join('');

  const tierRows = levels
    .map(dt => {
      const list = changes.filter(g => g.dt === dt);
      return `<tr><td>${dt} 分钟</td><td>${fmt(list.length)}</td><td>${pct(shareAt(dt), boxes, 1)}</td><td>${signedMoney(list.reduce((n, g) => n + g.costChange, 0))}</td></tr>`;
    })
    .join('');

  return `<section class="panel summary-hero">
    <p class="summary-kicker">核心建议</p>
    <h2>先试点 40 / 60 / 100 分钟分档，用换档搜索分配等待预算；拼车保留现有滚动规则。</h2>
    <div class="summary-stats">
      <div><small>三档换档搜索 · 全月诊断测算</small><strong>${wan(direct.cost - tiered.cost)}<em>万元 / 月</em></strong><p>少花 ${rate((direct.cost - tiered.cost) / direct.cost)}；较原价格法再省 ${fmt(search.full.lagrangian.cost-search.full.heuristic.cost)} 元</p></div>
      <div><small>前 21 天定档 · 后 10 天同批货检验</small><strong>${wan(holdout.savings)}<em>万元 / 10 天</em></strong><p>少花 ${rate(holdout.savingsRate)}；平均等待 ${holdout.baseline.meanWait.toFixed(2)} → ${holdout.heuristic.meanWait.toFixed(2)} 分钟</p></div>
      <div><small>前瞻拼车试验 · 九档平均净节约率</small><strong>${(newMean*100).toFixed(3)}<em>%</em></strong><p>现有滚动规则为 ${rate(meanOnline,3)}；新方法暂不替换现有规则</p></div>
    </div>
    <p class="explain">全月基准：全部直发、统一 ${BASE} 分钟，运费 ${wan(direct.cost)} 万元。分档方案的全月平均等待不超过基准，但最长等待从 ${search.full.baseline.maxWait} 增至 ${search.full.heuristic.maxWait} 分钟，需调整部分线路的时效承诺。全月测算与留出验证属于同一方案的不同评估，金额不能相加；也不能据当前拼车收益推断已经接近全网最优。</p>
  </section>

  <section class="panel section">${panelHead('启发式具体改了什么','每项改进都对应一项业务动作和可核对的结果')}
    ${table(['业务问题','搜索动作','验证结果'],[
      `<tr><td>价格法留下零散等待预算</td><td>同时尝试一组或两组线路换档，预算内只接受更低费用</td><td>全月再省 ${fmt(search.full.lagrangian.cost-search.full.heuristic.cost)} 元；与该三档模型整数规划参考解一致</td></tr>`,
      `<tr><td>不同档位的验证货物可能不一致</td><td>按入月台时间切分，同一批货全部结清</td><td>后 10 天 ${wan(holdout.baseline.boxes)} 万箱；基准 ${wan(holdout.baseline.cost)} 万元，方案 ${wan(holdout.heuristic.cost)} 万元</td></tr>`,
      `<tr><td>单次拼车便宜，后续可能多发车</td><td>生成两地/三地集货和部分装载候选，试算后续直发费用</td><td>无保护版本第一周增支 ${wan(-heuristics.development.runs.find(r=>r.variant==='unguarded_mean').savings)} 万元；加保护后完成九档对照，整体仍未超过现有策略</td></tr>`
    ].join(''))}
    <p class="hint">分档和拼车尚未联合重跑，不能直接叠加两种节省。默认参赛入口继续使用原滚动校准策略；新前瞻策略通过单独参数运行。</p></section>

  <section class="panel section">${panelHead('能省多少，怎么验证的', `均相对 8 月全部直发、${BASE} 分钟档（${wan(direct.cost)} 万元）`)}
    ${table(['方案', '月运费变化 / 万元', '节约率', '平均每箱等待 / 分钟', '验证方式', '口径'], options, 'summary-options')}
    <p class="explain">赛题“节省幅度”按同档比较。两种在线拼车分别与同档直发核对，不能相加；分档改变部分货物的截止时间，单独报告，不计入同档节省。</p></section>

  <details class="panel section heuristic-results" id="heuristicResults"><summary>前瞻拼车的九档对照 <small>18 份官方校验通过 · 展开查看</small></summary><p class="explain">每档与同档全部直发比较；首七天直接发车，后续只使用已发生的到货和历史预测。</p>
    ${table(['等待上限','前瞻方案费用 / 万元','前瞻节约率','现有滚动节约率','相对现有规则多省 / 元'],heuristics.runs.filter(r=>r.policy==='rollout').map(r=>{
      const old=run('adaptive',r.dt);const extra=old.cost-r.cost;
      return `<tr><td>${r.dt} 分钟</td><td>${wan(r.cost)}</td><td class="${r.savings>=0?'gain':'loss'}">${rate(r.savingsRate,4)}</td><td>${rate(old.savingsRate,4)}</td><td class="${extra>=0?'gain':'loss'}">${extra>0?'+':''}${fmt(extra)}</td></tr>`;
    }).join(''))}
    <p class="explain">新方法在 120、140 分钟档比当前滚动规则少花钱，但九档平均 ${rate(newMean,3)} 低于 ${rate(meanOnline,3)}，本分支不替换默认策略。两种新试验共 18 份分配通过官方检查，前瞻方案在 ${heuristics.truncation.cut}、余量 0 分钟下核对 ${fmt(heuristics.truncation.comparedTrips)} 趟一致。</p></details>

  <div class="duo section">
    <section class="panel">${panelHead('等多久', '建议按线路分三档，而不是全网一个数')}
      ${table(['时限', '线路×货类', '箱量占比', '运费变化 / 万元'], tierRows, 'compact')}
      <p class="explain">先用约 ${(tiered.price * 60).toFixed(2)} 元 / 箱·小时的等待价格初始化，再搜索换档组合。全月平均等待 ${search.full.baseline.meanWait.toFixed(2)} → ${search.full.heuristic.meanWait.toFixed(2)} 分钟，但 P95 从 ${search.full.baseline.p95Wait} → ${search.full.heuristic.p95Wait} 分钟，最长可达 ${search.full.heuristic.maxWait} 分钟。总车次变化为 +${fmt(search.full.heuristic.trips-search.full.baseline.trips)} 趟，需要同步评估月台调度负担。</p>
      <p class="explain">如果只能统一定档，80 分钟可作为待评估选项：相对 60 分钟少花 ${wan(relax)} 万元，每箱平均多等 ${extraWait.toFixed(2)} 分钟。是否接受，要由下游时效和延迟代价决定。</p>
      ${link('windows', '看按线路定时限')}</section>
    <section class="panel">${panelHead('预测', '靠什么预测、准不准、值多少钱')}
      <p class="explain">拼车规则用最近 60 分钟同线同类的到货速率，外推到这批货的截止时刻，判断本园区能否自然装满。按线路窗口算，加权平均绝对百分比误差 ${rate(fixed.forecast.wmape, 1)}。同一规则关掉预测，${BASE} 分钟档多花 ${wan(blind.cost - fixed.cost)} 万元，这就是预测目前的价值。</p>
      <p class="explain">上游完工量是更好的信号：按“起点园区×货类”预测下一 15 分钟到货，误差从 ${rate(upstream.aggregate.baselineWmape)} 降到 ${rate(upstream.aggregate.upstreamWmape)}，${upstream.groups.length} 组中 ${improved} 组改善。它还没接入排车，运费价值未测。</p>
      ${link('upstream', '看上游预测验证')}</section>
  </div>

  <div class="duo section">
    <section class="panel">${panelHead('边界', '在什么条件下成立')}
      <ul class="summary-list">
        <li>${BASE} 分钟档任何合法方案最多省 ${rate(bound.savingsUpperRate)}（有计算证书的上限，非收益预测）；已知全月到货的事后方案省 ${rate(hindsight.savingsRate)}，上线规则省 ${rate(online.savingsRate, 3)}。</li>
        <li>按线路定时限只算了全部直发，没有叠加拼车；延长线路上的货最多等到 ${Math.max(...levels)} 分钟。整数规划核对只覆盖这个固定档位、固定直发规则的分配模型。</li>
        <li>三次逐周留出均节省费用，但有 ${waitBreaches.length}/3 次平均等待超过同批货基准，最大增加 ${Math.max(0,...search.weekly.map(w=>w.meanWaitChange)).toFixed(2)} 分钟。新样本中不能保证等待预算自动成立。</li>
        <li>所有结果来自同一个已参与探索的 8 月数据集；时间留出可以检查稳定性，仍需新月份外部验证。</li>
        <li>原滚动规则只考察一站集货；新试验允许最多三个取货园区和部分装载，仍只预留首发时已经到月台的货，不代表任意多站路线的最优值。</li>
      </ul>
      ${link('simulations', '看仿真对照与优化上限')}</section>
    <section class="panel">${panelHead('落地与试点', '先在节省最集中、影响箱量最少的线路试')}
      <p class="explain"><b>延长试点：</b>${lengthened.map(g => `${laneName(g)}（${g.dt} 分钟，月省 ${fmt(-g.costChange)} 元）`).join('、')}。</p>
      <p class="explain"><b>缩短试点：</b>${shortened.map(g => `${laneName(g)}（${g.dt} 分钟，月箱量 ${wan(g.boxes)} 万，运费 ${signedMoney(g.costChange)} 万元，每箱平均少等 ${(-g.waitChange).toFixed(1)} 分钟）`).join('、')}。</p>
      <p class="explain"><b>需要补的：</b>调度系统支持按线路配置时限；实时的分线路月台库存；每周用最近一周数据重算档位。上线后看车次、装载率、平均与最长等待、下游缺货和截单。</p></section>
  </div>

  <section class="panel section">${panelHead('数据里的发现', '业务可能还不知道的几件事')}
    <ol class="summary-findings">
      <li><b>有货就拼比全部直发多花 ${rate(-naive.savingsRate, 1)}。</b>提前带走现货会打断本来能装满的车，绕行也要另付一段运费。${link('replay', '提前拼车反例')}</li>
      <li><b>放宽时限省下的钱，一半来自 ${pct(halfBoxes, totalBoxes, 1)} 的箱量。</b>${BASE}→80 分钟的 ${wan(totalSave)} 万元里，一半出自 ${halfGroups} 组线路×货类。${link('lanes', '线路分析')}</li>
      <li><b>${lowLane.o}→${lowLane.d} ${CARGO_NAMES[lowLane.cargo]}几乎每天都在拉空气。</b>${fmt(lowLane.trips)} 趟里 ${fmt(lowLane.low)} 趟不足半载；${corridor.map(r => r.origin).join('、')} 发往 5 号改用 300 箱小车，单价只要低于原价的 ${rate(minBreakEven, 0)} 就划算。${link('capacity', '车型与容量')}</li>
      ${unitChange === null ? '' : `<li><b>同样的线路结构，每千箱运费四周内${unitChange >= 0 ? '上涨' : '下降'} ${rate(Math.abs(unitChange), 1)}。</b>从 ${series[0].fixedCostPer1000.toFixed(0)} 元到 ${series.at(-1).fixedCostPer1000.toFixed(0)} 元。固定规则需要持续检验，不能仅凭单位成本变化确定原因。${link('insights', '时段与线路')}</li>`}
      <li><b>上游完工量能把短时到货预测误差降低 ${rate(1 - upstream.aggregate.upstreamWmape / upstream.aggregate.baselineWmape, 0)}。</b>${rate(upstream.aggregate.baselineWmape)} → ${rate(upstream.aggregate.upstreamWmape)}，但还缺目的园区字段，接入排车前要先按历史流向拆到线路。${link('upstream', '上游信息')}</li>
    </ol></section>
  <section class="panel section">${panelHead('可交付的线路策略',`前 21 天定档，共 ${search.strategyRows.length} 组；后 10 天其中 ${search.strategyRows.filter(r=>r.boxes>0).length} 组有货可验证`)}
    <button class="btn" data-heuristic-download>下载线路策略表</button>
    <p class="explain">表中包含每组时限、验证箱量、基准及方案费用、平均等待；验证期无货的组单独标记。全月拟合仅作下一期候选，不能把验证期结果回写为验证期决策。</p>
    <a class="textbtn" href="https://github.com/ChenJiangxi/freightwise/blob/feat/heuristic-business-optimization/docs/heuristic-business.md" target="_blank" rel="noopener">方法来源、完整实验与复算说明</a></section>`;
}

export default {
  id: 'summary',
  render: () =>
    pageHeader('给业务的结论：怎么省、能省多少、等多久、靠什么预测、边界在哪、先在哪试点。') +
    `<div id="summaryBody">${loading('正在汇总仿真、诊断与分档测算…')}</div>`,
  mount: load,
};

on('click', '[data-summary-retry]', () => load());
on('click', '[data-heuristic-results]', () => { const panel=document.querySelector('#heuristicResults');if(panel){panel.open=true;panel.scrollIntoView({behavior:'auto',block:'start'})} });
on('click', '[data-heuristic-download]', async () => {
  const result = await loadHeuristics();
  const rows = [['出发园区','目的园区','货类','等待上限/分钟','验证箱量','基准运费/元','方案运费/元','平均等待/分钟','验证状态','训练起止','验证起止'],
    ...result.windows.strategyRows.map(r => [r.origin,r.dest,CARGO_NAMES[r.cargo],r.delta,r.boxes,r.baselineCost,r.cost,r.meanWait===null?'':r.meanWait.toFixed(4),r.boxes?'验证期有货':'验证期无货',result.windows.holdout.train.join(' 至 '),result.windows.holdout.test.join(' 至 ')])];
  const csv = '\uFEFF' + rows.map(row => row.map(v => '"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n');
  const a = document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));a.download='Freightwise_前21天定档_线路策略.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
});
