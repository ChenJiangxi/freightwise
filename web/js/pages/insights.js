// 时段与线路 (#insights): low-load cost by departure date and hour, the lanes behind it,
// trip-level evidence with source line numbers, and the cost of waiting longer.

import { loadDiagnosis } from '../core/api.js';
import { bindChartTooltips } from '../core/charts.js';
import { app, CARGO_NAMES, cargoOptions } from '../core/context.js';
import { on } from '../core/events.js';
import { esc, fmt, hourLabel, moneyNum, moneyUnit, pct, wan } from '../core/format.js';
import { closeModal, modalOpen, showModal } from '../core/modal.js';
import { currentId } from '../core/nav.js';
import { render } from '../core/router.js';
import { getSettings } from '../core/settings.js';
import { pageHeader } from '../core/shell.js';
import { button, icon, kpi, metricRows, panelHead, route, select, smallGrid, tag, table, textButton, waitSelect } from '../core/ui.js';
import { showLaneOnMap } from './network.js';

const EVIDENCE_DT = 60;
const EVIDENCE_PAGE_SIZE = 20;

/** “2026-09-01” → “9 月 1 日” */
const dayLabel = iso => `${Number(iso.slice(5, 7))} 月 ${Number(iso.slice(8, 10))} 日`;
const monthLabel = () => `${Number(app.source.sourceEnd.slice(5, 7))} 月`;
const state = { start: '', end: '', cargo: 'all', dt: null, request: 0, result: null, metric: 'low_cost', evidence: null, trips: [] };

const body = () => document.querySelector('#diagnosticBody');

async function load() {
  const id = ++state.request;
  const error = document.querySelector('#diagError');
  if (!error) return;
  if (state.start > state.end) {
    error.textContent = '结束日期不能早于开始日期。';
    return;
  }
  error.textContent = '';
  body().setAttribute('aria-busy', 'true');
  const conclusion = document.querySelector('#diagnosticConclusion');
  if (conclusion) conclusion.innerHTML = panelHead('诊断结论', '正在更新所选范围的数据', tag('时段与线路')) + '<p class="explain">正在计算…</p>';
  try {
    const result = await loadDiagnosis({ dt: state.dt, cargo: state.cargo, from: state.start, to: state.end });
    if (id !== state.request || currentId() !== 'insights') return;
    state.result = result;
    if (conclusion) conclusion.innerHTML = diagnosticConclusion(result);
    body().innerHTML = content(result);
    bindChartTooltips(body());
  } catch (e) {
    if (id === state.request && currentId() === 'insights') {
      error.textContent = e.message;
      if (conclusion) conclusion.innerHTML = panelHead('诊断结论', '当前查询未完成', tag('时段与线路')) + '<p class="explain">暂无可展示的结果，请检查筛选条件后重试。</p>';
      body().innerHTML = '<p class="empty">查询未完成，请调整范围或重试。</p>';
    }
  } finally {
    body()?.removeAttribute('aria-busy');
  }
}

function diagnosticConclusion(r) {
  const s = r.summary;
  const scope = `${esc(r.start)} 至 ${esc(r.end)} · ${r.cargo === 'all' ? '全部货类' : esc(CARGO_NAMES[r.cargo] || r.cargo)} · 等待上限 ${r.dt} 分钟`;
  if (!s.trips) return panelHead('诊断结论', scope, tag('当前筛选')) + '<p class="explain">所选范围内没有发车记录，请调整日期或货类。</p>';
  const totals = new Map();
  for (const h of r.hourly) totals.set(h.hour, (totals.get(h.hour) || 0) + h.low_cost);
  const peak = [...totals].sort((a, b) => b[1] - a[1])[0];
  const top = r.lanes[0];
  const hour = peak ? `累计不足半载运费最高的小时为 <b>${hourLabel(peak[0])}—${hourLabel(peak[0] + 1)}</b>，共 <b>${wan(peak[1])} 万元</b>。` : '';
  const lane = top ? `不足半载运费最高的线路货类为 <b>${top.o}→${top.d} · ${esc(CARGO_NAMES[top.cargo] || top.cargo)}</b>，${fmt(top.low)} / ${fmt(top.trips)} 趟不足半载。` : '';
  return panelHead('诊断结论', scope, tag('当前筛选')) + `<p class="explain">所选范围直发 <b>${fmt(s.trips)} 趟</b>，不足半载运费 <b>${wan(s.low_cost)} 万元</b>，占总运费 <b>${pct(s.low_cost, s.cost)}</b>。${hour}${lane}这些费用是诊断指标，实际可节省金额需通过调度对照验证。</p>`;
}

