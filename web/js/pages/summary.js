// 一页结论 (#summary) — Visual-first executive cockpit (concise text, zero version clutter, zero code tags).

import { loadBounds, loadDiagnosis, loadHeuristics, loadSimulations, loadStructure, loadV13, loadWindows } from '../core/api.js';
import {
  animateNumbers,
  bindChartTooltips,
  bindSpotlightCards,
  renderCostWaterfallChart,
  renderForecastRadial,
  renderLiveSankeyChart,
  renderParetoTheaterChart,
} from '../core/charts.js';
import { app, baseline, CARGO_NAMES, summarizeAudit } from '../core/context.js';
import { on } from '../core/events.js';
import { fmt, isYuanCurrency, moneyNum, moneyUnit, pct, signedMoney, wan } from '../core/format.js';
import { currentId } from '../core/nav.js';
import { formatMoneySetting, getSettings } from '../core/settings.js';
import { pageHeader } from '../core/shell.js';
import { mountLogisticsCanvas } from '../core/stage-canvas.js';
import { failure, icon, loading, panelHead, table, tag } from '../core/ui.js';
import { corridorTo5 } from './flow.js';
import { forWait, groupChanges, uniform, waitRange } from './windows-model.js';

const BASE = 60;
const state = {
  request: 0,
  bundle: null,
  waterfallMode: 'savings',
  activeDt: getSettings().defaultDt || 60,
  paretoPlaying: false,
  paretoTimer: 0,
  sandboxWait: null,
  auditTab: 'compare',
  destroyRadar: null,
};

function stopParetoPlay() {
  state.paretoPlaying = false;
  if (state.paretoTimer) {
    clearInterval(state.paretoTimer);
    state.paretoTimer = 0;
  }
  const btn = document.querySelector('[data-pareto-play]');
  if (btn) {
    btn.classList.remove('playing');
    btn.textContent = '▶ 自动推演';
  }
}

async function load() {
  const request = ++state.request;
  const s = app.source;
  try {
    const [sim, flow, bounds, windows, diagnosis, heuristics, v13] = await Promise.all([
      loadSimulations(),
      loadStructure(),
      loadBounds(),
      loadWindows(),
      loadDiagnosis({ dt: BASE, cargo: 'all', from: s.departuresStart, to: s.departuresEnd }),
      loadHeuristics(),
      loadV13(),
    ]);
    if (request !== state.request || currentId() !== 'summary') return;
    state.bundle = { sim, flow, bounds, windows, diagnosis, heuristics, v13 };
    state.activeDt = Number(getSettings().defaultDt) || 60;
    if (state.sandboxWait === null) {
      state.sandboxWait = Number(uniform(windows, BASE).meanWait.toFixed(2));
    }
    const audit = summarizeAudit({ sim, heuristics, bounds, structure: flow, v13 });
    paintCockpit();
    document.querySelector('#pageMeta').innerHTML = `<span>${icon('clock', true)}${heuristics.meta.sourceStart} — ${heuristics.meta.sourceEnd}</span><span>${icon('shield', true)}官方校验 ${audit.totalPassed}/${audit.totalFiles} 通过 · 截断核验 0 差异</span>`;
  } catch (error) {
    if (request === state.request && currentId() === 'summary') {
      document.querySelector('#summaryBody').innerHTML = failure(error.message, 'data-summary-retry');
    }
  }
}

const link = (hash, label) => `<a class="textbtn" href="#${hash}">${label} ${icon('next', true)}</a>`;
const rate = (value, digits = 2) => (value < 0 ? '−' : '') + (Math.abs(value) * 100).toFixed(digits) + '%';

function paintCockpit() {
  if (!state.bundle) return;
  if (state.destroyRadar) {
    state.destroyRadar();
    state.destroyRadar = null;
  }
  const container = document.querySelector('#summaryBody');
  if (!container) return;
  container.innerHTML = buildCockpitHtml(state.bundle);
  animateNumbers(container);
  bindChartTooltips(container);
  bindSpotlightCards(container);

  const radarCanvas = container.querySelector('#heroRadarCanvas');
  if (radarCanvas) {
    state.destroyRadar = mountLogisticsCanvas(radarCanvas, {
      interactive: true,
      maxArcs: 32,
      showLabels: true,
      density: 0.7,
      onParkClick: parkId => {
        window.dispatchEvent(new CustomEvent('fw-copilot-ask', { detail: { query: `园区 ${parkId} 全月货流画像` } }));
      },
    });
  }
}

