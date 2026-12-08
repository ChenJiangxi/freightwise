// Three pages built from the flow-analysis snapshot (api/structure):
//   货类结构 (#structure)  cost per box by cargo class and what drives the gap
//   上游信息 (#upstream)   whether upstream completions improve 15-minute arrival forecasts
//   车型与容量 (#capacity) capacity counterfactual and small-vehicle break-even quotes

import { loadStructure, loadV13 } from '../core/api.js';
import { bindChartTooltips, bindSpotlightCards } from '../core/charts.js';
import { baseline, CARGO_NAMES } from '../core/context.js';
import { on } from '../core/events.js';
import { beijingTime, esc, fmt, hourLabel, moneyNum, moneyUnit, pct, signedMoney, signedMoneySetting, wan } from '../core/format.js';
import { showModal } from '../core/modal.js';
import { currentId } from '../core/nav.js';
import { pageHeader } from '../core/shell.js';
import { button, failure, icon, kpi, loading, panelHead, route, select, smallGrid, tag, table, textButton } from '../core/ui.js';
import {
  renderCapacity720Bars,
  renderCapacityQuoteCurve,
  renderStructureProofStrip,
  renderUpstreamDumbbellChart,
} from '../core/viz-panels.js';

const BASE_DT = 60;
const CLASS_ORDER = ['repl', 'rbc', 'non'];
const state = { data: null, group: null, quote: 80, sample: 0, showAllUp: false, request: 0 };

const trial60 = () => state.data.capacityTrials.find(t => t.dt === BASE_DT);
/** The three low-load non-RBC lanes into park 5 used as the quote shortlist. */
export const corridorTo5 = data => data.smallVehicleQuotes.filter(r => r.dest === 5 && [24, 25, 15].includes(r.origin));

async function load() {
  const id = ++state.request;
  const page = currentId();
  try {
    const [data, v13] = await Promise.all([loadStructure(), page === 'upstream' ? loadV13() : Promise.resolve(null)]);
    state.data = data;
    state.v13 = v13;
    if (id !== state.request || currentId() !== page) return;
    const upstream = state.data.upstream;
    if (!state.group && upstream.available) {
      const first = [...upstream.groups].sort((a, b) => b.validationBoxes - a.validationBoxes)[0];
      state.group = first.origin + ',' + first.cargo;
    }
    const body = document.querySelector('#flowBody');
    body.innerHTML = { structure: structureContent, upstream: upstreamContent, capacity: capacityContent }[page]();
    bindChartTooltips(body);
    bindSpotlightCards(body);
    const meta = state.data.meta;
    document.querySelector('#pageMeta').innerHTML = `<span>${icon('clock', true)}月台记录 ${esc(meta.sourceStart)} — ${esc(meta.sourceEnd)}</span><button type="button" data-flow="method">复算生成 ${beijingTime(meta.generatedAt)}</button>`;
  } catch (error) {
    if (id === state.request && currentId() === page) document.querySelector('#flowBody').innerHTML = failure(error.message, 'data-flow="retry"');
  }
}

// ---------- 货类结构 ----------