function content(r) {
  const s = r.summary;
  const top = r.lanes[0];
  const series = r.stability.series;
  const first = series[0];
  const last = series.at(-1);
  const change = first ? last.fixedCostPer1000 / first.fixedCostPer1000 - 1 : 0;
  const i = r.curves.findIndex(c => c.dt === r.dt);
  const from = r.curves[i === r.curves.length - 1 ? i - 1 : i];
  const to = r.curves[i === r.curves.length - 1 ? i : i + 1];
  const saving = from && to ? from.cost - to.cost : 0;
  const spill = r.meta.boundary.find(b => b.dt === r.dt);
  const byHour = new Map();
  for (const h of r.hourly) {
    const total = byHour.get(h.hour) || { hour: h.hour, cost: 0, low_cost: 0 };
    total.cost += h.cost;
    total.low_cost += h.low_cost;
    byHour.set(h.hour, total);
  }
  const busiest = [...byHour.values()].sort((a, b) => b.low_cost - a.low_cost)[0];
  const findings = [
    ['低装载费用分布有多广', r.lanes.length ? `按当前范围，前 10 组线路×货类占不足半载运费的 ${pct(r.top10Cost, r.lowCostTotal)}，金额 ${wan(r.top10Cost)} 万元。` : '当前范围无发车记录。', '集中度与持续性', 'concentration', 'pie', 'orange'],
    ['哪些线路持续低装载', top ? `${top.o}→${top.d} · ${CARGO_NAMES[top.cargo]}，${fmt(top.low)} / ${fmt(top.trips)} 趟不足半载。在 ${top.lowMajorityDays} / ${top.activeDays} 个发车日，低装载车达到一半。` : '当前范围无发车记录。', '查看这条线的车次', 'topEvidence', 'lanes', ''],
    ['每千箱成本在怎样变化', first ? `完整四周按首周货量占比固定线路结构，单位运费从 ${first.fixedCostPer1000.toFixed(2)} 到 ${last.fixedCostPer1000.toFixed(2)} 元/千箱，${change >= 0 ? '增加' : '减少'} ${(Math.abs(change) * 100).toFixed(1)}%。` : '完整四周缺少可比线路。', '查看四周对比', 'stability', 'scan', ''],
  ];
  const heatToggle = `<div class="segment"><button type="button" class="${state.metric === 'low_cost' ? 'on' : ''}" data-heat="low_cost">运费</button><button type="button" class="${state.metric === 'rate' ? 'on' : ''}" data-heat="rate">成本占比</button></div>`;
  return `<div class="diagnostic-scope">当前查询为 ${r.start} 至 ${r.end} 发出的直发车 · ${r.cargo === 'all' ? '全部货类' : CARGO_NAMES[r.cargo]} · ΔT = ${r.dt} 分钟</div>
  <section class="kpis">
    ${kpi('不足半载运费', moneyNum(s.low_cost), moneyUnit(), `占该范围总运费 <b>${pct(s.low_cost, s.cost)}</b>`, 'cost', 'orange')}
    ${kpi('每千箱运费', s.boxes ? fmt(Math.round(s.costPer1000)) : '—', '元', `发运 ${wan(s.boxes)} 万箱 · 运费 ${moneyNum(s.cost)} ${moneyUnit()}`, 'box')}
    ${kpi('平均实际等待', s.waitMean === null ? '—' : s.waitMean.toFixed(2), '分钟', '按箱数加权，计入满载提前出发的车', 'clock', 'blue')}
    ${kpi('95% 的箱子等待不超过', s.waitP95 ?? '—', '分钟', `上限 ${r.dt} 分钟 · 覆盖 ${fmt(s.trips)} 趟`, 'truck', 'sage')}
  </section>
  <section class="findings">${findings
    .map(([title, text, cta, key, name, tone]) => `<button type="button" class="card finding" data-diag="${key}"><span class="kicon ${tone}">${icon(name, true)}</span><h3>${title}</h3><p>${text}</p><span class="flink">${cta}</span></button>`)
    .join('')}</section>
  <section class="panel section">${panelHead('低装载成本发生在什么时候', '每格是一个发车小时，点击查看准确时间和车次证据', heatToggle)}
    <p class="heat-summary">${busiest ? `所选日期累计低装载运费最多的小时为 ${hourLabel(busiest.hour)}—${hourLabel(busiest.hour + 1)}，共 ${wan(busiest.low_cost)} 万元，占该小时全部运费的 ${pct(busiest.low_cost, busiest.cost)}。` : ''}</p>
    <div id="timeHeatmap">${heatmap(r)}</div>
    <p class="chartfoot">${icon('info', true)}“—”为该时段无发车；低装载定义为不足半载。逐车证据当前覆盖 ${EVIDENCE_DT} 分钟档。</p></section>
  <section class="panel section" id="concentration">${panelHead('集中度与持续性', '按不足半载运费降序 · 发车日含所选范围内的跨月结清日', tag('前 12 组', 'gray'))}
    ${table(['线路 / 货类', '不足半载车', '不足半载运费', '累计占比', '低装载过半日 / 发车日', '证据'], concentrationRows(r))}</section>
  <div class="duo section"><section class="panel" id="stability">${panelHead('固定线路结构后的四周变化', `${r.stability.start} 至 ${r.stability.end} · ${r.dt} 分钟档`, textButton('计算口径', 'data-diag="standardizeInfo"'))}
      ${table(['发车周', '实际元 / 千箱', '固定结构元 / 千箱'], series.map(w => `<tr><td>${w.fromDate.slice(5)}—${w.toDate.slice(5)}</td><td>${w.actualCostPer1000.toFixed(2)}</td><td>${w.fixedCostPer1000.toFixed(2)}</td></tr>`).join(''), 'compact')}
      <p class="chartfoot">可比线路×货类 ${r.stability.groups} 组，覆盖首周 ${pct(r.stability.firstWeekCoverage, 1)} 的箱量。货流结构逐周有变化，策略参数需要按周更新。</p></section>
    <section class="panel">${panelHead('再多等 20 分钟，代价是多少', '完整输入及月底结清 · 与日期筛选独立')}
      ${from && to ? `<div class="tradeoff-main"><b>${from.dt}<em>→</em>${to.dt}<small>分钟上限</small></b><span>同一批货直发少花 <strong>${wan(saving)} 万元</strong></span></div>${smallGrid([['每箱平均多等', (to.waitMean - from.waitMean).toFixed(2) + ' 分钟'], ['95% 箱子的等待门槛', `${from.waitP95} → ${to.waitP95} 分钟`]])}` : ''}
      ${textButton('查看全部九档', 'data-diag="tradeoffTable"')}
      <p class="explain">这笔节省来自放宽等待上限。是否接受延迟，需要补货与拣货各自的业务时效要求。</p></section></div>
  <section class="panel section">${panelHead('事后等货诊断', `${EVIDENCE_DT} 分钟档 · 当前日期和货类 · 已剔除观察窗不完整的车次`)}${waitingCohorts(r)}
    <p class="explain">在每趟发出后，再观察同线同类 20 分钟的到货能否补满。该诊断仅用于量化“若能提前预知未来货量”的潜在改善空间，实际在线决策严禁使用未来数据。</p></section>`;
}