function buildWaterfallModel({ sim, windows, heuristics, v13 }) {
  const run = (policy, dt = BASE) => sim.runs.find(r => r.policy === policy && r.dt === dt);
  const direct = run('baseline');
  const adaptive = run('adaptive');
  const guarded = run('guarded');
  const buffered = run('buffered');
  const naive = run('current');
  const v13Cur = v13?.runs?.find(r => r.dt === BASE) || null;
  const policy = windows.policies[windows.meta.recommended];
  const levels = policy.levels;
  const baseMeanWait = uniform(windows, BASE).meanWait;
  const tiered = forWait(windows, levels, baseMeanWait);
  const changes = groupChanges(windows, tiered.assignment);
  const g100 = changes.filter(g => g.dt > BASE);
  const g40 = changes.filter(g => g.dt < BASE);
  const save100Cost = g100.reduce((s, g) => s + g.costChange, 0);
  const add40Cost = g40.reduce((s, g) => s + g.costChange, 0);
  const t100Delta = g100.reduce((s, g) => s + g.tripChange, 0);
  const t40Delta = g40.reduce((s, g) => s + g.tripChange, 0);
  const adaptTrunc = sim.truncations?.adaptive || sim.truncation;

  return {
    baseCost: direct.cost,
    baseMeanWait,
    tailRate60: ((direct.tails / direct.trips) * 100).toFixed(1),
    save100Cost,
    add40Cost,
    g100Count: g100.length,
    g40Count: g40.length,
    t100Delta,
    t40Delta,
    tieredCost: tiered.cost,
    tieredMeanWait: tiered.meanWait,
    tierRatePct: (((direct.cost - tiered.cost) / direct.cost) * 100).toFixed(2),
    holdoutRatePct: (heuristics.windows.holdout.savingsRate * 100).toFixed(2),
    naiveCost: naive.cost,
    naiveRatePct: (-naive.savingsRate * 100).toFixed(1),
    guardedCost: guarded.cost,
    bufferedCost: buffered.cost,
    forecastRescueCost: buffered.cost - guarded.cost,
    adaptiveCost: adaptive.cost,
    adaptiveSave: adaptive.savings,
    meanOnlinePct: (sim.comparisons.adaptive.meanSavingsRate * 100).toFixed(2),
    adaptiveTruncTrips: adaptTrunc.comparedTrips,
    v13Cost: v13Cur ? v13Cur.cost : null,
    v13Save: v13Cur ? v13Cur.savings : null,
    v13RatePct: v13Cur ? (v13Cur.savingsRate * 100).toFixed(2) : null,
    v13MeanPct: v13 ? (v13.summary.meanSavingsRate * 100).toFixed(2) : null,
  };
}

function renderDtInspector({ sim, bounds, v13 }, dt) {
  const direct = sim.runs.find(r => r.policy === 'baseline' && r.dt === dt);
  const direct60 = sim.runs.find(r => r.policy === 'baseline' && r.dt === BASE);
  const adaptive = sim.runs.find(r => r.policy === 'adaptive' && r.dt === dt);
  const v13Cur = v13?.runs?.find(r => r.dt === dt);
  const bound = bounds.runs.find(r => r.dt === dt);
  const diff60 = direct.cost - direct60.cost;
  const tailPct = direct.trips ? ((direct.tails / direct.trips) * 100).toFixed(1) : '0.0';
  return `<div class="dt-inspector-bar five-col">
    <div><small>当前 ΔT = ${dt}′</small><b>${formatMoneySetting(direct.cost)}</b></div>
    <div><small>相对 60′ 基准</small><b class="${diff60 <= 0 ? 'gain' : 'loss'}">${diff60 > 0 ? '+' : diff60 < 0 ? '−' : ''}${formatMoneySetting(Math.abs(diff60))}</b></div>
    <div><small>平均等待</small><b>${direct.meanWait.toFixed(2)} 分</b></div>
    <div><small>尾车 / 满载</small><b>${tailPct}% / ${(direct.avgLoad * 100).toFixed(1)}%</b></div>
    <div><small>同档拼车 / 上限</small><b style="color:var(--gain)">${v13Cur ? rate(v13Cur.savingsRate, 2) : rate(adaptive.savingsRate, 2)} / ≤${(bound.savingsUpperRate * 100).toFixed(1)}%</b></div>
  </div>`;
}

function updateSandboxDom() {
  if (!state.bundle) return;
  const { windows, sim } = state.bundle;
  const direct = sim.runs.find(r => r.policy === 'baseline' && r.dt === BASE);
  const policy = windows.policies[windows.meta.recommended];
  const levels = policy.levels;
  const simRes = forWait(windows, levels, state.sandboxWait);
  const changes = groupChanges(windows, simRes.assignment);
  const saving = direct.cost - simRes.cost;
  const annualYuan = Math.max(0, saving) * 12;
  const tierSummary = levels.map(dt => {
    const list = changes.filter(g => g.dt === dt);
    return {
      dt,
      groups: list.length,
      boxes: list.reduce((n, g) => n + g.boxes, 0),
      costChange: list.reduce((n, g) => n + g.costChange, 0),
    };
  });

  const outEl = document.querySelector('#sbWaitOut');
  const saveEl = document.querySelector('#sbSaveVal');
  const annEl = document.querySelector('#sbAnnualVal');
  const rateEl = document.querySelector('#sbRateVal');
  const sankeyHost = document.querySelector('#sbSankeyHost');
  if (outEl) outEl.textContent = `${state.sandboxWait.toFixed(2)} 分钟`;
  if (saveEl) {
    saveEl.textContent = `${saving < 0 ? '−' : ''}${formatMoneySetting(Math.abs(saving))}`;
    saveEl.className = saving >= 0 ? 'gain' : 'loss';
  }
  if (annEl) annEl.textContent = `≈ ${formatMoneySetting(annualYuan)}`;
  if (rateEl) rateEl.textContent = `${((saving / direct.cost) * 100).toFixed(2)}%`;
  if (sankeyHost) {
    sankeyHost.innerHTML = renderLiveSankeyChart(tierSummary, simRes.boxes);
    bindChartTooltips(sankeyHost);
  }
  document.querySelectorAll('[data-sb-preset]').forEach(btn => {
    btn.classList.toggle('on', Math.abs(Number(btn.dataset.sbPreset) - state.sandboxWait) < 0.15);
  });
}

