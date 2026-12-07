// 园区路网 (#network): park-to-park freight flows, offline pooling candidates and the
// fixed two-lane case trip, drawn on a travel-time topology (or imported coordinates).

import { app, CARGO_NAMES, cargoOptions } from '../core/context.js';
import { on } from '../core/events.js';
import { amount, esc, fmt, hourLabel, moneyNum, moneyUnit, pct, wan } from '../core/format.js';
import { showModal } from '../core/modal.js';
import { currentId, go } from '../core/nav.js';
import { render } from '../core/router.js';
import { pageHeader } from '../core/shell.js';
import { icon, options, panelHead, route, select, subNavTabs, tag, table, textButton, waitSelect } from '../core/ui.js';
import { CASE_CAPACITY, CASE_CARGO, CASE_DT, DEST, START, VIA, caseFacts } from './case-data.js';

const VIEW = { width: 810, height: 412, cx: 405, cy: 206 };
const COLORS = { active: '#ffbc70', main: '#72dbcc', base: '#588f93' };
const MEASURES = { boxes: '月台货量', cost: '直发运费', low_cost: '不足半载运费' };

const state = {
  payload: null, // current api/network response (starts with the start-up payload)
  cargo: 'all',
  layer: 'flow', // flow | pool | case
  measure: 'boxes',
  scope: 'main',
  geo: false,
  focus: null,
  selected: [START, DEST],
  candidate: 0,
  zoom: 1,
  dx: 0,
  dy: 0,
  stage: 1,
  grain: 'daily',
  selectedDay: null,
  detail: null,
  version: 0,
  detailRequest: 0,
  suppressClick: false,
};

const layerDt = () => (state.layer === 'flow' ? app.dt : CASE_DT);
const payload = () => state.payload || app.network;

/** Open the map on one directed lane (used from lane details and trip evidence). */
export function showLaneOnMap(o, d, cargo, dt = app.dt) {
  Object.assign(state, { layer: 'flow', focus: null, cargo, selected: [o, d] });
  app.dt = dt;
  go('network');
}

/** Open the map on the two-lane pooling case. */
export function showCaseOnMap() {
  Object.assign(state, { layer: 'case', cargo: CASE_CARGO, focus: null, stage: 1, zoom: 1, dx: 0, dy: 0 });
  go('network');
}

const candidates = () => app.analysis.offline.lanes.filter(a => state.cargo === 'all' || a[3] === state.cargo);

const linksInView = () =>
  payload().links.filter(r => state.focus === null || r.o === state.focus || r.d === state.focus);

const selectedLink = () => payload().links.find(r => r.o === state.selected[0] && r.d === state.selected[1]);

function resetSelection() {
  const links = linksInView();
  if (!links.some(r => r.o === state.selected[0] && r.d === state.selected[1])) {
    state.selected = links.length ? [links[0].o, links[0].d] : [];
  }
}

const picker = (id, items, current, title) =>
  `<label class="npick"><span>${title}</span><select id="${id}" aria-label="${title}">${options(items, current)}</select></label>`;

function kpis() {
  const links = linksInView();
  const parks = new Set(links.flatMap(l => [l.o, l.d]));
  const sum = key => links.reduce((total, l) => total + l[key], 0);
  const scope = state.focus === null ? '全网' : '所选园区';
  return [
    ['location', '活跃园区', parks.size, '个'],
    ['lanes', '有货线路', links.length, '条'],
    ['box', scope + '月台货量', wan(sum('boxes')), '万箱'],
    ['cost', scope + '直发运费', moneyNum(sum('cost')), moneyUnit()],
  ]
    .map(([name, label, value, unit]) => `<div class="atlas-kpi"><span class="atlas-symbol">${icon(name)}</span><div><small>${label}</small><b>${value}<em>${unit}</em></b></div></div>`)
    .join('');
}

