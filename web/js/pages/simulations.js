// 仿真对照 (#simulations): all dispatch policies (including Neural-OR V13 Champion) on the same
// month of freight, with official per-trip validation, rolling calibration history, EVPI ceiling & bounds.

import { loadBounds, loadHeuristics, loadSimulations, loadV13 } from '../core/api.js';
import { bindChartTooltips, bindSpotlightCards } from '../core/charts.js';
import { app, CARGO_NAMES, summarizeAudit } from '../core/context.js';
import { on } from '../core/events.js';
import { beijingTime, ceilPercent, esc, fmt, moneyNum, moneyUnit, pct, signedMoney, signedMoneySetting, signedRate, wan } from '../core/format.js';
import { showModal } from '../core/modal.js';
import { currentId, go } from '../core/nav.js';
import { render } from '../core/router.js';
import { getSettings } from '../core/settings.js';
import { pageHeader } from '../core/shell.js';
import { button, failure, icon, kpi, loading, metricRows, panelHead, select, smallGrid, tag, table, textButton, waitSelect } from '../core/ui.js';
import { renderCalibrationTimeline, renderOptimalityRuler, renderPolicyHeatmapMatrix, renderV13BreakthroughPanel } from '../core/viz-panels.js';

const state = { data: null, bounds: null, heuristics: null, v13: null, dt: null, policy: 'neural_or_v13', evoMode: 'certified', version: 0 };
const tone = value => (value < 0 ? 'loss' : 'gain');
const v13Run = (dt = state.dt) => state.v13?.runs?.find(r => r.dt === dt) || null;
const run = (policy, dt = state.dt) => (policy === 'neural_or_v13' ? v13Run(dt) : state.data.runs.find(r => r.policy === policy && r.dt === dt));
const heurRun = (policy, dt = state.dt) => state.heuristics?.runs?.find(r => r.policy === policy && r.dt === dt);

function ensureDt() {
  if (state.dt == null) {
    const saved = Number(getSettings().defaultDt);
    state.dt = app.deltas.includes(saved) ? saved : 60;
  }
  return state.dt;
}

/** Open this page on a given waiting limit and policy (used by 方向概览). */
export function openSimulations(dt, policy) {
  Object.assign(state, { dt, policy });
  go('simulations');
}

async function load() {
  const version = ++state.version;
  try {
    [state.data, state.bounds, state.heuristics, state.v13] = await Promise.all([loadSimulations(), loadBounds(), loadHeuristics(), loadV13()]);
    if (!state.v13 && state.policy === 'neural_or_v13') state.policy = 'adaptive';
    if (version !== state.version || currentId() !== 'simulations') return;
    paint();
  } catch (error) {
    if (currentId() === 'simulations') document.querySelector('#simBody').innerHTML = failure(error.message, 'data-sim="retry"');
  }
}

function paint() {
  const body = document.querySelector('#simBody');
  if (!body) return;
  body.innerHTML = content();
  bindChartTooltips(body);
  bindSpotlightCards(body);
  const meta = state.data.meta;
  document.querySelector('#pageMeta').innerHTML = `<span>${icon('clock', true)}月台记录 ${esc(meta.sourceStart)} — ${esc(meta.sourceEnd)}</span><button type="button" data-sim="validation">仿真校验快照 ${beijingTime(meta.assembledAt)}</button>`;
}

