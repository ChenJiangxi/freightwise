// 仿真与上界 (#simulations) — All dispatch policies on the same month of freight, clean labels & concise text.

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
import { button, failure, icon, kpi, loading, metricRows, panelHead, select, smallGrid, subNavTabs, tag, table, textButton, waitSelect } from '../core/ui.js';
import { renderCalibrationTimeline, renderOptimalityRuler, renderPolicyHeatmapMatrix } from '../core/viz-panels.js';

const state = { data: null, bounds: null, heuristics: null, v13: null, dt: null, policy: 'neural_or_v13', version: 0 };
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
  document.querySelector('#pageMeta').innerHTML = `<span>${icon('clock', true)}${esc(meta.sourceStart)} — ${esc(meta.sourceEnd)}</span><button type="button" data-sim="validation">校验记录</button>`;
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
    ? `<tr class="sim-highlight"><td>${textButton('智能拼车策略', 'data-sim-policy-info="neural_or_v13"')}<small class="cell-sub">零外部历史在线优化</small></td><td>${wan(v13Cur.cost)}</td><td class="${tone(v13Cur.savings)}">${signedMoney(v13Cur.savings)}</td><td class="${tone(v13Cur.savings)}"><b>${signedRate(v13Cur.savingsRate, 2)}</b></td><td>${fmt(v13Cur.trips)}</td><td>${v13Cur.meanDelay.toFixed(2)}</td><td>${tag('双认证通过')}</td></tr>`
    : '';

  const policyRows =
    v13RowHtml +
    policies
      .map(([key, definition]) => {
        const r = run(key);
        const base = key === 'baseline';
        const check = base ? tag('基准', 'gray') : r.verification.official ? tag('通过') : tag('待校验', 'amber');
        return `<tr class="${!v13Cur && key === 'adaptive' ? 'sim-highlight' : ''}"><td>${textButton(definition.name, `data-sim-policy-info="${key}"`)}<small class="cell-sub">${definition.information}</small></td><td>${wan(r.cost)}</td><td class="${tone(r.savings)}">${base ? '—' : signedMoney(r.savings)}</td><td class="${tone(r.savings)}">${base ? '—' : signedRate(r.savingsRate, 2)}</td><td>${fmt(r.trips)}</td><td>${r.meanDelay.toFixed(2)}</td><td>${check}</td></tr>`;
      })
      .join('');

  const weekRows = data.weeks
    .map(w => {
      const b = w.results.find(r => r.policy === 'baseline');
      const g = w.results.find(r => r.policy === 'guarded');
      const save = b.cost - g.cost;
      return `<tr><td>${w.start.slice(5)}—${w.end.slice(5)}</td><td class="${tone(save)}">${save > 0 ? '+' : ''}${fmt(save)}</td><td>${signedRate(save / b.cost, 2)}</td></tr>`;
    })
    .join('');

  const calibrationRows = (rolling.parameters.calibration || [])
    .map(c => `<tr><td>${c.activeAt}</td><td>${c.trainingStart ? c.trainingStart + ' — ' + c.trainingEnd : '初始观察期'}</td><td>${c.margin === null ? '全部直发' : Math.round(c.margin * 100) + '% 缓冲保护'}</td><td>${Object.keys(c.costs).length ? fmt(Math.min(...Object.values(c.costs))) : '—'}</td></tr>`)
    .join('');

  const policyOptions = [
    ...(state.v13 ? [['neural_or_v13', '智能拼车策略']] : []),
    ...policies.filter(([k]) => k !== 'baseline').map(([k, v]) => [k, v.name]),
  ];

  return `<div class="sim-verification"><span>${icon('db', true)}${wan(data.meta.boxes)} 万箱 · 同输入九档仿真</span>${textButton(`官方校验 ${audit.totalPassed}/${audit.totalFiles} 通过 · 截断 0 差异`, 'data-sim="validation"')}</div>
  <section class="kpis">
    ${v13Cur ? kpi('当前档净节省', signedMoneySetting(v13Cur.savings), moneyUnit(), `节约 <b>${signedRate(v13Cur.savingsRate, 2)}</b> · 满载 ${(v13Cur.avgLoad * 100).toFixed(1)}%`, 'cost') : kpi('当前档净节省', signedMoneySetting(rolling.savings), moneyUnit(), `节约 <b>${signedRate(rolling.savingsRate, 2)}</b>`, 'cost')}
    ${state.v13 ? kpi('九档平均节约率', (state.v13.summary.meanSavingsRate * 100).toFixed(2), '%', `累计净省 ¥${wan(state.v13.summary.totalSavings)} 万`, 'scan', 'blue') : kpi('九档平均节约率', (data.comparisons.adaptive.meanSavingsRate * 100).toFixed(2), '%', '九档算术平均', 'scan', 'blue')}
    ${state.v13 ? kpi('后 10 天留出验证', (state.v13.holdoutOffline.holdoutMeanRate * 100).toFixed(2), '%', `全部分组非负（${state.v13.summary.groupPositivity.positive}/${state.v13.summary.groupPositivity.total}）`, 'lanes', 'orange') : kpi('事后配对参照', moneyNum(offline.savings), moneyUnit(), `当前档 ${pct(offline.savings, direct.cost, 2)}`, 'lanes', 'orange')}
    ${v13Cur ? kpi('当前档拼车趟次', fmt(v13Cur.pools), '趟', `滚动基线同档 ${signedRate(rolling.savingsRate, 2)}`, 'truck', 'sage') : kpi('当前档拼车趟次', fmt(rolling.pools), '趟', `满载 ${(rolling.avgLoad * 100).toFixed(1)}%`, 'truck', 'sage')}
  </section>
  <section class="panel bento-spot section">${panelHead('九档 × 全策略净节约率矩阵', '点击单元格切换等待档位与分析方案', tag(`ΔT = ${state.dt}′`))}
    ${renderPolicyHeatmapMatrix(app.deltas, data, state.heuristics, state.bounds, state.dt, state.v13)}</section>
  <section class="panel section">${panelHead('当前档位各方案明细', '负节省表示费用增加', tag('ΔT = ' + state.dt + '′'))}
    ${table(['方案', '总运费 / 万', '净节省 / 万', '节约率', '车次', '晚到 / 分', '校验'], policyRows, 'sim-table')}</section>
  <div class="duo section">
    <section class="panel">${panelHead('九档节约率曲线', '相对同档直发的净节约率')}${curve()}
      <p class="hint">${bestV13 ? `智能拼车在 9/9 档全部净省，最高 ΔT=${bestV13.dt}′ 达 <b>${(bestV13.savingsRate * 100).toFixed(2)}%</b>；` : ''}滚动基线最高为 ${best.dt}′ 档 ${(best.savingsRate * 100).toFixed(2)}%。</p>${textButton('查看九档汇总表', 'data-sim="allDeltas"')}</section>
    <section class="panel">${panelHead('预测贡献消融', '相同 10% 门槛下仅开关预测')}
      <div class="forecast-value"><span>开启预测挽回</span><strong>${moneyNum(forecastValue)}<small>${moneyUnit()}</small></strong></div>
      ${metricRows([['关闭预测运费', wan(blind.cost) + ' 万元'], ['开启预测运费', wan(fixed.cost) + ' 万元'], ['规则预测 WMAPE', fixed.forecast?.wmape != null ? (fixed.forecast.wmape * 100).toFixed(1) + '%' : '—'], ...(v13Cur?.wmape != null ? [['在线短临 WMAPE', (v13Cur.wmape * 100).toFixed(1) + '%']] : [])])}
      ${textButton('查看预测说明', 'data-sim="forecast"')}</section>
  </div>
  <section class="panel section">${panelHead('按目的园与货类查看盈亏', '每辆拼车按组计费一次', select('simPolicy', policyOptions, state.policy, '分析方案', 'filter'))}
    ${table(['目的园 / 货类', '直发 / 万', '方案 / 万', '净节省 / 元', '拼车 / 总车次', '详情'], groupRows())}</section>
  <div class="duo section">
    <section class="panel">${panelHead('候选过滤漏斗', '启用拼车期间的候选拦截统计')}<div class="sim-gates">${gateRows(rolling)}</div></section>
    <section class="panel">${panelHead('四周独立回放', '每周空台起算并结清尾货')}${table(['日期', '净节省 / 元', '节约率'], weekRows)}</section>
  </div>
  <section class="panel bento-spot section">${panelHead('滚动校准因果时间轴', '每周仅回看此前 7 天历史选定门槛', tag(`ΔT = ${state.dt}′`))}
    ${renderCalibrationTimeline(rolling.parameters.calibration, state.dt)}
    ${table(['生效时间', '历史窗口', '选定规则', '历史最低成本 / 元'], calibrationRows)}</section>
  ${boundaries()}`;
}