function filters() {
  if (state.layer === 'case') {
    const f = caseFacts();
    return (
      picker('netStage', [['0', `${f.leaveStart} · ${START} 号发车`], ['1', `${f.leaveVia} · ${VIA} 号接货`], ['2', `${f.arrive} · ${DEST} 号到达`]], state.stage, '车次节点') +
      `<span class="mapnote">${Number(f.date.slice(5, 7))} 月 ${Number(f.date.slice(8))} 日 · 按标准时效回放</span>`
    );
  }
  if (state.layer === 'pool') {
    const list = candidates().map(([a, b, d, c, n], i) => [i, `${a} → ${b} → ${d} · ${CARGO_NAMES[c]} · ${n} 对`]);
    return picker('netCandidate', list, state.candidate, '配对线路') + `<span class="mapnote">事后配对 · 仅 ${CASE_DT} 分钟档</span>`;
  }
  const parks = payload().nodes.map(n => [n.id, '园区 ' + n.id]);
  return (
    picker('netFocus', [['all', '全网'], ...parks], state.focus ?? 'all', '聚焦园区') +
    picker('netMeasure', Object.entries({ boxes: '月台箱量', cost: '直发运费', low_cost: '低装载运费' }), state.measure, '线宽指标') +
    picker('netScope', [['main', '重点 18 条'], ['all', '全部线路']], state.scope, '显示线路') +
    (app.source.geography ? picker('netGeo', [['no', '时效布局'], ['yes', '经纬度布局']], state.geo ? 'yes' : 'no', '坐标') : '')
  );
}

function projector(nodes) {
  const mercator = lat => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const xs = nodes.map(n => (n.lon * Math.PI) / 180);
  const ys = nodes.map(n => mercator(n.lat));
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const zoom = Math.min(710 / Math.max(0.000001, x1 - x0), 300 / Math.max(0.000001, y1 - y0));
  return (lon, lat) => [VIEW.cx + ((lon * Math.PI) / 180 - (x0 + x1) / 2) * zoom, VIEW.cy - (mercator(lat) - (y0 + y1) / 2) * zoom];
}

function projectedNodes() {
  const nodes = payload().nodes;
  if (!state.geo) return nodes;
  const project = projector(nodes);
  return nodes.map(n => {
    const [x, y] = project(n.lon, n.lat);
    return { ...n, x, y };
  });
}

function basemap() {
  if (!state.geo || !app.basemap.length) return '';
  const project = projector(payload().nodes);
  const line = points => points.map(([lon, lat], i) => (i ? 'L' : 'M') + project(lon, lat).map(v => v.toFixed(2)).join(',')).join(' ');
  return app.basemap
    .map(shape => {
      const polygon = shape.type.endsWith('Polygon');
      const lines = shape.type === 'LineString' ? [shape.coordinates] : shape.type === 'MultiPolygon' ? shape.coordinates.flat() : shape.coordinates;
      const path = lines.map(p => line(p) + (polygon ? 'Z' : '')).join(' ');
      return `<path d="${path}" fill="${polygon ? '#30565a' : 'none'}" fill-opacity=".52" fill-rule="evenodd" stroke="#628081" stroke-opacity=".65" stroke-width=".8" pointer-events="none"/>`;
    })
    .join('');
}

/** Curved path between two parks, trimmed to the node radii. */
function road(a, b, ra, rb) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.max(1, Math.hypot(dx, dy));
  const bend = Math.min(36, len * 0.11);
  const mx = (a.x + b.x) / 2 + (-dy / len) * bend;
  const my = (a.y + b.y) / 2 + (dx / len) * bend;
  const f = Math.max(1, Math.hypot(mx - a.x, my - a.y));
  const e = Math.max(1, Math.hypot(b.x - mx, b.y - my));
  return `M${a.x + (ra * (mx - a.x)) / f},${a.y + (ra * (my - a.y)) / f} Q${mx},${my} ${b.x - (rb * (b.x - mx)) / e},${b.y - (rb * (b.y - my)) / e}`;
}

const drawingTransform = () =>
  `translate(${state.dx} ${state.dy}) translate(${VIEW.cx} ${VIEW.cy}) scale(${state.zoom}) translate(${-VIEW.cx} ${-VIEW.cy})`;