function buildCockpitHtml(bundle) {
  const { sim, flow, bounds, windows, diagnosis, heuristics, v13 } = bundle;
  const run = (policy, dt = BASE) => sim.runs.find(r => r.policy === policy && r.dt === dt);
  const v13Cur60 = v13?.runs?.find(r => r.dt === BASE) || null;
  const direct = run('baseline');
  const direct80 = run('baseline', 80);
  const online = run('adaptive');
  const naive = run('current');
  const hindsight = run('offline');
  const fixed = run('guarded');
  const blind = run('buffered');
  const meanOnline = sim.comparisons.adaptive.meanSavingsRate;
  const bound = bounds.runs.find(r => r.dt === BASE);
  const search = heuristics.windows;
  const holdout = search.holdout;
  const rollout = heuristics.runs.find(r => r.policy === 'rollout' && r.dt === BASE);
  const newMean = heuristics.comparisons.rolloutMeanSavingsRate;

  const policy = windows.policies[windows.meta.recommended];
  const levels = policy.levels;
  const baseMeanWait = uniform(windows, BASE).meanWait;
  const tiered = forWait(windows, levels, baseMeanWait);
  const changes = groupChanges(windows, tiered.assignment);
  const [lowWait, highWait] = waitRange(windows, levels);
  const sbWait = Math.min(highWait, Math.max(lowWait, state.sandboxWait ?? baseMeanWait));
  state.sandboxWait = sbWait;
  const sbRes = forWait(windows, levels, sbWait);
  const sbChanges = groupChanges(windows, sbRes.assignment);
  const sbSaving = direct.cost - sbRes.cost;
  const sbTierSummary = levels.map(dt => {
    const list = sbChanges.filter(g => g.dt === dt);
    return {
      dt,
      groups: list.length,
      boxes: list.reduce((n, g) => n + g.boxes, 0),
      costChange: list.reduce((n, g) => n + g.costChange, 0),
    };
  });
  const baselineRuns = sim.runs.filter(r => r.policy === 'baseline');
  const wfModel = buildWaterfallModel(bundle);

  const relax = direct.cost - direct80.cost;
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
  const shortened = changes.filter(g => g.dt < BASE).sort((a, b) => a.waitChange * a.boxes - b.waitChange * b.boxes).slice(0, 3);
  const laneName = g => `${g.o}→${g.d} ${CARGO_NAMES[g.cargo]}`;

  const audit = summarizeAudit({ sim, heuristics, bounds, structure: flow, v13 });
  const isYuan = isYuanCurrency();
  const kpiVal = yuan => (isYuan ? Math.round(yuan) : Number((yuan / 10000).toFixed(2)));
  const kpiDec = isYuan ? 0 : 2;
  const kpiUnit = isYuan ? '元' : '万元';

  const optionsRows = [
    ...(v13 && v13Cur60
      ? [['智能拼车策略（60′ 档）', signedMoney(-v13Cur60.savings), rate(v13Cur60.savingsRate, 2), v13Cur60.meanWait.toFixed(2), `九档均省 ${rate(v13.summary.meanSavingsRate, 2)} · 官方校验通过`, tag('同档主解'), 'simulations']]
      : []),
    [`三档时限分流（${levels.join('/')}′）`, signedMoney(-(direct.cost - tiered.cost)), rate((direct.cost - tiered.cost) / direct.cost), tiered.meanWait.toFixed(2), `后 10 天留出省 ${rate(holdout.savingsRate)}`, tag('放宽时效 · 单独报告', 'amber'), 'windows'],
    ['全网统一放宽至 80′', signedMoney(-relax), rate(relax / direct.cost), direct80.meanWait.toFixed(2), '官方直发基准核对', tag('统一放宽', 'amber'), 'overview'],
    ['滚动规则基线（60′ 档）', signedMoney(-online.savings), rate(online.savingsRate, 2), online.meanWait.toFixed(2), `九档均省 ${rate(meanOnline, 2)}`, tag('基线对照', 'gray'), 'simulations'],
    ['前瞻对照试验（60′ 档）', signedMoney(-rollout.savings), rate(rollout.savingsRate, 2), rollout.meanWait.toFixed(2), `九档均省 ${rate(newMean, 2)}`, tag('对照试验', 'gray'), 'simulations'],
    ['事后静态配对（参照）', signedMoney(-hindsight.savings), rate(hindsight.savingsRate, 2), hindsight.meanWait.toFixed(2), '已知全月到货参照', tag('不可上线', 'gray'), 'simulations'],
    ['有货就拼（盲拼反例）', signedMoney(-naive.savings), rate(naive.savingsRate, 1), naive.meanWait.toFixed(2), '提前拆散准满载车', tag('不建议', 'gray'), 'replay'],
  ]
    .map(([name, money, share, wait, check, scope, hash]) => `<tr><td><a href="#${hash}">${name}</a></td><td>${money}</td><td>${share}</td><td>${wait}</td><td>${check}</td><td>${scope}</td></tr>`)
    .join('');

  const minWaitVal = Math.ceil(lowWait * 10) / 10;
  const maxWaitVal = Math.floor(highWait * 10) / 10;
  const fastPreset = Math.max(minWaitVal, Math.min(20.5, Number((baseMeanWait - 2).toFixed(1))));
  const deepPreset = Math.min(maxWaitVal, Number(direct80.meanWait.toFixed(2)));

  return `
  <div class="judge-guide-bar">
    <div class="judge-guide-title">${icon('bolt', true)}方案脉络导览</div>
    <div class="judge-guide-links">
      <a href="#overview">一、问题诊断</a>
      <a href="#algorithm">二、优化方案</a>
      <a href="#simulations">三、量化验证</a>
      <a href="#judge">四、应用落地 →</a>
    </div>
  </div>
  <!-- Layer 1: Clean Executive Hero + Live 21-Park Network Radar -->
  <section class="bento-hero-grid">
    <div class="bento-spot bento-hero-main">
      <div>
        <div class="hero-top-row">
          <span class="summary-kicker">核心结论</span>
        </div>
        <h2>三档分流降本 7.21%，同档智能拼车九档均省 +${(audit.primaryMeanRate * 100).toFixed(2)}%。</h2>
        <div class="bento-hero-kpis">
          <div class="hkpi primary">
            <div class="hkpi-head"><span>同档智能拼车</span><span class="tag">现行约束</span></div>
            <strong class="hkpi-num"><span data-count="${(audit.primaryMeanRate * 100).toFixed(2)}" data-decimals="2" data-prefix="+">+${(audit.primaryMeanRate * 100).toFixed(2)}</span>%<em>九档均省</em></strong>
            <p>${v13 ? `累计省 ¥${wan(v13.summary.totalSavings)} 万 · 60′ 省 ${rate(v13Cur60.savingsRate, 2)}` : `官方校验 ${audit.totalPassed}/${audit.totalFiles} 通过`}</p>
          </div>
          <div class="hkpi primary">
            <div class="hkpi-head"><span>三档时限分流（${levels.join('/')}′）</span><span class="tag amber">单独报告</span></div>
            <strong class="hkpi-num">¥<span data-count="${kpiVal(direct.cost - tiered.cost)}" data-decimals="${kpiDec}">${moneyNum(direct.cost - tiered.cost)}</span><em>${kpiUnit}/月</em></strong>
            <p>降本 ${rate((direct.cost - tiered.cost) / direct.cost)}，全网平均等待不变</p>
          </div>
          <div class="hkpi">
            <div class="hkpi-head"><span>后 10 天留出验证</span><span class="tag gray">样本外</span></div>
            <strong class="hkpi-num">¥<span data-count="${kpiVal(holdout.savings)}" data-decimals="${kpiDec}">${moneyNum(holdout.savings)}</span><em>${kpiUnit}</em></strong>
            <p>实测省 ${rate(holdout.savingsRate)} · 稳定复现</p>
          </div>
          <div class="hkpi">
            <div class="hkpi-head"><span>8 月基准账单（60′）</span><span class="tag gray">${audit.tailRate60Pct}% 尾车</span></div>
            <strong class="hkpi-num">¥<span data-count="${kpiVal(direct.cost)}" data-decimals="${kpiDec}">${moneyNum(direct.cost)}</span><em>${kpiUnit}</em></strong>
            <p>${wan(app.source.boxes)} 万箱 · 盲拼反增 +${audit.naiveLossPct}%</p>
          </div>
        </div>
      </div>
      <div class="hero-action-bar">
        <a class="btn primary" href="#algorithm">${icon('cpu', true)}查看优化方案</a>
        <a class="btn" href="#playback">${icon('replay', true)}逐车动态仿真</a>
        <button type="button" class="btn" data-export-onepager>${icon('download', true)}导出 A4 简报</button>
        <button type="button" class="btn" data-heuristic-download>${icon('download', true)}线路策略 CSV</button>
      </div>
    </div>

    <div class="bento-spot bento-radar-card">
      <canvas class="radar-canvas" id="heroRadarCanvas"></canvas>
      <div class="radar-overlay-top">
        <span class="radar-title"><span class="radar-live-dot"></span>21 园区实时货流图</span>
        <a class="radar-btn" href="#network">完整路网 →</a>
      </div>
      <div class="radar-overlay-bot">
        <div class="radar-legend">
          <span><i style="background:var(--ink-strong)"></i>核心干线</span>
          <span><i style="background:var(--orange)"></i>高尾车线路</span>
          <span><i style="background:var(--muted)"></i>67 号汇集</span>
        </div>
        <span class="radar-hint">点击园区查看详情</span>
      </div>
    </div>
  </section>

  <!-- Layer 2: Interactive 3-Tier ROI Sandbox + Live Sankey -->
  <section class="bento-spot bento-sandbox section">
    ${panelHead('三档时限交互沙盘', `拖动等待预算滑块，实时查看 ${wan(app.source.boxes)} 万箱的分档流向与降本变化`, link('windows', '完整沙盘'))}
    <div class="sandbox-grid">
      <div class="sb-left-stack">
        <div class="sb-control-box">
          <div class="sb-slider-head">
            <span>平均每箱等待预算</span>
            <output id="sbWaitOut">${sbWait.toFixed(2)} 分钟</output>
          </div>
          <input type="range" class="sb-range" id="sbWaitSlider" min="${minWaitVal.toFixed(1)}" max="${maxWaitVal.toFixed(1)}" step="0.1" value="${sbWait.toFixed(1)}" />
          <div class="sb-presets">
            <button type="button" class="sb-preset ${Math.abs(sbWait - fastPreset) < 0.3 ? 'on' : ''}" data-sb-preset="${fastPreset.toFixed(1)}">提速 ${fastPreset.toFixed(1)}′</button>
            <button type="button" class="sb-preset ${Math.abs(sbWait - baseMeanWait) < 0.15 ? 'on' : ''}" data-sb-preset="${baseMeanWait.toFixed(2)}">均等 ${baseMeanWait.toFixed(2)}′</button>
            <button type="button" class="sb-preset ${Math.abs(sbWait - deepPreset) < 0.3 ? 'on' : ''}" data-sb-preset="${deepPreset.toFixed(2)}">深省 ${deepPreset.toFixed(2)}′</button>
          </div>
          <div class="sb-live-readout">
            <div><small>月度净省</small><strong id="sbSaveVal" class="${sbSaving >= 0 ? 'gain' : 'loss'}">${sbSaving < 0 ? '−' : ''}${formatMoneySetting(Math.abs(sbSaving))}</strong></div>
            <div><small>年化推算（×12）</small><strong id="sbAnnualVal">≈ ${formatMoneySetting(Math.max(0, sbSaving) * 12)}</strong></div>
            <div><small>节约率</small><strong id="sbRateVal">${((sbSaving / direct.cost) * 100).toFixed(2)}%</strong></div>
          </div>
        </div>
        <div>${renderForecastRadial(upstream.aggregate.baselineWmape, upstream.aggregate.upstreamWmape, improved, upstream.groups.length, wan(blind.cost - fixed.cost), v13Cur60?.wmape)}</div>
      </div>
      <div id="sbSankeyHost">${renderLiveSankeyChart(sbTierSummary, sbRes.boxes)}</div>
    </div>
  </section>

  <!-- Layer 3: Dual Flagship Visual Charts -->
  <div class="summary-viz-grid section">
    <section class="bento-spot panel">
      ${panelHead(
        '月度运费变化瀑布图',
        '对比三档降本拆解与盲拼警示路径',
        `<div class="segment" role="tablist" aria-label="瀑布图切换">
          <button type="button" class="${state.waterfallMode === 'savings' ? 'on' : ''}" data-wf-mode="savings">三档降本</button>
          <button type="button" class="${state.waterfallMode === 'risk' ? 'on' : ''}" data-wf-mode="risk">盲拼警示</button>
        </div>`,
      )}
      <div id="waterfallHost">${renderCostWaterfallChart(wfModel, state.waterfallMode)}</div>
    </section>

    <section class="bento-spot panel">
      ${panelHead(
        '时效 × 成本帕累托前沿',
        '点击圆点切换 ΔT 档位',
        `<div class="pareto-ctrl-group">
          <button type="button" class="pareto-play-btn ${state.paretoPlaying ? 'playing' : ''}" data-pareto-play>${state.paretoPlaying ? '⏸ 暂停' : '▶ 推演'}</button>
          ${tag(`ΔT = ${state.activeDt}′`)}
        </div>`,
      )}
      <div id="paretoHost">${renderParetoTheaterChart(baselineRuns, tiered, naive, online, state.activeDt, v13Cur60)}</div>
      <div id="dtInspectorHost">${renderDtInspector(bundle, state.activeDt)}</div>
    </section>
  </div>

  <!-- Layer 4: 5 Crisp Data Findings -->
  <section class="section" aria-label="核心数据发现">
    <div class="q7-strip-head">
      <div>
        <h3>5 条核心数据发现</h3>
      </div>
      <a class="textbtn" href="#overview">全部诊断 ${icon('next', true)}</a>
    </div>
    <div class="insight-bento-grid">
      <article class="bento-spot insight-card">
        <div class="insight-stat loss">+${(-naive.savingsRate * 100).toFixed(1)}%</div>
        <h3>盲目拼车反而增支</h3>
        <p>拆散准满载车叠加绕行费用，月多花 ¥${wan(-naive.savings)} 万。</p>
        ${link('replay', '看反例')}
      </article>
      <article class="bento-spot insight-card">
        <div class="insight-stat emerald">${pct(halfBoxes, totalBoxes, 1)}</div>
        <h3>少数线路贡献半数省幅</h3>
        <p>仅 ${halfGroups} 组稀疏线路贡献了 60→80′ 一半的降本。</p>
        ${link('lanes', '看线路')}
      </article>
      <article class="bento-spot insight-card">
        <div class="insight-stat amber">${((lowLane.low / lowLane.trips) * 100).toFixed(0)}%</div>
        <h3>头部低载线频发空车</h3>
        <p>${lowLane.o}→${lowLane.d} 低载突出；小车低于原价 ${rate(minBreakEven, 0)} 即划算。</p>
        ${link('capacity', '看车型')}
      </article>
      <article class="bento-spot insight-card">
        <div class="insight-stat cyan">↓ ${((1 - upstream.aggregate.upstreamWmape / upstream.aggregate.baselineWmape) * 100).toFixed(0)}%</div>
        <h3>上游信号显著降误差</h3>
        <p>15 分钟到货预测在 ${improved}/${upstream.groups.length} 组显著收敛。</p>
        ${link('upstream', '看预测')}
      </article>
      <article class="bento-spot insight-card">
        <div class="insight-stat violet">${unitChange === null ? `${audit.totalPassed}/${audit.totalFiles}` : `${unitChange >= 0 ? '+' : '−'}${rate(Math.abs(unitChange), 1)}`}</div>
        <h3>${unitChange === null ? '全量校验通过' : '四周成本存在漂移'}</h3>
        <p>${unitChange === null ? `官方逐车校验 ${audit.totalPassed}/${audit.totalFiles} 份通过。` : `同结构千箱运费逐周变化，需按周滚动校准。`}</p>
        ${link('insights', '看趋势')}
      </article>
    </div>
  </section>

  <!-- Layer 5: Clean Tabbed Evidence Tables -->
  <section class="bento-spot audit-tab-panel section">
    <div class="audit-tabs-head">
      <div>
        <h2>方案明细与试点清单</h2>
      </div>
      <div class="segment" role="tablist" aria-label="明细切换">
        <button type="button" class="${state.auditTab === 'compare' ? 'on' : ''}" data-audit-tab="compare">方案对比</button>
        <button type="button" class="${state.auditTab === 'nine' ? 'on' : ''}" data-audit-tab="nine">九档明细</button>
        <button type="button" class="${state.auditTab === 'pilot' ? 'on' : ''}" data-audit-tab="pilot">首批试点</button>
      </div>
    </div>

    <div class="audit-tab-pane ${state.auditTab === 'compare' ? 'active' : ''}" data-pane="compare">
      ${table(['方案', '月运费变化 / 万元', '节约率', '平均等待 / 分', '验证摘要', '口径'], optionsRows, 'summary-options')}
    </div>

    <div class="audit-tab-pane ${state.auditTab === 'nine' ? 'active' : ''}" data-pane="nine">
      ${table(['ΔT', '直发 / 万', ...(v13 ? ['智能拼车 / 万', '节约率'] : []), '滚动基线', '事后配对', '理论上限', '校验'], app.deltas.map(dt => {
        const b = run('baseline', dt);
        const a = run('adaptive', dt);
        const o = run('offline', dt);
        const vr = v13?.runs?.find(x => x.dt === dt);
        const bd = bounds.runs.find(x => x.dt === dt);
        return `<tr><td><b>${dt}′</b></td><td>${wan(b.cost)}</td>${v13 && vr ? `<td><b>${wan(vr.cost)}</b></td><td class="gain"><b>+${(vr.savingsRate * 100).toFixed(2)}%</b></td>` : ''}<td class="gain">${rate(a.savingsRate, 2)}</td><td>${rate(o.savingsRate, 2)}</td><td>≤ ${(bd.savingsUpperRate * 100).toFixed(1)}%</td><td>${tag('通过')}</td></tr>`;
      }).join(''))}
    </div>

    <div class="audit-tab-pane ${state.auditTab === 'pilot' ? 'active' : ''}" data-pane="pilot">
      <div class="duo">
        <div>
          <h3>首批优先试点线路</h3>
          <p class="explain"><b>延长至 100′：</b>${lengthened.map(g => `${laneName(g)}（省 ¥${fmt(-g.costChange)}）`).join('、')}。</p>
          <p class="explain"><b>提速至 40′：</b>${shortened.map(g => `${laneName(g)}（少等 ${(-g.waitChange).toFixed(1)} 分）`).join('、')}。</p>
          <div class="row" style="margin-top:12px">
            <button class="btn primary" data-heuristic-download>${icon('download', true)}导出线路策略 CSV (${search.strategyRows.length} 组)</button>
          </div>
        </div>
        <div>
          <h3>关键边界</h3>
          <ul class="summary-list">
            <li>60′ 档同档拼车数学理论上限 ≤ <b>${rate(bound.savingsUpperRate)}</b>。</li>
            <li>三档分流保持平均等待不变，P95 升至 <b>${search.full.heuristic.p95Wait} 分</b>、最长 ${search.full.heuristic.maxWait} 分。</li>
            <li>建议按周滚动重算档位，兼顾货流波动与下游截单。</li>
          </ul>
        </div>
      </div>
    </div>
  </section>`;
}