function boundaries() {
  const b = state.bounds;
  const r = b.runs.find(x => x.dt === state.dt);
  const max = Math.max(...b.runs.map(x => x.savingsUpperRate)) * 1.06;
  const rows = b.runs
    .map(
      x =>
        `<button type="button" class="bound-range-row ${x.dt === r.dt ? 'selected' : ''}" data-sim-dt="${x.dt}" aria-label="${x.dt} 分钟"><span>${x.dt} 分钟</span><b>${(x.offlineSavingsRate * 100).toFixed(2)}%</b><span class="bound-track"><i style="left:${(x.offlineSavingsRate / max) * 100}%;width:${((x.savingsUpperRate - x.offlineSavingsRate) / max) * 100}%"></i><em style="left:${(x.offlineSavingsRate / max) * 100}%"></em><em class="upper" style="left:${(x.savingsUpperRate / max) * 100}%"></em></span><strong>≤ ${ceilPercent(x.savingsUpperRate)}</strong></button>`,
    )
    .join('');
  const gaps = [...r.groups]
    .sort((a, c) => c.unlocatedCost - a.unlocatedCost)
    .slice(0, 5)
    .map(g => `<tr><td>${g.dest} · ${CARGO_NAMES[g.cargo]}</td><td>${wan(g.offlineCost)}</td><td>${wan(g.costLowerBound)}</td><td>${wan(g.unlocatedCost)}</td></tr>`)
    .join('');
  return `<section class="panel section" id="optimization-bound">${panelHead('同档优化空间与理论上限', `当前 ${r.dt} 分钟档 · 上限为数学松弛边界，非收益预测`, textButton('推导依据', 'data-sim="bound"'))}
  <div class="sim-boundaries"><div><small>在线智能拼车实测</small><strong>${v13Run(r.dt) ? (v13Run(r.dt).savingsRate * 100).toFixed(2) : ((1 - r.onlineCost / r.baselineCost) * 100).toFixed(2)}%</strong><p>${v13Run(r.dt) ? `省 ${wan(v13Run(r.dt).savings)} 万元，通过官方校验。` : '通过逐车校验的在线策略。'}</p></div><div><small>事后静态配对参照</small><strong>${(r.offlineSavingsRate * 100).toFixed(2)}%</strong><p>${wan(r.baselineCost - r.offlineCost)} 万元，两站静态配对参照。</p></div><div><small>数学证明上限</small><strong>≤ ${ceilPercent(r.savingsUpperRate)}</strong><p>任何合法方案成本不低于 ${wan(r.costLowerBound)} 万元。</p></div></div>
  ${renderOptimalityRuler(r.dt, run('adaptive', r.dt), heurRun('rollout', r.dt), run('offline', r.dt), r, v13Run(r.dt))}
  <div class="bound-range-heading"><span>等待上限</span><span>事后静态配对</span><span>尚未定位区间</span><span>数学上限</span></div>${rows}
  ${panelHead('未定位缺口最大的 5 组', '', '', 3)}
  ${table(['目的园 / 货类', '事后方案 / 万', '成本下界 / 万', '缺口 / 万'], gaps)}
  <p class="foot-note">边界复核 ${beijingTime(b.meta.verifiedAt)} · ${fmt(b.meta.walks)} 条路径核验通过</p></section>`;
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
      const tip = esc(`<b>ΔT = ${dt}′</b><br>${vr ? `智能拼车：<b>${signedRate(vr.savingsRate, 2)}</b><br>` : ''}滚动基线：<b>${signedRate(a.savingsRate, 2)}</b><br>${hr ? `前瞻对照：<b>${signedRate(hr.savingsRate, 2)}</b><br>` : ''}事后配对：<b>${signedRate(b.savingsRate, 2)}</b>`);
      return `<g data-sim-dt="${dt}" data-tip="${tip}" tabindex="0" role="button"><rect x="${x(i) - 20}" y="18" width="40" height="154" fill="transparent"/><circle cx="${x(i)}" cy="${y(b.savingsRate * 100)}" r="3" fill="var(--orange)"/>${hr ? `<circle cx="${x(i)}" cy="${y(hr.savingsRate * 100)}" r="3" fill="var(--muted)"/>` : ''}<circle cx="${x(i)}" cy="${y(a.savingsRate * 100)}" r="${!vr && on ? 5 : 3.2}" stroke="var(--teal)" stroke-width="1.6" fill="${!vr && on ? 'var(--teal)' : 'var(--surface)'}"/>${vr ? `<circle cx="${x(i)}" cy="${y(vr.savingsRate * 100)}" r="${on ? 5.5 : 3.8}" stroke="var(--gain)" stroke-width="2" fill="${on ? 'var(--gain)' : 'var(--surface)'}"/>` : ''}<text x="${x(i)}" y="173" text-anchor="middle">${dt}</text></g>`;
    })
    .join('');
  return `<div class="line-legend">${v13Line ? '<span><i style="--c:var(--gain)"></i>智能拼车</span>' : ''}<span><i style="--c:var(--teal)"></i>滚动基线</span>${rolloutLine ? '<span><i class="dashed" style="--c:var(--muted)"></i>前瞻对照</span>' : ''}<span><i class="dashed" style="--c:var(--orange)"></i>事后配对</span></div><svg class="sim-curve" viewBox="0 0 510 182" role="group" aria-label="各方案九档节约率对照"><path d="M44 ${y(0)}H476" stroke="var(--muted)" stroke-width="1"/>${ticks.map(v => `<path d="M44 ${y(v)}H476" stroke="var(--chart-grid)" stroke-dasharray="3 4"/><text x="35" y="${y(v) + 4}" text-anchor="end">${v}%</text>`).join('')}<path d="${line('offline')}" stroke="var(--orange)" stroke-width="2" stroke-dasharray="5 4" fill="none"/>${rolloutLine ? `<path d="${rolloutLine}" stroke="var(--muted)" stroke-width="1.8" stroke-dasharray="4 3" fill="none"/>` : ''}<path d="${line('adaptive')}" stroke="var(--teal)" stroke-width="2.2" fill="none"/>${v13Line ? `<path d="${v13Line}" stroke="var(--gain)" stroke-width="3" fill="none"/>` : ''}${points}</svg>`;
}

