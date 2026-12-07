// 成本与装载 (#overview): network-wide direct-shipping cost, tail-truck loads and the
// lanes where low-load freight concentrates.

import { app, baseline } from '../core/context.js';
import { bindChartTooltips, bindSpotlightCards } from '../core/charts.js';
import { on } from '../core/events.js';
import { esc, fmt, moneyNum, moneyPhrase, moneyUnit, pct, wan } from '../core/format.js';
import { showModal } from '../core/modal.js';
import { currentId } from '../core/nav.js';
import { render } from '../core/router.js';
import { pageHeader } from '../core/shell.js';
import { icon, kpi, panelHead, smallGrid, subNavTabs, tag, textButton, waitSelect } from '../core/ui.js';
import { renderLoadCompositionStrip, renderParkQuadrantScatter } from '../core/viz-panels.js';
import { changeSharedDt, exportButton, laneTable, openParkInLanes } from './lanes.js';

// Totals layout from api/analysis → deltas[dt].total
const T = { trips: 0, cost: 1, tails: 2, low: 4, lowCost: 5, load: 10 };
const BANDS = ['不足 25%', '25%–50%', '50%–80%', '80%–不足满载'];
// Unified severity palette strictly matching renderLoadCompositionStrip (.vz-seg-b0..b3)
const BAND_COLORS = ['#dc2626', '#d97706', '#0d9488', '#0284c7'];
const compactQuery = window.matchMedia('(max-width:600px)');
const state = { metric: 'cost' };

function curve() {
  const costMode = state.metric === 'cost';
  const max = costMode ? 7000 : 100;
  const width = compactQuery.matches ? 362 : 523;
  const left = compactQuery.matches ? 38 : 52;
  const right = width - 25;
  const x = i => left + (i * (right - left)) / (app.deltas.length - 1);
  const y = v => 136 - (v / max) * 110;
  const values = app.deltas.map(dt => {
    const t = baseline(dt).total;
    return costMode ? t[T.cost] / 10000 : (t[T.tails] / t[T.trips]) * 100;
  });
  const points = values.map((v, i) => [x(i), y(v)]);
  const line = points.map(([px, py], i) => `${i ? 'L' : 'M'}${px} ${py}`).join(' ');
  const index = app.deltas.indexOf(app.dt);
  const [cx, cy] = points[index];
  const name = costMode ? '总运费' : '尾车率';
  const total = baseline().total;
  const bubble = costMode ? wan(total[T.cost]) + ' 万元' : pct(total[T.tails], total[T.trips]);
  const bx = Math.max(left, Math.min(cx - 48, width - 107));
  const by = Math.max(0, cy - 34);
  const ticks = costMode ? [0, 2000, 4000, 6000] : [0, 25, 50, 75, 100];
  const grid = ticks
    .map(v => `<path d="M${left} ${y(v)} H${right}" stroke="var(--chart-grid)" stroke-dasharray="3 4"/><text x="${left - 7}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`)
    .join('');
  const dots = points
    .map(([px, py], i) => {
      const dt = app.deltas[i];
      const on = index === i;
      const bt = baseline(dt).total;
      const tip = esc(
        `<b>ΔT = ${dt} 分钟 · 直发基准（点击切换全页档位）</b><br>` +
          `总运费：<b>${moneyPhrase(bt[T.cost])}</b> · 共 ${fmt(bt[T.trips])} 趟<br>` +
          `尾车率：<b>${pct(bt[T.tails], bt[T.trips])}</b> · 平均装载 <b>${(bt[T.load] * 100).toFixed(1)}%</b>`,
      );
      return `<g role="button" tabindex="0" data-dt="${dt}" data-tip="${tip}" aria-label="等待 ${dt} 分钟，${name} ${values[i].toFixed(2)}"><rect x="${px - 20}" y="14" width="40" height="145" fill="transparent"/><circle cx="${px}" cy="${py}" r="12" fill="transparent"/><circle cx="${px}" cy="${py}" r="${on ? 5 : 3.6}" fill="${on ? 'var(--teal)' : 'var(--surface)'}" stroke="var(--teal)" stroke-width="2"/><text text-anchor="middle" x="${px}" y="155">${dt}</text></g>`;
    })
    .join('');
  return `<div class="chart-axis"><span>${costMode ? '单位：万元' : '单位：%'}</span><span class="key">全部直发</span></div><svg class="curve" viewBox="0 0 ${width} 162" preserveAspectRatio="xMidYMid meet" role="group" aria-label="各等待上限的${name}，点击圆点切换档位"><defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--teal)" stop-opacity=".30"/><stop offset="100%" stop-color="var(--teal)" stop-opacity=".03"/></linearGradient></defs>${grid}<path d="${line} L${right} 136 H${left} Z" fill="url(#area)"/><path d="${line}" fill="none" stroke="var(--teal)" stroke-width="3" stroke-linejoin="round"/><path d="M${cx} ${cy} V136" stroke="var(--teal-bright)" stroke-dasharray="3 3"/>${dots}<g pointer-events="none"><rect x="${bx}" y="${by}" width="97" height="22" rx="6" fill="var(--teal)"/><text class="bubble" x="${bx + 48.5}" y="${by + 15}" text-anchor="middle">${bubble}</text></g></svg>`;
}