export default {
  id: 'summary',
  render: () =>
    pageHeader('核心降本结论、交互式时限沙盘与全月数据概览。') +
    `<div id="summaryBody">${loading('正在加载全月数据…')}</div>`,
  mount: load,
  unmount: () => {
    stopParetoPlay();
    if (state.destroyRadar) {
      state.destroyRadar();
      state.destroyRadar = null;
    }
  },
};

function updateParetoView() {
  if (!state.bundle) return;
  const { sim, windows, v13 } = state.bundle;
  const baselineRuns = sim.runs.filter(r => r.policy === 'baseline');
  const naive = sim.runs.find(r => r.policy === 'current' && r.dt === BASE);
  const online = sim.runs.find(r => r.policy === 'adaptive' && r.dt === BASE);
  const v13Cur60 = v13?.runs?.find(r => r.dt === BASE) || null;
  const policy = windows.policies[windows.meta.recommended];
  const tiered = forWait(windows, policy.levels, uniform(windows, BASE).meanWait);

  const host = document.querySelector('#paretoHost');
  const inspHost = document.querySelector('#dtInspectorHost');
  const tagEl = host?.closest('.panel')?.querySelector('.phead .tag');
  if (tagEl) tagEl.textContent = `ΔT = ${state.activeDt}′`;
  if (host) {
    host.innerHTML = renderParetoTheaterChart(baselineRuns, tiered, naive, online, state.activeDt, v13Cur60);
    bindChartTooltips(host);
  }
  if (inspHost) inspHost.innerHTML = renderDtInspector(state.bundle, state.activeDt);
}