function drawMap() {
  const svg = document.getElementById('routeMap');
  if (!svg) return;
  const ranked = linksInView().sort((a, b) => b[state.measure] - a[state.measure]);
  const links = state.scope === 'all' || state.focus !== null ? ranked : ranked.slice(0, 18);
  const pick = selectedLink();
  if (pick && !links.includes(pick) && state.layer === 'flow') links.push(pick);
  const nodes = projectedNodes();
  const byId = new Map(nodes.map(n => [n.id, n]));
  const weights = new Map();
  for (const r of payload().links) for (const id of [r.o, r.d]) weights.set(id, (weights.get(id) || 0) + r.boxes);
  const topWeight = Math.max(1, ...weights.values());
  const radius = id => 8 + Math.sqrt((weights.get(id) || 0) / topWeight) * 8;
  const candidate = candidates()[state.candidate];
  const path = state.layer === 'case' ? [START, VIA, DEST] : state.layer === 'pool' && candidate ? candidate.slice(0, 3) : state.selected;
  const activeNodes = new Set(links.flatMap(r => [r.o, r.d]));
  const marker = (id, color) =>
    `<marker id="${id}" viewBox="0 0 8 8" refX="6.7" refY="4" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L8 4L0 8Z" fill="${color}"/></marker>`;
  const edges = [];
  const edge = (o, d, color, width, opacity, { hot = false, dash = false, clickable = true } = {}) => {
    const a = byId.get(o);
    const b = byId.get(d);
    if (!a || !b) return;
    const geometry = road(a, b, radius(o) + 4, radius(d) + 6);
    const arrow = hot ? 'arrowHot' : color === COLORS.base ? 'arrowDim' : 'arrowMain';
    edges.push(
      `<g opacity="${opacity}" ${clickable ? `class="wire" data-edge="${o},${d}"` : ''}><path d="${geometry}" fill="none" stroke="${color}" stroke-width="${width}" ${dash ? 'stroke-dasharray="5 5"' : ''} marker-end="url(#${arrow})"/>${clickable ? `<path d="${geometry}" fill="none" stroke="transparent" stroke-width="10"><title>园区 ${o} → ${d}</title></path>` : ''}</g>`,
    );
  };

  if (state.layer === 'flow') {
    const max = Math.max(1, ...links.map(r => r[state.measure]));
    for (const r of [...links].reverse()) {
      if (pick === r) continue;
      const w = r[state.measure] / max;
      edge(r.o, r.d, w > 0.43 ? COLORS.main : COLORS.base, 0.85 + 2.2 * Math.sqrt(w), state.scope === 'all' && state.focus === null ? 0.48 : 0.8);
    }
    if (pick) edge(pick.o, pick.d, COLORS.active, 3.4, 1, { hot: true });
  } else if (state.layer === 'case') {
    const fixed = { clickable: false };
    edge(START, DEST, COLORS.main, 1.5, 0.7, { ...fixed, dash: true });
    edge(START, VIA, COLORS.active, 3, state.stage >= 1 ? 1 : 0.65, { ...fixed, hot: true });
    edge(VIA, DEST, COLORS.active, 3, state.stage === 2 ? 1 : 0.65, { ...fixed, hot: true });
  } else if (candidate) {
    const fixed = { clickable: false };
    for (const r of payload().links.slice(0, 14)) edge(r.o, r.d, COLORS.base, 0.8, 0.2, fixed);
    edge(path[0], path[2], COLORS.main, 1.6, 0.9, { ...fixed, dash: true });
    edge(path[0], path[1], COLORS.active, 3.5, 1, { ...fixed, hot: true });
    edge(path[1], path[2], COLORS.active, 3.5, 1, { ...fixed, hot: true });
  }

  const pins = nodes
    .map(n => {
      const chosen = path.includes(n.id);
      const focus = state.focus === n.id;
      const relevant = state.layer !== 'flow' ? chosen : activeNodes.has(n.id);
      const r = radius(n.id);
      const stageRing = state.layer === 'case' && [START, VIA, DEST][state.stage] === n.id ? `<circle r="${r + 11}" stroke="#ffce83" stroke-width="2" fill="none" stroke-dasharray="3 3"/>` : '';
      const halo = chosen || focus ? `<circle r="${r + 5}" fill="#e6ae62" fill-opacity=".13" stroke="#e0ac6b" stroke-opacity=".65" stroke-width=".8"/>` : '';
      return `<g class="park-pin" data-park="${n.id}" role="button" tabindex="0" aria-label="查看园区 ${n.id}" transform="translate(${n.x} ${n.y})" opacity="${relevant || (state.focus === null && state.layer === 'flow') ? 1 : 0.37}"><title>园区 ${n.id} · 点击聚焦</title>${stageRing}${halo}<circle r="${r}" stroke="${chosen ? COLORS.active : '#74c9bb'}" stroke-width="${chosen ? 2 : 1}" fill="${chosen ? '#765737' : relevant ? '#255454' : '#1b3b41'}"/><text text-anchor="middle" dominant-baseline="central" fill="${chosen ? '#fff4de' : '#e3f9f2'}">${n.id}</text></g>`;
    })
    .join('');

  svg.innerHTML = `<defs>${marker('arrowHot', COLORS.active)}${marker('arrowMain', COLORS.main)}${marker('arrowDim', COLORS.base)}</defs><g id="mapDrawing" transform="${drawingTransform()}">${basemap()}${edges.join('')}${pins}</g>`;
}

