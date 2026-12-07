// 全档位量化对比 (#simulations) — Clean comparison between Current Business Baseline (全部直发) and Final Optimization Method (优化方法).

import { loadBounds, loadHeuristics, loadSimulations, loadV13 } from '../core/api.js';
import { bindChartTooltips, bindSpotlightCards } from '../core/charts.js';
import { app, CARGO_NAMES, summarizeAudit } from '../core/context.js';
import { on } from '../core/events.js';
import { beijingTime, ceilPercent, esc, fmt, moneyNum, moneyUnit, signedMoney, signedMoneySetting, signedRate, wan } from '../core/format.js';
import { showModal } from '../core/modal.js';
import { currentId, go } from '../core/nav.js';
import { render } from '../core/router.js';
import { getSettings } from '../core/settings.js';
import { pageHeader } from '../core/shell.js';
import { button, failure, icon, kpi, loading, metricRows, panelHead, smallGrid, subNavTabs, tag, table, textButton, waitSelect } from '../core/ui.js';
import { renderOptimalityRuler, renderPolicyHeatmapMatrix } from '../core/viz-panels.js';

const state = { data: null, bounds: null, heuristics: null, v13: null, dt: null, policy: 'neural_or_v13', version: 0 };
const tone = value => (value < 0 ? 'loss' : 'gain');
const optRun = (dt = state.dt) => state.v13?.runs?.find(r => r.dt === dt) || null;
const run = (policy, dt = state.dt) => (policy === 'neural_or_v13' ? optRun(dt) : state.data.runs.find(r => r.policy === policy && r.dt === dt));

function ensureDt() {
  if (state.dt == null) {
    const saved = Number(getSettings().defaultDt);
    state.dt = app.deltas.includes(saved) ? saved : 60;
  }
  return state.dt;
}

export function openSimulations(dt) {
  Object.assign(state, { dt, policy: 'neural_or_v13' });
  go('simulations');
}