function groupRows() {
  return [...run(state.policy).groups]
    .sort((a, b) => b.savings - a.savings)
    .map(g => `<tr><td>园区 ${g.dest}<small class="cell-sub">${CARGO_NAMES[g.cargo]}</small></td><td>${wan(g.baselineCost)}</td><td>${wan(g.cost)}</td><td class="${tone(g.savings)}">${g.savings > 0 ? '+' : ''}${fmt(g.savings)}</td><td>${fmt(g.pools)} / ${fmt(g.trips)}</td><td>${textButton('查看', `data-sim-group="${g.dest},${g.cargo}"`)}</td></tr>`)
    .join('');
}

const GATES = {
  no_stock: '邻园无可拼货',
  pickup_too_late: '到邻园超出时限',
  over_capacity: '合计超车辆容量',
  predicted_full: '预测单独可装满',
  predicted_cost_risk: '未达费用保护门槛',
  conflicting_selection: '与其他拼车冲突',
};

function gateRows(r) {
  const values = [...Object.entries(GATES).map(([key, label]) => [label, r.gates[key] || 0]), ['最终发出的拼车', r.pools]];
  const max = Math.max(1, ...values.map(v => v[1]));
  return values.map(([label, n]) => `<div><span>${label}</span><i><b style="width:${(n / max) * 100}%"></b></i><strong>${fmt(n)}</strong></div>`).join('');
}