function ranking() {
  const ranks = linksInView()
    .sort((a, b) => b[state.measure] - a[state.measure])
    .slice(0, 6);
  const top = Math.max(1, ranks[0]?.[state.measure] || 1);
  const rows = ranks
    .map(
      (r, i) =>
        `<button type="button" class="rankrow" data-route="${r.o},${r.d}"><small>${String(i + 1).padStart(2, '0')}</small><span>${route(r.o, r.d)}</span><i><b style="width:${(100 * r[state.measure]) / top}%"></b></i><strong>${amount(r[state.measure])}${state.measure === 'boxes' ? '箱' : '元'}</strong></button>`,
    )
    .join('');
  document.querySelector('#routeRanking').innerHTML =
    panelHead(`${MEASURES[state.measure]}排名`, '按当前货类及园区范围 · 前六条线路', icon('filter', true)) +
    `<div class="ranklist">${rows || '<p class="empty">该园区无所选货类的月台记录。</p>'}</div>`;
}

function routeCard(r) {
  const choices = linksInView().sort((a, b) => a.o - b.o || a.d - b.d);
  const metrics = [
    ['月台箱量', amount(r.boxes) + '箱'],
    ['直发运费', wan(r.cost) + ' 万元'],
    ['基准车次', fmt(r.trips) + ' 趟'],
    ['尾车占比', pct(r.tails, r.trips)],
  ];
  return `<div class="inspect-in"><div class="inspect-head">${icon('lanes', true)} 选中线路</div><h2 class="route-big">${r.o}<em>→</em>${r.d}</h2><div class="route-params"><span>${icon('clock', true)}${r.minutes} 分钟</span><span>¥${fmt(r.price)} / 趟</span></div>
    <div class="inspect-grid">${metrics.map(([k, v]) => `<div><small>${k}</small><strong>${v}</strong></div>`).join('')}</div>
    ${picker('netRoute', choices.map(l => [l.o + ',' + l.d, `园区 ${l.o} → ${l.d}`]), r.o + ',' + r.d, '切换线路')}
    <div class="inspect-source">${icon('db', true)}箱量来自月台明细，车次与成本为直发回放。</div></div>`;
}

function poolCard([a, b, d, cargo, pairs, value]) {
  return `<div class="inspect-in"><div class="inspect-head">${icon('truck', true)} 事后配对机会</div><h2 class="route-big compact">${a}<em>→</em>${b}<em>→</em>${d}</h2>${tag(CARGO_NAMES[cargo], 'amber')}<div class="inspect-grid"><div><small>可合并配对</small><strong>${fmt(pairs)} 对</strong></div><div><small>对应运费差额</small><strong>¥${fmt(value)}</strong></div></div><p class="explain">两地同类货一起送往园区 ${d}。按原装箱清单核对容量、到货与截止时间，每辆原车只配一次。</p><div class="inspect-source">${icon('info', true)}使用全月已知车次，价差不计入在线节约。</div></div>`;
}

function caseCard() {
  const f = caseFacts();
  const texts = [
    `${START} 号园区装上 ${f.startBoxes} 箱，${f.leaveStart} 发车。`,
    `车行 ${f.firstLegMinutes} 分钟，${f.leaveVia} 在 ${VIA} 号接上 ${f.viaBoxes} 箱。整车 ${f.loaded} / ${CASE_CAPACITY} 箱，即到即走。`,
    `再行 ${f.secondLegMinutes} 分钟，${f.arrive} 按标准时效到达 ${DEST} 号园区。`,
  ];
  return `<div class="inspect-in"><div class="inspect-head">${icon('truck', true)} ${Number(f.date.slice(5, 7))} 月 ${Number(f.date.slice(8))} 日模拟车次</div><h2 class="route-big compact">${START}<em>→</em>${VIA}<em>→</em>${DEST}</h2>${tag('两条线路局部回放')}<div class="inspect-grid"><div><small>最终装载</small><strong>${f.loaded} / ${CASE_CAPACITY} 箱</strong></div><div><small>两段运费合计</small><strong>${f.pooledFare} 元</strong></div></div><p class="explain">${texts[state.stage]}</p>${textButton('查看整月对比账单', 'data-network-case-page')}</div>`;
}