function curveCard() {
  const toggle = `<div class="segment" aria-label="曲线指标">${[['cost', '总运费'], ['rate', '尾车率']]
    .map(([key, label]) => `<button type="button" data-metric="${key}" aria-pressed="${state.metric === key}" class="${state.metric === key ? 'on' : ''}">${label}</button>`)
    .join('')}</div>`;
  return `<article class="panel">${panelHead('等待时限与运输成本', '同一批货，比较九档等待上限', toggle)}${curve()}<div class="chartfoot">${icon('clock', true)}横轴为允许等待的分钟数，选择数据点可切换全页档位。</div></article>`;
}

function donutCard() {
  const { bands, total } = baseline();
  const tails = total[T.tails];
  let offset = 0;
  const arcs = bands
    .map((n, i) => {
      const share = (n / tails) * 100;
      const visible = Math.max(0, share - 0.65);
      const arc = `<circle cx="70" cy="70" r="56" fill="none" stroke="${BAND_COLORS[i]}" stroke-width="17" pathLength="100" stroke-dasharray="${visible} ${100 - visible}" stroke-dashoffset="${-offset}"/>`;
      offset += share;
      return arc;
    })
    .join('');
  const legend = bands
    .map((n, i) => `<button type="button" data-band="${i}" class="legrow" aria-label="查看装载${BANDS[i]}明细"><span><i style="background:${BAND_COLORS[i]}"></i>${BANDS[i]}</span><b>${pct(n, tails)}</b></button>`)
    .join('');
  return `<article class="panel">${panelHead('尾车装载分布', '按每趟车离开发货园区时的装载率统计', tag('直发基准', 'gray'))}<div class="donutrow"><div class="donut" role="img" aria-label="四档装载率的尾车占比"><svg viewBox="0 0 140 140">${arcs}</svg><div><strong>${fmt(tails)}</strong><small>尾车总趟数</small></div></div><div class="legend">${legend}</div></div><div class="chartfoot">${icon('box', true)}不足半载占尾车的 <b>${pct(total[T.low], tails)}</b></div></article>`;
}

function bandDetail(index) {
  const n = baseline().bands[index];
  showModal(
    '尾车装载 · ' + BANDS[index],
    tag('等待 ' + app.dt + ' 分钟') +
      smallGrid([['车次', fmt(n) + ' 趟'], ['占全部尾车', pct(n, baseline().total[T.tails], 2)]]) +
      '<p class="explain">各档均包含下界，不含上界。满载车已从分母中剔除。</p>',
  );
}