function structureContent() {
  const d = state.data;
  const c = d.classes;
  const comparison = d.unitCostComparison;
  const shared = d.sharedRoutes;
  const maxCost = Math.max(...Object.values(c).map(v => v.cost));
  const classRows = CLASS_ORDER.map(k => {
    const r = c[k];
    return `<tr><td>${CARGO_NAMES[k]}</td><td>${wan(r.boxes)}</td><td>${wan(r.cost)}</td><td>${r.unitCost.toFixed(4)}</td><td>${r.meanPrice.toFixed(2)}</td><td>${pct(r.meanLoad, 1, 2)}</td><td>${pct(r.tailRate, 1, 2)}</td><td>${wan(r.unusedCost)}</td></tr>`;
  }).join('');
  const stacks = CLASS_ORDER.map(k => {
    const r = c[k];
    return `<div class="flow-stack-row"><b>${CARGO_NAMES[k]}</b><div class="flow-stack-space"><div class="flow-stack" style="width:${(r.cost / maxCost) * 100}%"><span style="width:${(1 - r.unusedCost / r.cost) * 100}%">${wan(r.cost - r.unusedCost)}</span><span style="width:${(r.unusedCost / r.cost) * 100}%">${wan(r.unusedCost)}</span></div></div></div>`;
  }).join('');
  const factors = [['price', '平均每趟运价比'], ['capacity', '平均容量倒数比'], ['utilization', '总容量利用率倒数比']]
    .map(([key, label]) => `<div><span>${label}</span><strong>× ${comparison.factors[key].toFixed(4)}</strong></div>`)
    .join('');
  const gap = ratio => ((ratio - 1) * 100).toFixed(2) + '%';
  const sharedRows = `<tr><td>全网各自货流</td><td>${c.repl.unitCost.toFixed(4)}</td><td>${c.non.unitCost.toFixed(4)}</td><td>${gap(comparison.ratio)}</td></tr><tr><td>共同 ${shared.routes} 条线路，各自箱量权重</td><td>${(shared.actual.repl.cost / shared.actual.repl.boxes).toFixed(4)}</td><td>${(shared.actual.non.cost / shared.actual.non.boxes).toFixed(4)}</td><td>${gap(shared.actualRatio)}</td></tr><tr><td>共同 ${shared.routes} 条线路，同一箱量权重</td><td>${shared.pooledWeightUnitCost.repl.toFixed(4)}</td><td>${shared.pooledWeightUnitCost.non.toFixed(4)}</td><td>${gap(shared.fixedWeightRatio)}</td></tr>`;
  return `<section class="panel bento-spot section" aria-label="货类成本结论">
    ${panelHead('货类成本结论', `ΔT = ${BASE_DT} 分钟全网直发基准`, tag('结构结论'))}
    <p class="explain" style="margin:0">非 RBC 拣货单箱成本（<b>${c.non.unitCost.toFixed(4)} 元/箱</b>）比补货高 <b>${gap(comparison.ratio)}</b>；即便在共同使用的 ${shared.routes} 条线路上按同样箱量权重对比，仍高 <b>${gap(shared.fixedWeightRatio)}</b>。主要原因是非 RBC 稀疏线路多、单车装不满（全网空余分摊 <b>${moneyNum(d.baseline.unusedCost)} ${moneyUnit()}</b>），是重点优化货类。</p>
  </section>
  <section class="kpis">
    ${kpi('非 RBC 单箱成本', c.non.unitCost.toFixed(4), '元', `补货 ${c.repl.unitCost.toFixed(4)} 元 / 箱`, 'cost')}
    ${kpi('统一线路权重后差距', ((shared.fixedWeightRatio - 1) * 100).toFixed(2), '%', `两类共同使用的 ${shared.routes} 条线路`, 'lanes', 'blue')}
    ${kpi('空余容量对应费用', moneyNum(d.baseline.unusedCost), moneyUnit(), '按各车空余比例分摊的诊断指标', 'box', 'orange')}
    ${kpi('尾车平均装载率', pct(d.baseline.tailMeanLoad, 1, 2).slice(0, -1), '%', fmt(d.baseline.tailTrips) + ' 趟未满载车', 'truck', 'sage')}
  </section>
  <section class="panel section">${panelHead('三类货物的成本结构', `完整输入，包含月底剩货结清 · 统一 ΔT = ${BASE_DT} 分钟`, textButton('分摊口径', 'data-flow="emptyCost"'))}
    ${table(['货类', '箱量 / 万箱', '运费 / 万元', '单箱 / 元', '单趟 / 元', '平均装载率', '尾车比例', '空余分摊 / 万元'], classRows)}
    <div class="flow-cost-bars"><div class="line-legend"><span><i class="block" style="--c:#518895"></i>已用容量分摊</span><span><i class="block" style="--c:#c48a43"></i>空余容量分摊</span></div>${stacks}</div>
    <p class="chartfoot">单位为万元。单趟费用按线路计，实际节省由车次重排或运价变化决定。</p></section>
  <section class="panel bento-spot section"><h2>非 RBC 单箱成本高，哪些因素混在一起（附 67 号园区 RBC 实时自证）</h2><p class="sub">全网单箱成本比补货高 ${gap(comparison.ratio)}。以下为会计恒等式三因子可视化拆解及 67 号园区汇集核验。</p>
    ${renderStructureProofStrip(baseline(BASE_DT)?.lanes, comparison)}
    <div class="flow-factors">${factors}<div class="flow-factor-total"><span>三项相乘 · 单箱成本比</span><strong>${comparison.ratio.toFixed(4)}</strong></div></div>
    <p class="explain">单箱成本 = 平均每趟运费 ÷（平均车辆容量 × 总容量利用率）。这些比值用于解释账目构成，因果影响需用受控反事实检验。</p>
    ${table(['比较范围与权重', '补货 / 元每箱', '非 RBC / 元每箱', '差距'], sharedRows)}
    <p class="hint">共同线路覆盖补货箱量的 ${pct(shared.coverage.repl, 1)}、非 RBC 的 ${pct(shared.coverage.non, 1)}。统一权重使用两类合计箱量；它控制这 ${shared.routes} 条线路的占比，仍保留各组到货密度和容量差异。</p></section>`;
}