function heatScale(result) {
  const isRate = state.metric === 'rate';
  const value = item => (isRate ? (item.cost ? item.low_cost / item.cost : 0) : item.low_cost);
  const maximum = Math.max(0, ...result.hourly.map(value));
  let step = 0.2;
  if (!isRate) {
    const target = Math.max(1, maximum / 6);
    const magnitude = 10 ** Math.floor(Math.log10(target));
    step = [1, 2, 2.5, 5, 10].find(n => n * magnitude >= target) * magnitude;
  }
  const palette = isRate
    ? ['#fff7bc', '#fec44f', '#fe9929', '#d95f0e', '#8c2d04']
    : ['#fff7bc', '#fee391', '#fec44f', '#fe9929', '#d95f0e', '#8c2d04'];
  const rangeValue = n => (isRate ? Math.round(n * 100) + '%' : fmt(n / 1000));
  return {
    isRate,
    value,
    palette,
    level: n => Math.min(palette.length - 1, Math.floor(n / step)),
    cellValue: n => (isRate ? Math.round(n * 100) + '%' : (n / 1000).toFixed(n > 0 && n < 1000 ? 2 : 1)),
    legend: index => rangeValue(index * step) + '–' + rangeValue((index + 1) * step),
    title: isRate ? '不足半载运费占比' : '不足半载运费 / 千元',
  };
}