function histogram(rows, hourly) {
  const lookup = new Map(rows.map(r => [hourly ? r.hour : r.day, r]));
  const month = (app.source.start || '2026-08-01').slice(0, 8);
  const keys = hourly ? Array.from({ length: 24 }, (_, i) => i) : Array.from({ length: 31 }, (_, i) => month + String(i + 1).padStart(2, '0'));
  const values = keys.map(k => lookup.get(k)?.boxes || 0);
  const max = Math.max(1, ...values);
  const bars = values
    .map((v, i) => {
      const label = hourly ? hourLabel(i) : keys[i];
      return `<button type="button" class="hist-bar ${state.selectedDay === label ? 'active' : ''}" data-hist-bin="${label}" data-value="${v}" title="${label} · ${fmt(v)} 箱" aria-label="${label}，${fmt(v)} 箱"><i style="height:${v ? Math.max(2, (100 * v) / max) : 0}%"></i></button>`;
    })
    .join('');
  const m = month.slice(5, 7);
  const axis = hourly ? ['00:00', '06:00', '12:00', '18:00', '23:00'] : [`${m}/01`, `${m}/08`, `${m}/16`, `${m}/24`, `${m}/31`];
  return `<div class="histogram" aria-label="${hourly ? '小时' : '每日'}月台箱量">${bars}</div><div class="hist-axis">${axis.map(t => `<span>${t}</span>`).join('')}</div>`;
}

function trafficChart(info) {
  const chart = document.querySelector('#trafficChart');
  if (!chart) return;
  const r = info.parameters;
  const hourly = state.grain === 'hourly';
  const rows = hourly ? info.hourly : info.daily;
  const peak = [...rows].sort((a, b) => b.boxes - a.boxes)[0];
  const toggle = `<div class="segment"><button type="button" data-grain="daily" class="${hourly ? '' : 'on'}">按日</button><button type="button" data-grain="hourly" class="${hourly ? 'on' : ''}">按小时</button></div>`;
  chart.innerHTML =
    panelHead(`${r.o} → ${r.d} 到货节奏`, `按进入月台时间汇总 · ${hourly ? '全月各小时累计箱数' : '各日箱数'}`, toggle) +
    histogram(rows, hourly) +
    `<div class="hist-foot"><span id="binText">${peak ? '峰值 ' + (hourly ? hourLabel(peak.hour) : peak.day) + ' · ' + fmt(peak.boxes) + ' 箱' : '该范围无到货'}</span>${textButton('查看原始记录', 'data-map="samples"')}</div>`;
}

async function updateDetail() {
  const request = ++state.detailRequest;
  const inspector = document.querySelector('#inspector');
  const chart = document.querySelector('#trafficChart');
  if (!inspector) return;
  const candidate = candidates()[state.candidate];
  const link = selectedLink();
  let o;
  let d;
  let cargo;
  if (state.layer === 'case') {
    inspector.innerHTML = caseCard();
    [o, d, cargo] = [START, DEST, CASE_CARGO];
  } else if (state.layer === 'pool' && candidate) {
    inspector.innerHTML = poolCard(candidate);
    [o, d, cargo] = [candidate[0], candidate[2], candidate[3]];
  } else if (link) {
    inspector.innerHTML = routeCard(link);
    [o, d, cargo] = [link.o, link.d, state.cargo];
  } else {
    inspector.innerHTML = '<div class="empty">所选范围没有有货线路。</div>';
    chart.innerHTML = '<p class="empty">没有可汇总的到货记录。</p>';
    return;
  }
  state.detail = null;
  chart.innerHTML = '<p class="empty">正在读取线路到货记录…</p>';
  try {
    const response = await fetch(`api/route/${o}/${d}?dt=${layerDt()}&cargo=${cargo}`);
    if (!response.ok) throw new Error();
    const info = await response.json();
    if (state.detailRequest !== request || currentId() !== 'network') return;
    state.detail = info;
    state.selectedDay = null;
    trafficChart(info);
  } catch {
    if (state.detailRequest === request && currentId() === 'network') {
      chart.innerHTML = `<p class="empty">线路记录读取失败。${textButton('重试', 'data-map="reload"')}</p>`;
    }
  }
}