on('click', '[data-dt]', element => changeSharedDt(Number(element.dataset.dt)));
on('click', '[data-metric]', element => {
  state.metric = element.dataset.metric;
  render();
});
on('click', '[data-band]', element => bandDetail(Number(element.dataset.band)));
on('click', '[data-vz-park]', element => openParkInLanes(Number(element.dataset.vzPark)));
compactQuery.addEventListener('change', () => {
  if (currentId() === 'overview') render();
});

export default {
  id: 'overview',
  render() {
    const b = baseline();
    const t = b.total;
    const top = [...b.lanes].sort((a, b) => b[8] - a[8]).slice(0, 5);
    return (
      pageHeader('诊断全网直发成本花在哪里：定位尾车率、不足半载运费与高耗低载园区。', waitSelect('dt', app.dt) + exportButton()) +
      subNavTabs([['overview', '成本与装载', 'grid'], ['insights', '时段与线路', 'clock'], ['network', '园区路网', 'location'], ['structure', '货类结构', 'pie'], ['lanes', '全量线路明细', 'lanes']], 'overview', '问题诊断子视图') +
      `<section class="panel bento-spot section" aria-label="核心诊断结论">
        ${panelHead('核心诊断结论：成本花在哪里？', `ΔT = ${app.dt} 分钟全部直发基准`, tag('诊断结论'))}
        <p class="explain" style="margin:0">全月总运费 <b>${moneyPhrase(t[T.cost])}</b>（共 ${fmt(t[T.trips])} 趟），其中 <b>${pct(t[T.tails], t[T.trips])}</b> 为未满载尾车，<b>不足半载车次运费高达 ${moneyPhrase(t[T.lowCost])}（占全网 ${pct(t[T.lowCost], t[T.cost])}）</b>。浪费高度集中在稀疏线路的早晚及波谷尾车；但高频干线在等待期内本可自然装满，盲目拼车会拆散准满载车反增支，因此必须先保护自然满载、再对真尾车精准拼车或差异化调整等待时限。</p>
      </section>
      <section class="kpis" aria-label="全网直发指标">
        ${kpi('全网运输成本', moneyNum(t[T.cost]), moneyUnit(), '共发出 <b>' + fmt(t[T.trips]) + '</b> 趟车', 'cost')}
        ${kpi('尾车占比', pct(t[T.tails], t[T.trips]).slice(0, -1), '%', '未满载发车 <b>' + fmt(t[T.tails]) + '</b> 趟', 'truck', 'orange')}
        ${kpi('平均装载率', (t[T.load] * 100).toFixed(1), '%', '按单车实际箱数与容量计算', 'box', 'blue')}
        ${kpi('不足半载运费', moneyNum(t[T.lowCost]), moneyUnit(), '占全网运费 <b>' + pct(t[T.lowCost], t[T.cost]) + '</b>', 'pie', 'sage')}
      </section>
      <section class="panel bento-spot section">${panelHead('全网五档装载率车次构成', `含 100% 满载车与四档未满载尾车 · ΔT = ${app.dt} 分钟（点击任意尾车段可查明细）`, tag(`共 ${fmt(t[T.trips])} 趟`))}${renderLoadCompositionStrip(b.bands, t, app.dt)}</section>
      <section class="charts">${curveCard()}${donutCard()}</section>
      <section class="panel bento-spot section">${panelHead('21 发货园区「箱量 × 尾车率 × 运费」四象限诊断气泡图', `实时聚合 ΔT = ${app.dt} 分钟全部发货园区 · 点击任意园区气泡直达该园区线路明细`, tag('高耗低载精准定位', 'amber'))}${renderParkQuadrantScatter(b.lanes, app.dt)}</section>
      <section class="panel section">${panelHead('低装载运费集中的线路', '按线路与货类拆分，优先列出不足半载运费最高的五组', textButton('全部线路', 'data-action="goLanes"'))}${laneTable(top)}</section>`
    );
  },
  mount() {
    const root = document.querySelector('#main');
    bindChartTooltips(root);
    bindSpotlightCards(root);
  },
};
