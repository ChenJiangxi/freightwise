// Flagship Executive SVG Data Visualizations:
// 1. Dual-Mode Cost-Stakes Waterfall Chart (Savings Bridge vs Blind-Pooling Risk Rescue)
// 2. Animated 2D "Wait × Cost × Tail Rate" Pareto Frontier Theater with Playhead
// 3. Live Interactive Flowing Sankey Stream (4,866M boxes across 40/60/100 tiers)
// 4. Interactive 9-Tier ΔT Curve, Radial Forecast Gauge, Cursor Spotlight & Kinetic Counters

import { esc, fmt } from './format.js';
import { getSettings } from './settings.js';

let tooltipEl = null;
let globalTipCleanupBound = false;

export function hideTooltip() {
  tooltipEl?.classList.remove('show');
}

function ensureTooltip() {
  if (!tooltipEl) {
    tooltipEl = document.createElement('div');
    tooltipEl.className = 'fw-tooltip';
    tooltipEl.setAttribute('role', 'status');
    document.body.appendChild(tooltipEl);
  }
  if (!globalTipCleanupBound) {
    globalTipCleanupBound = true;
    window.addEventListener('hashchange', hideTooltip);
    window.addEventListener('scroll', hideTooltip, true);
    document.addEventListener('pointerdown', hideTooltip);
  }
  return tooltipEl;
}

/** Attach hover glass tooltips for all [data-tip] elements. */
export function bindChartTooltips(root = document) {
  const tip = ensureTooltip();
  hideTooltip();
  root.querySelectorAll('[data-tip]').forEach(el => {
    if (el.dataset.tipBound) return;
    el.dataset.tipBound = '1';
    el.addEventListener('pointerenter', e => {
      tip.innerHTML = el.dataset.tip;
      tip.classList.add('show');
      positionTip(tip, e);
    });
    el.addEventListener('pointermove', e => positionTip(tip, e));
    el.addEventListener('pointerleave', hideTooltip);
    el.addEventListener('focusin', () => {
      const rect = el.getBoundingClientRect();
      tip.innerHTML = el.dataset.tip;
      tip.classList.add('show');
      positionTip(tip, { clientX: rect.left + rect.width / 2, clientY: rect.top });
    });
    el.addEventListener('focusout', hideTooltip);
    el.addEventListener('click', hideTooltip);
  });
}

function positionTip(tip, e) {
  const pad = 14;
  const w = tip.offsetWidth || 230;
  const h = tip.offsetHeight || 68;
  let x = e.clientX + pad;
  let y = e.clientY - h - 10;
  if (x + w > window.innerWidth - 12) x = e.clientX - w - pad;
  if (y < 12) y = e.clientY + pad;
  tip.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
}