async function paint() {
  const dt = layerDt();
  const current = payload();
  if (current.dt !== dt || current.cargo !== state.cargo) {
    const id = ++state.version;
    document.querySelector('#inspector').innerHTML = '<div class="empty">正在读取筛选结果…</div>';
    try {
      const response = await fetch(`api/network?dt=${dt}&cargo=${state.cargo}`);
      if (!response.ok) throw new Error();
      const body = await response.json();
      if (id !== state.version || currentId() !== 'network') return;
      state.payload = body;
    } catch {
      if (id === state.version && currentId() === 'network') {
        document.querySelector('#inspector').innerHTML = `<p class="empty">网络数据未载入。${textButton('重试', 'data-map="reload"')}</p>`;
      }
      return;
    }
  } else {
    state.version++;
  }
  resetSelection();
  document.querySelector('#netKpis').innerHTML = kpis();
  document.querySelector('#atlasFilters').innerHTML = filters();
  drawMap();
  ranking();
  updateDetail();
}

function chooseRoute(value) {
  state.selected = value.split(',').map(Number);
  Object.assign(state, { layer: 'flow', grain: 'daily', selectedDay: null });
  if (state.focus !== null && !state.selected.includes(state.focus)) state.focus = null;
  render();
}

function pickPark(id) {
  state.layer = 'flow';
  state.focus = state.focus === id ? null : id;
  resetSelection();
  render();
}

function mapAction(type) {
  if (type === 'reload') return paint();
  if (type === 'layoutInfo') {
    return showModal(
      '园区位置如何确定',
      `<p class="explain">地图覆盖 ${fmt(app.source.parks)} 个有货园区。先用有向线路标准耗时求最短耗时，再将两个方向取平均，使用多维尺度分析排成二维示意图。相近的点表示运输耗时结构相似。相邻节点为方便阅读做了少量避让。</p><p class="hint">路线方向、运价和耗时来自资料包；园区图没有企业地址或 GPS。部署时可导入 WGS84 园区坐标，切换到经纬度视图。</p>`,
    );
  }
  if (type === 'samples' && state.detail) {
    const v = state.detail;
    const rows = v.samples.map(r => `<tr><td>${esc(r.file)} · ${r.line}</td><td>${esc(r.time)}</td><td>${CARGO_NAMES[r.cargo]}</td><td>${fmt(r.boxes)}</td></tr>`).join('');
    return showModal(
      `${v.parameters.o} → ${v.parameters.d} · 原始记录样本`,
      `<p class="explain">表头为第 1 行。每条记录可在资料包 data/transfer_detail 对应文件中按行核对。</p>${table(['源文件 / 行', '进入月台', '货类', '箱数'], rows)}`,
    );
  }
  if (type === 'reset') Object.assign(state, { zoom: 1, dx: 0, dy: 0 });
  if (type === 'plus' || type === 'minus') state.zoom = Math.max(0.7, Math.min(3, state.zoom * (type === 'plus' ? 1.25 : 0.8)));
  drawMap();
}

// ---------- Events ----------

const SELECTS = {
  netDt: value => (app.dt = Number(value)),
  netCargo: value => Object.assign(state, { cargo: value, candidate: 0 }),
  netFocus: value => (state.focus = value === 'all' ? null : Number(value)),
  netScope: value => (state.scope = value),
  netMeasure: value => (state.measure = value),
  netCandidate: value => (state.candidate = Number(value)),
  netStage: value => (state.stage = Number(value)),
  netGeo: value => (state.geo = value === 'yes'),
};

on('change', '#netRoute', element => chooseRoute(element.value));
on('change', Object.keys(SELECTS).map(id => '#' + id).join(','), element => {
  SELECTS[element.id](element.value);
  render();
});

const fromMap = element => state.suppressClick && element.closest('#routeMap');
on('click', '[data-route], [data-edge]', element => {
  if (!fromMap(element)) chooseRoute(element.dataset.route || element.dataset.edge);
});
on('click', '[data-park]', element => {
  if (!fromMap(element)) pickPark(Number(element.dataset.park));
});
on('click', '[data-map]', element => mapAction(element.dataset.map));
on('click', '[data-layer]', element => {
  state.layer = element.dataset.layer;
  if (state.layer === 'case') state.cargo = CASE_CARGO;
  Object.assign(state, { focus: null, dx: 0, dy: 0, zoom: 1 });
  render();
});
on('click', '[data-grain]', element => {
  if (!state.detail) return;
  state.grain = element.dataset.grain;
  state.selectedDay = null;
  trafficChart(state.detail);
});
on('click', '[data-hist-bin]', element => {
  state.selectedDay = element.dataset.histBin;
  document.querySelectorAll('.hist-bar').forEach(bar => bar.classList.toggle('active', bar === element));
  document.querySelector('#binText').textContent = element.dataset.histBin + ' · ' + fmt(Number(element.dataset.value)) + ' 箱';
});
on('click', '[data-network-case-page]', () => go('replay'));