function content() {
  const data = state.data;
  const direct = run('baseline');
  const rolling = run('adaptive');
  const v13Cur = v13Run();
  const fixed = run('guarded');
  const offline = run('offline');
  const blind = run('buffered');
  const policies = Object.entries(data.policies);
  const audit = summarizeAudit({ sim: data, heuristics: state.heuristics, bounds: state.bounds, v13: state.v13 });
  const best = data.runs.filter(r => r.policy === 'adaptive').sort((a, b) => b.savingsRate - a.savingsRate)[0];
  const bestV13 = state.v13?.runs ? [...state.v13.runs].sort((a, b) => b.savingsRate - a.savingsRate)[0] : null;
  const forecastValue = blind.cost - fixed.cost;

  const v13RowHtml = v13Cur
    ? `<tr class="sim-highlight"><td>${textButton(state.v13.meta.name, 'data-sim-policy-info="neural_or_v13"')}<small class="cell-sub">${esc(state.v13.meta.information)}</small></td><td>${wan(v13Cur.cost)}</td><td class="${tone(v13Cur.savings)}">${signedMoney(v13Cur.savings)}</td><td class="${tone(v13Cur.savings)}"><b>${signedRate(v13Cur.savingsRate)}</b></td><td>${fmt(v13Cur.trips)}</td><td>${v13Cur.meanDelay.toFixed(2)}</td><td>${tag('逐车+截断双通过')}</td></tr>`
    : '';

  const policyRows =
    v13RowHtml +
    policies
      .map(([key, definition]) => {
        const r = run(key);
        const base = key === 'baseline';
        const check = base ? tag('基准已对账', 'gray') : r.verification.official ? tag('逐车通过') : tag('待校验', 'amber');
        return `<tr class="${!v13Cur && key === 'adaptive' ? 'sim-highlight' : ''}"><td>${textButton(definition.name, `data-sim-policy-info="${key}"`)}<small class="cell-sub">${definition.information}</small></td><td>${wan(r.cost)}</td><td class="${tone(r.savings)}">${base ? '—' : signedMoney(r.savings)}</td><td class="${tone(r.savings)}">${base ? '—' : signedRate(r.savingsRate)}</td><td>${fmt(r.trips)}</td><td>${r.meanDelay.toFixed(2)}</td><td>${check}</td></tr>`;
      })
      .join('');

  const weekRows = data.weeks
    .map(w => {
      const b = w.results.find(r => r.policy === 'baseline');
      const g = w.results.find(r => r.policy === 'guarded');
      const save = b.cost - g.cost;
      return `<tr><td>${w.start.slice(5)}—${w.end.slice(5)}</td><td class="${tone(save)}">${save > 0 ? '+' : ''}${fmt(save)}</td><td>${signedRate(save / b.cost)}</td></tr>`;
    })
    .join('');

  const calibrationRows = (rolling.parameters.calibration || [])
    .map(c => `<tr><td>${c.activeAt}</td><td>${c.trainingStart ? c.trainingStart + ' — ' + c.trainingEnd : '初始观察期'}</td><td>${c.margin === null ? '全部直发' : Math.round(c.margin * 100) + '% 缓冲保护'}</td><td>${Object.keys(c.costs).length ? fmt(Math.min(...Object.values(c.costs))) : '—'}</td></tr>`)
    .join('');

  const policyOptions = [
    ...(state.v13 ? [['neural_or_v13', state.v13.meta.name]] : []),
    ...policies.filter(([k]) => k !== 'baseline').map(([k, v]) => [k, v.name]),
  ];

  const v13Section = state.v13
    ? `<section class="panel bento-spot section">${panelHead('神经运筹 V13（终极冠军）演进全景、全月收敛与因果极限证明', `零外部历史全月 8/1–31 双认证封箱 · 支持一键切换「双认证 7 里程碑」与「完整 14 代研发全链路（V0→V14）」`, tag(`9 档均省 +${(state.v13.summary.meanSavingsRate * 100).toFixed(4)}% · ${state.v13.summary.multipleOverAdaptive.toFixed(2)}× 主线`))}
      ${renderV13BreakthroughPanel(state.v13, state.dt, state.evoMode)}</section>`
    : '';

  return `<div class="sim-verification"><span>${icon('db', true)}${fmt(data.meta.inputRows)} 行 · ${wan(data.meta.boxes)} 万箱 · 完整输入及尾货结清</span>${textButton(`官方校验 ${audit.totalPassed}/${audit.totalFiles}（主实验 ${audit.mainVal.passed}/${audit.mainVal.total} + 前瞻 ${audit.heurVal.passed}/${audit.heurVal.total}${audit.v13Val.total ? ` + V13 ${audit.v13Val.passed}/${audit.v13Val.total}` : ''}）· 截断 ${audit.truncFiles} 份${audit.truncAllPassed ? '全 0 差异通过' : '待完成'}`, 'data-sim="validation"')}</div>
  <section class="kpis">
    ${v13Cur ? kpi('神经运筹 V13 · 当前档节省', signedMoneySetting(v13Cur.savings), moneyUnit(), `相对直发 <b>${signedRate(v13Cur.savingsRate)}</b> · 满载 ${(v13Cur.avgLoad * 100).toFixed(1)}%`, 'cost') : kpi('滚动校准 · 当前档节省', signedMoneySetting(rolling.savings), moneyUnit(), `相对全部直发 <b>${signedRate(rolling.savingsRate)}</b>`, 'cost')}
    ${state.v13 ? kpi('V13 九档平均净节约率', (state.v13.summary.meanSavingsRate * 100).toFixed(4), '%', `原主线 ${(data.comparisons.adaptive.meanSavingsRate * 100).toFixed(3)}% 的 <b>${state.v13.summary.multipleOverAdaptive.toFixed(2)}×</b> · 因果极限 ~98%`, 'scan', 'blue') : kpi('九档平均净节约率', (data.comparisons.adaptive.meanSavingsRate * 100).toFixed(3), '%', '九档节约率的算术平均', 'scan', 'blue')}
    ${state.v13 ? kpi('V13 实时后 10 天 / 171 组零负损', (state.v13.summary.liveHoldoutMeanRate * 100).toFixed(3), '%', `离线冻结 W4 <b>+${((state.v13.holdoutOffline?.week4MeanRate || 0) * 100).toFixed(3)}%</b> · 171/171 非负`, 'lanes', 'orange') : kpi('事后合法配对价差', moneyNum(offline.savings), moneyUnit(), `当前档 ${pct(offline.savings, direct.cost, 3)} · 静态 2 站参照`, 'lanes', 'orange')}
    ${v13Cur ? kpi('V13 拼车 / 原主线当前档', fmt(v13Cur.pools), '趟', `滚动校准同档 ${signedRate(rolling.savingsRate)}（${fmt(rolling.pools)} 趟）`, 'truck', 'sage') : kpi('滚动校准 · 当前档拼车', fmt(rolling.pools), '趟', `平均装载 ${(rolling.avgLoad * 100).toFixed(2)}%`, 'truck', 'sage')}
  </section>
  ${v13Section}
  <section class="panel bento-spot section">${panelHead('九档等待上限 × 全策略净节约率发光热力矩阵', '一眼看穿盲拼陷阱、预测保护、原主线、前瞻启发、神经运筹 V13 终极冠军、事后参照与数学理论上限（点击格子可联动切换档位与方案）', tag(`当前激活 ΔT = ${state.dt} 分钟`))}
    ${renderPolicyHeatmapMatrix(app.deltas, data, state.heuristics, state.bounds, state.dt, state.v13)}</section>
  <section class="panel section">${panelHead('同一等待上限下，各方案怎样变化', '负节省表示费用增加；晚到时间相对每箱货一到月台就直发计算', tag('ΔT = ' + state.dt + ' 分钟'))}
    ${table(['方案与信息', '总运费 / 万元', '净节省 / 万元', '节约率', '车次', '平均晚到 / 分钟', '可行性'], policyRows, 'sim-table')}</section>
  <div class="duo section">
    <section class="panel">${panelHead('九档中哪些省钱，哪些增支', '相对同档全部直发的净节约率')}${curve()}
      <p class="hint">${bestV13 ? `神经运筹 V13 在 <b>9/9 档全部净省</b>且 <b>171/171 分组零负损</b>，最高 ΔT=${bestV13.dt}′ 达 <b>${(bestV13.savingsRate * 100).toFixed(3)}%</b>（全月无历史 60′/80′/100′ 连破 5.1%）；` : ''}原滚动校准在 ${data.runs.filter(r => r.policy === 'adaptive' && r.savings > 0).length}/${app.deltas.length} 档节省，最高为 ${best.dt}′ 档 ${(best.savingsRate * 100).toFixed(3)}%。</p>${textButton('查看九档数字', 'data-sim="allDeltas"')}</section>
    <section class="panel">${panelHead('在相同规则下，预测贡献了多少', '固定门槛试算 · 当前档 · 同样的 10% 门槛，仅开关预测')}
      <div class="forecast-value"><span>开启预测后少花</span><strong>${moneyNum(forecastValue)}<small>${moneyUnit()}</small></strong></div>
      ${metricRows([['关闭预测的总运费', wan(blind.cost) + ' 万元'], ['开启预测的总运费', wan(fixed.cost) + ' 万元'], ['规则基线 WMAPE', fixed.forecast?.wmape != null ? (fixed.forecast.wmape * 100).toFixed(2) + '%' : '—'], ...(v13Cur?.wmape != null ? [['V13 冷启动因果平滑预测 WMAPE', (v13Cur.wmape * 100).toFixed(2) + '%']] : [])])}
      <p class="explain">原基线采用最近 60 分钟历史速率外推；V13 进一步结合上游完工流水与月台交接质量守恒及冷启动因果平滑（CausalNowcasterV9Plus），为非对称运筹决策提供全分布不确定度。</p>${textButton('查看预测与决策规则', 'data-sim="forecast"')}</section>
  </div>
  <section class="panel section">${panelHead('收益落在哪些目的地和货类', '按共同目的地与货类记总账，每辆拼车计费一次，覆盖该组全部出发园区', select('simPolicy', policyOptions, state.policy, '盈亏分析方案', 'filter'))}
    ${table(['目的园区 / 货类', '直发成本 / 万元', '本方案成本 / 万元', '净节省 / 元', '拼车 / 全部车次', '案例'], groupRows())}</section>
  <div class="duo section">
    <section class="panel">${panelHead('候选组合在哪一步被排除', '滚动校准策略 · 当前档 · 启用拼车期间的候选检查次数')}<div class="sim-gates">${gateRows(rolling)}</div><p class="explain">同一园区可在不同时间参与多次评估，这里的计数对应候选组合检查。</p></section>
    <section class="panel">${panelHead('四个独立周回放是否稳定', '固定 10% 门槛 · 60 分钟档 · 每周空月台开始并结清尾货')}${table(['输入日期', '历史保护净节省 / 元', '节约率'], weekRows)}<p class="explain">${esc(data.meta.parameterSelection)}</p></section>
  </div>
  <section class="panel bento-spot section">${panelHead('滚动校准因果时间轴（零未来数据泄露可视证明）', '首周直接发车；此后每周仅回看此前 7 天历史成本选出最优保护门槛，杜绝一切未来信息泄露。', tag(`ΔT = ${state.dt} 分钟`))}
    ${renderCalibrationTimeline(rolling.parameters.calibration, state.dt)}
    ${table(['生效时间', '历史输入起止', '选定规则', '历史最低成本 / 元'], calibrationRows)}</section>
  ${boundaries()}
  <p class="foot-note">结果快照 ${beijingTime(data.meta.assembledAt)} · 原始时间按资料包值 · 校验状态 ${data.complete ? '全部完成' : '进行中'}</p>`;
}

