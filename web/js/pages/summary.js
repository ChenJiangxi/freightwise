// 一页结论 (#summary, home page): the answer for the business in one page — what to do,
// how much it saves and how that was checked, how long to wait, forecasting, limits,
// pilot, and findings. Every figure is computed from the published snapshots.

import { getJSON, loadBounds, loadSimulations, loadStructure, loadWindows } from '../core/api.js';
import { app, baseline, CARGO_NAMES } from '../core/context.js';
import { on } from '../core/events.js';
import { fmt, pct, signedMoney, wan } from '../core/format.js';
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
    const [sim, flow, bounds, windows, diagnosis] = await Promise.all([
      loadSimulations(),
      loadStructure(),
      loadBounds(),
      loadWindows(),
      getJSON(`api/diagnosis?dt=${BASE}&cargo=all&from=${s.departuresStart}&to=${s.departuresEnd}`, '诊断数据读取失败'),
    ]);
    if (request !== state.request || currentId() !== 'summary') return;
    document.querySelector('#summaryBody').innerHTML = content({ sim, flow, bounds, windows, diagnosis });
  } catch (error) {
    if (request === state.request && currentId() === 'summary') {
      document.querySelector('#summaryBody').innerHTML = failure(error.message, 'data-summary-retry');
    }
  }
}

const link = (hash, label) => `<a class="textbtn" href="#${hash}">${label} ${icon('next', true)}</a>`;
const rate = (value, digits = 2) => (value < 0 ? '−' : '') + (Math.abs(value) * 100).toFixed(digits) + '%';