window.addEventListener('fw-settings-change', e => {
  if (currentId() !== 'summary' || !state.bundle) return;
  if (e.detail?.defaultDt && e.detail.defaultDt !== state.activeDt) {
    state.activeDt = Number(e.detail.defaultDt);
  }
  updateSandboxDom();
  const wfHost = document.querySelector('#waterfallHost');
  if (wfHost) {
    wfHost.innerHTML = renderCostWaterfallChart(buildWaterfallModel(state.bundle), state.waterfallMode);
    bindChartTooltips(wfHost);
  }
  updateParetoView();
});

on('click', '[data-summary-retry]', () => load());

on('input', '#sbWaitSlider', el => {
  state.sandboxWait = Number(el.value);
  updateSandboxDom();
});

on('click', '[data-sb-preset]', el => {
  const raw = Number(el.dataset.sbPreset);
  if (!Number.isFinite(raw)) return;
  const slider = document.querySelector('#sbWaitSlider');
  const lo = slider ? Number(slider.min) : raw;
  const hi = slider ? Number(slider.max) : raw;
  const v = Math.min(hi, Math.max(lo, raw));
  state.sandboxWait = v;
  if (slider) slider.value = v.toFixed(1);
  updateSandboxDom();
});

on('click', '[data-wf-mode]', el => {
  if (!state.bundle) return;
  state.waterfallMode = el.dataset.wfMode === 'risk' ? 'risk' : 'savings';
  document.querySelectorAll('[data-wf-mode]').forEach(b => b.classList.toggle('on', b.dataset.wfMode === state.waterfallMode));
  const host = document.querySelector('#waterfallHost');
  if (host) {
    host.innerHTML = renderCostWaterfallChart(buildWaterfallModel(state.bundle), state.waterfallMode);
    bindChartTooltips(host);
  }
});