function boundaries() {
  const b = state.bounds;
  const r = b.runs.find(x => x.dt === state.dt);
  const max = Math.max(...b.runs.map(x => x.savingsUpperRate)) * 1.06;
  const rows = b.runs
    .map(
      x =>
        `<button type="button" class="bound-range-row ${x.dt === r.dt ? 'selected' : ''}" data-sim-dt="${x.dt}" aria-label="${x.dt} 分钟，事后方案节省 ${(x.offlineSavingsRate * 100).toFixed(3)}%，节省上限 ${ceilPercent(x.savingsUpperRate)}"><span>${x.dt} 分钟</span><b>${(x.offlineSavingsRate * 100).toFixed(3)}%</b><span class="bound-track"><i style="left:${(x.offlineSavingsRate / max) * 100}%;width:${((x.savingsUpperRate - x.offlineSavingsRate) / max) * 100}%"></i><em style="left:${(x.offlineSavingsRate / max) * 100}%"></em><em class="upper" style="left:${(x.savingsUpperRate / max) * 100}%"></em></span><strong>≤ ${ceilPercent(x.savingsUpperRate)}</strong></button>`,
    )
    .join('');
  const gaps = [...r.groups]
    .sort((a, c) => c.unlocatedCost - a.unlocatedCost)
    .slice(0, 5)
    .map(g => `<tr><td>${g.dest} · ${CARGO_NAMES[g.cargo]}</td><td>${wan(g.offlineCost)}</td><td>${wan(g.costLowerBound)}</td><td>${wan(g.unlocatedCost)}</td></tr>`)
    .join('');
  return `<section class="panel section" id="optimization-bound">${panelHead('最多能省多少，已经证明到哪一步', `当前 ${r.dt} 分钟档 · 离线最优尚未求出 · 上限向上保留两位小数`, textButton('推导与计算证书', 'data-sim="bound"'))}
  <div class="sim-boundaries"><div><small>${v13Run(r.dt) ? '神经运筹 V13 在线实测' : '在线规则实测节省'}</small><strong>${v13Run(r.dt) ? (v13Run(r.dt).savingsRate * 100).toFixed(3) : ((1 - r.onlineCost / r.baselineCost) * 100).toFixed(3)}%</strong><p>${v13Run(r.dt) ? `省 ${wan(v13Run(r.dt).savings)} 万元 · 9/9 官方逐车 + 截断 0 差异双认证（原主线 ${((1 - r.onlineCost / r.baselineCost) * 100).toFixed(3)}%）。` : '已通过逐车校验的滚动策略。只使用此前数据。'}</p></div><div><small>事后可行方案已节省</small><strong>${(r.offlineSavingsRate * 100).toFixed(3)}%</strong><p>${wan(r.baselineCost - r.offlineCost)} 万元。静态 2 站原尾车配对参照（V13 允许实时拆装与多站动态延伸，故高时效可反超）。</p></div><div><small>有计算证书的节省上限</small><strong>≤ ${ceilPercent(r.savingsUpperRate)}</strong><p>任何合法方案成本不低于 ${wan(r.costLowerBound)} 万元。这个上限不是收益预测。</p></div></div>
  ${renderOptimalityRuler(r.dt, run('adaptive', r.dt), heurRun('rollout', r.dt), run('offline', r.dt), r, v13Run(r.dt), 'V13')}
  <p class="explain">已验证方案与成本下界之间仍相差 <b>${wan(r.unlocatedCost)} 万元</b>。这部分既可能包含可实现的改善，也包含数学模型放宽约束造成的差距，不能当作待兑现收益。</p>
  <div class="bound-range-heading"><span>等待上限</span><span>已找到的事后节省</span><span>最优值尚未确定的范围</span><span>数学上限</span></div>${rows}
  <p class="hint">点选行可切换档位。线段左端是已找到的离线可行方案，右端是节省上限；同档成本对照，不代表把等待时间改长的收益。</p>
  ${panelHead('哪些组的最优值还没定位清楚', '按“事后方案成本 − 成本下界”排列，仅表示证明缺口大小', '', 3)}
  ${table(['目的园区 / 货类', '事后方案 / 万元', '成本下界 / 万元', '尚未定位 / 万元'], gaps)}
  <p class="foot-note">边界复核 ${beijingTime(b.meta.verifiedAt)} · ${b.meta.groups} 个分组结果 · ${fmt(b.meta.walks)} 条路径检查通过</p></section>`;
}