function content({ sim, flow, bounds, windows, diagnosis }) {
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
    [`按线路分三档时限（${levels.join(' / ')} 分钟）`, signedMoney(-(direct.cost - tiered.cost)), rate((direct.cost - tiered.cost) / direct.cost), tiered.meanWait.toFixed(2), `前 21 天定档、其余天检验 ${rate(policy.holdout.savingsRate)}；逐周 ${rate(Math.min(...weekly), 1)}–${rate(Math.max(...weekly), 1)}`, tag('调整时效 · 单独报告', 'amber'), 'windows'],
    ['全网统一放宽到 80 分钟', signedMoney(-relax), rate(relax / direct.cost), direct80.meanWait.toFixed(2), '官方直发规则，九档成本与参考表一致', tag('选择 ΔT', 'amber'), 'overview'],
    [`滚动校准拼车（${BASE} 分钟档）`, signedMoney(-online.savings), rate(online.savingsRate, 3), online.meanWait.toFixed(2), `官方逐车校验 + 截断重跑；九档平均 ${rate(meanOnline, 3)}`, tag('计入同档节省'), 'simulations'],
    ['事后合法配对（参照）', signedMoney(-hindsight.savings), rate(hindsight.savingsRate, 3), hindsight.meanWait.toFixed(2), '已知全月到货，只作分析参照', tag('不可上线', 'gray'), 'simulations'],
    ['有货就拼', signedMoney(-naive.savings), rate(naive.savingsRate), naive.meanWait.toFixed(2), '官方逐车校验', tag('不建议', 'gray'), 'replay'],
  ]
    .map(([name, money, share, wait, check, scope, hash]) => `<tr><td><a href="#${hash}">${name}</a></td><td>${money}</td><td>${share}</td><td>${wait}</td><td>${check}</td><td>${scope}</td></tr>`)
    .join('');

  const tierRows = levels
    .map(dt => {
      const list = changes.filter(g => g.dt === dt);
      return `<tr><td>${dt} 分钟</td><td>${fmt(list.length)}</td><td>${pct(shareAt(dt), boxes, 1)}</td><td>${signedMoney(list.reduce((n, g) => n + g.costChange, 0))}</td></tr>`;
    })
    .join('');

  return `<section class="panel summary-hero">
    <p class="summary-kicker">核心建议</p>
    <h2>先按线路重新分配等待时长，再在时限较长的线路上用滚动校准拼车；不要“有货就拼”。</h2>
    <div class="summary-stats">
      <div><small>按线路分三档，全网平均等待不变</small><strong>${wan(direct.cost - tiered.cost)}<em>万元 / 月</em></strong><p>少花 ${rate((direct.cost - tiered.cost) / direct.cost)}，换一段数据检验仍省 ${rate(policy.holdout.savingsRate)}</p></div>
      <div><small>全网统一从 ${BASE} 放宽到 80 分钟</small><strong>${wan(relax)}<em>万元 / 月</em></strong><p>少花 ${rate(relax / direct.cost)}，每箱平均多等 ${extraWait.toFixed(2)} 分钟</p></div>
      <div><small>${BASE} 分钟档滚动校准拼车</small><strong>${wan(online.savings)}<em>万元 / 月</em></strong><p>只省 ${rate(online.savingsRate, 3)}；有货就拼反而多花 ${rate(-naive.savingsRate, 1)}</p></div>
    </div>
    <p class="explain">基准：8 月全部直发、等待上限 ${BASE} 分钟，月运费 ${wan(direct.cost)} 万元，尾车占全部车次的 ${pct(totals[2], totals[0])}。浪费大部分来自时限本身，靠拼车能挽回的很少；钱主要该从“哪条线路等多久”上省。</p>
  </section>

  <section class="panel section">${panelHead('能省多少，怎么验证的', `均相对 8 月全部直发、${BASE} 分钟档（${wan(direct.cost)} 万元）`)}
    ${table(['方案', '月运费变化 / 万元', '节约率', '平均每箱等待 / 分钟', '验证方式', '口径'], options)}
    <p class="explain">赛题“节省幅度”按同档比较，只有拼车一行计入；调整时限的两行在“边界与落地”里单独评价。</p></section>

  <div class="duo section">
    <section class="panel">${panelHead('等多久', '建议按线路分三档，而不是全网一个数')}
      ${table(['时限', '线路×货类', '箱量占比', '运费变化 / 万元'], tierRows, 'compact')}
      <p class="explain">三档方案相当于给等待定价约 ${(tiered.price * 60).toFixed(2)} 元 / 箱·小时：多等能省下更多运费的线路延长，反之缩短。如果只能定一个全网数值，建议 80 分钟：再往上，每多等 1 分钟平均等待能省的钱从 ${wan(marginal[2][2])} 万降到 ${wan(marginal[3][2])} 万、${wan(marginal[4][2])} 万；拼车也从 80 分钟档开始才有明显收益（滚动策略在 ${bestOnline.dt} 分钟档最高，为 ${rate(bestOnline.savingsRate)}）。最终数值要等业务给出补货、拣货各自能接受的延迟。</p>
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
        <li>按线路定时限只算了全部直发，没有叠加拼车；延长线路上的货最多等到 ${Math.max(...levels)} 分钟，需要下游确认能接受。</li>
        <li>所有结果只用了 8 月一个月。分档在逐周检验中稳定，但新月份、货量明显变化时需要重新定档。</li>
        <li>拼车只考察一站集货和已到货预留；多站路线、车型和混装放宽未计入上述数字。</li>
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
      ${unitChange === null ? '' : `<li><b>同样的线路结构，每千箱运费四周内${unitChange >= 0 ? '上涨' : '下降'} ${rate(Math.abs(unitChange), 1)}。</b>从 ${series[0].fixedCostPer1000.toFixed(0)} 元到 ${series.at(-1).fixedCostPer1000.toFixed(0)} 元，说明月内到货在变稀疏；用早期数据定的规则需要定期重算。${link('insights', '时段与线路')}</li>`}
      <li><b>上游完工量能把短时到货预测误差降低 ${rate(1 - upstream.aggregate.upstreamWmape / upstream.aggregate.baselineWmape, 0)}。</b>${rate(upstream.aggregate.baselineWmape)} → ${rate(upstream.aggregate.upstreamWmape)}，但还缺目的园区字段，接入排车前要先按历史流向拆到线路。${link('upstream', '上游信息')}</li>
    </ol></section>`;
}

export default {
  id: 'summary',
  render: () =>
    pageHeader('给业务的结论：怎么省、能省多少、等多久、靠什么预测、边界在哪、先在哪试点。') +
    `<div id="summaryBody">${loading('正在汇总仿真、诊断与分档测算…')}</div>`,
  mount: load,
};

on('click', '[data-summary-retry]', () => load());