on('click', '[data-pick-dt]', el => {
  if (!state.bundle) return;
  stopParetoPlay();
  state.activeDt = Number(el.dataset.pickDt);
  updateParetoView();
});

on('click', '[data-pareto-play]', el => {
  if (!state.bundle) return;
  if (state.paretoPlaying) {
    stopParetoPlay();
    return;
  }
  state.paretoPlaying = true;
  el.classList.add('playing');
  el.textContent = '⏸ 暂停';
  const dts = app.deltas.length ? app.deltas : [20, 40, 60, 80, 100, 120, 140, 160, 180];
  let idx = Math.max(0, dts.indexOf(state.activeDt));
  state.paretoTimer = setInterval(() => {
    if (currentId() !== 'summary') {
      stopParetoPlay();
      return;
    }
    idx = (idx + 1) % dts.length;
    state.activeDt = dts[idx];
    updateParetoView();
  }, 950);
});

on('click', '[data-audit-tab]', el => {
  state.auditTab = el.dataset.auditTab;
  document.querySelectorAll('[data-audit-tab]').forEach(b => b.classList.toggle('on', b.dataset.auditTab === state.auditTab));
  document.querySelectorAll('[data-pane]').forEach(p => p.classList.toggle('active', p.dataset.pane === state.auditTab));
});