// Drag to pan the map; a drag suppresses the click that follows it.
let drag = null;
on('pointerdown', '#routeMap', (svg, event) => {
  if (event.button !== 0) return;
  drag = { x: event.clientX, y: event.clientY, dx: state.dx, dy: state.dy, id: event.pointerId, svg };
  state.suppressClick = false;
});
document.addEventListener('pointermove', event => {
  if (!drag || event.pointerId !== drag.id) return;
  const x = event.clientX - drag.x;
  const y = event.clientY - drag.y;
  if (!state.suppressClick && Math.hypot(x, y) < 5) return;
  state.suppressClick = true;
  if (!drag.svg.hasPointerCapture(event.pointerId)) drag.svg.setPointerCapture(event.pointerId);
  const scale = 1 / (drag.svg.getScreenCTM()?.a || 1);
  state.dx = Math.max(-600, Math.min(600, drag.dx + x * scale));
  state.dy = Math.max(-300, Math.min(300, drag.dy + y * scale));
  document.querySelector('#mapDrawing')?.setAttribute('transform', drawingTransform());
});
const endDrag = () => {
  drag = null;
  setTimeout(() => (state.suppressClick = false), 0);
};
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// ---------- Page ----------

export default {
  id: 'network',
  render() {
    const layerCargo = state.layer === 'case' ? tag(CARGO_NAMES[CASE_CARGO]) : select('netCargo', cargoOptions(), state.cargo, '路网货类', 'box');
    const layerDtControl = state.layer !== 'flow' ? tag(`${CASE_DT} 分钟档`, 'amber') : waitSelect('netDt', app.dt, '路网等待上限');
    const tab = (layer, name, label) => `<button type="button" data-layer="${layer}" class="${state.layer === layer ? 'chosen' : ''}">${icon(name, true)}${label}</button>`;
    return (
      pageHeader('查看园区间货流、直发成本，以及可沿途集货的线路。', layerCargo + layerDtControl) +
      subNavTabs([['overview', '成本与装载', 'grid'], ['insights', '时段与线路', 'clock'], ['network', '园区路网', 'location'], ['structure', '货类结构', 'pie'], ['lanes', '全量线路明细', 'lanes']], 'network', '问题诊断子视图') +
      `<div id="netKpis" class="atlas-kpis"></div>
      <div class="atlas-work"><section class="atlas-panel">
        <div class="atlas-toolbar"><div class="atlas-tabs">${tab('flow', 'lanes', '直发货流')}${tab('pool', 'truck', '集货机会')}${tab('case', 'replay', '车次路径')}</div>${textButton('布局说明', 'data-map="layoutInfo"')}</div>
        <div id="mapSurface" class="map-surface"><div class="map-title"><strong>${state.geo ? '园区经纬度视图' : '园区时效拓扑图'}</strong><small>${state.geo ? '按导入坐标投影 · WGS84' : '节点按标准耗时布局 · 非地理位置'}</small></div>
          <svg id="routeMap" viewBox="0 0 ${VIEW.width} ${VIEW.height}" role="group" aria-label="园区与有向运输线路，可选择节点或线路，拖动平移"></svg>
          <div class="map-pad"><button type="button" data-map="plus" aria-label="放大路网">＋</button><button type="button" data-map="minus" aria-label="缩小路网">−</button><button type="button" data-map="reset" aria-label="复位地图">◎</button></div>
          <div class="map-key"><span><i></i>发运线路</span><span><i></i>选中路线</span></div></div>
        <div id="atlasFilters" class="atlas-filters"></div></section>
        <section id="inspector" class="inspector"></section></div>
      <div class="atlas-lower"><section class="panel" id="trafficChart"></section><section class="panel" id="routeRanking"></section></div>`
    );
  },
  mount: paint,
};
