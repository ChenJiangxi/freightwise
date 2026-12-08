import { describeCertification } from './context.js';
// Modular Executive SVG Data Visualization Panels (Zero External Dependencies, 100% Real Snapshot Driven)
// Every chart adapts dynamically to all 6 themes (4 bright + 2 dark), currency settings, and live teammate snapshots.

import { CARGO_NAMES } from './context.js';
import { esc, fmt, pct, signedMoney, signedRate, wan } from './format.js';
import { getSettings } from './settings.js';

function fmtMoney(yuan, signed = false) {
  const { currencyUnit } = getSettings();
  const sign = signed ? (yuan > 0 ? '+' : yuan < 0 ? '−' : '') : yuan < 0 ? '−' : '';
  const abs = Math.abs(yuan);
  if (currencyUnit === 'yuan') {
    return `${sign}¥${Math.round(abs).toLocaleString('zh-CN')}`;
  }
  return `${sign}¥${(abs / 10000).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}万`;
}

// ============================================================================
// 1. #overview — 21-Park Diagnostic Quadrant Scatter (Boxes × Tail Rate × Cost)
// ============================================================================
export function renderParkQuadrantScatter(lanes, dt) {
  // Lane layout: o=0, d=1, cargo=2, trips=3, cost=4, tails=5, tailCost=6, low=7, lowCost=8, boxes=12
  const byPark = new Map();
  for (const r of lanes || []) {
    const o = r[0];
    let p = byPark.get(o);
    if (!p) {
      p = { park: o, trips: 0, cost: 0, tails: 0, low: 0, lowCost: 0, boxes: 0, rbcBoxes: 0, lanes: 0 };
      byPark.set(o, p);
    }
    p.trips += r[3];
    p.cost += r[4];
    p.tails += r[5];
    p.low += r[7];
    p.lowCost += r[8];
    p.boxes += r[12];
    p.lanes += 1;
    if (r[2] === 'rbc') p.rbcBoxes += r[12];
  }

  const parks = [...byPark.values()].map(p => ({
    ...p,
    boxesWan: p.boxes / 10000,
    costWan: p.cost / 10000,
    tailRate: p.trips ? (p.tails / p.trips) * 100 : 0,
    lowCostShare: p.cost ? (p.lowCost / p.cost) * 100 : 0,
  }));

  if (!parks.length) return '<p class="empty">当前档位暂无园区数据。</p>';

  const sortedX = [...parks].map(p => p.boxesWan).sort((a, b) => a - b);
  const sortedY = [...parks].map(p => p.tailRate).sort((a, b) => a - b);
  const medX = sortedX[Math.floor(sortedX.length / 2)];
  const medY = sortedY[Math.floor(sortedY.length / 2)];

  const maxX = Math.max(60, ...parks.map(p => p.boxesWan)) * 1.09;
  const minTail = Math.min(...parks.map(p => p.tailRate));
  const minY = Math.max(0, Math.floor((minTail - 14) / 10) * 10);
  const maxY = 112;
  const maxCost = Math.max(1, ...parks.map(p => p.costWan));

  const W = 740;
  const H = 400;
  const pad = { l: 52, r: 24, t: 44, b: 52 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const sqrtMax = Math.sqrt(maxX);
  const xOf = v => pad.l + (Math.sqrt(Math.max(0, v)) / sqrtMax) * plotW;
  const yOf = v => pad.t + ((maxY - v) / Math.max(1, maxY - minY)) * plotH;
  const rOf = costWan => 5.5 + Math.sqrt(costWan / maxCost) * 13.5;

  const mx = xOf(medX);
  const my = yOf(medY);

  // Square-root X ticks with minimum visual spacing
  const xCandidates = [0, 25, 100, 200, 300, 450, 600, 800].filter(v => v <= maxX * 0.99);
  const xTicks = [];
  for (const v of xCandidates) {
    if (!xTicks.length || xOf(v) - xOf(xTicks[xTicks.length - 1]) >= 52) xTicks.push(v);
  }

  const yTicks = [];
  for (let v = Math.ceil(minY / 10) * 10; v <= 100; v += 10) yTicks.push(v);

  const grid =
    yTicks
      .map(v => `<line x1="${pad.l}" y1="${yOf(v).toFixed(1)}" x2="${W - pad.r}" y2="${yOf(v).toFixed(1)}" class="vz-grid"/>
        <text x="${pad.l - 9}" y="${(yOf(v) + 4).toFixed(1)}" text-anchor="end" class="vz-tick">${v}%</text>`)
      .join('') +
    xTicks
      .map(v => `<line x1="${xOf(v).toFixed(1)}" y1="${pad.t}" x2="${xOf(v).toFixed(1)}" y2="${H - pad.b}" class="vz-grid vz-grid-v"/>
        <text x="${xOf(v).toFixed(1)}" y="${H - pad.b + 19}" text-anchor="middle" class="vz-tick">${v}</text>`)
      .join('');

  // Quadrant subtle shading & reserved corner labels
  const quads = `
    <rect x="${pad.l}" y="${pad.t}" width="${Math.max(0, mx - pad.l).toFixed(1)}" height="${Math.max(0, my - pad.t).toFixed(1)}" class="vz-quad vz-quad-warn"/>
    <rect x="${mx.toFixed(1)}" y="${my.toFixed(1)}" width="${Math.max(0, W - pad.r - mx).toFixed(1)}" height="${Math.max(0, H - pad.b - my).toFixed(1)}" class="vz-quad vz-quad-good"/>
    <line x1="${mx.toFixed(1)}" y1="${pad.t}" x2="${mx.toFixed(1)}" y2="${H - pad.b}" class="vz-median"/>
    <line x1="${pad.l}" y1="${my.toFixed(1)}" x2="${W - pad.r}" y2="${my.toFixed(1)}" class="vz-median"/>
    <text x="${pad.l + 10}" y="${pad.t + 16}" class="vz-qlabel vz-qlabel-warn">低量高尾 · 100′ 延长提效区</text>
    <text x="${W - pad.r - 10}" y="${pad.t + 16}" text-anchor="end" class="vz-qlabel">高量高尾 · 重点监控区</text>
    <text x="${W - pad.r - 10}" y="${H - pad.b - 10}" text-anchor="end" class="vz-qlabel vz-qlabel-good">高量低尾 · 40′ 提速干线区</text>
    <text x="${pad.l + 10}" y="${H - pad.b - 10}" class="vz-qlabel">低量低尾 · 平稳园区</text>`;

  // Precompute geometry for all 21 parks
  const nodes = parks.map(p => ({
    ...p,
    cx: xOf(p.boxesWan),
    cy: yOf(p.tailRate),
    r: rOf(p.costWan),
    tone: p.lowCostShare >= 40 ? 'high' : p.lowCostShare >= 22 ? 'mid' : 'low',
    is67: p.park === 67,
  }));

  const sortedCircles = [...nodes].sort((a, b) => b.costWan - a.costWan);
  const tipOf = p =>
    esc(
      `<b>P${p.park} 园区${p.is67 ? '（600箱特例规则）' : ''} · ΔT=${dt}′</b><br>` +
        `发出箱量：<b>${p.boxesWan.toFixed(1)} 万箱</b>（${p.lanes} 组线路×货类）<br>` +
        `直发总运费：<b>${fmtMoney(p.cost)}</b> · 共 ${fmt(p.trips)} 趟<br>` +
        `尾车占比：<b>${p.tailRate.toFixed(1)}%</b> · 不足半载运费占比 <b>${p.lowCostShare.toFixed(1)}%</b><br>` +
        `<span style="opacity:.78">点击跳转 P${p.park} 线路诊断明细</span>`,
    );

  const circlesHtml = sortedCircles
    .map(
      p => `<g class="vz-bubble vz-tone-${p.tone}${p.is67 ? ' is-special' : ''}" role="button" tabindex="0" data-vz-park="${p.park}" data-tip="${tipOf(p)}" aria-label="P${p.park} 园区，箱量 ${p.boxesWan.toFixed(1)} 万箱，尾车率 ${p.tailRate.toFixed(1)}%">
        <circle cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="${p.r.toFixed(1)}"/>
      </g>`,
    )
    .join('');

  // Group small-volume extreme-tail cluster cleanly into one legible summary callout (no tangled spider-web lines)
  const smallCluster = nodes.filter(p => p.boxesWan < 70 && p.tailRate >= 90).sort((a, b) => a.boxesWan - b.boxesWan);
  const smallClusterSet = new Set(smallCluster.map(p => p.park));

  const placedBoxes = [
    { x1: pad.l, y1: pad.t, x2: pad.l + 172, y2: pad.t + 24 },
    { x1: W - pad.r - 150, y1: pad.t, x2: W - pad.r, y2: pad.t + 24 },
    { x1: pad.l, y1: H - pad.b - 24, x2: pad.l + 140, y2: H - pad.b },
    { x1: W - pad.r - 172, y1: H - pad.b - 24, x2: W - pad.r, y2: H - pad.b },
  ];
  let clusterAnnotation = '';
  if (smallCluster.length >= 3) {
    const minCx = Math.min(...smallCluster.map(p => p.cx - p.r));
    const maxCx = Math.max(...smallCluster.map(p => p.cx + p.r));
    const maxCy = Math.max(...smallCluster.map(p => p.cy + p.r));
    const noteX = pad.l + 10;
    const noteY = Math.min(my - 7, maxCy + 19);
    const idList = smallCluster.map(p => `P${p.park}`).join('/');
    clusterAnnotation = `<g class="vz-cluster-note">
      <line x1="${minCx.toFixed(1)}" y1="${(maxCy + 5).toFixed(1)}" x2="${maxCx.toFixed(1)}" y2="${(maxCy + 5).toFixed(1)}" class="vz-cluster-brace"/>
      <text x="${noteX.toFixed(1)}" y="${noteY.toFixed(1)}" text-anchor="start" class="vz-cluster-txt">小量高尾 ${smallCluster.length} 园：${idList}</text>
    </g>`;
    placedBoxes.push({ x1: noteX, y1: noteY - 14, x2: noteX + 230, y2: noteY + 6 });
  }

  const overlapsBox = (a, b, m = 4) => !(a.x2 + m < b.x1 || a.x1 - m > b.x2 || a.y2 + m < b.y1 || a.y1 - m > b.y2);
  const priorityOrder = [...nodes]
    .filter(p => !smallClusterSet.has(p.park))
    .sort((a, b) => (b.is67 ? 1e9 : b.costWan) - (a.is67 ? 1e9 : a.costWan));

  const labelsHtml = priorityOrder
    .map(p => {
      const tagTxt = `P${p.park}`;
      const hw = tagTxt.length * 3.8 + 4;
      const hh = 7;
      const centerBox = { x1: p.cx - hw, y1: p.cy - hh, x2: p.cx + hw, y2: p.cy + hh };
      if (!placedBoxes.some(b => overlapsBox(centerBox, b, 2))) {
        placedBoxes.push(centerBox);
        return `<text x="${p.cx.toFixed(1)}" y="${(p.cy + 3.5).toFixed(1)}" text-anchor="middle" class="vz-bubble-id">${tagTxt}</text>`;
      }
      // Subtle clean offset when two mid-volume centers overlap (e.g. P16 & P3)
      for (const [dx, dy] of [[-p.r - 15, -4], [0, -p.r - 10], [0, p.r + 12], [p.r + 15, 0], [-p.r - 15, 10]]) {
        const lx = p.cx + dx;
        const ly = p.cy + dy;
        const box = { x1: lx - hw, y1: ly - hh, x2: lx + hw, y2: ly + hh };
        if (lx - hw < pad.l + 4 || lx + hw > W - pad.r - 4 || ly - hh < pad.t + 24 || ly + hh > H - pad.b - 22) continue;
        if (placedBoxes.some(b => overlapsBox(box, b, 3))) continue;
        placedBoxes.push(box);
        return `<text x="${lx.toFixed(1)}" y="${(ly + 3.5).toFixed(1)}" text-anchor="middle" class="vz-bubble-id is-callout" data-vz-park="${p.park}" data-tip="${tipOf(p)}">${tagTxt}</text>`;
      }
      return '';
    })
    .join('');

  // Right-hand ranked companion list: Top 8 parks by low-load waste (immediate executive scan)
  const topWaste = [...nodes].sort((a, b) => b.lowCost - a.lowCost).slice(0, 8);
  const maxLow = Math.max(1, topWaste[0]?.lowCost || 1);
  const rankHtml = topWaste
    .map((p, idx) => {
      const barW = (p.lowCost / maxLow) * 100;
      return `<button type="button" class="vz-prank-row" data-vz-park="${p.park}" data-tip="${tipOf(p)}">
        <span class="vz-prank-id"><i class="vz-dot vz-tone-${p.tone}"></i><b>P${p.park} 园</b><small>尾车 ${p.tailRate.toFixed(0)}%</small></span>
        <span class="vz-prank-track"><i class="vz-tone-${p.tone}" style="width:${Math.max(6, barW).toFixed(1)}%"></i></span>
        <strong class="vz-prank-val">${fmtMoney(p.lowCost)}</strong>
      </button>`;
    })
    .join('');

  return `<div class="vz-wrap">
    <div class="vz-legend-bar">
      <span><i class="vz-dot vz-tone-high"></i>不足半载运费占比 ≥40%</span>
      <span><i class="vz-dot vz-tone-mid"></i>22%–40%</span>
      <span><i class="vz-dot vz-tone-low"></i>&lt;22% 较高效</span>
      <span class="vz-legend-note">Pxx = 发货园区编号 · 气泡面积 ∝ 月直发运费 · 虚线为中位数（${medX.toFixed(0)} 万箱 / ${medY.toFixed(1)}%）</span>
    </div>
    <div class="vz-quad-layout">
      <div class="vz-quad-main">
        <svg class="vz-svg" viewBox="0 0 ${W} ${H}" role="group" aria-label="21个发货园区箱量与尾车率诊断四象限图">
          ${quads}
          ${grid}
          <text x="${pad.l}" y="${pad.t - 13}" class="vz-axis-title">尾车占比（%）</text>
          <text x="${W - pad.r}" y="${H - 10}" text-anchor="end" class="vz-axis-title">月发货箱量（万箱 · 平方根刻度）</text>
          ${circlesHtml}
          ${clusterAnnotation}
          <g class="vz-labels-layer">${labelsHtml}</g>
        </svg>
      </div>
      <aside class="vz-prank-card" aria-label="不足半载运费最高园区排行">
        <div class="vz-prank-head">
          <b>不足半载运费 TOP8 园区</b>
          <small>点击直达线路明细</small>
        </div>
        <div class="vz-prank-list">${rankHtml}</div>
      </aside>
    </div>
  </div>`;
}

// ============================================================================
// 2. #overview — 5-Segment Full-Fleet Load Composition Strip (Full + 4 Tail Bands)
// ============================================================================
export function renderLoadCompositionStrip(bands, total, dt) {
  // total: trips=0, cost=1, tails=2, low=4, lowCost=5, load=10
  const trips = total[0];
  const tails = total[2];
  const full = Math.max(0, trips - tails);
  const segs = [
    { key: 'full', bandIdx: -1, label: '100% 满载发车', n: full, tone: 'full' },
    { key: 'b3', bandIdx: 3, label: '80%–未满载', n: bands[3] || 0, tone: 'b3' },
    { key: 'b2', bandIdx: 2, label: '50%–80%', n: bands[2] || 0, tone: 'b2' },
    { key: 'b1', bandIdx: 1, label: '25%–50%', n: bands[1] || 0, tone: 'b1' },
    { key: 'b0', bandIdx: 0, label: '不足 25%', n: bands[0] || 0, tone: 'b0' },
  ];

  const barHtml = segs
    .map(s => {
      const share = trips ? (s.n / trips) * 100 : 0;
      const tip = esc(`<b>${s.label} · ΔT=${dt}′</b><br>发车数：<b>${fmt(s.n)} 趟</b><br>占全网总车次：<b>${share.toFixed(2)}%</b>${s.bandIdx >= 0 ? `<br>占尾车比例：<b>${pct(s.n, tails)}</b>` : '<br>理想装满提前发出，不产生尾车浪费'}`);
      const attr = s.bandIdx >= 0 ? `data-band="${s.bandIdx}"` : '';
      return `<button type="button" class="vz-seg vz-seg-${s.tone}" style="width:${share.toFixed(3)}%" ${attr} data-tip="${tip}" aria-label="${s.label} ${share.toFixed(1)}%">
        ${share >= 9 ? `<span>${share.toFixed(1)}%</span>` : ''}
      </button>`;
    })
    .join('');

  const legendHtml = segs
    .map(s => {
      const share = trips ? (s.n / trips) * 100 : 0;
      const attr = s.bandIdx >= 0 ? `data-band="${s.bandIdx}"` : '';
      return `<button type="button" class="vz-seg-chip" ${attr}>
        <i class="vz-seg-dot vz-seg-${s.tone}"></i>
        <span>${s.label}</span>
        <b>${share.toFixed(1)}%</b>
        <small>${fmt(s.n)} 趟</small>
      </button>`;
    })
    .join('');

  return `<div class="vz-comp-wrap">
    <div class="vz-comp-track" role="group" aria-label="全网五档装载率车次构成">${barHtml}</div>
    <div class="vz-comp-legend">${legendHtml}</div>
  </div>`;
}

// ============================================================================
// 3. #simulations — 9-ΔT × All-Policy Glowing Savings Matrix Heatmap
// ============================================================================
export function renderPolicyHeatmapMatrix(deltas, simData, heurData, boundsData, activeDt, champData = null) {
  const champPolicy = champData?.meta?.policy || 'neural_or_v13';
  const cols = [
    { key: 'baseline', label: '当前业务基准', sub: '全部直发', source: 'sim' },
    ...(champData
      ? [{ key: champPolicy, label: '在线智能优化算法 ★', fullLabel: '短临预测与反事实价值协同驱动的在线智能优化算法', sub: '同档拼车', source: 'champ', star: true }]
      : [{ key: 'adaptive', label: '在线智能优化算法 ★', fullLabel: '短临预测与反事实价值协同驱动的在线智能优化算法', sub: '同档拼车', source: 'sim', star: true }]),
    { key: 'bound', label: '数学理论上界', sub: '松弛边界', source: 'bound' },
  ];

  const getRun = (col, dt) => {
    if (col.source === 'sim') return simData.runs.find(r => r.policy === col.key && r.dt === dt);
    if (col.source === 'heur') return heurData?.runs?.find(r => r.policy === col.key && r.dt === dt);
    if (col.source === 'champ') return champData?.runs?.find(r => r.dt === dt);
    if (col.source === 'bound') return boundsData?.runs?.find(r => r.dt === dt);
    return null;
  };

  function cellTone(ratePct, isBound) {
    if (isBound) return 'vz-hm-bound';
    if (ratePct <= -15) return 'vz-hm-loss-3';
    if (ratePct <= -2) return 'vz-hm-loss-2';
    if (ratePct < 0) return 'vz-hm-loss-1';
    if (ratePct === 0) return 'vz-hm-flat';
    if (ratePct < 0.5) return 'vz-hm-gain-1';
    if (ratePct < 1.2) return 'vz-hm-gain-2';
    if (ratePct < 3.0) return 'vz-hm-gain-3';
    return 'vz-hm-gain-4';
  }

  const headerCells = cols
    .map(c => `<th class="${c.star ? 'is-star' : ''}"><span>${c.label}</span><small>${c.sub}</small></th>`)
    .join('');

  const bodyRows = deltas
    .map(dt => {
      const baseRun = simData.runs.find(r => r.policy === 'baseline' && r.dt === dt);
      const isRowActive = dt === activeDt;
      const cells = cols
        .map(c => {
          const r = getRun(c, dt);
          if (!r) return '<td class="vz-hm-empty">—</td>';
          if (c.source === 'bound') {
            const up = (r.savingsUpperRate * 100).toFixed(2);
            const tip = esc(
              `<b>ΔT = ${dt}′ · 数学证明节省上限</b><br>` +
                `任何合法多站拼车成本 ≥ <b>${fmtMoney(r.costLowerBound)}</b><br>` +
                `理论最大节省率：<b>≤ ${up}%</b>（含未定位缺口 ${fmtMoney(r.unlocatedCost)}）`,
            );
            return `<td><button type="button" class="vz-hm-cell ${cellTone(0, true)}" data-sim-dt="${dt}" data-tip="${tip}">≤ ${up}%</button></td>`;
          }
          const rawPct = r.savingsRate * 100;
          const savings = r.savings != null ? r.savings : baseRun ? baseRun.cost - r.cost : 0;
          const isExactZero = Math.abs(savings) < 0.5 && Math.abs(rawPct) < 1e-6;
          const ratePct = isExactZero ? 0 : rawPct;
          const verified = r.verification?.official ? '✓ 官方逐车校验通过' : '内部核验';
          const clickAttr = (c.source === 'sim' && c.key !== 'baseline') || c.source === 'champ' ? `data-sim-pick="${dt},${c.key}"` : `data-sim-dt="${dt}"`;
          const extraChamp = c.source === 'champ' ? `<br>截断比对：${fmt(r.verification?.truncatedTrips || 0)} 趟 <b>0 差异</b> · 满载 ${(r.avgLoad * 100).toFixed(1)}%` : '';
          const tip = esc(
            `<b>ΔT = ${dt}′ · ${c.fullLabel || c.label}</b><br>` +
              `总运费：<b>${fmtMoney(r.cost)}</b>（直发基准 ${baseRun ? fmtMoney(baseRun.cost) : '—'}）<br>` +
              `净节省：<b>${fmtMoney(savings, true)}</b>（${signedRate(r.savingsRate)}）<br>` +
              `拼车 / 总车次：${fmt(r.pools)} / ${fmt(r.trips)} 趟 · ${verified}${extraChamp}`,
          );
          const sign = ratePct > 0 ? '+' : ratePct < 0 ? '−' : '';
          const absP = Math.abs(ratePct);
          const display = isExactZero
            ? '0.00%'
            : absP < 0.01
              ? `${sign}${Math.max(0.001, absP).toFixed(3)}%`
              : absP >= 10
                ? `${sign}${absP.toFixed(1)}%`
                : `${sign}${absP.toFixed(2)}%`;
          return `<td class="${c.star ? 'is-star' : ''}"><button type="button" class="vz-hm-cell ${cellTone(ratePct, false)}" ${clickAttr} data-tip="${tip}">${display}</button></td>`;
        })
        .join('');
      return `<tr class="${isRowActive ? 'is-active' : ''}"><th><button type="button" class="vz-hm-dt" data-sim-dt="${dt}">${dt}′</button></th>${cells}</tr>`;
    })
    .join('');

  return `<div class="vz-hm-wrap">
    <div class="vz-legend-bar">
      <span><i class="vz-swatch vz-hm-loss-3"></i>显著增支 (&lt;−15%)</span>
      <span><i class="vz-swatch vz-hm-loss-1"></i>微增支</span>
      <span><i class="vz-swatch vz-hm-flat"></i>持平 (直发兜底)</span>
      <span><i class="vz-swatch vz-hm-gain-2"></i>稳健净省 (+0.5%–1.2%)</span>
      <span><i class="vz-swatch vz-hm-gain-3"></i>高净省 (+1.2%–3.0%)</span>
      <span><i class="vz-swatch vz-hm-gain-4"></i>突破净省 (≥3.0%)</span>
      <span><i class="vz-swatch vz-hm-bound"></i>数学理论上限</span>
    </div>
    <div class="vz-hm-scroll">
      <table class="vz-hm-table" aria-label="九档等待上限与全策略净节约率矩阵">
        <thead><tr><th>ΔT 档位</th>${headerCells}</tr></thead>
        <tbody>${bodyRows}</tbody>
      </table>
    </div>
    <p class="chartfoot">点击任意单元格可联动切换当前等待档位与分析方案。</p>
  </div>`;
}

// ============================================================================
// 4. #simulations — Proportional Optimality Gap Ruler (Baseline → Bound)
// ============================================================================
export function renderOptimalityRuler(dt, adaptiveRun, rolloutRun, offlineRun, boundRun, champRun = null) {
  if (!boundRun || !adaptiveRun || !offlineRun) return '';
  const upPct = boundRun.savingsUpperRate * 100;
  const offPct = boundRun.offlineSavingsRate * 100;
  const adapPct = adaptiveRun.savingsRate * 100;
  const rollPct = rolloutRun ? rolloutRun.savingsRate * 100 : null;
  const champPct = champRun ? champRun.savingsRate * 100 : null;
  const bestOnlinePct = champPct !== null ? Math.max(adapPct, champPct) : adapPct;
  const scaleMax = Math.max(upPct * 1.18, bestOnlinePct * 1.15, 1);

  const pos = v => Math.max(0, Math.min(100, (Math.max(0, v) / scaleMax) * 100));
  const markers = [
    ...(champPct !== null
      ? [{ key: 'champ', label: '在线智能优化算法 ★', fullLabel: '短临预测与反事实价值协同驱动的在线智能优化算法', sub: '同档拼车实测', val: champPct, money: champRun.savings, tone: 'emerald' }]
      : [{ key: 'adaptive', label: '在线智能优化算法', fullLabel: '短临预测与反事实价值协同驱动的在线智能优化算法', sub: '同档拼车实测', val: adapPct, money: adaptiveRun.savings, tone: 'teal' }]),
    { key: 'bound', label: '数学理论上界', sub: '松弛边界', val: upPct, money: boundRun.baselineCost - boundRun.costLowerBound, tone: 'violet' },
  ];

  let prevLeft = -99;
  const tickHtml = markers
    .map((m, idx) => {
      const left = pos(m.val);
      const stagger = idx > 0 && Math.abs(left - prevLeft) < 2.6 ? 'is-dot-lo' : idx === 0 && markers[1] && Math.abs(pos(markers[1].val) - left) < 2.6 ? 'is-dot-hi' : '';
      prevLeft = left;
      const tip = esc(
        `<b>${m.fullLabel || m.label}（ΔT=${dt}′）</b><br>相对直发基准节省率：<b>${m.key === 'bound' ? '≤ ' : ''}${m.val.toFixed(3)}%</b><br>对应金额：<b>${m.key === 'bound' ? '≤ ' : ''}${fmtMoney(m.money)}</b>`,
      );
      return `<div class="vz-tick-pin vz-pin-${m.tone} ${stagger}" tabindex="0" role="group" style="left:${left.toFixed(2)}%" data-tip="${tip}">
        <em class="vz-pin-dot"></em>
      </div>`;
    })
    .join('');

  const cardsHtml = markers
    .map(
      m => `<div class="vz-milestone-card vz-ms-${m.tone}">
        <div class="vz-ms-head"><i></i><span>${m.label}</span></div>
        <strong>${m.key === 'bound' ? '≤ ' : ''}${m.val.toFixed(2)}%</strong>
        <small>${m.sub} · ${m.key === 'bound' ? '≤ ' : ''}${fmtMoney(m.money)}</small>
      </div>`,
    )
    .join('');

  const wOnline = pos(bestOnlinePct);
  const wOff = pos(Math.max(bestOnlinePct, offPct));
  const wUp = pos(upPct);
  const badgeText =
    champPct !== null
      ? `在线实测已达理论上限的 <b>${upPct > 0 ? ((Math.max(0, champPct) / upPct) * 100).toFixed(1) : '0.0'}%</b>`
      : `当前在线已捕获事后机会的 <b>${offPct > 0 ? ((Math.max(0, adapPct) / offPct) * 100).toFixed(1) : '0.0'}%</b>`;

  return `<div class="vz-ruler-card">
    <div class="vz-ruler-head">
      <div><strong>ΔT = ${dt} 分钟 · 优化空间标尺</strong><span>直发基准 → 在线实测 → 事后参照 → 理论上限</span></div>
      <span class="vz-ruler-badge">${badgeText}</span>
    </div>
    <div class="vz-ruler-axis-labels"><span>0%（直发基准）</span><span>${(scaleMax / 2).toFixed(1)}%</span><span>${scaleMax.toFixed(1)}%</span></div>
    <div class="vz-ruler-stage-slim">
      <div class="vz-ruler-track">
        <div class="vz-ruler-zone-online" style="width:${wOnline.toFixed(2)}%;${bestOnlinePct > 0 ? 'min-width:5px;' : ''}" title="在线实测已兑现净省"></div>
        <div class="vz-ruler-zone-offline" style="left:${wOnline.toFixed(2)}%;width:${Math.max(0, wOff - wOnline).toFixed(2)}%" title="事后配对剩余空间"></div>
        <div class="vz-ruler-zone-gap" style="left:${wOff.toFixed(2)}%;width:${Math.max(0, wUp - wOff).toFixed(2)}%" title="未定位数学缺口"></div>
        <div class="vz-ruler-zone-impossible" style="left:${wUp.toFixed(2)}%;width:${Math.max(0, 100 - wUp).toFixed(2)}%" title="理论不可达区"></div>
      </div>
      ${tickHtml}
    </div>
    <div class="vz-milestone-grid ${markers.length >= 5 ? 'has-five' : ''}">${cardsHtml}</div>
    <div class="vz-ruler-foot">
      <span><i class="vz-swatch vz-r-online"></i>在线实测净省</span>
      <span><i class="vz-swatch vz-r-offline"></i>事后静态配对差额</span>
      <span><i class="vz-swatch vz-r-gap"></i>未定位缺口 (${fmtMoney(boundRun.unlocatedCost)})</span>
      <span><i class="vz-swatch vz-r-forbid"></i>理论不可达区 (&gt;${upPct.toFixed(2)}%)</span>
    </div>
  </div>`;
}

// ============================================================================
// 4.5. #simulations — Neural-OR V13 Champion Breakthrough, Cold-Start & Oracle Replay Panel
// ============================================================================
export function renderV13BreakthroughPanel(v13Data, activeDt, evoMode = 'certified') {
  if (!v13Data) return '';
  const s = v13Data.summary;
  const cs = v13Data.ceilingStudy;
  const maxEvo = Math.max(...v13Data.evolution.map(e => e.fullRate), 0.04) * 1.06;

  const evoRows = v13Data.evolution
    .map(e => {
      const w = Math.max(4, (e.fullRate / maxEvo) * 100);
      const cls =
        e.key === 'v13'
          ? 'is-v13'
          : e.key === 'v12'
            ? 'is-v12'
            : e.key === 'v11'
              ? 'is-v11'
              : e.key === 'v101'
                ? 'is-v101'
                : e.key === 'v7'
                  ? 'is-v7'
                  : e.key === 'v5'
                    ? 'is-v5'
                    : '';
      const verTag = e.version ? `<span class="vz-evo-ver">${esc(e.version)}</span>` : '';
      const gainStr = e.gainVsPrev && e.gainVsPrev !== '起点基准' ? `<small>较上里程碑 ${esc(e.gainVsPrev)}</small>` : '<small>起点基准</small>';
      return `<div class="vz-v11-evo-row ${cls}" data-tip="${esc(`<b>${e.label}</b><br>全月九档均省：<b>+${(e.fullRate * 100).toFixed(4)}%</b>（主线 ${e.multiple.toFixed(2)}×）<br>口径：${e.scope || '全月官方双认证'}<br>${e.note}`)}">
        <div class="vz-evo-top">
          <span class="vz-evo-name">${verTag}${esc(e.label)}</span>
          <span class="vz-evo-val">${gainStr}<strong>+${(e.fullRate * 100).toFixed(3)}%</strong></span>
        </div>
        <div class="vz-v11-evo-track"><b style="width:${w.toFixed(1)}%"></b></div>
        <p class="vz-evo-note">${esc(e.note)}</p>
      </div>`;
    })
    .join('');

  const fullLinHtml = (v13Data.fullLineage || [])
    .map(item => {
      const cls = item.isChampion ? 'is-champ' : item.isCeiling ? 'is-ceil' : '';
      return `<div class="vz-lin-item ${cls}">
        <span class="vz-lin-ver">${esc(item.version)}</span>
        <div class="vz-lin-body">
          <b>${esc(item.fullName)}</b>
          <p><b>突破：</b>${esc(item.breakthrough)}</p>
        </div>
        <div class="vz-lin-right">
          <strong>${esc(item.metricText.split('（')[0])}</strong>
          <span class="vz-lin-scope ${item.certified ? 'is-cert' : ''}">${esc(item.scope)}</span>
        </div>
      </div>`;
    })
    .join('');

  const regCards = (v13Data.regimes || [])
    .map(r => {
      const rateNow = r.v13Rate ?? r.v11Rate ?? 0;
      const gainRef = r.gainVsV11 != null ? r.gainVsV11 : r.gain;
      const refLabel = r.gainVsV11 != null ? 'vs V11' : 'vs V10.1';
      const over4 = rateNow >= 0.04;
      const tip = esc(
        `<b>${r.label}</b><br>V13 九档均省：<b>+${(rateNow * 100).toFixed(3)}%</b>` +
          (r.v12Rate != null ? `<br>V12 同期：+${(r.v12Rate * 100).toFixed(3)}%` : '') +
          (r.v11Rate != null ? `<br>V11 同期：+${(r.v11Rate * 100).toFixed(3)}%（净增 ${(gainRef >= 0 ? '+' : '')}${(gainRef * 100).toFixed(3)}%）` : ''),
      );
      return `<div class="vz-v11-reg-item ${over4 ? 'is-over4' : ''}" data-tip="${tip}">
        <small>${esc(r.label.split('（')[0])}</small>
        <strong>+${(rateNow * 100).toFixed(2)}%</strong>
        ${gainRef != null ? `<em>${gainRef >= 0 ? '+' : '−'}${(Math.abs(gainRef) * 100).toFixed(2)}% ${refLabel}</em>` : ''}
      </div>`;
    })
    .join('');

  const oracleStrip = cs
    ? `<div class="vz-ceiling-strip" aria-label="第 3 周全知到货对照">
        <article class="vz-ceiling-card is-champ">
          <small>第 3 周 · 固定 V13 框架</small>
          <strong>${(cs.devW3V13Rate * 100).toFixed(4)}% → ${(cs.devW3OracleRate * 100).toFixed(4)}%</strong>
          <p>将常规预测替换为全知到货输入，九档净节约率相差 ${(cs.devW3OracleGapRate * 100).toFixed(4)} 个百分点（全知输入减去常规预测）。</p>
        </article>
        <article class="vz-ceiling-card">
          <small>对照适用范围</small>
          <p>这是固定策略在第三周样本中的信息收益。在线最优上界需要覆盖全部可行策略的独立证明。</p>
        </article>
      </div>`
    : '';

  const innoCards = (v13Data.innovations || [])
    .map(
      item => `<article class="vz-v11-inno">
        <span class="tag">${esc(item.metric)}</span>
        <h5>${esc(item.title)}</h5>
        <p>${esc(item.desc)}</p>
      </article>`,
    )
    .join('');

  const activeRun = v13Data.runs.find(r => r.dt === activeDt);
  const activeExtra = activeRun
    ? `当前 ΔT=${activeDt}′ 净省 <b>${fmtMoney(activeRun.savings, true)}</b>（+${(activeRun.savingsRate * 100).toFixed(3)}%），满载 ${(activeRun.baselineAvgLoad * 100).toFixed(1)}%→<b>${(activeRun.avgLoad * 100).toFixed(1)}%</b>${(activeRun.rsvSelected ?? activeRun.rsvExt) ? `，三站预留 ${activeRun.rsvSelected ?? activeRun.rsvExt} 次${activeRun.rsvRealized == null ? '' : `，实际加站 ${activeRun.rsvRealized} 次，第三站装货 ${activeRun.rsvLoaded} 次`}，在途延伸合计 ${activeRun.dynExt} 次` : activeRun.splitA ? `，触发安全拆装 ${activeRun.splitA} 次` : ''}`
    : '';

  const ho = v13Data.holdoutOffline;
  const isAll = evoMode === 'all' && (v13Data.fullLineage?.length || 0) > 0;
  return `<div class="vz-v11-banner">
    <div class="vz-v11-card">
      <h4>
        <span>${isAll ? '完整研发演进全谱系（V0 → V13 ★ 与对照）' : '全月双认证历史里程碑'}</span>
        <div class="vz-evo-head-actions">
          <div class="vz-evo-tabs" role="tablist" aria-label="演进视图切换">
            <button type="button" class="vz-evo-tab ${!isAll ? 'on' : ''}" data-evo-mode="certified">双认证 7 里程碑</button>
            <button type="button" class="vz-evo-tab ${isAll ? 'on' : ''}" data-evo-mode="all">完整演进谱系</button>
          </div>
        </div>
      </h4>
      ${isAll ? `<div class="vz-lineage-full">${fullLinHtml}</div>` : `<div class="vz-evo-list">${evoRows}</div>`}
      <p class="explain" style="margin-top:10px;margin-bottom:0">中间实验代（V1–V4/V6/V8/V9）均已收敛并入双认证主里程碑；V13 累计净省 <b>${fmtMoney(s.totalSavings)}</b>（${s.multipleOverAdaptive.toFixed(2)}× 原主线），${describeCertification(v13Data)}。</p>
    </div>
    <div class="vz-v11-card">
      <h4><span>全月六个时段回放</span><span class="tag">实时后 10 天 +${(s.liveHoldoutMeanRate * 100).toFixed(3)}%</span></h4>
      <div class="vz-v11-reg-grid">${regCards}</div>
      <p class="explain" style="margin-top:12px;margin-bottom:0">独立离线冻结验证（训练严格 &lt; 8/22）：后 10 天 <b>${signedRate(ho?.holdoutMeanRate)}</b>、Week 4 达 <b>${signedRate(ho?.week4MeanRate)}</b>；全 9 档 19 分组 <b>${s.groupPositivity.positive}/${s.groupPositivity.total} 个分组档位非负</b>。${activeExtra ? `<br>${activeExtra}。` : ''}</p>
      <a class="vz-algo-cta" href="#algorithm">进入「作品算法深度剖析」：查看求解架构图、五大核心创新与多维可视化 →</a>
    </div>
  </div>
  ${oracleStrip}
  <div class="vz-v11-inno-grid">${innoCards}</div>`;
}
export const renderV11BreakthroughPanel = renderV13BreakthroughPanel;

// ============================================================================
// 5. #simulations — Visual Weekly Rolling Calibration Causal Timeline
// ============================================================================
export function renderCalibrationTimeline(calibration, dt) {
  if (!calibration || !calibration.length) return '';
  const cards = calibration
    .map((c, idx) => {
      const entries = Object.entries(c.costs || {});
      const isWarmup = !entries.length || c.selection === 'warmup_direct';
      const minCost = entries.length ? Math.min(...entries.map(([, v]) => v)) : 0;
      const maxCost = entries.length ? Math.max(...entries.map(([, v]) => v)) : 1;
      const span = Math.max(1, maxCost - minCost);
      const selectedKey = c.margin === null ? 'direct' : String(c.margin);
      const ruleText = c.margin === null ? '全部直发（观察期）' : `${Math.round(c.margin * 100)}% 缓冲保护`;

      const bars = isWarmup
        ? `<div class="vz-cal-warmup">首周仅观测历史到货并全量直发，严守零未来数据泄露红线</div>`
        : entries
            .map(([k, v]) => {
              const isWin = k === selectedKey || (Math.abs(v - minCost) < 0.5 && k === selectedKey);
              const label = k === 'direct' ? '直发' : `${Math.round(Number(k) * 100)}%门槛`;
              const pctW = 35 + ((v - minCost) / span) * 60;
              const diff = v - minCost;
              return `<div class="vz-cal-bar ${isWin ? 'is-win' : ''}">
                <span>${label}</span>
                <i><b style="width:${pctW.toFixed(1)}%"></b></i>
                <em>${isWin ? '最优' : `+${fmt(Math.round(diff))}`}</em>
              </div>`;
            })
            .join('');

      return `<article class="vz-cal-node ${isWarmup ? 'is-warmup' : ''}">
        <div class="vz-cal-head">
          <span class="vz-cal-step">W${idx + 1}</span>
          <b>${c.activeAt.slice(5, 10)} 起生效</b>
        </div>
        <div class="vz-cal-window">${c.trainingStart ? `仅回看 ${c.trainingStart.slice(5, 10)} ~ ${c.trainingEnd.slice(5, 10)}` : '无历史训练窗'}</div>
        <div class="vz-cal-pill">${ruleText}</div>
        <div class="vz-cal-bars">${bars}</div>
      </article>`;
    })
    .join('');

  return `<div class="vz-cal-grid" aria-label="ΔT=${dt}分钟滚动校准因果时间轴">${cards}</div>`;
}

// ============================================================================
// 6. #windows — Live Diverging Butterfly Chart (Lengthened Savings vs Shortened Speedup)
// ============================================================================
export function renderWindowButterflyChart(changes, baseDt = 60) {
  const longer = changes
    .filter(g => g.dt > baseDt && g.costChange < 0)
    .sort((a, b) => a.costChange - b.costChange)
    .slice(0, 8);
  const shorter = changes
    .filter(g => g.dt < baseDt)
    .map(g => ({ ...g, waitSavedBoxMin: g.boxes * Math.abs(g.waitChange) }))
    .sort((a, b) => b.waitSavedBoxMin - a.waitSavedBoxMin)
    .slice(0, 8);

  const maxSave = Math.max(1000, ...longer.map(g => Math.abs(g.costChange)));
  const maxWaitSaved = Math.max(1, ...shorter.map(g => g.waitSavedBoxMin));

  const totalLongSave = changes.filter(g => g.dt > baseDt).reduce((s, g) => s + Math.max(0, -g.costChange), 0);
  const totalShortCost = changes.filter(g => g.dt < baseDt).reduce((s, g) => s + Math.max(0, g.costChange), 0);
  const totalWaitFreed = changes
    .filter(g => g.dt < baseDt)
    .reduce((s, g) => s + g.boxes * Math.abs(g.waitChange), 0);

  const leftRows = longer.length
    ? longer
        .map((l, idx) => {
          const w = (Math.abs(l.costChange) / maxSave) * 100;
          const tip = esc(
            `<b>延长至 ${l.dt}′ · P${l.o}→P${l.d}（${CARGO_NAMES[l.cargo]}）</b><br>` +
              `月净省运费：<b>${fmtMoney(l.costChange, true)}</b> · 减少车次 <b>${fmt(l.tripChange)}</b> 趟<br>` +
              `涉及箱量：${fmt(l.boxes)} 箱 · 平均等待 ${l.meanWait.toFixed(1)} 分 (${l.waitChange >= 0 ? '+' : ''}${l.waitChange.toFixed(1)}′)`,
          );
          return `<div class="vz-bf-item" tabindex="0" role="group" data-tip="${tip}">
            <span class="vz-bf-idx">${idx + 1}</span>
            <span class="vz-bf-route"><b>${l.o}→${l.d}</b><small>${CARGO_NAMES[l.cargo]} · ${l.dt}′</small></span>
            <div class="vz-bf-bar"><i class="is-save" style="width:${Math.max(6, w).toFixed(1)}%"></i></div>
            <span class="vz-bf-val"><b class="gain">${fmtMoney(l.costChange, true)}</b><small>${fmt(l.tripChange)} 趟</small></span>
          </div>`;
        })
        .join('')
    : '<p class="empty">当前等待预算下无延长省钱线路。</p>';

  const rightRows = shorter.length
    ? shorter
        .map((r, idx) => {
          const w = (r.waitSavedBoxMin / maxWaitSaved) * 100;
          const freedWan = r.waitSavedBoxMin / 10000;
          const tip = esc(
            `<b>缩短至 ${r.dt}′ · P${r.o}→P${r.d}（${CARGO_NAMES[r.cargo]}）</b><br>` +
              `释放等待预算：<b>${freedWan.toFixed(1)} 万箱·分钟</b>（${wan(r.boxes)} 万箱 × 省 ${Math.abs(r.waitChange).toFixed(1)}′/箱）<br>` +
              `运费变动：<b>${fmtMoney(r.costChange, true)}</b> · 车次变动 ${r.tripChange > 0 ? '+' : ''}${fmt(r.tripChange)} 趟`,
          );
          return `<div class="vz-bf-item" tabindex="0" role="group" data-tip="${tip}">
            <span class="vz-bf-idx">${idx + 1}</span>
            <span class="vz-bf-route"><b>${r.o}→${r.d}</b><small>${CARGO_NAMES[r.cargo]} · 省 ${Math.abs(r.waitChange).toFixed(1)}′/箱</small></span>
            <div class="vz-bf-bar"><i class="is-speed" style="width:${Math.max(6, w).toFixed(1)}%"></i></div>
            <span class="vz-bf-val"><b class="cyan-val">${freedWan.toFixed(0)} 万箱·分</b><small class="${r.costChange > 0 ? 'loss' : 'gain'}">运费 ${fmtMoney(r.costChange, true)}</small></span>
          </div>`;
        })
        .join('')
    : '<p class="empty">当前等待预算下无缩短提速线路。</p>';

  return `<div class="vz-bf-cols">
    <div class="vz-bf-col">
      <div class="vz-bf-colhead">
        <span>稀疏线延长攒车 · 净省 TOP8</span>
        <strong class="gain">全部延长线省 ${fmtMoney(totalLongSave)}</strong>
      </div>
      <div class="vz-bf-list">${leftRows}</div>
    </div>
    <div class="vz-bf-col">
      <div class="vz-bf-colhead">
        <span>高频线缩短提速 · 腾出预算 TOP8</span>
        <strong class="cyan-val">释放 ${(totalWaitFreed / 10000).toFixed(0)} 万箱·分 <small class="loss">（增支 ${fmtMoney(totalShortCost)}）</small></strong>
      </div>
      <div class="vz-bf-list">${rightRows}</div>
    </div>
  </div>`;
}

// ============================================================================
// 7. #windows — Pareto Concentration Lorenz Curve (Small Box Share → Huge Savings)
// ============================================================================
export function renderLorenzConcentrationChart(changes, baseDt = 60) {
  const savers = changes
    .filter(g => g.dt > baseDt && g.costChange < 0)
    .map(g => ({ ...g, save: -g.costChange, eff: -g.costChange / Math.max(1, g.boxes) }))
    .sort((a, b) => b.eff - a.eff);

  const totalBoxesAll = Math.max(1, changes.reduce((s, g) => s + g.boxes, 0));
  const totalSave = savers.reduce((s, g) => s + g.save, 0);
  if (!savers.length || totalSave <= 0) return '<p class="empty">当前等待预算下暂无延长省钱线路。</p>';

  const pts = [{ x: 0, y: 0, n: 0 }];
  let cumBox = 0;
  let cumSave = 0;
  let p50 = null;
  let p80 = null;

  savers.forEach((g, idx) => {
    cumBox += g.boxes;
    cumSave += g.save;
    const xPct = (cumBox / totalBoxesAll) * 100;
    const yPct = (cumSave / totalSave) * 100;
    const pt = { x: xPct, y: yPct, n: idx + 1, save: cumSave, route: `${g.o}→${g.d}` };
    pts.push(pt);
    if (!p50 && yPct >= 50) p50 = pt;
    if (!p80 && yPct >= 80) p80 = pt;
  });

  const maxX = Math.max(25, Math.ceil((pts.at(-1).x + 2) / 5) * 5);
  const W = 520;
  const H = 250;
  const pad = { l: 50, r: 22, t: 24, b: 42 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const xOf = v => pad.l + (v / maxX) * plotW;
  const yOf = v => pad.t + ((100 - v) / 100) * plotH;

  const pathD = pts.map((p, i) => `${i ? 'L' : 'M'}${xOf(p.x).toFixed(1)} ${yOf(p.y).toFixed(1)}`).join(' ');
  const areaD = `${pathD} L${xOf(pts.at(-1).x).toFixed(1)} ${yOf(0).toFixed(1)} H${xOf(0).toFixed(1)} Z`;

  const yTicks = [0, 25, 50, 75, 100];
  const xStep = maxX <= 30 ? 5 : 10;
  const xTicks = [];
  for (let v = 0; v <= maxX; v += xStep) xTicks.push(v);

  const grid =
    yTicks
      .map(v => `<line x1="${pad.l}" y1="${yOf(v).toFixed(1)}" x2="${W - pad.r}" y2="${yOf(v).toFixed(1)}" class="vz-grid"/>
        <text x="${pad.l - 8}" y="${(yOf(v) + 4).toFixed(1)}" text-anchor="end" class="vz-tick">${v}%</text>`)
      .join('') +
    xTicks
      .map(v => `<text x="${xOf(v).toFixed(1)}" y="${H - pad.b + 17}" text-anchor="middle" class="vz-tick">${v}%</text>`)
      .join('');

  const callout = (pt, label, dy = -12) => {
    if (!pt) return '';
    const cx = xOf(pt.x);
    const cy = yOf(pt.y);
    const tip = esc(`<b>前 ${pt.n} 组稀疏线路（仅占全网 ${pt.x.toFixed(1)}% 箱量）</b><br>即可拿下延长线总节省的 <b>${pt.y.toFixed(1)}%</b>（${fmtMoney(pt.save)}）`);
    return `<g tabindex="0" role="group" data-tip="${tip}" class="vz-callout-pt">
      <line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yOf(0).toFixed(1)}" class="vz-guide"/>
      <line x1="${pad.l}" y1="${cy.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}" class="vz-guide"/>
      <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5" class="vz-dot-accent"/>
      <rect x="${Math.min(W - pad.r - 134, cx + 8).toFixed(1)}" y="${Math.max(pad.t, cy + dy - 12).toFixed(1)}" width="132" height="22" rx="6" class="vz-pill-bg"/>
      <text x="${Math.min(W - pad.r - 134, cx + 8) + 66}" y="${Math.max(pad.t, cy + dy - 12) + 14.5}" text-anchor="middle" class="vz-pill-txt">${label}: ${pt.x.toFixed(1)}%箱 (${pt.n}组)</text>
    </g>`;
  };

  return `<div class="vz-lorenz-wrap">
    <svg class="vz-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="延长线路省钱集中度洛伦兹曲线">
      <defs>
        <linearGradient id="vzLorenzGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--teal)" stop-opacity="0.32"/>
          <stop offset="100%" stop-color="var(--teal)" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      ${grid}
      <line x1="${xOf(0).toFixed(1)}" y1="${yOf(0).toFixed(1)}" x2="${xOf(pts.at(-1).x).toFixed(1)}" y2="${yOf(100).toFixed(1)}" class="vz-diag"/>
      <path d="${areaD}" fill="url(#vzLorenzGrad)"/>
      <path d="${pathD}" fill="none" stroke="var(--teal)" stroke-width="2.8" stroke-linejoin="round"/>
      ${callout(p50, '50%省钱', 14)}
      ${callout(p80, '80%省钱', -14)}
      <text x="${pad.l}" y="${pad.t - 8}" class="vz-axis-title">累计省钱占比</text>
      <text x="${W - pad.r}" y="${H - 6}" text-anchor="end" class="vz-axis-title">调整线路累计箱量占全网比例（%）</text>
    </svg>
    <p class="chartfoot">灰度试点优先切入最陡峭的前 ${p50 ? p50.n : '数'} 组稀疏线路：仅扰动全网 <b>${p50 ? p50.x.toFixed(1) : '—'}%</b> 的箱量，即可先兑现一半延长线降本收益。</p>
  </div>`;
}

// ============================================================================
// 8. #upstream — Interactive 49-Group WMAPE Dumbbell Improvement Chart
// ============================================================================
export function renderUpstreamDumbbellChart(groups, selectedKey, showAll = false) {
  const valid = (groups || [])
    .filter(g => g.baselineWmape !== null && g.upstreamWmape !== null)
    .map(g => ({
      ...g,
      key: `${g.origin},${g.cargo}`,
      basePct: g.baselineWmape * 100,
      upPct: g.upstreamWmape * 100,
      dropRel: ((g.baselineWmape - g.upstreamWmape) / g.baselineWmape) * 100,
    }))
    .sort((a, b) => b.validationBoxes - a.validationBoxes);

  const improvedCount = valid.filter(g => g.upPct < g.basePct).length;
  const shown = showAll ? valid : valid.slice(0, 16);
  const maxPct = Math.max(50, ...shown.flatMap(g => [g.basePct, g.upPct])) * 1.08;

  const scaleTicks = [0, 0.25, 0.5, 0.75, 1].map(f => `${Math.round(f * maxPct)}%`);
  const rowsHtml = shown
    .map(g => {
      const bX = (g.basePct / maxPct) * 100;
      const uX = (g.upPct / maxPct) * 100;
      const left = Math.min(bX, uX);
      const width = Math.max(0.8, Math.abs(bX - uX));
      const improved = g.upPct < g.basePct;
      const isSelected = g.key === selectedKey;
      const tip = esc(
        `<b>园区 ${g.origin} · ${CARGO_NAMES[g.cargo]}</b><br>` +
          `验证期箱量：<b>${wan(g.validationBoxes)} 万箱</b>（领先滞后 ${g.selectedLag ?? '—'} 分钟）<br>` +
          `月台历史 WMAPE：<b>${g.basePct.toFixed(2)}%</b> → 加入上游：<b>${g.upPct.toFixed(2)}%</b><br>` +
          `相对误差变化：<b>${improved ? '↓' : '↑'} ${Math.abs(g.dropRel).toFixed(1)}%</b>（点击切换下方15分钟预测曲线）`,
      );
      return `<button type="button" class="vz-db-row ${improved ? 'is-good' : 'is-warn'} ${isSelected ? 'is-selected' : ''}" data-vz-upgroup="${g.key}" data-tip="${tip}">
        <span class="vz-db-label"><b>园区 ${g.origin}</b><small>${CARGO_NAMES[g.cargo]}</small></span>
        <span class="vz-db-track">
          <i class="vz-db-span" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%"></i>
          <em class="vz-db-dot is-base" style="left:${bX.toFixed(2)}%"></em>
          <em class="vz-db-dot is-up" style="left:${uX.toFixed(2)}%"></em>
        </span>
        <span class="vz-db-nums"><em class="vz-db-base">${g.basePct.toFixed(1)}%→</em><b>${g.upPct.toFixed(1)}%</b><small class="${improved ? 'gain' : 'loss'}">${improved ? '↓' : '↑'}${Math.abs(g.dropRel).toFixed(0)}%</small></span>
      </button>`;
    })
    .join('');

  return `<div class="vz-db-wrap">
    <div class="vz-legend-bar">
      <span><i class="vz-dot-sm is-base"></i>月台历史预测 WMAPE</span>
      <span><i class="vz-dot-sm is-good"></i>加入上游后下降 (${improvedCount}/${valid.length} 组改善)</span>
      <span><i class="vz-dot-sm is-warn"></i>误差上升</span>
      <button type="button" class="textbtn vz-db-toggle" data-vz-uptoggle>${showAll ? '收起至高箱量前 16 组' : `展开全部 ${valid.length} 个有效组`}</button>
    </div>
    <div class="vz-db-scale" aria-hidden="true"><span>园区 / 货类</span><div class="vz-db-ticks">${scaleTicks.map(t => `<span>${t}</span>`).join('')}</div><span>基线 → 加上游</span></div>
    <div class="vz-db-list">${rowsHtml}</div>
    <p class="chartfoot">按验证期箱量降序排列。横轴标尺随展示组动态缩放（当前上限 ${Math.round(maxPct)}%）；点击任意哑铃行可直接联动下方 15 分钟预测曲线。</p>
  </div>`;
}

// ============================================================================
// 9. #capacity — Small-Vehicle Quote Break-Even Sensitivity Curve + 720-Box 9-Tier Bars
// ============================================================================
export function renderCapacityQuoteCurve(trial60, currentQuote) {
  if (!trial60) return '';
  const baseCost = trial60.baseline.cost;
  const fixed67 = trial60.capacity300.unchanged67Cost;
  const var300 = trial60.capacity300.cost - fixed67;
  const breakEvenPct = trial60.smallBreakEvenFareRatio * 100;

  const saveAt = q => (baseCost - (fixed67 + (var300 * q) / 100)) / 10000;
  const qMin = 40;
  const qMax = 100;
  const yTop = Math.max(100, Math.ceil(saveAt(qMin) / 100) * 100);
  const yBot = Math.min(-100, Math.floor(saveAt(qMax) / 100) * 100);

  const W = 540;
  const H = 224;
  const pad = { l: 54, r: 22, t: 24, b: 38 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const xOf = q => pad.l + ((q - qMin) / (qMax - qMin)) * plotW;
  const yOf = v => pad.t + ((yTop - v) / (yTop - yBot)) * plotH;

  const yZero = yOf(0);
  const xBe = xOf(Math.max(qMin, Math.min(qMax, breakEvenPct)));
  const xCur = xOf(currentQuote);
  const sCur = saveAt(currentQuote);
  const yCur = yOf(sCur);

  const xTicks = [40, 50, 60, 70, 80, 90, 100];
  const yTicks = [yBot, Math.round(yBot / 2), 0, Math.round(yTop / 2), yTop];

  const grid =
    yTicks
      .map(v => `<line x1="${pad.l}" y1="${yOf(v).toFixed(1)}" x2="${W - pad.r}" y2="${yOf(v).toFixed(1)}" class="${v === 0 ? 'vz-zero-line' : 'vz-grid'}"/>
        <text x="${pad.l - 8}" y="${(yOf(v) + 4).toFixed(1)}" text-anchor="end" class="vz-tick">${v > 0 ? '+' : ''}${v}</text>`)
      .join('') +
    xTicks
      .map(v => `<text x="${xOf(v).toFixed(1)}" y="${H - pad.b + 17}" text-anchor="middle" class="vz-tick">${v}%</text>`)
      .join('');

  const profitPoly = `M${xOf(qMin).toFixed(1)} ${yZero.toFixed(1)} L${xOf(qMin).toFixed(1)} ${yOf(saveAt(qMin)).toFixed(1)} L${xBe.toFixed(1)} ${yZero.toFixed(1)} Z`;
  const lossPoly = `M${xBe.toFixed(1)} ${yZero.toFixed(1)} L${xOf(qMax).toFixed(1)} ${yOf(saveAt(qMax)).toFixed(1)} L${xOf(qMax).toFixed(1)} ${yZero.toFixed(1)} Z`;
  const lineD = `M${xOf(qMin).toFixed(1)} ${yOf(saveAt(qMin)).toFixed(1)} L${xOf(qMax).toFixed(1)} ${yOf(saveAt(qMax)).toFixed(1)}`;
  const curTone = sCur >= 0 ? 'var(--gain)' : 'var(--loss)';
  const tip = esc(`<b>当前假设小车报价：原价的 ${currentQuote}%</b><br>相对原 600 箱车净节省：<b>${fmtMoney(sCur * 10000, true)}</b><br>盈亏平衡临界报价：<b>${breakEvenPct.toFixed(2)}%</b>`);

  return `<div class="vz-cap-curve">
    <svg class="vz-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="300箱小车报价比例与净节省敏感性曲线">
      ${grid}
      <path d="${profitPoly}" class="vz-zone-profit"/>
      <path d="${lossPoly}" class="vz-zone-loss"/>
      <line x1="${xBe.toFixed(1)}" y1="${pad.t}" x2="${xBe.toFixed(1)}" y2="${H - pad.b}" class="vz-be-line"/>
      <rect x="${Math.min(W - pad.r - 118, xBe - 58).toFixed(1)}" y="${pad.t + 2}" width="116" height="20" rx="5" class="vz-be-tag"/>
      <text x="${Math.min(W - pad.r - 118, xBe - 58) + 58}" y="${pad.t + 15.5}" text-anchor="middle" class="vz-be-txt">临界线 ${breakEvenPct.toFixed(1)}%</text>
      <path d="${lineD}" fill="none" stroke="var(--cyan)" stroke-width="2.6"/>
      <line x1="${xCur.toFixed(1)}" y1="${yZero.toFixed(1)}" x2="${xCur.toFixed(1)}" y2="${yCur.toFixed(1)}" stroke="${curTone}" stroke-width="1.8" stroke-dasharray="3 3"/>
      <g tabindex="0" role="group" data-tip="${tip}">
        <circle cx="${xCur.toFixed(1)}" cy="${yCur.toFixed(1)}" r="10" fill="${curTone}" opacity="0.2"/>
        <circle cx="${xCur.toFixed(1)}" cy="${yCur.toFixed(1)}" r="5.5" fill="${curTone}" stroke="var(--surface)" stroke-width="2"/>
      </g>
      <text x="${pad.l}" y="${pad.t - 8}" class="vz-axis-title">月净节省（万元）</text>
      <text x="${W - pad.r}" y="${H - 6}" text-anchor="end" class="vz-axis-title">300 箱小车单趟报价 / 原价比例</text>
    </svg>
  </div>`;
}

export function renderCapacity720Bars(trials, highlightDt = 60) {
  if (!trials || !trials.length) return '';
  const maxRate = Math.max(1, ...trials.map(t => t.largeSavingsRate * 100));
  const bars = trials
    .map(t => {
      const rate = t.largeSavingsRate * 100;
      const hPct = Math.max(4, (rate / maxRate) * 100);
      const isHi = t.dt === highlightDt;
      const tip = esc(
        `<b>ΔT = ${t.dt} 分钟 · 非 RBC 扩容 600→720 箱</b><br>` +
          `原直发成本：${fmtMoney(t.baseline.cost)} → 扩容后：${fmtMoney(t.capacity720.cost)}<br>` +
          `净节省：<b>${fmtMoney(t.largeSavings)}（${rate.toFixed(2)}%）</b> · 减车 ${fmt(t.baseline.trips - t.capacity720.trips)} 趟`,
      );
      return `<div class="vz-cap-bar ${isHi ? 'is-hi' : ''}" tabindex="0" role="group" data-tip="${tip}">
        <span class="vz-cap-val">${rate.toFixed(1)}%</span>
        <div class="vz-cap-col"><i style="height:${hPct.toFixed(1)}%"></i></div>
        <small>${t.dt}′</small>
      </div>`;
    })
    .join('');

  return `<div class="vz-cap-bars" role="img" aria-label="九档等待上限下720箱扩容净省比例">${bars}</div>`;
}

// ============================================================================
// 10. #structure — Park 67 RBC 100% Hub Self-Proof & Factor Visual Bars
// ============================================================================
export function renderStructureProofStrip(lanes60, comparison) {
  const rbcLanes = (lanes60 || []).filter(r => r[2] === 'rbc');
  const rbcTotalBoxes = rbcLanes.reduce((s, r) => s + r[12], 0);
  const rbcTo67Boxes = rbcLanes.filter(r => r[1] === 67).reduce((s, r) => s + r[12], 0);
  const rbcTo67Trips = rbcLanes.filter(r => r[1] === 67).reduce((s, r) => s + r[3], 0);
  const rbcOrigins = new Set(rbcLanes.map(r => r[0])).size;
  const ratio67 = rbcTotalBoxes ? (rbcTo67Boxes / rbcTotalBoxes) * 100 : 0;

  const items = [
    { key: 'price', label: '单趟运价比（线路距离结构）', val: comparison.factors.price, tone: 'cyan' },
    { key: 'capacity', label: '单车容量倒数比（600 vs 720箱）', val: comparison.factors.capacity, tone: 'amber' },
    { key: 'utilization', label: '总容量利用率倒数比（装载差异）', val: comparison.factors.utilization, tone: 'teal' },
  ];
  const maxFactor = Math.max(1.5, ...items.map(i => i.val));

  const barsHtml = items
    .map(it => {
      const w = (it.val / maxFactor) * 100;
      const pctDelta = ((it.val - 1) * 100).toFixed(1);
      const tip = esc(`<b>${it.label}</b><br>乘法因子：<b>× ${it.val.toFixed(4)}</b>（拉高单箱成本 ${it.val >= 1 ? '+' : ''}${pctDelta}%）`);
      return `<div class="vz-fac-row" tabindex="0" role="group" data-tip="${tip}">
        <div class="vz-fac-meta"><span>${it.label}</span><b>× ${it.val.toFixed(4)} <em>(${it.val >= 1 ? '+' : ''}${pctDelta}%)</em></b></div>
        <div class="vz-fac-track"><i class="vz-fac-${it.tone}" style="width:${w.toFixed(1)}%"></i></div>
      </div>`;
    })
    .join('');

  return `<div class="vz-struct-grid">
    <div class="vz-fac-card">
      <div class="vz-fac-title">非 RBC ÷ 补货单箱成本（× ${comparison.ratio.toFixed(4)}）三因子拆解</div>
      ${barsHtml}
    </div>
    <div class="vz-proof67-card">
      <span class="vz-proof67-kicker">原表实时核验 · 67 号园区 RBC 集散规律</span>
      <div class="vz-proof67-metric"><strong>${ratio67.toFixed(2)}%</strong><span>RBC 货流发往 67 号园区</span></div>
      <p>实时扫描 ΔT=60 全部 ${rbcLanes.length} 组 RBC 线路：来自 <b>${rbcOrigins}</b> 个发货园区的 <b>${wan(rbcTo67Boxes)} 万箱</b>（${fmt(rbcTo67Trips)} 趟车）全部汇聚至 67 号单目的地，证明 RBC 呈现高度单心汇集拓扑，且 67 号出发三类货均适用 600 箱容量特例。</p>
    </div>
  </div>`;
}