// ---------- 车型与容量 ----------

function capacityContent() {
  const d = state.data;
  const t = trial60();
  const rows = corridorTo5(d)
    .map(r => `<tr><td>${route(r.origin, r.dest)}</td><td>${fmt(r.baselineTrips)}</td><td>${pct(r.meanLoad, 1, 2)}</td><td>${fmt(r.smallTrips)}</td><td>¥${fmt(r.directFare)}</td><td>¥${r.breakEvenFare.toFixed(2)}</td></tr>`)
    .join('');
  const corridor = corridorTo5(d);
  const minBreak = Math.min(...corridor.map(r => r.breakEvenRatio));
  return `<section class="panel bento-spot section" aria-label="车型与容量结论">
    ${panelHead('车型与容量结论', '非 RBC 货类条件试验（需结合真实报价与装卸条件）', tag('容量边界'))}
    <p class="explain" style="margin:0">把车容从 600 箱扩大 20% 到 720 箱，在 ${BASE_DT}′ 档仅降本 <b>${pct(t.largeSavingsRate, 1, 2)}</b>（省 ${moneyNum(t.largeSavings)} ${moneyUnit()}），因为稀疏尾车到点依然要发；而对 <b>24/25/15→5</b> 等长期低载线路改用 <b>300 箱小车</b>，只要小车单价低于原价的 <b>${pct(minBreak, 1, 0)}</b> 就能省钱。</p>
  </section>
  <div class="duo even"><section class="panel bento-spot">${panelHead('把车容扩大 20%，会怎样', '非 RBC · 600→720 箱 · 67 号起点保持 600 箱', tag('约束放宽试验', 'amber'))}
      ${smallGrid([['车次', `${fmt(t.baseline.trips)} → ${fmt(t.capacity720.trips)}`], ['货类成本减少', `${moneyNum(t.largeSavings)} ${moneyUnit()}`]])}
      ${renderCapacity720Bars(d.capacityTrials, BASE_DT)}
      <p class="explain">保持原始到货、每箱时效和单趟运价，${BASE_DT} 分钟档成本下降 ${pct(t.largeSavingsRate, 1, 3)}。大量尾车仍会在到点时发出。</p>
      <p class="hint">此试验改变容量参数。真实大车报价和物理装载条件需要业务补充。</p>${textButton('查看九档容量敏感性', 'data-flow="capacities"')}</section>
    <section class="panel bento-spot">${panelHead('小车报价多少才值得换（实时盈亏平衡敏感性曲线）', '非 RBC 的非 67 起点改用 300 箱车，按原到货重新排直发')}
      <p class="explain">全部适用线路一起更换，临界单趟运价为原价的 <b>${pct(t.smallBreakEvenFareRatio, 1, 2)}</b>。拖动下方滑块实时预览盈亏临界点。</p>
      <label class="quote-control">假设小车单趟价格为原价的 <input type="range" id="flowQuote" min="40" max="100" step="1" value="${state.quote}"><output id="quoteValue">${state.quote}%</output></label>
      <div id="quoteResult">${quoteResult()}</div></section></div>
  <section class="panel section">${panelHead('24、25、15 发往 5 号的低载货流', '非 RBC · 共同目的地 · 原车平均装载不足三分之一')}
    ${table(['线路', '原车次数', '原车装载率', '300 箱车次数', '当前单价', '300 箱车临界单价'], rows)}
    <p class="chartfoot">临界报价 = 原方案总运费 ÷ 小车方案车次。报价、车型供给及装载可行性属于待补充的业务条件。</p></section>`;
}