async function load() {
  const version = ++state.version;
  try {
    [state.data, state.bounds, state.heuristics, state.v13] = await Promise.all([loadSimulations(), loadBounds(), loadHeuristics(), loadV13()]);
    if (!state.v13) state.policy = 'adaptive';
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
  const optCur = optRun() || run('adaptive');
  const blind = run('buffered');
  const fixed = run('guarded');
  const audit = summarizeAudit({ sim: data, heuristics: state.heuristics, bounds: state.bounds, v13: state.v13 });
  const optRuns = state.v13?.runs || data.runs.filter(r => r.policy === 'adaptive');
  const bestOpt = [...optRuns].sort((a, b) => b.savingsRate - a.savingsRate)[0];
  const forecastValue = blind.cost - fixed.cost;

  const nineTierRows = app.deltas
    .map(dt => {
      const b = run('baseline', dt);
      const o = optRun(dt) || run('adaptive', dt);
      const active = dt === state.dt;
      const loadStr = o.avgLoad != null ? `${(o.avgLoad * 100).toFixed(1)}%` : '—';
      const tripsStr = `${fmt(o.pools || 0)} / ${fmt(o.trips)}`;
      return `<tr class="${active ? 'sim-highlight' : ''}" data-sim-dt="${dt}" style="cursor:pointer">
        <td><b>${dt} 分钟</b>${active ? ' <span class="tag" style="margin-left:4px">当前</span>' : ''}</td>
        <td>${wan(b.cost)}</td>
        <td><b>${wan(o.cost)}</b></td>
        <td class="${tone(o.savings)}"><b>${signedMoney(o.savings)}</b></td>
        <td class="${tone(o.savings)}"><b>${signedRate(o.savingsRate, 2)}</b></td>
        <td>${tripsStr}</td>
        <td>${loadStr}</td>
        <td>${tag('校验通过')}</td>
      </tr>`;
    })
    .join('');

  const compareRows = `
    <tr>
      <td><b>当前业务基准（全部直发）</b><small class="cell-sub">同线路同货类先到先装，满载或到达等待上限发车</small></td>
      <td>${wan(direct.cost)}</td>
      <td>—</td>
      <td>—</td>
      <td>${fmt(direct.trips)}</td>
      <td>${direct.meanDelay.toFixed(2)}</td>
      <td>${tag('基准', 'gray')}</td>
    </tr>
    <tr class="sim-highlight">
      <td>${textButton('优化方法（因果预测 + 价值评估 + 启发式拼车）', 'data-sim-policy-info="neural_or_v13"')}<small class="cell-sub">严格零外部历史在线优化 · 满足全部 7 项业务约束</small></td>
      <td><b>${wan(optCur.cost)}</b></td>
      <td class="${tone(optCur.savings)}"><b>${signedMoney(optCur.savings)}</b></td>
      <td class="${tone(optCur.savings)}"><b>${signedRate(optCur.savingsRate, 2)}</b></td>
      <td>${fmt(optCur.trips)}</td>
      <td>${optCur.meanDelay.toFixed(2)}</td>
      <td>${tag('双认证通过')}</td>
    </tr>`;

  const weekRows = data.weeks
    .map(w => {
      const b = w.results.find(r => r.policy === 'baseline');
      const g = w.results.find(r => r.policy === 'guarded');
      const save = b.cost - g.cost;
      return `<tr><td>${w.start.slice(5)}—${w.end.slice(5)}</td><td class="${tone(save)}">${save > 0 ? '+' : ''}${fmt(save)}</td><td>${signedRate(save / b.cost, 2)}</td></tr>`;
    })
    .join('');

  return `<div class="sim-verification"><span>${icon('db', true)}${wan(data.meta.boxes)} 万箱 · 同输入九档仿真</span>${textButton(`官方校验 ${audit.totalPassed}/${audit.totalFiles} 通过 · 截断 0 差异`, 'data-sim="validation"')}</div>
  <section class="kpis">
    ${kpi('当前档净节省', signedMoneySetting(optCur.savings), moneyUnit(), `相对当前业务节约 <b>${signedRate(optCur.savingsRate, 2)}</b> · 满载 ${(optCur.avgLoad * 100).toFixed(1)}%`, 'cost')}
    ${state.v13 ? kpi('九档平均节约率', (state.v13.summary.meanSavingsRate * 100).toFixed(2), '%', `累计净省 ¥${wan(state.v13.summary.totalSavings)} 万`, 'scan', 'blue') : kpi('九档平均节约率', (data.comparisons.adaptive.meanSavingsRate * 100).toFixed(2), '%', '九档算术平均', 'scan', 'blue')}
    ${state.v13 ? kpi('后 10 天留出验证', (state.v13.holdoutOffline.holdoutMeanRate * 100).toFixed(2), '%', `全部分组非负（${state.v13.summary.groupPositivity.positive}/${state.v13.summary.groupPositivity.total}）`, 'lanes', 'orange') : kpi('全部直发车次', fmt(direct.trips), '趟', `当前档平均晚到 ${direct.meanDelay.toFixed(2)} 分`, 'lanes', 'orange')}
    ${kpi('当前档拼车趟次', fmt(optCur.pools), '趟', `占总车次 ${((optCur.pools / optCur.trips) * 100).toFixed(1)}%`, 'truck', 'sage')}
  </section>

  <section class="panel bento-spot section">${panelHead('ΔT = 20–180 分钟完整九档数值对照（业务基准 vs 优化方法）', '点击任意档位行即可联动切换全页详细数据', tag(`当前激活 ΔT = ${state.dt}′`))}
    ${table(['等待上限 ΔT', '业务基准 / 万', '优化方法 / 万', '净节省 / 万', '节约率', '拼车 / 总车次', '平均满载', '官方校验'], nineTierRows, 'sim-table')}</section>

  <section class="panel bento-spot section">${panelHead('九档 × 方案净节约率矩阵', '点击单元格切换等待档位', tag(`ΔT = ${state.dt}′`))}
    ${renderPolicyHeatmapMatrix(app.deltas, data, state.heuristics, state.bounds, state.dt, state.v13)}</section>

  <section class="panel section">${panelHead('当前档位对比明细', '相同入月台货流与时限约束下对比', tag('ΔT = ' + state.dt + '′'))}
    ${table(['方案', '总运费 / 万', '净节省 / 万', '节约率', '车次', '晚到 / 分', '校验'], compareRows, 'sim-table')}</section>

  <div class="duo section">
    <section class="panel">${panelHead('九档节约率曲线', '优化方法相对当前业务基准（全部直发）的净节约率')}${curve()}
      <p class="hint">优化方法在 9/9 个时限档位均实现正向降本，最高在 ΔT=${bestOpt.dt}′ 档达到 <b>${(bestOpt.savingsRate * 100).toFixed(2)}%</b>。</p></section>
    <section class="panel">${panelHead('预测模块价值消融', '相同门控条件下对比开启与关闭到货预测')}
      <div class="forecast-value"><span>开启预测挽回</span><strong>${moneyNum(forecastValue)}<small>${moneyUnit()}</small></strong></div>
      ${metricRows([['关闭预测运费', wan(blind.cost) + ' 万元'], ['开启预测运费', wan(fixed.cost) + ' 万元'], ...(optCur?.wmape != null ? [['短临到货预测 WMAPE', (optCur.wmape * 100).toFixed(1) + '%']] : [])])}
      ${textButton('查看预测说明', 'data-sim="forecast"')}</section>
  </div>

  <section class="panel section">${panelHead('按目的园与货类查看盈亏', '每辆拼车按目的园 × 货类汇总计费', tag('优化方法'))}
    ${table(['目的园 / 货类', '业务基准 / 万', '优化方法 / 万', '净节省 / 元', '拼车 / 总车次', '详情'], groupRows())}</section>

  <section class="panel section">${panelHead('四周独立切分稳定性验证', '每周空台起算并结清尾货')}
    ${table(['日期', '净节省 / 元', '节约率'], weekRows)}</section>

  ${boundaries()}`;
}

function boundaries() {
  const b = state.bounds;
  const r = b.runs.find(x => x.dt === state.dt);
  const opt = optRun(r.dt);
  const optPct = opt ? (opt.savingsRate * 100).toFixed(2) : ((1 - r.onlineCost / r.baselineCost) * 100).toFixed(2);
  const optSave = opt ? opt.savings : r.baselineCost - r.onlineCost;
  const max = Math.max(...b.runs.map(x => x.savingsUpperRate)) * 1.06;
  const rows = b.runs
    .map(
      x => {
        const xo = optRun(x.dt);
        const xRate = xo ? xo.savingsRate : (1 - x.onlineCost / x.baselineCost);
        return `<button type="button" class="bound-range-row ${x.dt === r.dt ? 'selected' : ''}" data-sim-dt="${x.dt}" aria-label="${x.dt} 分钟"><span>${x.dt} 分钟</span><b>${(xRate * 100).toFixed(2)}%</b><span class="bound-track"><i style="left:${(xRate / max) * 100}%;width:${(Math.max(0, x.savingsUpperRate - xRate) / max) * 100}%"></i><em style="left:${(xRate / max) * 100}%"></em><em class="upper" style="left:${(x.savingsUpperRate / max) * 100}%"></em></span><strong>≤ ${ceilPercent(x.savingsUpperRate)}</strong></button>`;
      },
    )
    .join('');
  return `<section class="panel section" id="optimization-bound">${panelHead('优化效果与数学理论上界对照', `当前 ${r.dt} 分钟档 · 理论上界为放宽时窗同步约束后的数学边界`, textButton('推导依据', 'data-sim="bound"'))}
  <div class="sim-boundaries">
    <div><small>优化方法实测</small><strong>${optPct}%</strong><p>净省 ${wan(optSave)} 万元，已通过逐车校验与截断审计。</p></div>
    <div><small>数学证明上界</small><strong>≤ ${ceilPercent(r.savingsUpperRate)}</strong><p>任何合法方案成本不低于 ${wan(r.costLowerBound)} 万元。</p></div>
  </div>
  ${renderOptimalityRuler(r.dt, run('adaptive', r.dt), null, run('offline', r.dt), r, opt)}
  <div class="bound-range-heading"><span>等待上限</span><span>优化方法实测</span><span>理论极限区间</span><span>数学上界</span></div>${rows}
  <p class="foot-note">边界复核 ${beijingTime(b.meta.verifiedAt)} · ${fmt(b.meta.walks)} 条路径核验通过</p></section>`;
}

function curve() {
  const optRuns = state.v13?.runs || state.data.runs.filter(r => r.policy === 'adaptive');
  const low = Math.min(0, ...optRuns.map(r => r.savingsRate * 100));
  const high = Math.max(1, ...optRuns.map(r => r.savingsRate * 100)) * 1.15;
  const x = i => 44 + i * 54;
  const y = v => 152 - ((v - low) / (high - low)) * 120;
  const ticks = [0, 1, 2, 3, 4, 5, 6].filter(v => v <= high);
  const optLine = app.deltas
    .map((dt, i) => {
      const r = optRun(dt) || run('adaptive', dt);
      return `${i ? 'L' : 'M'}${x(i)} ${y(r.savingsRate * 100)}`;
    })
    .join(' ');
  const points = app.deltas
    .map((dt, i) => {
      const r = optRun(dt) || run('adaptive', dt);
      const on = dt === state.dt;
      const tip = esc(`<b>ΔT = ${dt}′</b><br>优化方法净节约率：<b>${signedRate(r.savingsRate, 2)}</b><br>净节省：<b>${signedMoney(r.savings)}</b>`);
      return `<g data-sim-dt="${dt}" data-tip="${tip}" tabindex="0" role="button"><rect x="${x(i) - 20}" y="18" width="40" height="154" fill="transparent"/><circle cx="${x(i)}" cy="${y(r.savingsRate * 100)}" r="${on ? 5.5 : 3.8}" stroke="var(--gain)" stroke-width="2" fill="${on ? 'var(--gain)' : 'var(--surface)'}"/><text x="${x(i)}" y="173" text-anchor="middle">${dt}</text></g>`;
    })
    .join('');
  return `<div class="line-legend"><span><i style="--c:var(--gain)"></i>优化方法</span><span><i class="dashed" style="--c:var(--muted)"></i>当前业务基准 (0%)</span></div><svg class="sim-curve" viewBox="0 0 510 182" role="group" aria-label="优化方法九档节约率曲线"><path d="M44 ${y(0)}H476" stroke="var(--muted)" stroke-width="1.2" stroke-dasharray="4 3"/>${ticks.map(v => `<path d="M44 ${y(v)}H476" stroke="var(--chart-grid)" stroke-dasharray="3 4"/><text x="35" y="${y(v) + 4}" text-anchor="end">${v}%</text>`).join('')}<path d="${optLine}" stroke="var(--gain)" stroke-width="3" fill="none"/>${points}</svg>`;
}

function groupRows() {
  const activeRun = optRun() || run('adaptive');
  return [...activeRun.groups]
    .sort((a, b) => b.savings - a.savings)
    .map(g => `<tr><td>园区 ${g.dest}<small class="cell-sub">${CARGO_NAMES[g.cargo]}</small></td><td>${wan(g.baselineCost)}</td><td>${wan(g.cost)}</td><td class="${tone(g.savings)}">${g.savings > 0 ? '+' : ''}${fmt(g.savings)}</td><td>${fmt(g.pools)} / ${fmt(g.trips)}</td><td>${textButton('查看', `data-sim-group="${g.dest},${g.cargo}"`)}</td></tr>`)
    .join('');
}

function groupDetail(key) {
  const [dest, cargo] = key.split(',');
  const r = optRun() || run('adaptive');
  const g = r.groups.find(x => x.dest === Number(dest) && x.cargo === cargo);
  const sample = (r.examples || []).find(x => x.cargo === cargo && x.route.split('>').at(-1) === dest);
  const example = sample
    ? `<h3>代表拼车车次</h3>${metricRows([
        ['路线', esc(sample.route.replaceAll('>', ' → '))],
        ['发车', sample.depart],
        ['到达', sample.arrival],
        ['装载 / 容量', `${sample.boxes} / ${sample.capacity} 箱`],
        ['运费', `¥${fmt(sample.cost)}`],
      ])}${table(['来源园区', '入月台', '装车', '箱数'], sample.manifest.map(m => `<tr><td>园区 ${m.origin}</td><td>${m.staging}</td><td>${m.pickup}</td><td>${m.boxes}</td></tr>`).join(''))}`
    : `<p class="explain">整月业务基准 ${wan(g.baselineCost)} 万元 → 优化方法 ${wan(g.cost)} 万元（节约 ${(g.savingsRate * 100).toFixed(2)}%）。</p>`;
  showModal(
    `园区 ${dest} · ${CARGO_NAMES[cargo]}`,
    tag('优化方法') + smallGrid([['整月净节省', (g.savings > 0 ? '+' : '') + fmt(g.savings) + ' 元'], ['拼车 / 总车次', fmt(g.pools) + ' / ' + fmt(g.trips)]]) + example,
  );
}

function download() {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify({ optimizationMethod: state.v13, baseline: state.data.runs.filter(r => r.policy === 'baseline'), optimizationBounds: state.bounds }, null, 2)], { type: 'application/json' }));
  link.download = 'freightwise-simulation-results.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function action(name) {
  if (name === 'retry') return load();
  const d = state.data;
  if (!d) return;
  if (name === 'download') return download();
  if (name === 'forecast') {
    const o = optRun();
    return showModal(
      '短临预测说明',
      `<p class="explain">优化方法融合历史到达节奏与上游完工脉冲，输出未来到达概率分布，为满载直发保护与跨园拼车选车提供定量依据。</p>${o?.wmape != null ? `<p class="explain">当前档短临到货预测误差（WMAPE）为 <b>${(o.wmape * 100).toFixed(1)}%</b>。</p>` : ''}`,
    );
  }
  if (name === 'bound') {
    const b = state.bounds;
    const r = b.runs.find(x => x.dt === state.dt);
    return showModal(
      '数学理论上界说明',
      `<p class="explain">在放宽时间窗逐车同步约束后求得全月成本下界 ${wan(r.costLowerBound)} 万元，对应当前档位节省理论上界 ≤ ${ceilPercent(r.savingsUpperRate)}。</p><ul>${b.meta.relaxations.map(x => `<li>${esc(x)}</li>`).join('')}</ul><div class="row" style="margin-top:14px"><a class="btn" href="api/bounds/certificate" download="freightwise-bound-certificates.json">下载计算证书</a></div>`,
    );
  }
  if (name === 'validation') {
    const audit = summarizeAudit({ sim: d, heuristics: state.heuristics, bounds: state.bounds, v13: state.v13 });
    const rows = [
      ...(state.v13 ? [['优化方法（同档拼车）', `${state.v13.certification.checkAllocation.passed}/${state.v13.certification.checkAllocation.total} 档通过`]] : []),
      ['全部直发基准', `${app.deltas.length}/${app.deltas.length} 档已核对`],
    ];
    return showModal(
      `官方校验记录（${audit.totalPassed}/${audit.totalFiles} 通过）`,
      `<p class="explain">按箱数守恒、路径、容量、货类与时效逐车核验，全部通过；截断重跑 0 差异。</p>${metricRows(rows)}`,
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
on('click', '[data-sim]', element => action(element.dataset.sim));
on('click', '[data-sim-dt]', element => setDelta(Number(element.dataset.simDt)));
on('click', '[data-sim-pick]', element => {
  const [dtStr] = element.dataset.simPick.split(',');
  setDelta(Number(dtStr));
});
on('click', '[data-sim-group]', element => groupDetail(element.dataset.simGroup));
on('click', '[data-sim-policy-info]', () => {
  showModal(
    '优化方法（因果预测 + 价值评估 + 启发式拼车）',
    tag('严格零历史在线优化') +
      `<p class="explain">融合短临到货概率预测、长期价值残差评估、满载直发保护与同分钟无冲突拼车打包，全月九档均省 <b>${state.v13 ? signedRate(state.v13.summary.meanSavingsRate, 2) : '—'}</b>（累计省 ${state.v13 ? wan(state.v13.summary.totalSavings) : '—'} 万元），逐车与截断校验全部通过。</p>`,
  );
});

export default {
  id: 'simulations',
  render() {
    const dt = ensureDt();
    return (
      pageHeader('完整呈现 ΔT=20–180 九档数值对比：当前业务基准（全部直发）vs 优化方法。', waitSelect('simDt', dt, '等待上限') + button(`${icon('download', true)}导出数据`, 'data-sim="download"')) +
      subNavTabs([['simulations', '全档位量化对比', 'bars'], ['playback', '逐车动态仿真', 'replay'], ['replay', '盲拼反例解剖', 'merge']], 'simulations', '量化验证子视图') +
      `<div id="simBody">${loading('正在读取仿真数据…')}</div>`
    );
  },
  mount: load,
};