function heatmap(result) {
  const scale = heatScale(result);
  const dates = [];
  for (let date = new Date(result.start + 'T00:00:00Z'); date <= new Date(result.end + 'T00:00:00Z'); date.setUTCDate(date.getUTCDate() + 1)) {
    dates.push(date.toISOString().slice(0, 10));
  }
  const entries = new Map(result.hourly.map(item => [item.day + '-' + item.hour, item]));
  const rows = dates
    .map(day => {
      const cells = Array.from({ length: 24 }, (_, hour) => {
        const item = entries.get(day + '-' + hour);
        const value = item ? scale.value(item) : 0;
        const level = scale.level(value);
        const ink = level === scale.palette.length - 1 ? '#ffffff' : '#1e1308';
        const description = item ? `不足半载运费 ${fmt(item.low_cost)} 元，占该小时运费 ${pct(item.low_cost, item.cost)}，共 ${fmt(item.trips)} 趟车` : '无发车记录';
        const tipAttr = item ? `data-tip="${esc(`<b>${day} ${hourLabel(hour)}—${hourLabel(hour + 1)}</b><br>不足半载运费：<b>¥${fmt(item.low_cost)}</b>（占 ${pct(item.low_cost, item.cost)}）<br>发车数：${fmt(item.trips)} 趟（点击查看明细）`)}"` : '';
        return `<button type="button" class="heat-cell" data-cell="${day},${hour}" ${item ? '' : 'disabled'} style="--cell-color:${scale.palette[level]};--cell-ink:${ink}" ${tipAttr} aria-label="${day} ${hourLabel(hour)}，${description}">${item ? scale.cellValue(value) : '—'}</button>`;
      }).join('');
      return `<span class="heat-date">${day.slice(5)}</span>${cells}`;
    })
    .join('');
  const ranges = scale.palette.map((color, i) => `<span><i style="background:${color}"></i>${scale.legend(i)}</span>`).join('');
  const ranked = [...result.hourly]
    .sort((a, b) => scale.value(b) - scale.value(a) || b.low_cost - a.low_cost)
    .slice(0, 5)
    .map(
      item =>
        `<button type="button" class="heat-rank-row" data-cell="${item.day},${item.hour}"><span>${item.day.slice(5)} <b>${hourLabel(item.hour)}—${hourLabel(item.hour + 1)}</b></span><strong>${scale.isRate ? pct(item.low_cost, item.cost) : '¥' + fmt(item.low_cost)}</strong><small>${fmt(item.trips)} 趟 · 不足半载运费占比 ${pct(item.low_cost, item.cost)}</small></button>`,
    )
    .join('');
  return `<div class="heat-scale"><strong>${scale.title}</strong><div class="heat-swatches">${ranges}<span><i class="no-trips"></i>无发车</span></div></div>
  <div class="heat-layout"><div class="heat-scroll"><div class="heat-grid"><div></div>${Array.from({ length: 24 }, (_, h) => `<span class="heat-hour">${String(h).padStart(2, '0')}</span>`).join('')}${rows}</div></div>
  <div class="heat-rank"><h3>${scale.isRate ? '占比最高的 5 个时段' : '费用最高的 5 个时段'}</h3><p>按当前日期与货类筛选</p>${ranked || '<p>所选范围无发车。</p>'}</div></div>
  <p class="heat-reading">${scale.isRate ? '格内显示百分比，分档固定为每 20 个百分点。' : '格内显示千元，图例为当前筛选下的金额档位。跨范围比较请核对金额和图例。'} 点击格子或时段排名可查看证据。可节省金额需要排车对照验证。</p>`;
}