function quoteResult() {
  const t = trial60();
  const cost = t.capacity300.unchanged67Cost + ((t.capacity300.cost - t.capacity300.unchanged67Cost) * state.quote) / 100;
  return (
    smallGrid([['假设报价下的非 RBC 成本', `${moneyNum(cost)} ${moneyUnit()}`], ['相对原车的净节省', `${signedMoneySetting(t.baseline.cost - cost)} ${moneyUnit()}`]]) +
    renderCapacityQuoteCurve(t, state.quote) +
    '<p class="explain">运价按输入比例假设，67 号起点费用维持原值；车辆数由 300 箱容量重新回放得到。</p>'
  );
}

// ---------- 上游信息 ----------

function upstreamContent() {
  const d = state.data;
  const u = d.upstream;
  const a = u?.aggregate;
  const improved = u?.available ? u.groups.filter(g => g.upstreamWmape !== null && g.upstreamWmape < g.baselineWmape).length : 0;
  // Dynamically highlight the 3 lowest-load hours instead of hardcoding specific clock hours
  const lowCut = [...d.hourly].sort((a, b) => a.meanLoad - b.meanLoad)[2]?.meanLoad ?? 0;
  const bars = d.hourly
    .map(h => {
      const isTrough = h.meanLoad <= lowCut;
      const tip = esc(`<b>${hourLabel(h.hour)}—${hourLabel(h.hour + 1)}</b><br>平均装载率：<b>${pct(h.meanLoad, 1, 2)}</b>${isTrough ? '（全日低谷前三）' : ''}<br>尾车比例：${pct(h.tailRate, 1, 1)} · 发车 ${fmt(h.trips)} 趟（点击查看明细）`);
      return `<button type="button" data-flow-hour="${h.hour}" data-tip="${tip}"><span>${pct(h.meanLoad, 1, 0)}</span><i style="height:${h.meanLoad * 100}px;background:${isTrough ? 'var(--orange)' : 'var(--teal)'}"></i><small>${String(h.hour).padStart(2, '0')}</small></button>`;
    })
    .join('');

  const conclusionCard = u?.available
    ? `<section class="exec-lead" aria-label="预测效果结论">
        ${panelHead('预测效果结论', `全网 ${u.groups.length} 个起点园区×货类组 · ${fmt(a.calls)} 个 15 分钟留出窗口`, tag('预测验证'))}
        <p class="explain">在严格时间留出验证中，加入上游完工量后，15 分钟到货预测误差（WMAPE）从 <b>${pct(a.baselineWmape, 1, 2)}</b> 降至 <b>${pct(a.upstreamWmape, 1, 2)}</b>（相对下降 <b>${pct(a.relativeErrorReduction, 1, 2)}</b>），在 <b>${improved}/${u.groups.length} 组</b>误差下降，且去除共同日内周期后仍存在真实领先相关性。</p>
      </section>`
    : '';

  const comparison = state.v13?.ceilingStudy;
  const comparisonCard = comparison ? `<section class="panel section">${panelHead('预测信息对调度结果的影响', '8 月 15—21 日 · 固定策略与检查点，只替换到货预测输入', tag('同样本对照'))}
    <div class="forecast-comparison"><div><small>使用常规预测</small><strong>${pct(comparison.devW3V13Rate, 1, 2)}</strong><span>九档平均节约率</span></div><div><small>使用实际到货信息</small><strong>${pct(comparison.devW3OracleRate, 1, 2)}</strong><span>九档平均节约率</span></div><div><small>两者差值</small><strong>+${(comparison.devW3OracleGapRate * 100).toFixed(2)}</strong><span>个百分点</span></div></div>
    <p class="explain">两组均使用相同策略和检查点回放，并通过逐车校验。实际到货信息仅用于事后对照；此差值反映该样本下替换预测输入的影响。</p></section>` : '';
  return `${conclusionCard}${forecastSection()}${comparisonCard}
  <section class="panel section">${panelHead('按发车小时看装载与上下游节奏', '点击柱子查看该小时的装载、尾车及上下游箱量，辅助理解分时波动背景')}<div class="flow-hour-bars">${bars}</div><p class="chartfoot">基准发车包含月底尾货结清；低谷时段通常对应尾车高发窗口。</p></section>`;
}