/** Cursor-tracking SpotlightCard radial sheen for luxury bento panels & KPI cards. */
export function bindSpotlightCards(root = document) {
  if (!window.matchMedia('(hover: hover)').matches) return;
  root.querySelectorAll('.bento-spot').forEach(card => {
    if (card.dataset.spotBound) return;
    card.dataset.spotBound = '1';
    card.addEventListener('pointermove', e => {
      if (document.documentElement.dataset.spotlight === 'off') return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${(e.clientX - rect.left).toFixed(1)}px`);
      card.style.setProperty('--my', `${(e.clientY - rect.top).toFixed(1)}px`);
    });
  });
}

/** Smooth count-up animation for numbers marked with data-count (preserves zh-CN thousand separators). */
export function animateNumbers(root = document) {
  const reduce =
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.dataset.motion === 'reduced';
  const fmtNum = (val, decimals) =>
    val.toLocaleString('zh-CN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  root.querySelectorAll('[data-count]').forEach(el => {
    const target = Number(el.dataset.count);
    const decimals = Number(el.dataset.decimals || 0);
    const prefix = el.dataset.prefix || '';
    if (!Number.isFinite(target)) return;
    if (reduce) {
      el.textContent = prefix + fmtNum(target, decimals);
      return;
    }
    const start = performance.now();
    const duration = 680;
    const step = now => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = prefix + fmtNum(target * eased, decimals);
      if (p < 1) requestAnimationFrame(step);
      else el.textContent = prefix + fmtNum(target, decimals);
    };
    requestAnimationFrame(step);
  });
}

function fmtMoneyVal(yuan, signed = false) {
  const { currencyUnit } = getSettings();
  const sign = signed ? (yuan > 0 ? '+' : yuan < 0 ? '−' : '') : yuan < 0 ? '−' : '';
  const abs = Math.abs(yuan);
  if (currencyUnit === 'yuan') {
    return `${sign}¥${Math.round(abs).toLocaleString('zh-CN')}`;
  }
  return `${sign}¥${(abs / 10000).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}万`;
}

/**
 * Showpiece 1: Dual-Mode Executive Cost-Stakes Waterfall SVG.
 * mode = 'savings' (How 40/60/100 walks 3,068.11万 -> 2,847.00万 with zero wait increase)
 * mode = 'risk'    (How blind pooling explodes +1,459.18万 and forecast guard rescues −1,348.61万)
 */
export function renderCostWaterfallChart(model, mode = 'savings') {
  const W = 600;
  const H = 314;
  const pad = { l: 58, r: 18, t: 62, b: 64 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const isRisk = mode === 'risk';
  const baseWan = model.baseCost / 10000;
  const save100Wan = Math.abs(model.save100Cost) / 10000;
  const add40Wan = Math.abs(model.add40Cost) / 10000;
  const tieredWan = model.tieredCost / 10000;
  const naiveWan = model.naiveCost / 10000;
  const bufferedWan = model.bufferedCost / 10000;
  const guardedWan = model.guardedCost / 10000;
  const adaptiveWan = model.adaptiveCost / 10000;
  const hasV13 = Number.isFinite(model.v13Cost);
  const v13Wan = hasV13 ? model.v13Cost / 10000 : adaptiveWan;

  const seriesVals = isRisk
    ? [baseWan, naiveWan, bufferedWan, guardedWan, hasV13 ? v13Wan : adaptiveWan]
    : [baseWan, baseWan - save100Wan, tieredWan];
  const minVal = Math.min(...seriesVals);
  const maxVal = Math.max(...seriesVals);
  const stepUnit = isRisk ? 500 : 200;
  const yMin = Math.max(0, Math.floor((minVal * 0.86) / stepUnit) * stepUnit);
  const yMax = Math.ceil((maxVal * 1.06) / stepUnit) * stepUnit;
  const yOf = v => pad.t + ((yMax - v) / Math.max(1, yMax - yMin)) * plotH;

  // 100% Arithmetically Closed Risk-to-Breakthrough Chain:
  // base + (naive-base) + (buffered-naive) + (guarded-buffered) + (v13-guarded) === v13Cost
  const bars = isRisk
    ? [
        {
          label: '60′基准',
          sub: '全部直发',
          from: yMin,
          to: baseWan,
          topVal: fmtMoneyVal(model.baseCost),
          kind: 'base',
          bridgeTo: baseWan,
          tip: `<b>8月 60 分钟统一直发基准</b><br>总运费：${fmtMoneyVal(model.baseCost)}<br>尾车占比：${model.tailRate60}%，作为全部对照起点`,
        },
        {
          label: '盲目拼车',
          sub: `+${model.naiveRatePct}% 陷阱`,
          from: baseWan,
          to: naiveWan,
          topVal: fmtMoneyVal(model.naiveCost - model.baseCost, true),
          kind: 'loss',
          bridgeTo: naiveWan,
          tip: `<b>反例警示：盲目“有货就拼” (current)</b><br>增支：<b>${fmtMoneyVal(model.naiveCost - model.baseCost, true)}（+${model.naiveRatePct}%）</b>，总成本升至 ${fmtMoneyVal(model.naiveCost)}`,
        },
        {
          label: '10%门槛',
          sub: '无预测 buffered',
          from: naiveWan,
          to: bufferedWan,
          topVal: fmtMoneyVal(model.bufferedCost - model.naiveCost, true),
          kind: 'tradeoff',
          bridgeTo: bufferedWan,
          tip: `<b>仅加 10% 费用保护门槛（关预测 buffered）</b><br>相对盲拼少亏 ${fmtMoneyVal(model.naiveCost - model.bufferedCost)}，但无预测仍高达 ${fmtMoneyVal(model.bufferedCost)}`,
        },
        {
          label: '开速率预测',
          sub: '消融救回',
          from: bufferedWan,
          to: guardedWan,
          topVal: fmtMoneyVal(model.guardedCost - model.bufferedCost, true),
          kind: 'gain',
          bridgeTo: guardedWan,
          tip: `<b>开启 60′ 历史速率预测（guarded vs buffered）</b><br>纯预测消融直接挽回 <b>${fmtMoneyVal(model.forecastRescueCost)}</b>，成本骤降至 ${fmtMoneyVal(model.guardedCost)}`,
        },
        ...(hasV13
          ? [
              {
                label: '神经运筹跃迁',
                sub: 'V13 三路突破',
                from: guardedWan,
                to: v13Wan,
                topVal: fmtMoneyVal(model.v13Cost - model.guardedCost, true),
                kind: 'gain',
                bridgeTo: v13Wan,
                tip: `<b>规则保护 → 神经运筹 V13 终版跃迁</b><br>叠加无偏冷启动短临预测、在途装货与精确耦合八头价值网络，60′ 档再降本 <b>${fmtMoneyVal(model.guardedCost - model.v13Cost)}</b>`,
              },
              {
                label: 'V13 终版',
                sub: `9档均省+${model.v13MeanPct}%`,
                from: yMin,
                to: v13Wan,
                topVal: fmtMoneyVal(model.v13Cost),
                badge: `60′ 净省 ${fmtMoneyVal(model.v13Save)} (−${model.v13RatePct}%)`,
                kind: 'final',
                tip: `<b>同档冠军主策略 neural_or_v13（零外部历史 · 官方双认证）</b><br>60′ 档总运费 ${fmtMoneyVal(model.v13Cost)}，净省 <b>${fmtMoneyVal(model.v13Save)}（−${model.v13RatePct}%）</b>；九档均省 <b>+${model.v13MeanPct}%</b>（原主线 ${model.meanOnlinePct}% 的 5.33×）`,
              },
            ]
          : [
              {
                label: '滚动主策略',
                sub: `九档均省${model.meanOnlinePct}%`,
                from: yMin,
                to: adaptiveWan,
                topVal: fmtMoneyVal(model.adaptiveCost),
                badge: `60′ 净省 ${fmtMoneyVal(model.adaptiveSave)}`,
                kind: 'final',
                tip: `<b>默认参赛主策略 adaptive（周滚动校准防过拟合）</b><br>相对固定 guarded 仅微调 ${fmtMoneyVal(model.adaptiveCost - model.guardedCost, true)}，全九档零负节省、均省 <b>${model.meanOnlinePct}%</b>`,
              },
            ]),
      ]
    : [
        {
          label: '8月60′基准',
          sub: '一刀切统一时限',
          from: yMin,
          to: baseWan,
          topVal: fmtMoneyVal(model.baseCost),
          kind: 'base',
          bridgeTo: baseWan,
          tip: `<b>8月 60 分钟统一直发基准</b><br>全月运费：${fmtMoneyVal(model.baseCost)}<br>均等 ${model.baseMeanWait.toFixed(2)} 分钟，尾车率 ${model.tailRate60}%`,
        },
        {
          label: '100′ 稀疏线攒满',
          sub: `${model.g100Count}组 · ${fmt(model.t100Delta)}趟`,
          from: baseWan,
          to: baseWan - save100Wan,
          topVal: fmtMoneyVal(model.save100Cost, true),
          kind: 'gain',
          bridgeTo: baseWan - save100Wan,
          tip: `<b>100 分钟攒满档（主力省钱引擎）</b><br>覆盖 ${model.g100Count} 组低载稀疏线，减少 <b>${fmt(Math.abs(model.t100Delta))} 趟</b>尾车<br>单项释放运费 <b>${fmtMoneyVal(model.save100Cost, true)}</b>`,
        },
        {
          label: '40′ 高频线提速',
          sub: `${model.g40Count}组 · +${fmt(model.t40Delta)}趟`,
          from: baseWan - save100Wan,
          to: tieredWan,
          topVal: fmtMoneyVal(model.add40Cost, true),
          kind: 'tradeoff',
          bridgeTo: tieredWan,
          tip: `<b>40 分钟极速档（换回等待预算）</b><br>覆盖 ${model.g40Count} 组高频干线，缩短等待以对冲全网平均等待<br>增加发车 ${fmt(model.t40Delta)} 趟，投入 <b>${fmtMoneyVal(model.add40Cost, true)}</b>`,
        },
        {
          label: '三档换档净账单',
          sub: '平均等待不增',
          from: yMin,
          to: tieredWan,
          topVal: fmtMoneyVal(model.tieredCost),
          badge: `净省 ${fmtMoneyVal(model.baseCost - model.tieredCost)} (−${model.tierRatePct}%)`,
          kind: 'final',
          tip: `<b>40/60/100 换档搜索商业主建议（单独报告）</b><br>月总运费：${fmtMoneyVal(model.tieredCost)}，净省 <b>${fmtMoneyVal(model.baseCost - model.tieredCost)}（${model.tierRatePct}%）</b><br>平均等待 ${model.tieredMeanWait.toFixed(2)} 分（不超基准）；后 10 天留出实省 ${model.holdoutRatePct}%`,
        },
      ];

  const colW = plotW / bars.length;
  const barW = Math.min(isRisk ? 52 : 76, colW * 0.56);

  const ticks = [];
  for (let v = yMin; v <= yMax; v += stepUnit) ticks.push(v);
  if (ticks.length > 6) {
    const stride = Math.ceil(ticks.length / 5);
    const slim = ticks.filter((_, idx) => idx % stride === 0);
    ticks.length = 0;
    ticks.push(...slim);
  }
  const isYuan = getSettings().currencyUnit === 'yuan';
  const gridSvg = ticks
    .map(t => {
      const yy = yOf(t).toFixed(1);
      const lbl = isYuan ? `${fmt(t * 10000)}` : `${fmt(t)}万`;
      return `<line x1="${pad.l}" y1="${yy}" x2="${W - pad.r}" y2="${yy}" stroke="var(--chart-grid)" stroke-dasharray="3 4" />
        <text x="${pad.l - 8}" y="${Number(yy) + 4}" text-anchor="end" class="viz-axis-txt">${lbl}</text>`;
    })
    .join('');

  // Connector bridges between consecutive waterfall steps
  const bridgesSvg = bars
    .slice(0, -1)
    .map((b, i) => {
      const x1 = pad.l + i * colW + colW * 0.5 + barW * 0.5;
      const x2 = pad.l + (i + 1) * colW + colW * 0.5 - barW * 0.5;
      const yy = yOf(b.bridgeTo).toFixed(1);
      return `<line x1="${x1.toFixed(1)}" y1="${yy}" x2="${x2.toFixed(1)}" y2="${yy}" stroke="var(--chart-axis)" stroke-width="1.2" stroke-dasharray="4 3" opacity="0.7" />`;
    })
    .join('');

  const barsSvg = bars
    .map((b, i) => {
      const cx = pad.l + i * colW + colW * 0.5;
      const x0 = cx - barW * 0.5;
      const yTop = yOf(Math.max(b.from, b.to));
      const yBot = yOf(Math.min(b.from, b.to));
      const h = Math.max(8, yBot - yTop);
      const fillId =
        b.kind === 'gain'
          ? 'url(#wfGain)'
          : b.kind === 'loss'
            ? 'url(#wfLoss)'
            : b.kind === 'tradeoff'
              ? 'url(#wfAmber)'
              : b.kind === 'final'
                ? 'url(#wfFinal)'
                : 'url(#wfBase)';
      const valColor =
        b.kind === 'gain'
          ? 'var(--gain)'
          : b.kind === 'loss'
            ? 'var(--loss)'
            : b.kind === 'tradeoff'
              ? 'var(--orange)'
              : b.kind === 'final'
                ? 'var(--teal)'
                : 'var(--ink-strong)';
      const isGround = b.kind === 'base' || b.kind === 'final';
      const breakMark = isGround
        ? `<path d="M${(x0 - 2).toFixed(1)} ${(H - pad.b - 9).toFixed(1)} l8 -4 l8 5 l8 -5 l8 5 l8 -5 l8 5 l8 -5 l8 4" fill="none" stroke="var(--surface)" stroke-width="3" opacity="0.85"/>`
        : '';
      const badgeSvg = b.badge
        ? (() => {
            const bx = Math.min(W - pad.r - 82, Math.max(pad.l + 82, cx));
            const by = Math.max(20, yTop - 44);
            return `<g transform="translate(${bx.toFixed(1)}, ${by.toFixed(1)})">
              <rect x="-82" y="-11" width="164" height="20" rx="10" fill="var(--tag-bg)" stroke="var(--teal)" stroke-width="1.1"/>
              <text x="0" y="2.5" text-anchor="middle" font-size="10" font-weight="700" font-family="var(--font-num)" fill="var(--teal)">${esc(b.badge)}</text>
            </g>`;
          })()
        : '';

      return `<g class="wf-col" tabindex="0" role="group" data-tip="${esc(b.tip)}" style="animation-delay:${i * 90}ms">
        <rect x="${x0.toFixed(1)}" y="${yTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="7" fill="${fillId}" class="wf-bar" />
        ${breakMark}
        ${badgeSvg}
        <text x="${cx.toFixed(1)}" y="${(yTop - 8).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="760" fill="${valColor}" font-family="var(--font-num)">${esc(b.topVal)}</text>
        <text x="${cx.toFixed(1)}" y="${H - pad.b + 19}" text-anchor="middle" font-size="12" font-weight="680" fill="var(--ink-strong)">${esc(b.label)}</text>
        <text x="${cx.toFixed(1)}" y="${H - pad.b + 35}" text-anchor="middle" font-size="10.5" fill="var(--muted)">${esc(b.sub)}</text>
      </g>`;
    })
    .join('');

  return `<svg class="wf-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="月度运费拆解与利害关系瀑布流">
    <defs>
      <linearGradient id="wfBase" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#64748b" stop-opacity="0.9"/><stop offset="100%" stop-color="#334155" stop-opacity="0.72"/></linearGradient>
      <linearGradient id="wfGain" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#10e5b2"/><stop offset="100%" stop-color="#05967e"/></linearGradient>
      <linearGradient id="wfAmber" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fbbf24"/><stop offset="100%" stop-color="#d97706"/></linearGradient>
      <linearGradient id="wfLoss" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fb7185"/><stop offset="100%" stop-color="#e11d48"/></linearGradient>
      <linearGradient id="wfFinal" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--cyan)"/><stop offset="100%" stop-color="var(--teal)"/></linearGradient>
    </defs>
    ${gridSvg}
    <line x1="${pad.l}" y1="${H - pad.b}" x2="${W - pad.r}" y2="${H - pad.b}" stroke="var(--line)" stroke-width="1.2" />
    ${bridgesSvg}
    ${barsSvg}
    <text x="${W - pad.r}" y="${H - 5}" text-anchor="end" font-size="10" fill="var(--faint)">注：纵轴自 ${fmt(yMin)} 万起绘（含断轴标识）以清晰呈现各决策环节差额，全部加减严格闭环</text>
  </svg>`;
}

/**
 * Showpiece 2: Animated 2D "Wait Time × Monthly Cost × Tail Rate" Pareto Frontier Theater.
 * Plots all 9 uniform ΔT tiers (bubble radius = tail rate), the 40/60/100 Pareto Breakthrough Star,
 * and the Blind Pooling Danger Point floating above!
 */
export function renderParetoTheaterChart(baselineRuns, tieredPoint, naivePoint, adaptiveRun60, activeDt = 60, v13Run60 = null) {
  const W = 600;
  const H = 294;
  const pad = { l: 54, r: 24, t: 30, b: 40 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const sorted = [...baselineRuns].sort((a, b) => a.dt - b.dt);
  const minW = Math.max(0, Math.floor(Math.min(...sorted.map(r => r.meanWait)) - 5));
  const maxW = Math.ceil(Math.max(...sorted.map(r => r.meanWait)) + 6);
  const minC = 1400;
  const maxC = Math.ceil((Math.max(...sorted.map(r => r.cost / 10000), naivePoint.cost / 10000) + 450) / 500) * 500;

  const xOf = w => pad.l + ((w - minW) / (maxW - minW)) * plotW;
  const yOf = cWan => pad.t + ((maxC - cWan) / (maxC - minC)) * plotH;

  const linePath = sorted
    .map((r, i) => `${i ? 'L' : 'M'}${xOf(r.meanWait).toFixed(1)} ${yOf(r.cost / 10000).toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L${xOf(sorted.at(-1).meanWait).toFixed(1)} ${yOf(minC).toFixed(1)} L${xOf(sorted[0].meanWait).toFixed(1)} ${yOf(minC).toFixed(1)} Z`;

  const yTicks = [2000, 3000, 4000, 5000, 6000].filter(v => v >= minC && v <= maxC);
  const xTicks = [10, 20, 30, 40, 50].filter(v => v >= minW && v <= maxW);

  const gridSvg = [
    ...yTicks.map(v => {
      const yy = yOf(v).toFixed(1);
      return `<line x1="${pad.l}" y1="${yy}" x2="${W - pad.r}" y2="${yy}" stroke="var(--chart-grid)" stroke-dasharray="3 4" />
        <text x="${pad.l - 8}" y="${Number(yy) + 4}" text-anchor="end" class="viz-axis-txt">${v}万</text>`;
    }),
    ...xTicks.map(v => {
      const xx = xOf(v).toFixed(1);
      return `<line x1="${xx}" y1="${pad.t}" x2="${xx}" y2="${H - pad.b}" stroke="var(--chart-grid)" stroke-dasharray="2 5" opacity="0.55" />
        <text x="${xx}" y="${H - pad.b + 16}" text-anchor="middle" class="viz-axis-txt">${v}分</text>`;
    }),
  ].join('');

  const r60 = sorted.find(r => r.dt === 60) || sorted[2];
  const x60 = xOf(r60.meanWait);
  const y60 = yOf(r60.cost / 10000);
  const xTier = xOf(tieredPoint.meanWait);
  const yTier = yOf(tieredPoint.cost / 10000);
  const xNaive = xOf(naivePoint.meanWait);
  const yNaive = yOf(naivePoint.cost / 10000);

  // Bubbles for all 9 ΔT tiers
  const bubblesSvg = sorted
    .map(r => {
      const cx = xOf(r.meanWait);
      const cy = yOf(r.cost / 10000);
      const tailPct = r.trips ? (r.tails / r.trips) * 100 : 0;
      const rad = 4.5 + (tailPct / 100) * 7.5; // radius proportional to tail rate!
      const isPin = r.dt === activeDt;
      const fill = tailPct > 75 ? '#f59e0b' : tailPct > 50 ? '#00d8ff' : '#10e5b2';
      const diff60 = r.cost - r60.cost;
      const tip = `<b>统一 ΔT = ${r.dt} 分钟档（点击聚焦）</b><br>月度总运费：<b>${fmtMoneyVal(r.cost)}</b>（较 60′ ${fmtMoneyVal(diff60, true)}）<br>每箱平均等待：<b>${r.meanWait.toFixed(2)} 分钟</b><br>尾车占比：<b>${tailPct.toFixed(1)}%</b> · 平均满载率：<b>${(r.avgLoad * 100).toFixed(1)}%</b>`;
      const showLbl = r.dt === 20 || r.dt === 40 || r.dt === 60 || r.dt === 80 || r.dt === 120 || r.dt === 180 || isPin;
      return `<g class="pt-node ${isPin ? 'pinned' : ''}" data-pick-dt="${r.dt}" data-tip="${esc(tip)}" tabindex="0" role="button" aria-label="聚焦 ${r.dt} 分钟档">
        ${isPin ? `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(rad + 8).toFixed(1)}" fill="none" stroke="var(--teal)" stroke-width="1.8" class="pt-pulse-ring" />` : ''}
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rad.toFixed(1)}" fill="${fill}" fill-opacity="${isPin ? 0.92 : 0.72}" stroke="#ffffff" stroke-width="${isPin ? 2.2 : 1.2}" />
        ${showLbl ? `<text x="${cx.toFixed(1)}" y="${(cy - rad - 5).toFixed(1)}" text-anchor="middle" font-size="${isPin ? 11.5 : 10}" font-weight="${isPin ? 800 : 620}" fill="${isPin ? 'var(--teal)' : 'var(--ink)'}">${r.dt}′</text>` : ''}
      </g>`;
    })
    .join('');

  // Danger Callout: Blind Pooling floating high above (100% dynamic loss rate)
  const naiveLossWan = ((naivePoint.cost - r60.cost) / 10000).toFixed(1);
  const naiveRatePct = (((naivePoint.cost - r60.cost) / r60.cost) * 100).toFixed(1);
  const naiveSvg = `<g class="pt-special" tabindex="0" role="group" data-tip="${esc(`<b>反例红线：60′ 盲目「有货就拼」</b><br>总运费飙升至 ${fmtMoneyVal(naivePoint.cost)}（多花 +¥${naiveLossWan} 万 / +${naiveRatePct}%！）<br>位于前沿曲线上方，属于严格劣解`)}">
    <line x1="${x60.toFixed(1)}" y1="${(y60 - 8).toFixed(1)}" x2="${xNaive.toFixed(1)}" y2="${(yNaive + 8).toFixed(1)}" stroke="var(--loss)" stroke-width="1.6" stroke-dasharray="4 3" />
    <circle cx="${xNaive.toFixed(1)}" cy="${yNaive.toFixed(1)}" r="7" fill="var(--loss)" stroke="var(--surface)" stroke-width="2" />
    <g transform="translate(${(xNaive + 12).toFixed(1)}, ${(yNaive + 4).toFixed(1)})">
      <rect x="0" y="-13" width="194" height="22" rx="6" fill="var(--surface)" stroke="var(--loss)" stroke-width="1.1" />
      <text x="9" y="2" font-size="10.4" font-weight="700" font-family="var(--font-num)" fill="var(--loss)">▲ 盲拼暴亏 +¥${naiveLossWan}万 (+${naiveRatePct}%)</text>
    </g>
  </g>`;

  // Primary Online Champion Marker (V13 60′ or fallback adaptive 60′) explicitly plotted on the Pareto stage
  const champRun60 = v13Run60 || adaptiveRun60;
  const adaptiveSvg = champRun60
    ? (() => {
        const ax = xOf(champRun60.meanWait ?? r60.meanWait);
        const ay = yOf(champRun60.cost / 10000);
        const isV13 = Boolean(v13Run60);
        const saveWan = ((r60.cost - champRun60.cost) / 10000).toFixed(2);
        const aTip = esc(
          isV13
            ? `<b>同档冠军：神经运筹 V13（ΔT=60′ · 严守 7 项硬约束）</b><br>总运费 <b>${fmtMoneyVal(champRun60.cost)}</b>，平均等待 <b>${champRun60.meanWait.toFixed(2)} 分</b>（略短于直发 23.62′）<br>同档净省 <b>${fmtMoneyVal(champRun60.savings)}（+${(champRun60.savingsRate * 100).toFixed(3)}%）</b>，不放宽时效即击穿前沿！`
            : `<b>同档默认主策略 adaptive（ΔT=60′）</b><br>严格遵守现行 7 项硬约束，总运费 <b>${fmtMoneyVal(champRun60.cost)}</b><br>当前档净省 <b>${fmtMoneyVal(champRun60.savings)}</b>（+${(champRun60.savingsRate * 100).toFixed(3)}%）`,
        );
        const v13Callout = isV13
          ? (() => {
              const px = Math.min(W - pad.r - 186, ax + 34);
              const py = Math.max(pad.t + 16, ay - 22);
              return `<path d="M${(ax + 7).toFixed(1)} ${(ay - 3).toFixed(1)} L${(px - 8).toFixed(1)} ${py.toFixed(1)} L${px.toFixed(1)} ${py.toFixed(1)}" fill="none" stroke="var(--violet)" stroke-width="1.3" opacity="0.88" />
                <g transform="translate(${px.toFixed(1)}, ${py.toFixed(1)})">
                  <rect x="0" y="-12" width="184" height="22" rx="6" fill="var(--surface)" stroke="var(--violet)" stroke-width="1.3" />
                  <text x="9" y="2.5" font-size="10.2" font-weight="700" font-family="var(--font-num)" fill="var(--violet)">◆ 同档 V13 60′ −¥${saveWan}万</text>
                </g>`;
            })()
          : '';
        return `<g class="pt-special" tabindex="0" role="group" data-tip="${aTip}">
          ${v13Callout}
          <polygon points="${ax.toFixed(1)},${(ay - 7.5).toFixed(1)} ${(ax + 7.5).toFixed(1)},${ay.toFixed(1)} ${ax.toFixed(1)},${(ay + 7.5).toFixed(1)} ${(ax - 7.5).toFixed(1)},${ay.toFixed(1)}" fill="var(--violet)" stroke="var(--surface)" stroke-width="2" />
        </g>`;
      })()
    : '';

  // Breakthrough Star: 40/60/100 Tiered Search strictly BELOW 60′ curve — high-contrast var(--teal) for WCAG AA!
  const tierSaveWan = ((r60.cost - tieredPoint.cost) / 10000).toFixed(2);
  const tierRatePct = (((r60.cost - tieredPoint.cost) / r60.cost) * 100).toFixed(2);
  const pillX = Math.max(pad.l + 8, xTier - 186);
  const pillY = Math.min(H - pad.b - 26, yTier + 30);
  const tierSvg = `<g class="pt-special" tabindex="0" role="group" data-tip="${esc(`<b>帕累托突破：40/60/100 三档换档最优解</b><br>保持全网平均等待 ${tieredPoint.meanWait.toFixed(2)} 分不变，直接击穿统一时限前沿！<br>净省 ${fmtMoneyVal(r60.cost - tieredPoint.cost)}（−${tierRatePct}%）`)}">
    <line x1="${x60.toFixed(1)}" y1="${(y60 + 7).toFixed(1)}" x2="${xTier.toFixed(1)}" y2="${(yTier - 7).toFixed(1)}" stroke="var(--teal)" stroke-width="2" stroke-dasharray="3 2" />
    <path d="M${xTier.toFixed(1)} ${(yTier + 7).toFixed(1)} L${(xTier - 14).toFixed(1)} ${pillY.toFixed(1)} L${(pillX + 168).toFixed(1)} ${pillY.toFixed(1)}" fill="none" stroke="var(--teal)" stroke-width="1.3" opacity="0.85" />
    <circle cx="${xTier.toFixed(1)}" cy="${yTier.toFixed(1)}" r="7" fill="var(--teal)" stroke="var(--surface)" stroke-width="2.2" />
    <g transform="translate(${pillX.toFixed(1)}, ${pillY.toFixed(1)})">
      <rect x="0" y="-12" width="168" height="22" rx="6" fill="var(--surface)" stroke="var(--teal)" stroke-width="1.3" />
      <text x="8" y="2.5" font-size="10.4" font-weight="760" fill="var(--teal)">★ 三档击穿前沿 −¥${tierSaveWan}万</text>
    </g>
  </g>`;

  return `<svg class="pareto-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="时效与成本二维帕累托前沿剧场">
    <defs>
      <linearGradient id="paretoGlow" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#f59e0b"/>
        <stop offset="45%" stop-color="#00d8ff"/>
        <stop offset="100%" stop-color="#10e5b2"/>
      </linearGradient>
      <linearGradient id="paretoArea" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#00d8ff" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="#10e5b2" stop-opacity="0.01"/>
      </linearGradient>
      <radialGradient id="sweetSpot" cx="0%" cy="100%" r="75%">
        <stop offset="0%" stop-color="#10e5b2" stop-opacity="0.14"/>
        <stop offset="100%" stop-color="#10e5b2" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect x="${pad.l}" y="${pad.t}" width="${plotW}" height="${plotH}" fill="url(#sweetSpot)" rx="6" />
    ${gridSvg}
    <text x="${pad.l + 8}" y="${H - pad.b - 8}" font-size="10.5" font-weight="650" fill="var(--teal)" opacity="0.88">↙ 理想高效区（等得更短 + 花得更少）</text>
    <text x="${W - pad.r}" y="${H - 6}" text-anchor="end" font-size="10.5" fill="var(--muted)">全网平均每箱等待时长（分钟）→ 气泡=尾车率 · ◆ 紫菱=${v13Run60 ? '同档V13 60′' : '60′主策略'} · ★ 青星=三档换档</text>
    <path d="${areaPath}" fill="url(#paretoArea)" />
    <path d="${linePath}" fill="none" stroke="url(#paretoGlow)" stroke-width="3" class="viz-draw-line" style="--dash-len:1000" />
    ${naiveSvg}
    ${tierSvg}
    ${bubblesSvg}
    ${adaptiveSvg}
  </svg>`;
}

/**
 * Showpiece 3: Live Animated Flowing Sankey Stream (4,866M boxes dynamically routing across 40/60/100 tiers).
 * Morphs ribbon heights, share badges, and yuan/wan deltas IN REAL TIME as user drags waiting budget slider!
 */
export function renderLiveSankeyChart(tiers, totalBoxes) {
  const W = 620;
  const H = 204;
  const leftX = 16;
  const leftW = 18;
  const rightX = 398;
  const rightW = 14;
  const topY = 18;
  const availH = 168;
  const palette = [
    { c: '#00d8ff', grad: 'skGrad0', tag: '高频提速 · 换出等待预算' },
    { c: '#60a5fa', grad: 'skGrad1', tag: '稳态保持 · 维持 60′ 基准' },
    { c: '#10e5b2', grad: 'skGrad2', tag: '稀疏攒满 · 主力省钱引擎' },
  ];

  let srcY = topY;
  const dstGap = 14;
  const dstAvail = availH - dstGap * (tiers.length - 1);
  // Give each right target node a readable minimum visual height while remaining proportional
  const shares = tiers.map(t => (totalBoxes ? t.boxes / totalBoxes : 0));
  const rawHeights = shares.map(s => Math.max(26, s * dstAvail));
  const rawSum = rawHeights.reduce((a, b) => a + b, 0) || 1;
  const dstHeights = rawHeights.map(h => (h / rawSum) * dstAvail);

  let dstY = topY;
  const streamsSvg = tiers
    .map((t, i) => {
      const share = shares[i];
      const sh = Math.max(4, share * availH);
      const dh = dstHeights[i];
      const y1Top = srcY;
      const y1Bot = srcY + sh;
      const y2Top = dstY;
      const y2Bot = dstY + dh;
      srcY += sh;
      dstY += dh + dstGap;

      const x1 = leftX + leftW;
      const x2 = rightX;
      const cx1 = x1 + (x2 - x1) * 0.48;
      const cx2 = x1 + (x2 - x1) * 0.54;

      const ribbonPath = `M${x1} ${y1Top.toFixed(1)} C${cx1.toFixed(1)} ${y1Top.toFixed(1)}, ${cx2.toFixed(1)} ${y2Top.toFixed(1)}, ${x2} ${y2Top.toFixed(1)} L${x2} ${y2Bot.toFixed(1)} C${cx2.toFixed(1)} ${y2Bot.toFixed(1)}, ${cx1.toFixed(1)} ${y1Bot.toFixed(1)}, ${x1} ${y1Bot.toFixed(1)} Z`;
      const midPath = `M${x1} ${((y1Top + y1Bot) / 2).toFixed(1)} C${cx1.toFixed(1)} ${((y1Top + y1Bot) / 2).toFixed(1)}, ${cx2.toFixed(1)} ${((y2Top + y2Bot) / 2).toFixed(1)}, ${x2} ${((y2Top + y2Bot) / 2).toFixed(1)}`;

      const p = palette[i % palette.length];
      const deltaCost = t.costChange || 0;
      const deltaColor = deltaCost < -1000 ? 'var(--gain)' : deltaCost > 1000 ? 'var(--orange)' : 'var(--muted)';
      const deltaText = Math.abs(deltaCost) < 100 ? '¥0（维持）' : fmtMoneyVal(deltaCost, true);
      const midY = (y2Top + y2Bot) / 2;
      const tip = `<b>${t.dt} 分钟档（${p.tag}）</b><br>分配箱量：<b>${(t.boxes / 10000).toFixed(1)} 万箱（${(share * 100).toFixed(1)}%）</b><br>涉及线路×货类：<b>${t.groups} 组</b><br>相对统一 60′ 运费变化：<b>${deltaText}</b>`;

      return `<g class="sk-stream" tabindex="0" role="group" data-tip="${esc(tip)}">
        <path d="${ribbonPath}" fill="url(#${p.grad})" opacity="0.62" class="sk-ribbon" />
        ${share > 0.01 ? `<path d="${midPath}" fill="none" stroke="${p.c}" stroke-width="${Math.min(3.6, Math.max(1.6, share * 5.2)).toFixed(1)}" stroke-dasharray="7 11" class="sk-flow-line" />` : ''}
        <rect x="${rightX}" y="${y2Top.toFixed(1)}" width="${rightW}" height="${dh.toFixed(1)}" rx="4" fill="${p.c}" />
        <text x="${rightX + rightW + 10}" y="${(midY - 3).toFixed(1)}" font-size="12.5" font-weight="740" fill="var(--ink-strong)">${t.dt}′ 档 · ${(share * 100).toFixed(1)}%</text>
        <text x="${rightX + rightW + 10}" y="${(midY + 12).toFixed(1)}" font-size="11" font-weight="650" fill="${deltaColor}">${esc(deltaText)} · ${t.groups} 组</text>
      </g>`;
    })
    .join('');

  return `<div class="sankey-card">
    <div class="sankey-head">
      <span>全网 ${(totalBoxes / 10000).toFixed(1)} 万箱实时分流桑基图（拖动左侧滑块实时形变）</span>
      <span class="sankey-live-tag">● 动态光流实时重算</span>
    </div>
    <svg class="sankey-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="三档时限箱量与费用实时流向桑基图">
      <defs>
        <linearGradient id="skSrcGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--cyan)"/><stop offset="100%" stop-color="var(--teal)"/></linearGradient>
        <linearGradient id="skGrad0" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#00d8ff" stop-opacity="0.7"/><stop offset="100%" stop-color="#00d8ff" stop-opacity="0.22"/></linearGradient>
        <linearGradient id="skGrad1" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#60a5fa" stop-opacity="0.65"/><stop offset="100%" stop-color="#60a5fa" stop-opacity="0.2"/></linearGradient>
        <linearGradient id="skGrad2" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#10e5b2" stop-opacity="0.8"/><stop offset="100%" stop-color="#10e5b2" stop-opacity="0.28"/></linearGradient>
      </defs>
      <rect x="${leftX}" y="${topY}" width="${leftW}" height="${availH}" rx="6" fill="url(#skSrcGrad)" opacity="0.9" />
      <text x="${leftX}" y="12" font-size="10.5" font-weight="680" fill="var(--muted)">原统一 60′ 全网箱量</text>
      ${streamsSvg}
    </svg>
  </div>`;
}

/** Dual Radial Precision Ring for Forecast Error Reduction (Baseline vs Upstream Signal). */
export function renderForecastRadial(baselineWmape, upstreamWmape, improved, total, directForecastValWan, v13Wmape60 = null) {
  const bPct = (baselineWmape * 100).toFixed(1);
  const uPct = (upstreamWmape * 100).toFixed(1);
  const vPct = Number.isFinite(v13Wmape60) ? (v13Wmape60 * 100).toFixed(1) : null;
  const drop = ((1 - upstreamWmape / baselineWmape) * 100).toFixed(0);
  const r = 38;
  const C = 2 * Math.PI * r;
  const fillLen = ((1 - upstreamWmape) * C).toFixed(1);

  return `<div class="forecast-radial-card">
    <div class="fr-ring-box">
      <svg viewBox="0 0 96 96" class="fr-svg" role="img" aria-label="上游预测精度提升环">
        <defs>
          <linearGradient id="frGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="var(--cyan)"/>
            <stop offset="100%" stop-color="var(--teal)"/>
          </linearGradient>
        </defs>
        <circle cx="48" cy="48" r="${r}" fill="none" stroke="var(--line)" stroke-width="8" />
        <circle cx="48" cy="48" r="${r}" fill="none" stroke="url(#frGrad)" stroke-width="8" stroke-linecap="round" stroke-dasharray="${fillLen} ${C.toFixed(1)}" transform="rotate(-90 48 48)" />
        <text x="48" y="46" text-anchor="middle" class="fr-val">↓${drop}%</text>
        <text x="48" y="60" text-anchor="middle" class="fr-sub">离线降误</text>
      </svg>
    </div>
    <div class="fr-meta">
      <span class="fr-kicker">预测价值（规则消融 + V13 在线 + 二期上游）</span>
      <div class="fr-bars">
        <div><span>仅月台历史 15′</span><b>${bPct}%</b></div>
        <div><span>融合上游流 15′</span><b class="gain">${uPct}%</b></div>
        ${vPct ? `<div><span>V13 在线短临 60′</span><b class="gain">${vPct}%</b></div>` : ''}
      </div>
      <p>规则消融挽回 <b>¥${directForecastValWan} 万</b>；V13 已在线落地园区级质量守恒脉冲；离线 15′ 上游 <b>${improved}/${total} 组</b>改善。</p>
    </div>
  </div>`;
}