function concentrationRows(r) {
  let cumulative = 0;
  return (
    r.lanes
      .slice(0, 12)
      .map(l => {
        cumulative += l.low_cost;
        return `<tr><td>${route(l.o, l.d)}<small class="cell-sub">${CARGO_NAMES[l.cargo]}</small></td><td>${fmt(l.low)} / ${fmt(l.trips)}</td><td>¥${fmt(l.low_cost)}</td><td>${pct(cumulative, r.lowCostTotal)}</td><td>${l.lowMajorityDays} / ${l.activeDays}</td><td>${textButton('车次', `data-diagnosis-lane="${l.o},${l.d},${l.cargo}"`)}</td></tr>`;
      })
      .join('') || '<tr><td colspan="6">所选范围无发车记录。</td></tr>'
  );
}

function waitingCohorts(r) {
  return `<div class="waiting-cohorts">${['low', 'near']
    .map(band => {
      const row = r.waiting60.find(x => x.band === band) || { eligible: 0, filled: 0, censored: 0 };
      return `<div><small>${band === 'low' ? '不足半载尾车' : '已装八成以上的尾车'}</small><b>${row.eligible ? pct(row.filled, row.eligible, 2) : '—'}</b><span>${fmt(row.filled)} / ${fmt(row.eligible)} 趟可补满</span><small>观察不完整排除 ${fmt(row.censored)} 趟</small><small>本趟末箱到货后平均再等 ${row.idleMean == null ? '—' : row.idleMean.toFixed(2)} 分钟</small><small>发车前至少 20 分钟无新货的有 ${fmt(row.idle20 || 0)} 趟</small></div>`;
    })
    .join('')}</div>`;
}

const evidenceTitle = `${EVIDENCE_DT} 分钟档 · 低装载车次证据`;

async function showEvidence(params) {
  const query = { from: state.start, to: state.end, cargo: state.cargo, page: 0, ...params };
  state.evidence = query;
  showModal(evidenceTitle, '<p class="empty">读取具体发车时间…</p>');
  try {
    const response = await fetch('api/evidence?' + new URLSearchParams(query));
    const result = await response.json();
    if (state.evidence !== query || !modalOpen()) return;
    if (!response.ok) throw new Error(result.error);
    state.trips = result.trips;
    const rows =
      result.trips
        .map((t, i) => `<tr><td>${t.depart}<small class="cell-sub">${t.o}→${t.d} · ${CARGO_NAMES[t.cargo]}</small></td><td>${t.first_arrival}</td><td>${t.boxes} / ${t.cap}</td><td>${textButton('明细', `data-evidence-index="${i}"`)}</td></tr>`)
        .join('') || '<tr><td colspan="4">所选范围没有不足半载车。</td></tr>';
    const page = result.page;
    showModal(
      evidenceTitle,
      `<p class="explain">${result.start} 至 ${result.end}，按模拟发车时间筛选。以下为按官方直发规则生成的车次。</p>${table(['发车时间 / 线路', '首箱到月台', '装载箱数', '核对'], rows)}<div class="pagination"><span>共 ${fmt(result.total)} 趟 · 第 ${page + 1} 页</span><div class="row">${button('上一页', `data-evidence-page="${page - 1}" ${page ? '' : 'disabled'}`)}${button('下一页', `data-evidence-page="${page + 1}" ${(page + 1) * EVIDENCE_PAGE_SIZE >= result.total ? 'disabled' : ''}`)}</div></div>`,
    );
  } catch (e) {
    showModal('证据读取失败', `<p class="explain">${esc(e.message)}</p>`);
  }
}