function forecastSection() {
  const u = state.data.upstream;
  if (!u.available) return `<section class="panel section"><h2>上游信息验证</h2><p class="explain">当前输入不足以完成该验证窗口。</p></section>`;
  const a = u.aggregate;
  const improved = u.groups.filter(g => g.upstreamWmape !== null && g.upstreamWmape < g.baselineWmape).length;
  return `<section class="panel section">${panelHead('上游完工量能否改善短时预测', '预测对象为起点园区×货类的下一 15 分钟到货量', tag('时间留出验证'))}<div class="forecast-period"><span>训练 ${u.trainStart} — ${u.trainedThrough}</span><span>验证目标 ${u.testStart} — ${u.testEnd}</span></div>
    <div class="upstream-kpis"><div><small>月台历史预测 WMAPE</small><strong>${pct(a.baselineWmape, 1, 2)}</strong></div><div><small>加入上游后的 WMAPE</small><strong>${pct(a.upstreamWmape, 1, 2)}</strong></div><div><small>绝对误差总量相对下降</small><strong>${pct(a.relativeErrorReduction, 1, 2)}</strong></div></div>
    <p class="explain">${u.groups.length} 组、${fmt(a.calls)} 个预测窗口，其中 ${improved} 组误差下降。两组模型均使用训练期估计的日内均值和相同岭回归设置，加入上游时仅增加已知完工量特征。</p>
    ${textButton('查看所有预测组完整表格', 'data-flow="groups"')}
    <div style="margin-top:16px">
      ${panelHead('全网园区×货类 WMAPE 改善哑铃斜率图（点击行可切换下方明细曲线）', '灰点为月台历史预测误差，绿点为加入上游完工量后误差；线条越长代表改善幅度越大', tag(`${improved}/${u.groups.length} 组改善`), 3)}
      <div id="upstreamDumbbell">${renderUpstreamDumbbellChart(u.groups, state.group, state.showAllUp)}</div>
    </div>
    <div class="flow-predict-head">${panelHead('按园区与货类查证据', '默认展示验证期箱量最多的组，样例曲线取验证期最后一天。', select('flowGroup', u.groups.map(g => [g.origin + ',' + g.cargo, `园区 ${g.origin} · ${CARGO_NAMES[g.cargo]}`]), state.group, '上游预测组', 'location'), 3)}</div>
    <div id="upstreamDetail">${upstreamDetail()}</div>
    <p class="hint">月度上游完工比月台到货多 ${wan(state.data.upstreamTotal - state.data.stagingTotal)} 万箱。两表缺共同货物 ID，上游也缺目的园区字段；这里以起点×货类聚合验证。</p><p class="explain">预测精度的变化已测算。将上游模型接入同一排车规则、计算其运费价值，是后续可检验的实验。</p></section>`;
}