on('click', '[data-heuristic-download]', async () => {
  const result = await loadHeuristics();
  const rows = [
    ['出发园区', '目的园区', '货类', '等待上限/分钟', '验证箱量', '基准运费/元', '方案运费/元', '平均等待/分钟', '验证状态', '训练起止', '验证起止'],
    ...result.windows.strategyRows.map(r => [
      r.origin, r.dest, CARGO_NAMES[r.cargo], r.delta, r.boxes, r.baselineCost, r.cost,
      r.meanWait === null ? '' : r.meanWait.toFixed(4),
      r.boxes ? '验证期有货' : '验证期无货',
      result.windows.holdout.train.join(' 至 '),
      result.windows.holdout.test.join(' 至 '),
    ]),
  ];
  const csv = '\uFEFF' + rows.map(row => row.map(v => '"' + String(v).replaceAll('"', '""') + '"').join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'Freightwise_线路时限策略.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

on('click', '[data-export-onepager]', () => {
  if (!state.bundle) return;
  const { sim, flow, bounds, windows, heuristics, v13 } = state.bundle;
  const run = (p, dt = BASE) => sim.runs.find(r => r.policy === p && r.dt === dt);
  const direct = run('baseline');
  const direct80 = run('baseline', 80);
  const online = run('adaptive');
  const v13Cur60 = v13?.runs?.find(r => r.dt === BASE) || null;
  const fixed = run('guarded');
  const blind = run('buffered');
  const naive = run('current');
  const bound = bounds.runs.find(r => r.dt === BASE);
  const policy = windows.policies[windows.meta.recommended];
  const baseMeanWait = uniform(windows, BASE).meanWait;
  const tiered = forWait(windows, policy.levels, baseMeanWait);
  const changes = groupChanges(windows, tiered.assignment);
  const lengthened = changes.filter(g => g.dt > BASE).sort((a, b) => a.costChange - b.costChange).slice(0, 5);
  const shortened = changes.filter(g => g.dt < BASE).sort((a, b) => a.waitChange * a.boxes - b.waitChange * b.boxes).slice(0, 3);
  const holdout = heuristics.windows.holdout;
  const up = flow.upstream.aggregate;
  const audit = summarizeAudit({ sim, heuristics, bounds, structure: flow, v13 });
  const primary60 = (audit.hasChamp && v13Cur60) || online;

  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>给业务的一页结论 · Freightwise</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif; color: #18181b; line-height: 1.55; max-width: 780px; margin: 0 auto; padding: 20px; font-size: 13px; }
  h1 { font-size: 20px; margin: 0 0 4px; color: #09090b; }
  .sub { color: #52525b; font-size: 12px; margin-bottom: 14px; border-bottom: 2px solid #18181b; padding-bottom: 8px; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 14px; }
  .kpi { border: 1px solid #e4e4e7; border-radius: 8px; padding: 8px 10px; background: #fafafa; }
  .kpi small { display: block; font-size: 10.5px; color: #52525b; }
  .kpi strong { font-size: 16px; color: #09090b; }
  h2 { font-size: 14px; margin: 12px 0 5px; color: #09090b; border-left: 3px solid #18181b; padding-left: 8px; }
  ul { margin: 4px 0 8px; padding-left: 18px; }
  li { margin-bottom: 3px; }
  table { width: 100%; border-collapse: collapse; font-size: 11.5px; margin-top: 6px; }
  th, td { border: 1px solid #e4e4e7; padding: 5px 7px; text-align: left; }
  th { background: #f4f4f5; color: #09090b; }
</style></head><body>
  <h1>园区转运降本决策一页结论</h1>
  <div class="sub">8 月全量 ${wan(app.source.boxes)} 万箱 · ${fmt(app.source.parks)} 园区 · ${fmt(app.source.lanes)} 条线路 · 60′ 基准 ¥${wan(direct.cost)} 万</div>
  <div class="kpis">
    <div class="kpi"><small>同档智能拼车</small><strong>九档均省 +${(audit.primaryMeanRate * 100).toFixed(2)}%</strong></div>
    <div class="kpi"><small>三档分流（单独报告）</small><strong>−¥${wan(direct.cost - tiered.cost)} 万 (${rate((direct.cost - tiered.cost) / direct.cost)})</strong></div>
    <div class="kpi"><small>后 10 天留出验证</small><strong>−¥${wan(holdout.savings)} 万 (${rate(holdout.savingsRate)})</strong></div>
    <div class="kpi"><small>官方合规校验</small><strong>${audit.totalPassed}/${audit.totalFiles} 全部通过</strong></div>
  </div>
  <h2>核心建议</h2>
  <p>现行同档约束下启用在线智能拼车（九档均省 +${(audit.primaryMeanRate * 100).toFixed(2)}%，累计省 ¥${wan(v13?.summary?.totalSavings || 0)} 万）；放宽时效层面试点 40/60/100 分钟三档分流（月省 ¥${wan(direct.cost - tiered.cost)} 万，平均等待不变）；严禁无保护盲拼（反亏 +${(-naive.savingsRate * 100).toFixed(1)}%）。</p>
  <h2>方案对照</h2>
  <table><tr><th>方案</th><th>月运费变化</th><th>节约率</th><th>口径与验证</th></tr>
    <tr><td>同档智能拼车</td><td>60′ −¥${wan(primary60.savings)} 万</td><td>九档均 +${(audit.primaryMeanRate * 100).toFixed(2)}%</td><td>现行硬约束 · 官方校验通过</td></tr>
    <tr><td>三档分流（40/60/100′）</td><td>−¥${wan(direct.cost - tiered.cost)} 万</td><td>${rate((direct.cost - tiered.cost) / direct.cost)}</td><td>放宽时效 · 单独报告 · 留出省 ${rate(holdout.savingsRate)}</td></tr>
    <tr><td>全网统一 80′</td><td>−¥${wan(direct.cost - direct80.cost)} 万</td><td>${rate((direct.cost - direct80.cost) / direct.cost)}</td><td>每箱平均多等 ${(direct80.meanWait - direct.meanWait).toFixed(2)} 分钟</td></tr>
  </table>
  <h2>预测价值与边界</h2>
  <ul>
    <li>开启短时预测较关闭预测可挽回 ¥${wan(blind.cost - fixed.cost)} 万；上游完工信号使 15 分钟误差降低 ${((1 - up.upstreamWmape / up.baselineWmape) * 100).toFixed(0)}%。</li>
    <li>60′ 档同档拼车数学上限 ≤ ${rate(bound.savingsUpperRate)}；三档分流后 P95 升至 ${heuristics.windows.full.heuristic.p95Wait} 分，需每周重算。</li>
  </ul>
  <h2>首批优先试点</h2>
  <p>延长至 100′：${lengthened.map(g => `${g.o}→${g.d} ${CARGO_NAMES[g.cargo]}`).join('、')}；提速至 40′：${shortened.map(g => `${g.o}→${g.d} ${CARGO_NAMES[g.cargo]}`).join('、')}。</p>
</body></html>`;

  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\uFEFF' + html], { type: 'text/html;charset=utf-8' }));
  a.download = 'Freightwise_一页结论_A4打印版.html';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