function tripEvidence(index) {
  const t = state.trips[index];
  if (!t) return;
  showModal(
    `${t.o}→${t.d} · ${t.depart} 发车`,
    tag(`${EVIDENCE_DT} 分钟直发回放`) +
      metricRows([
        ['首箱进入月台', t.first_arrival],
        ['末箱进入月台', t.last_arrival],
        ['发车', t.depart],
        ['按标准耗时抵达', t.arrival],
        ['实际装载 / 容量', `${t.boxes} / ${t.cap} 箱`],
        ['本趟运费', `¥${t.cost}`],
        ['随后 20 分钟同线同类到货', t.follow20 === null ? '观察窗不完整' : fmt(t.follow20) + ' 箱'],
      ]) +
      `<p class="explain">首条源记录 ${esc(t.first_ref)}<br>末条源记录 ${esc(t.last_ref)}。文件名后的数字是原始 CSV 行号，表头为第 1 行。</p><p class="hint">${esc(t.id)} · 最早一箱等到上限后触发未满载直发。末箱与首箱间隔可用于判断到货是否集中。</p><div class="row" style="margin-top:12px">${button('返回车次', 'data-diag="backEvidence"')}</div>`,
  );
}

function heatCell(key) {
  const [day, hour] = key.split(',');
  const r = state.result;
  const h = r.hourly.find(v => v.day === day && v.hour === Number(hour));
  if (!h) return;
  if (r.dt === EVIDENCE_DT) return showEvidence({ from: day, to: day, hour });
  showModal(
    `${day} ${hourLabel(Number(hour))}—${hourLabel(Number(hour) + 1)}`,
    tag('等待 ' + r.dt + ' 分钟') +
      smallGrid([['发车', fmt(h.trips) + ' 趟'], ['不足半载运费', fmt(h.low_cost) + ' 元'], ['尾车', fmt(h.tails) + ' 趟'], ['装运箱数', fmt(h.boxes) + ' 箱']]) +
      `<p class="hint">该档提供按小时的回放汇总。可逐车核对的详细证据覆盖 ${EVIDENCE_DT} 分钟档。</p>`,
  );
}