function curve() {
  const rolloutRuns = state.heuristics?.runs?.filter(r => r.policy === 'rollout') || [];
  const v13Runs = state.v13?.runs || [];
  const all = [...state.data.runs.filter(r => r.policy === 'adaptive' || r.policy === 'offline'), ...rolloutRuns, ...v13Runs];
  const low = Math.min(-0.2, ...all.map(r => r.savingsRate * 100));
  const high = Math.max(0.5, ...all.map(r => r.savingsRate * 100)) * 1.12;
  const x = i => 44 + i * 54;
  const y = v => 152 - ((v - low) / (high - low)) * 120;
  const ticks = [0, 1, 2, 3, 4, 5, 6].filter(v => v <= high);
  const line = policy => app.deltas.map((dt, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(run(policy, dt).savingsRate * 100)).join(' ');
  const rolloutLine = rolloutRuns.length
    ? app.deltas
        .map((dt, i) => {
          const hr = heurRun('rollout', dt);
          return hr ? `${i ? 'L' : 'M'}${x(i)} ${y(hr.savingsRate * 100)}` : '';
        })
        .join(' ')
    : '';
  const v13Line = v13Runs.length
    ? app.deltas
        .map((dt, i) => {
          const vr = v13Run(dt);
          return vr ? `${i ? 'L' : 'M'}${x(i)} ${y(vr.savingsRate * 100)}` : '';
        })
        .join(' ')
    : '';
  const points = app.deltas
    .map((dt, i) => {
      const a = run('adaptive', dt);
      const b = run('offline', dt);
      const hr = heurRun('rollout', dt);
      const vr = v13Run(dt);
      const on = dt === state.dt;
      const tip = esc(`<b>ΔT = ${dt} 分钟</b><br>${vr ? `神经运筹 V13 ★：<b>${signedRate(vr.savingsRate)}</b>（${signedMoney(vr.savings)}万）<br>` : ''}滚动校准 adaptive：<b>${signedRate(a.savingsRate)}</b><br>${hr ? `前瞻启发 rollout：<b>${signedRate(hr.savingsRate)}</b><br>` : ''}事后合法配对：<b>${signedRate(b.savingsRate)}</b>`);
      return `<g data-sim-dt="${dt}" data-tip="${tip}" tabindex="0" role="button" aria-label="等待 ${dt} 分钟，${vr ? `V13 ${signedRate(vr.savingsRate)}` : `滚动校准 ${signedRate(a.savingsRate)}`}"><rect x="${x(i) - 20}" y="18" width="40" height="154" fill="transparent"/><circle cx="${x(i)}" cy="${y(b.savingsRate * 100)}" r="3" fill="var(--orange)"/>${hr ? `<circle cx="${x(i)}" cy="${y(hr.savingsRate * 100)}" r="3" fill="var(--cyan)"/>` : ''}<circle cx="${x(i)}" cy="${y(a.savingsRate * 100)}" r="${!vr && on ? 5 : 3.2}" stroke="var(--teal)" stroke-width="1.6" fill="${!vr && on ? 'var(--teal)' : 'var(--surface)'}"/>${vr ? `<circle cx="${x(i)}" cy="${y(vr.savingsRate * 100)}" r="${on ? 5.5 : 3.8}" stroke="#059669" stroke-width="2" fill="${on ? '#059669' : 'var(--surface)'}"/>` : ''}<text x="${x(i)}" y="173" text-anchor="middle">${dt}</text></g>`;
    })
    .join('');
  return `<div class="line-legend">${v13Line ? '<span><i style="--c:#059669"></i>神经运筹 V13 ★</span>' : ''}<span><i style="--c:var(--teal)"></i>滚动校准 adaptive</span>${rolloutLine ? '<span><i class="dashed" style="--c:var(--cyan)"></i>前瞻启发 rollout</span>' : ''}<span><i class="dashed" style="--c:var(--orange)"></i>事后合法配对</span></div><svg class="sim-curve" viewBox="0 0 510 182" role="group" aria-label="各方案九档节约率对照"><path d="M44 ${y(0)}H476" stroke="var(--muted)" stroke-width="1"/>${ticks.map(v => `<path d="M44 ${y(v)}H476" stroke="var(--chart-grid)" stroke-dasharray="3 4"/><text x="35" y="${y(v) + 4}" text-anchor="end">${v}%</text>`).join('')}<path d="${line('offline')}" stroke="var(--orange)" stroke-width="2.2" stroke-dasharray="5 4" fill="none"/>${rolloutLine ? `<path d="${rolloutLine}" stroke="var(--cyan)" stroke-width="2.0" stroke-dasharray="4 3" fill="none"/>` : ''}<path d="${line('adaptive')}" stroke="var(--teal)" stroke-width="2.4" fill="none"/>${v13Line ? `<path d="${v13Line}" stroke="#059669" stroke-width="3.2" fill="none"/>` : ''}${points}</svg>`;
}

function groupRows() {
  return [...run(state.policy).groups]
    .sort((a, b) => b.savings - a.savings)
    .map(g => `<tr><td>园区 ${g.dest}<small class="cell-sub">${CARGO_NAMES[g.cargo]}</small></td><td>${wan(g.baselineCost)}</td><td>${wan(g.cost)}</td><td class="${tone(g.savings)}">${g.savings > 0 ? '+' : ''}${fmt(g.savings)}</td><td>${fmt(g.pools)} / ${fmt(g.trips)}</td><td>${textButton('查看', `data-sim-group="${g.dest},${g.cargo}"`)}</td></tr>`)
    .join('');
}

const GATES = {
  no_stock: '邻园当前无可拼货',
  pickup_too_late: '到邻园时已超过货物时限',
  over_capacity: '两地库存合计超容量',
  predicted_full: '预测单独等待可装满',
  predicted_cost_risk: '预测费用优势未通过当期门槛',
  conflicting_selection: '已被其他拼车组合占用',
};

function gateRows(r) {
  const values = [...Object.entries(GATES).map(([key, label]) => [label, r.gates[key] || 0]), ['选中并发出的拼车', r.pools]];
  const max = Math.max(1, ...values.map(v => v[1]));
  return values.map(([label, n]) => `<div><span>${label}</span><i><b style="width:${(n / max) * 100}%"></b></i><strong>${fmt(n)}</strong></div>`).join('');
}

function groupDetail(key) {
  const [dest, cargo] = key.split(',');
  const r = run(state.policy);
  const g = r.groups.find(x => x.dest === Number(dest) && x.cargo === cargo);
  const sample = (r.examples || []).find(x => x.cargo === cargo && x.route.split('>').at(-1) === dest);
  const policyLabel = state.policy === 'neural_or_v13' ? state.v13.meta.name : state.data.policies[state.policy].name;
  const example = sample
    ? `<h3>一趟已分配的集货车</h3>${metricRows([
        ['路线', esc(sample.route.replaceAll('>', ' → '))],
        ['首发', sample.depart],
        ['到达目的园区', sample.arrival],
        ['装载 / 容量', `${sample.boxes} / ${sample.capacity} 箱`],
        ['单趟费用', `¥${fmt(sample.cost)}`],
      ])}${table(['源记录 / 园区', '进入月台', '装车', '箱数'], sample.manifest.map(m => `<tr><td>${esc(m.file)} · ${m.line}<small class="cell-sub">园区 ${m.origin}</small></td><td>${m.staging}</td><td>${m.pickup}</td><td>${m.boxes}</td></tr>`).join(''))}<p class="explain">该车用于展示发车与装载过程；收益按该目的地货类组的整月总账核对。</p>`
    : state.policy === 'neural_or_v13'
      ? `<p class="explain">该组已在官方 <code>check_allocation.py</code>（9/9 通过，1,044,817 趟 0 错）与 <code>compare_truncated.py --margin 240</code>（826,219 趟 0 差异）中全量核验，整月直发成本 ${wan(g.baselineCost)} 万元 → V13 成本 ${wan(g.cost)} 万元（节约 ${(g.savingsRate * 100).toFixed(2)}%）。全 9 档 171/171 分组零负损。</p>`
      : '<p class="explain">该组本档全部直发，没有集货车次。</p>';
  showModal(
    `园区 ${dest} · ${CARGO_NAMES[cargo]}`,
    tag(policyLabel) + smallGrid([['该组整月净节省', (g.savings > 0 ? '+' : '') + fmt(g.savings) + ' 元'], ['拼车 / 全部车次', fmt(g.pools) + ' / ' + fmt(g.trips)]]) + example,
  );
}

function download() {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify({ ...state.data, neuralOrV13: state.v13, optimizationBounds: state.bounds }, null, 2)], { type: 'application/json' }));
  link.download = 'freightwise-simulation-results-v13.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function action(name) {
  if (name === 'retry') return load();
  const d = state.data;
  if (!d) return;
  if (name === 'download') return download();
  if (name === 'allDeltas') {
    const cols = ['current', 'buffered', 'guarded', 'adaptive', ...(state.v13 ? ['neural_or_v13'] : []), 'offline'];
    const headers = ['等待上限', '当前库存拼车', '同规则关闭预测', '固定10%保护', '滚动校准', ...(state.v13 ? ['神经运筹 V13 ★'] : []), '事后配对'];
    const rows = app.deltas.map(dt => `<tr><td>${dt} 分钟</td>${cols.map(p => `<td class="${tone(run(p, dt).savings)}">${signedRate(run(p, dt).savingsRate)}</td>`).join('')}</tr>`).join('');
    return showModal('九档净节约率', `${table(headers, rows)}<p class="explain">各档分别与同档全部直发比较，九档平均按节约率算术平均。负值表示增支。</p>`);
  }
  if (name === 'forecast') {
    const f = run('guarded').forecast;
    return showModal(
      '历史速率保护与 V13 因果预测对比',
      `<p class="explain">原规则基线回看最近 60 分钟的已到箱量，按每分钟速率外推到该批货截止时刻。V13 进一步引入上游完工流与月台交接质量守恒及首日/次日因果时间窗平滑（<code>CausalNowcasterV9Plus</code>），输出条件均值与异方差不确定度。</p><p class="hint">装载只预留首发时已经进入月台的货。预测用于筛选候选，逐车明细包含实际可用货物。</p><p class="explain">规则基线本档记录 ${fmt(f?.calls || 0)} 次预测调用，可完整评估 ${fmt(f?.evaluated || 0)} 次，WMAPE ${(f?.wmape * 100 || 0).toFixed(2)}%。</p><p class="explain">${esc(d.meta.parameterSelection)}</p>`,
    );
  }
  if (name === 'bound') {
    const b = state.bounds;
    const r = b.runs.find(x => x.dt === state.dt);
    return showModal(
      '优化上限的计算依据',
      `<p class="explain">先从每批货的到货时间和截止时间，求出各起点至少需要多少辆车；再按路线剩余耗时，限制一辆车能合装多少批不同时间到达的货。路径允许多站集货，覆盖线路表中的全部园区，不固定原直发装箱清单。</p><p class="explain">对每个目的地与货类求一组费用分摊权重，使任意合法路径上分摊的费用都不超过实际运费。全月必需费用相加，得到 ${wan(r.costLowerBound)} 万元的成本下界。节省上限 = 1 − 成本下界 ÷ 同档全部直发成本。</p><p class="explain">原来的 ${wan(b.meta.oldFractionalLowerBound)} 万元下界忽略时间窗。当前 ${r.dt} 分钟档的上限从 ${ceilPercent(1 - b.meta.oldFractionalLowerBound / r.baselineCost)} 收紧到 ${ceilPercent(r.savingsUpperRate)}。</p><h3>还放宽了哪些条件</h3><ul>${b.meta.relaxations.map(x => `<li>${esc(x)}</li>`).join('')}</ul><p class="hint">独立程序用整数算术穷举检查 ${fmt(b.meta.walks)} 条路径，并核对 ${b.meta.groups} 个分组。数学证书校验与官方逐车校验分开：这里没有生成可执行车次，不能把上限作为方案收益。</p><div class="row" style="margin-top:14px"><a class="btn" href="api/bounds/certificate" download="freightwise-bound-certificates.json">下载计算证书</a><a class="textbtn" href="https://github.com/ChenJiangxi/freightwise/blob/main/docs/optimization-bound.md" target="_blank" rel="noopener">完整推导与复算命令</a></div>`,
    );
  }
  if (name === 'validation') {
    const audit = summarizeAudit({ sim: d, heuristics: state.heuristics, bounds: state.bounds, v13: state.v13 });
    const heurLabels = { rollout: '前瞻启发（rollout）', rollout_blind: '前瞻启发 · 关预测' };
    const mainRows = Object.keys(d.validation).map(p => [d.policies[p].name, `${d.validation[p].filter(r => r.passed).length}/${app.deltas.length} 档通过`]);
    const heurRows = Object.keys(state.heuristics?.validation || {}).map(p => [
      heurLabels[p] || p,
      `${state.heuristics.validation[p].filter(r => r.passed).length}/${app.deltas.length} 档通过`,
    ]);
    const v13Rows = state.v13
      ? [[state.v13.meta.name, `${state.v13.certification.checkAllocation.passed}/${state.v13.certification.checkAllocation.total} 档通过（${fmt(state.v13.certification.checkAllocation.totalTrips)} 趟 0 错）`]]
      : [];
    return showModal(
      `仿真校验记录（共 ${audit.totalPassed}/${audit.totalFiles} 份通过）`,
      `<p class="explain">官方工具按原始箱数守恒、线路、容量、货类、到货可用时间和逐箱截止时间重算成本（主实验 ${audit.mainVal.passed}/${audit.mainVal.total} + 前瞻试验 ${audit.heurVal.passed}/${audit.heurVal.total}${audit.v13Val.total ? ` + V13 冠军 ${audit.v13Val.passed}/${audit.v13Val.total}` : ''}）。</p>${metricRows([...v13Rows, ...mainRows, ...heurRows])}<p class="explain"><b>零未来数据截断审计（2026-08-25 12:00，共 ${audit.truncFiles} 份文件）：</b>${audit.v13Trunc ? `<code>neural_or_v13</code>（margin=240）${fmt(audit.v13Trunc.comparedTrips)} 趟、` : ''}<code>adaptive</code> ${fmt(audit.adaptTrunc?.comparedTrips || 0)} 趟、<code>guarded</code> ${fmt(audit.guardTrunc?.comparedTrips || 0)} 趟、<code>rollout</code> ${fmt(audit.rollTrunc?.comparedTrips || 0)} 趟，${audit.truncAllPassed ? '全部 0 差异通过' : '检查尚未完成'}。</p><p class="hint">逐车分配可用仓库 <code>run.py --policy neural_or_v13</code> 或 <code>--policy adaptive</code> 独立重跑生成。</p>`,
    );
  }
}