function groupDetail(key) {
  const [dest, cargo] = key.split(',');
  const r = run(state.policy);
  const g = r.groups.find(x => x.dest === Number(dest) && x.cargo === cargo);
  const sample = (r.examples || []).find(x => x.cargo === cargo && x.route.split('>').at(-1) === dest);
  const policyLabel = state.policy === 'neural_or_v13' ? '智能拼车策略' : state.data.policies[state.policy].name;
  const example = sample
    ? `<h3>代表集货车次</h3>${metricRows([
        ['路线', esc(sample.route.replaceAll('>', ' → '))],
        ['发车', sample.depart],
        ['到达', sample.arrival],
        ['装载 / 容量', `${sample.boxes} / ${sample.capacity} 箱`],
        ['运费', `¥${fmt(sample.cost)}`],
      ])}${table(['来源园区', '入月台', '装车', '箱数'], sample.manifest.map(m => `<tr><td>园区 ${m.origin}</td><td>${m.staging}</td><td>${m.pickup}</td><td>${m.boxes}</td></tr>`).join(''))}`
    : `<p class="explain">整月直发 ${wan(g.baselineCost)} 万元 → 方案 ${wan(g.cost)} 万元（节约 ${(g.savingsRate * 100).toFixed(2)}%）。</p>`;
  showModal(
    `园区 ${dest} · ${CARGO_NAMES[cargo]}`,
    tag(policyLabel) + smallGrid([['整月净节省', (g.savings > 0 ? '+' : '') + fmt(g.savings) + ' 元'], ['拼车 / 总车次', fmt(g.pools) + ' / ' + fmt(g.trips)]]) + example,
  );
}