function action(key) {
  const s = app.source;
  const r = state.result;
  switch (key) {
    case 'apply':
      state.start = document.querySelector('#diagStart').value;
      state.end = document.querySelector('#diagEnd').value;
      state.cargo = document.querySelector('#diagCargo').value;
      state.dt = Number(document.querySelector('#diagDt').value);
      return load();
    case 'august':
    case 'reset':
      state.start = s.departuresStart;
      state.end = key === 'august' ? s.sourceEnd.slice(0, 10) : s.departuresEnd;
      return render();
    case 'concentration':
    case 'stability':
      return document.getElementById(key)?.scrollIntoView({ block: 'start' });
    case 'topEvidence':
      if (r.lanes[0]) showEvidence({ o: r.lanes[0].o, d: r.lanes[0].d, cargo: r.lanes[0].cargo });
      return;
    case 'backEvidence':
      return showEvidence(state.evidence);
    case 'standardizeInfo':
      return showModal(
        '固定结构单位运费如何计算',
        `<p class="explain">选取前四个完整七天区间都有货的线路×货类。固定第一周各组箱量作为权重，将各周同组的“运费 ÷ 箱数”加权求和，再换算为每千箱。</p><p class="explain">它用于检查线路组合改变是否掩盖了同组单位运费的变化。当前可比 ${r.stability.groups} 组，首周箱量覆盖率 ${pct(r.stability.firstWeekCoverage, 1)}。</p><p class="hint">固定结构值是分析指标。它不等于该周实际支出，也没有证明变化由某个调度原因造成。</p>`,
      );
    case 'tradeoffTable':
      return showModal(
        '同一批货的九档成本与实际等待',
        `<p class="explain">完整输入，包含最后一箱按时结清；按当前货类计算，与日期筛选独立。</p>${table(['等待上限', '成本 / 万元', '平均等待 / 分钟', 'P95 / 分钟'], r.curves.map(c => `<tr><td>${c.dt}</td><td>${wan(c.cost)}</td><td>${c.waitMean === null ? '—' : c.waitMean.toFixed(2)}</td><td>${c.waitP95 ?? '—'}</td></tr>`).join(''))}`,
      );
  }
}

on('click', '[data-diag]', element => action(element.dataset.diag));
on('click', '[data-cell]', element => heatCell(element.dataset.cell));
on('click', '[data-diagnosis-lane]', element => {
  const [o, d, cargo] = element.dataset.diagnosisLane.split(',');
  showEvidence({ o, d, cargo });
});
on('click', '[data-evidence-index]', element => tripEvidence(Number(element.dataset.evidenceIndex)));
on('click', '[data-evidence-page]', element => showEvidence({ ...state.evidence, page: Number(element.dataset.evidencePage) }));
on('click', '[data-evidence-map]', element => {
  const [o, d, cargo] = element.dataset.evidenceMap.split(',');
  closeModal();
  showLaneOnMap(+o, +d, cargo, EVIDENCE_DT);
});
on('click', '[data-heat]', element => {
  state.metric = element.dataset.heat;
  body().innerHTML = content(state.result);
  bindChartTooltips(body());
});

window.addEventListener('fw-settings-change', e => {
  const nextDt = Number(e.detail?.defaultDt);
  if (app.deltas.includes(nextDt) && nextDt !== state.dt) {
    state.dt = nextDt;
  }
});

export default {
  id: 'insights',
  render() {
    const s = app.source;
    if (!state.start) {
      state.start = s.departuresStart;
      state.end = s.departuresEnd;
    }
    if (state.dt == null) {
      const saved = Number(getSettings().defaultDt);
      state.dt = app.deltas.includes(saved) ? saved : 60;
    }
    const range = `min="${s.departuresStart}" max="${s.departuresEnd}"`;
    return (
      pageHeader('用发车日期、具体车次和成本对照，深挖尾车成因与可优化环节。') +
      `<section class="exec-lead" id="diagnosticConclusion" aria-label="诊断结论">${panelHead('诊断结论', '正在读取当前筛选结果', tag('时段与线路'))}</section>
      <section class="panel diagnostic-filters"><label>发车起日<input type="date" id="diagStart" ${range} value="${state.start}"></label><label>发车止日<input type="date" id="diagEnd" ${range} value="${state.end}"></label>${select('diagCargo', cargoOptions(), state.cargo, '诊断货类', 'box')}${waitSelect('diagDt', state.dt, '诊断等待上限')}${button('查询', 'data-diag="apply"', 'primary')}${textButton(`只看 ${monthLabel()}内发车`, 'data-diag="august"')}${textButton('含跨月结清', 'data-diag="reset"')}<p id="diagError" role="status"></p></section>
      <div id="diagnosticBody"><p class="empty">正在按时间核对成本与车次…</p></div>`
    );
  },
  mount: load,
};