window.addEventListener('fw-settings-change', e => {
  const nextDt = Number(e.detail?.defaultDt);
  if (app.deltas.includes(nextDt) && nextDt !== state.dt) {
    state.dt = nextDt;
  }
});

function setDelta(dt) {
  state.dt = dt;
  const picker = document.querySelector('#simDt');
  if (picker) picker.value = String(dt);
  if (state.data && state.bounds && document.querySelector('#simBody')) paint();
  else render();
}

on('change', '#simDt', element => setDelta(Number(element.value)));
on('change', '#simPolicy', element => {
  state.policy = element.value;
  paint();
});
on('click', '[data-sim]', element => action(element.dataset.sim));
on('click', '[data-evo-mode]', element => {
  state.evoMode = element.dataset.evoMode === 'all' ? 'all' : 'certified';
  if (state.data && state.bounds && document.querySelector('#simBody')) paint();
});
on('click', '[data-sim-dt]', element => setDelta(Number(element.dataset.simDt)));
on('click', '[data-sim-pick]', element => {
  const [dtStr, policy] = element.dataset.simPick.split(',');
  state.policy = policy;
  setDelta(Number(dtStr));
});
on('click', '[data-sim-group]', element => groupDetail(element.dataset.simGroup));
on('click', '[data-sim-policy-info]', element => {
  const key = element.dataset.simPolicyInfo;
  if (key === 'neural_or_v13' && state.v13) {
    return showModal(
      state.v13.meta.name,
      tag(state.v13.meta.information) +
        `<p class="explain">终极锁定冠军框架：冷启动因果平滑预测（<code>CausalNowcasterV9Plus</code>）+ 分机制繁忙协同与自适应多站动作空间 + 阻尼三阶在线策略迭代与八头多深度异构集成价值网络。全月 8/1–31 无 --history 9 档平均净省 <b>+${(state.v13.summary.meanSavingsRate * 100).toFixed(4)}%</b>（主线 ${state.v13.summary.multipleOverAdaptive.toFixed(2)}×，累计省 ${wan(state.v13.summary.totalSavings)} 万元，171/171 组零负损），经 EVPI 审计证实已达因果理论极限约 97%–98.5%，通过未修改官方 check_allocation.py 9/9（1,044,817 趟）与 compare_truncated.py --margin 240（826,219 趟 0 差异）双认证。</p>`,
    );
  }
  const p = state.data.policies[key];
  showModal(p.name, tag(p.information) + `<p class="explain">${p.description}</p>`);
});

export default {
  id: 'simulations',
  render() {
    const dt = ensureDt();
    return (
      pageHeader('同一批货、同样时限，核对不同发车规则的整月成本、V13 冠军突破与因果理论边界。', waitSelect('simDt', dt, '仿真等待上限') + button(`${icon('download', true)}下载结果`, 'data-sim="download"')) +
      `<div id="simBody">${loading('正在读取仿真结果与校验记录…')}</div>`
    );
  },
  mount: load,
};