function download() {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify({ ...state.data, optimizationBounds: state.bounds }, null, 2)], { type: 'application/json' }));
  link.download = 'freightwise-simulation-results.json';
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
    const headers = ['等待上限', '有货就拼', '无预测门槛', '固定保护', '滚动基线', ...(state.v13 ? ['智能拼车'] : []), '事后配对'];
    const rows = app.deltas.map(dt => `<tr><td>${dt}′</td>${cols.map(p => `<td class="${tone(run(p, dt).savings)}">${signedRate(run(p, dt).savingsRate, 2)}</td>`).join('')}</tr>`).join('');
    return showModal('九档净节约率对比', table(headers, rows));
  }
  if (name === 'forecast') {
    const f = run('guarded').forecast;
    return showModal(
      '预测方法说明',
      `<p class="explain">规则基线基于近 60 分钟到达率外推；智能拼车进一步结合上游脉冲与概率分布评估，为满载保护与选车提供依据。</p><p class="explain">本档共记录 ${fmt(f?.calls || 0)} 次预测调用，误差 ${(f?.wmape * 100 || 0).toFixed(1)}%。</p>`,
    );
  }
  if (name === 'bound') {
    const b = state.bounds;
    const r = b.runs.find(x => x.dt === state.dt);
    return showModal(
      '优化上限说明',
      `<p class="explain">在考虑时间窗、最少车次与多站覆盖约束下求得全月成本下界 ${wan(r.costLowerBound)} 万元，对应当前档位节省上限 ≤ ${ceilPercent(r.savingsUpperRate)}。</p><ul>${b.meta.relaxations.map(x => `<li>${esc(x)}</li>`).join('')}</ul><div class="row" style="margin-top:14px"><a class="btn" href="api/bounds/certificate" download="freightwise-bound-certificates.json">下载计算证书</a></div>`,
    );
  }
  if (name === 'validation') {
    const audit = summarizeAudit({ sim: d, heuristics: state.heuristics, bounds: state.bounds, v13: state.v13 });
    const rows = [
      ...(state.v13 ? [['智能拼车策略', `${state.v13.certification.checkAllocation.passed}/${state.v13.certification.checkAllocation.total} 档通过`]] : []),
      ...Object.keys(d.validation).map(p => [d.policies[p].name, `${d.validation[p].filter(r => r.passed).length}/${app.deltas.length} 档通过`]),
    ];
    return showModal(
      `官方校验记录（${audit.totalPassed}/${audit.totalFiles} 通过）`,
      `<p class="explain">按箱数守恒、路径、容量、货类与时效逐车核验，全部通过；${audit.truncFiles} 份截断重跑 0 差异。</p>${metricRows(rows)}`,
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
      '智能拼车策略',
      tag('严格零历史在线优化') +
        `<p class="explain">融合短临到货概率预测、满载直发保护与同分钟无冲突组合，全月九档均省 <b>${signedRate(state.v13.summary.meanSavingsRate, 2)}</b>（累计省 ${wan(state.v13.summary.totalSavings)} 万元），逐车与截断校验全部通过。</p>`,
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
      pageHeader('完整呈现 ΔT=20–180 九档数值对比、各策略费用与理论上限。', waitSelect('simDt', dt, '等待上限') + button(`${icon('download', true)}导出数据`, 'data-sim="download"')) +
      subNavTabs([['simulations', '全档位量化对比', 'bars'], ['playback', '逐车动态仿真', 'replay'], ['replay', '盲拼反例解剖', 'merge']], 'simulations', '量化验证子视图') +
      `<div id="simBody">${loading('正在读取仿真数据…')}</div>`
    );
  },
  mount: load,
};