const chosenGroup = () => state.data.upstream.groups.find(g => g.origin + ',' + g.cargo === state.group);
const wmape = value => (value === null ? '—' : pct(value, 1, 2));

function upstreamDetail() {
  const g = chosenGroup();
  if (!g) return '';
  state.sample = Math.min(state.sample, g.sample.length - 1);
  const lags = g.lagProfile
    .map(l => `<tr class="${l.minutes === g.selectedLag ? 'flow-selected-lag' : ''}"><td>${l.minutes} 分钟</td><td>${l.trainingRaw === null ? '—' : l.trainingRaw.toFixed(3)}</td><td>${l.trainingResidual === null ? '—' : l.trainingResidual.toFixed(3)}</td></tr>`)
    .join('');
  return `${smallGrid([['本组月台模型 WMAPE', wmape(g.baselineWmape)], ['本组加入上游的 WMAPE', wmape(g.upstreamWmape)]])}
  <div class="line-legend"><span><i style="--c:#147864"></i>实际到货</span><span><i class="dashed" style="--c:#87979e"></i>月台历史预测</span><span><i style="--c:#cf7b28"></i>加入上游预测</span></div>${forecastPlot(g)}
  <div class="forecast-point-controls">${select('flowSample', g.sample.map((p, i) => [i, p.targetStart]), state.sample, '预测目标时段', 'clock')}<div id="forecastPoint">${forecastPoint()}</div></div>
  <div class="flow-lag"><h3>领先关系是否只是共同日内周期</h3><p class="sub">相关性在训练期选择间隔，再在验证期复核；日内均值由训练期估计。</p>
    ${table(['候选领先间隔', '训练原始相关', '去日内均值后的相关'], lags)}
    <p class="explain">训练期选中的正向间隔为 ${g.selectedLag ?? '—'} 分钟，验证期去日内均值后的相关系数为 ${g.validationResidual === null ? '—' : g.validationResidual.toFixed(3)}。该值描述汇总信号关联，逐批流转时长需要共同货物 ID 进一步识别。</p></div>`;
}

function forecastPlot(group) {
  const points = group.sample;
  const maximum = Math.max(1, ...points.flatMap(p => [p.actual, p.baseline, p.upstream]));
  const x = i => 45 + (i / Math.max(1, points.length - 1)) * 655;
  const y = v => 154 - (v / maximum) * 125;
  const line = key => points.map((p, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(p[key])).join(' ');
  const grid = [0, 0.5, 1].map(v => `<path d="M45 ${y(v * maximum)}H700" stroke="var(--chart-grid)" stroke-dasharray="3 4"/><text x="37" y="${y(v * maximum) + 4}" text-anchor="end">${fmt(Math.round(v * maximum))}</text>`).join('');
  const labels = [0, 0.25, 0.5, 0.75, 1].map(f => Math.round(f * (points.length - 1))).map(i => `<text x="${x(i)}" y="176" text-anchor="middle">${points[i].targetStart.slice(11)}</text>`).join('');
  const hitStep = Math.max(1, Math.floor(points.length / 24));
  const hitPts = points
    .map((p, i) => {
      if (i % hitStep !== 0 && i !== points.length - 1) return '';
      const tip = esc(`<b>${p.targetStart}—${p.targetEnd.slice(11)}</b><br>实际到货：<b>${fmt(p.actual)} 箱</b><br>月台历史预测：${p.baseline.toFixed(1)} 箱 · 加入上游：<b>${p.upstream.toFixed(1)} 箱</b>`);
      return `<g tabindex="0" role="group" data-tip="${tip}"><rect x="${(x(i) - 10).toFixed(1)}" y="24" width="20" height="130" fill="transparent"/><circle cx="${x(i).toFixed(1)}" cy="${y(p.actual).toFixed(1)}" r="3.2" fill="var(--teal)" stroke="var(--surface)" stroke-width="1.2"/></g>`;
    })
    .join('');
  return `<svg class="flow-forecast-chart" viewBox="0 0 725 183" role="img" aria-label="验证期最后一天的实际到货与两种预测，单位箱"><path d="M45 154H700" stroke="var(--line)"/>${grid}<path d="${line('actual')}" fill="none" stroke="var(--teal)" stroke-width="2.4"/><path d="${line('baseline')}" fill="none" stroke="var(--faint)" stroke-width="1.6" stroke-dasharray="5 3"/><path d="${line('upstream')}" fill="none" stroke="var(--orange)" stroke-width="2.2"/>${hitPts}${labels}</svg>`;
}

function forecastPoint() {
  const p = chosenGroup().sample[state.sample];
  return `<p><b>${p.targetStart}—${p.targetEnd.slice(11)}</b> · 实际 ${fmt(p.actual)} 箱 · 月台预测 ${p.baseline.toFixed(1)} 箱 · 加上游 ${p.upstream.toFixed(1)} 箱</p><small>预测时点 ${p.forecastTime}。当时已完成的上一桶月台量 ${fmt(p.observedArrival)} 箱，上游量 ${fmt(p.observedUpstream)} 箱。</small>`;
}

// ---------- Modals and events ----------

function action(name) {
  if (name === 'retry') return load();
  const d = state.data;
  if (!d) return;
  if (name === 'emptyCost') {
    return showModal(
      '空余容量对应费用',
      `<p class="explain">逐车计算“单趟运费 ×（1 − 实载箱数 ÷ 车辆容量）”再加总。它按空余比例拆分已经发生的基准运费。</p><p class="explain">尾车费用覆盖整趟运输，空余分摊只对应其中的容量比例。单趟价格按线路确定，实际降本需改变车次或运价。</p><p class="hint">边界口径也会影响计数。不足 50% 为 ${fmt(d.halfLoadBoundary.strict)} 趟；不超过 50% 为 ${fmt(d.halfLoadBoundary.inclusive)} 趟。平台采用“不足半载”，参考稿的相应数字采用“不超过半载”。</p>`,
    );
  }
  if (name === 'capacities') {
    const rows = d.capacityTrials.map(t => `<tr><td>${t.dt} 分钟</td><td>${wan(t.baseline.cost)}</td><td>${wan(t.capacity720.cost)}</td><td>${pct(t.largeSavingsRate, 1, 3)}</td></tr>`).join('');
    return showModal('非 RBC 扩容的九档敏感性', `<p class="explain">原价、原始到货和各档时效不变。非 67 起点容量改为 720；67 起点保持 600。属于容量参数反事实。</p>${table(['等待上限', '原成本 / 万元', '扩容后 / 万元', '下降比例'], rows)}`);
  }
  if (name === 'groups') {
    const rows = [...d.upstream.groups]
      .sort((a, b) => b.validationBoxes - a.validationBoxes)
      .map(g => `<tr><td>${g.origin} · ${CARGO_NAMES[g.cargo]}</td><td>${fmt(g.validationBoxes)}</td><td>${wmape(g.baselineWmape)}</td><td>${wmape(g.upstreamWmape)}</td><td>${g.baselineWmape ? ((1 - g.upstreamWmape / g.baselineWmape) * 100).toFixed(2) + '%' : '—'}</td></tr>`)
      .join('');
    return showModal('各园区货类的预测验证', `<p class="explain">目标为验证期下一 15 分钟到货量，按验证箱量降序。负的改善比例表示预测误差增加。</p>${table(['园区 / 货类', '验证箱量', '月台 WMAPE', '加上游 WMAPE', '误差改善'], rows)}`);
  }
  if (name === 'method') {
    return showModal(
      '分析口径与参考方法',
      `<p class="explain">参考附件《${esc(d.meta.referenceTitle)}》${esc(d.meta.referencePages)}。货类成本、空余分摊和扩容结果均由原始明细重新回放得到。</p><p class="explain">共同线路比较增加了统一箱量权重。上游验证使用前 21 天训练，后续完整时间桶检验下一 15 分钟到货；岭回归惩罚参数固定为 10，日内均值与标准化都只由训练期估计。</p><p class="explain">报告的随机场景、场景树求解和多站随机优化为拟开发方法。当前仿真对照提供可复跑的库存与历史规则。</p>`,
    );
  }
}

function hourDetail(hour) {
  const h = state.data.hourly[hour];
  showModal(
    `发车小时 ${hourLabel(h.hour)}—${hourLabel(h.hour + 1)}`,
    tag(`${BASE_DT} 分钟直发基准`) +
      smallGrid([['平均单车装载率', pct(h.meanLoad, 1, 2)], ['尾车比例', pct(h.tailRate, 1, 2)], ['按该小时发生的月台到货', wan(h.stagingBoxes) + ' 万箱'], ['按该小时发生的上游完工', wan(h.upstreamBoxes) + ' 万箱']]) +
      `<p class="explain">该发车小时共 ${fmt(h.trips)} 趟、运费 ${wan(h.cost)} 万元。上下游量分别按原始发生时间聚合，两表缺少逐批关联 ID。</p>`,
  );
}

on('click', '[data-flow]', element => action(element.dataset.flow));
on('click', '[data-flow-hour]', element => hourDetail(Number(element.dataset.flowHour)));
function syncUpstreamGroup(groupKey) {
  state.group = groupKey;
  state.sample = 0;
  const sel = document.querySelector('#flowGroup');
  if (sel) sel.value = groupKey;
  const db = document.querySelector('#upstreamDumbbell');
  if (db && state.data?.upstream) {
    db.innerHTML = renderUpstreamDumbbellChart(state.data.upstream.groups, state.group, state.showAllUp);
    bindChartTooltips(db);
  }
  const detail = document.querySelector('#upstreamDetail');
  if (detail) {
    detail.innerHTML = upstreamDetail();
    bindChartTooltips(detail);
  }
}

on('change', '#flowGroup', element => syncUpstreamGroup(element.value));
on('click', '[data-vz-upgroup]', element => syncUpstreamGroup(element.dataset.vzUpgroup));
on('click', '[data-vz-uptoggle]', () => {
  state.showAllUp = !state.showAllUp;
  const db = document.querySelector('#upstreamDumbbell');
  if (db && state.data?.upstream) {
    db.innerHTML = renderUpstreamDumbbellChart(state.data.upstream.groups, state.group, state.showAllUp);
    bindChartTooltips(db);
  }
});
on('change', '#flowSample', element => {
  state.sample = Number(element.value);
  document.querySelector('#forecastPoint').innerHTML = forecastPoint();
});
on('input', '#flowQuote', element => {
  state.quote = Number(element.value);
  document.querySelector('#quoteValue').textContent = state.quote + '%';
  const qr = document.querySelector('#quoteResult');
  if (qr) {
    qr.innerHTML = quoteResult();
    bindChartTooltips(qr);
  }
});

const flowPage = (id, desc, badge, back = '') => ({
  id,
  render: () =>
    pageHeader(desc, (back ? `<a class="btn" href="#${back}">← 返回上级</a>` : '') + tag(badge) + (id === 'upstream' ? '' : button(`${icon('info', true)}计算口径`, 'data-flow="method"'))) +
    `<div id="flowBody">${loading('正在读取分析结果…')}</div>`,
  mount: load,
});

export const structurePage = flowPage('structure', '比较货类单箱成本、容量利用和线路组合的影响。', '60 分钟直发基准', 'overview');
export const upstreamPage = flowPage('upstream', '查看到货变化、完工量的领先关系及短时预测验证。', '15 分钟到货预测');
export const capacityPage = flowPage('capacity', '用容量反事实和盈亏平衡报价，寻找适合调整车型的线路。', '条件试验', 'judge');
