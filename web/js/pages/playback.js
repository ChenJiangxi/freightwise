// 逐车回放 (#playback): minute-by-minute replay of the validated vehicle plans on a canvas
// map — dock stock per park, trucks in transit and cumulative cost. Opens on the pooling
// strategy so a demo starts with pooled trucks; “全部直发” is one click away for comparison.

import { loadReplayIndex } from '../core/api.js';
import { app, CARGO_NAMES, cargoOptions } from '../core/context.js';
import { on } from '../core/events.js';
import { esc, fmt, wan } from '../core/format.js';
import { modalOpen, showModal } from '../core/modal.js';
import { currentId, pageInfo } from '../core/nav.js';
import { render } from '../core/router.js';
import { getSettings } from '../core/settings.js';
import { icon, options } from '../core/ui.js';

const POLICIES = { baseline: '当前业务（全部直发）', adaptive: '滚动校准拼车（对照仿真）' };
const LAST_MINUTE = 1439;
const SPEEDS = [1, 5, 10, 30, 60];

// Trip tuple layout in api/replay → [policy].trips[i]
const T = {
  id: 0, origin: 1, via: 2, dest: 3, cargo: 4, depart: 5, pickup: 6, arrive: 7,
  firstLoad: 8, viaLoad: 9, capacity: 10, cost: 11, firstReady: 12, viaReady: 13,
};
const NO_VIA = -1;

const state = {
  index: null,
  data: null,
  dt: Number(getSettings().defaultDt) || 60,
  day: '2026-08-17',
  time: 660,
  cargo: 'all',
  policy: 'adaptive',
  speed: 5,
  playing: false,
  request: 0,
  frame: 0,
  lastReal: 0,
  lastPaint: 0,
  lastMinute: -1,
  applied: -1,
  cache: new Map(),
  scenes: null,
  input: null,
  selected: null,
  park: null,
  hits: [],
  events: [],
  view: { scale: 1, x: 0, y: 0 },
  drag: null,
  dragged: false,
  expanded: false,
};

const $ = selector => document.querySelector(selector);
const isPooled = trip => trip[T.via] !== NO_VIA;
const isHere = () => currentId() === 'playback';

// ---------- Time helpers ----------

function clockText(minute, full = false) {
  const iso = new Date(Date.parse(state.day + 'T00:00:00Z') + Math.floor(minute) * 60000).toISOString();
  return full ? iso.slice(0, 16).replace('T', ' ') : iso.slice(11, 16);
}

const routeText = t => t[T.origin] + (isPooled(t) ? ' → ' + t[T.via] : '') + ' → ' + t[T.dest];
const cargoName = t => CARGO_NAMES[state.data.classes[t[T.cargo]]];

export function stopPlayback() {
  state.playing = false;
  if (state.frame) cancelAnimationFrame(state.frame);
  state.frame = 0;
}

// ---------- Data ----------

async function load() {
  const id = ++state.request;
  try {
    state.index = await loadReplayIndex();
    if (!state.index.dates.includes(state.day)) state.day = state.index.dates[0];
    const key = state.dt + '-' + state.day;
    let data = state.cache.get(key);
    if (!data) {
      const response = await fetch(`api/replay?dt=${state.dt}&day=${state.day}`);
      if (!response.ok) throw new Error('回放数据读取失败');
      data = await response.json();
      state.cache.set(key, data);
      if (state.cache.size > 4) state.cache.delete(state.cache.keys().next().value);
    }
    if (id !== state.request || !isHere()) return;
    state.data = data;
    state.events = buildEvents(data);
    resetScene();
    $('#playToggle').disabled = false;
    $('#playStatus').textContent = '';
    Object.assign($('#replayDay'), { min: state.index.dates[0], max: state.index.dates.at(-1), value: state.day });
    $('#playSource').textContent = `输入记录 ${state.index.inputStart.slice(0, 10)} — ${state.index.inputEnd.slice(0, 10)} · 指标从月初累计`;
    paintActivity();
    paint(true);
  } catch (error) {
    if (id === state.request && isHere()) $('#playStatus').innerHTML = esc(error.message) + ' <button type="button" class="textbtn" data-play="retry">重试</button>';
  }
}

function buildEvents(data) {
  const events = [];
  const inDay = minute => minute >= 0 && minute < 1440;
  for (const policy of Object.keys(POLICIES)) {
    for (const trip of data[policy].trips) {
      const pooled = isPooled(trip);
      if (inDay(trip[T.depart])) {
        const type = pooled ? '集货发车' : trip[T.firstLoad] === trip[T.capacity] ? '满载直发' : '直发出车';
        events.push({ minute: trip[T.depart], policy, trip, type, kind: 'depart' });
      }
      if (pooled && inDay(trip[T.pickup])) events.push({ minute: trip[T.pickup], policy, trip, type: '途经装货', kind: 'pickup' });
      if (inDay(trip[T.arrive])) events.push({ minute: trip[T.arrive], policy, trip, type: '送达目的地', kind: 'arrival' });
    }
  }
  return events.sort((a, b) => a.minute - b.minute || a.trip[T.id] - b.trip[T.id]);
}

/** Rewind both policies to the start of the day. */
function resetScene() {
  state.scenes = {};
  for (const key of Object.keys(POLICIES)) {
    const initial = state.data[key].initial;
    state.scenes[key] = { stock: initial.stock.slice(), totals: initial.totals.map(a => a.slice()), stockIndex: 0, statsIndex: 0 };
  }
  state.input = { values: state.data.inputInitial.slice(), index: 0 };
  state.lastMinute = -1;
  state.applied = -1;
}

/** Apply stock and cost events up to the current minute (rewinding if time went back). */
function applyTime() {
  const t = Math.floor(state.time);
  if (t < state.applied) resetScene();
  for (const key of Object.keys(POLICIES)) {
    const scene = state.scenes[key];
    const data = state.data[key];
    while (scene.stockIndex < data.stock.length && data.stock[scene.stockIndex][0] <= t) {
      const [, park, cargo, change] = data.stock[scene.stockIndex++];
      scene.stock[park * 3 + cargo] += change;
    }
    while (scene.statsIndex < data.stats.length && data.stats[scene.statsIndex][0] <= t) {
      const [, cargo, departures, cost, delivered] = data.stats[scene.statsIndex++];
      scene.totals[cargo][0] += departures;
      scene.totals[cargo][1] += cost;
      scene.totals[cargo][2] += delivered;
    }
  }
  const input = state.input;
  while (input.index < state.data.inputEvents.length && state.data.inputEvents[input.index][0] <= t) {
    const [, cargo, amount] = state.data.inputEvents[input.index++];
    input.values[cargo] += amount;
  }
  state.applied = t;
}

const matchesCargo = trip => state.cargo === 'all' || state.data.classes[trip[T.cargo]] === state.cargo;
const cargoIndices = () => (state.cargo === 'all' ? [0, 1, 2] : [state.data.classes.indexOf(state.cargo)]);

function parkStock(park) {
  const index = state.data.parks.indexOf(park);
  return index < 0 ? 0 : cargoIndices().reduce((sum, c) => sum + state.scenes[state.policy].stock[index * 3 + c], 0);
}

const tripLoad = (t, time = state.time) =>
  time < t[T.depart] || time >= t[T.arrive] ? 0 : t[T.firstLoad] + (isPooled(t) && time >= t[T.pickup] ? t[T.viaLoad] : 0);

function totals() {
  const indices = cargoIndices();
  const scene = state.scenes[state.policy];
  const current = state.data[state.policy].trips.filter(t => matchesCargo(t) && t[T.depart] <= state.time && t[T.arrive] > state.time);
  const sum = column => indices.reduce((n, c) => n + scene.totals[c][column], 0);
  return {
    current,
    input: indices.reduce((n, c) => n + state.input.values[c], 0),
    stock: state.data.parks.reduce((n, id) => n + parkStock(id), 0),
    departures: sum(0),
    cost: sum(1),
    delivered: sum(2),
    inTransit: current.reduce((n, t) => n + tripLoad(t), 0),
  };
}

// ---------- Selection ----------

function selectTrip(policy, trip) {
  state.policy = policy;
  state.park = null;
  state.selected = { policy, id: trip[T.id], day: state.day, trip: trip.slice() };
  const picker = $('#replayPolicy');
  if (picker) picker.value = policy;
}

/** The selected trip, shifted onto the current day if it started on another day. */
function selectedTrip() {
  if (!state.selected || !state.data) return null;
  const current = state.data[state.selected.policy].trips.find(t => t[T.id] === state.selected.id);
  if (current) return current;
  if (!state.selected.trip) return null;
  const t = state.selected.trip.slice();
  const offset = (Date.parse(state.selected.day + 'T00:00:00Z') - Date.parse(state.day + 'T00:00:00Z')) / 60000;
  for (const i of [T.depart, T.arrive, T.firstReady]) t[i] += offset;
  if (isPooled(t)) for (const i of [T.pickup, T.viaReady]) t[i] += offset;
  return t;
}

function relatedTrip(t, s = selectedTrip()) {
  if (state.park !== null) return [t[T.origin], t[T.via], t[T.dest]].includes(state.park);
  return !s || (t[T.dest] === s[T.dest] && t[T.cargo] === s[T.cargo] && [t[T.origin], t[T.via]].some(o => o !== NO_VIA && [s[T.origin], s[T.via]].includes(o)));
}

const tripPath = t => (isPooled(t) ? [t[T.origin], t[T.via], t[T.dest]] : [t[T.origin], t[T.dest]]);

// ---------- Canvas ----------

function curvedLeg(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const c = { x: (a.x + b.x) / 2 - dy * 0.1, y: (a.y + b.y) / 2 + dx * 0.1 };
  const f = Math.max(1, Math.hypot(c.x - a.x, c.y - a.y));
  const e = Math.max(1, Math.hypot(b.x - c.x, b.y - c.y));
  return [{ x: a.x + ((c.x - a.x) * 21) / f, y: a.y + ((c.y - a.y) * 21) / f }, c, { x: b.x - ((b.x - c.x) * 21) / e, y: b.y - ((b.y - c.y) * 21) / e }];
}

function curvePoint([a, c, b], progress) {
  const u = Math.max(0, Math.min(1, progress));
  const v = 1 - u;
  return { x: v * v * a.x + 2 * v * u * c.x + u * u * b.x, y: v * v * a.y + 2 * v * u * c.y + u * u * b.y };
}

function paintScene(now) {
  const canvas = $('#replayCanvas');
  if (!canvas) return;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (!width || !height) return;
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const background = ctx.createRadialGradient(width * 0.48, height * 0.45, 0, width * 0.5, height * 0.5, width * 0.8);
  background.addColorStop(0, '#153e43');
  background.addColorStop(1, '#0c272d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#72b8ad18';
  for (let x = 18; x < width; x += 28) {
    for (let y = 18; y < height; y += 28) {
      ctx.beginPath();
      ctx.arc(x, y, 0.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const fit = Math.min((width - 110) / 726, (height - 160) / 321);
  const scale = fit * state.view.scale;
  const nodes = app.network.nodes.map(n => ({ id: n.id, x: width / 2 + (n.x - 402) * scale + state.view.x, y: height / 2 + (n.y - 202) * scale + state.view.y, stock: parkStock(n.id) }));
  const positions = new Map(nodes.map(n => [n.id, n]));
  const selected = selectedTrip();
  const focused = Boolean(selected || state.park !== null);

  // Lanes currently in use.
  const legs = new Map();
  for (const t of now.current) {
    const path = tripPath(t);
    for (let i = 0; i < path.length - 1; i++) {
      const key = path[i] + ',' + path[i + 1];
      const old = legs.get(key);
      legs.set(key, { a: path[i], b: path[i + 1], related: relatedTrip(t, selected) || old?.related, chosen: old?.chosen || false });
    }
  }
  if (selected) {
    const path = tripPath(selected);
    for (let i = 0; i < path.length - 1; i++) legs.set(path[i] + ',' + path[i + 1], { a: path[i], b: path[i + 1], related: true, chosen: true });
  }
  for (const leg of legs.values()) {
    const a = positions.get(leg.a);
    const b = positions.get(leg.b);
    if (!a || !b) continue;
    const curve = curvedLeg(a, b);
    ctx.globalAlpha = leg.chosen ? 1 : focused ? (leg.related ? 0.55 : 0.08) : 0.22;
    ctx.strokeStyle = leg.chosen ? '#ffc67d' : '#85b9b7';
    ctx.lineWidth = leg.chosen ? 2.5 : 1;
    ctx.beginPath();
    ctx.moveTo(curve[0].x, curve[0].y);
    ctx.quadraticCurveTo(curve[1].x, curve[1].y, curve[2].x, curve[2].y);
    ctx.stroke();
    if (leg.chosen) {
      const tip = curvePoint(curve, 0.78);
      const prior = curvePoint(curve, 0.75);
      const angle = Math.atan2(tip.y - prior.y, tip.x - prior.x);
      ctx.fillStyle = '#ffc67d';
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(tip.x - 9 * Math.cos(angle - 0.45), tip.y - 9 * Math.sin(angle - 0.45));
      ctx.lineTo(tip.x - 9 * Math.cos(angle + 0.45), tip.y - 9 * Math.sin(angle + 0.45));
      ctx.closePath();
      ctx.fill();
    }
  }

  // Trucks.
  const hits = [];
  for (const t of now.current) {
    const second = isPooled(t) && state.time >= t[T.pickup];
    const a = positions.get(second ? t[T.via] : t[T.origin]);
    const b = positions.get(second ? t[T.dest] : isPooled(t) ? t[T.via] : t[T.dest]);
    if (!a || !b) continue;
    const begin = second ? t[T.pickup] : t[T.depart];
    const end = second || !isPooled(t) ? t[T.arrive] : t[T.pickup];
    const curve = curvedLeg(a, b);
    const progress = (state.time - begin) / Math.max(1, end - begin);
    const point = curvePoint(curve, progress);
    const picked = state.selected?.id === t[T.id] && state.selected.policy === state.policy;
    ctx.globalAlpha = focused && !relatedTrip(t, selected) ? 0.16 : picked ? 1 : 0.9;
    ctx.fillStyle = isPooled(t) ? '#ffc174' : '#8fcee8';
    ctx.strokeStyle = picked ? '#ffffff' : '#0c272d';
    ctx.lineWidth = picked ? 2 : 1;
    if (picked) {
      const next = curvePoint(curve, progress + 0.01);
      ctx.save();
      ctx.translate(point.x, point.y);
      ctx.rotate(Math.atan2(next.y - point.y, next.x - point.x));
      ctx.shadowColor = '#ffcf80';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.roundRect(-8, -5, 11, 10, 2);
      ctx.rect(3, -4, 6, 8);
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.roundRect(point.x - 3.5, point.y - 2.5, 7, 5, 1);
      ctx.fill();
      ctx.stroke();
    }
    hits.push({ ...point, trip: t, picked });
  }

  // Parks, with a ring sized by dock stock.
  const maxStock = Math.max(1, ...nodes.map(n => n.stock));
  const nodeRadius = width < 520 ? 10 : width < 750 ? 13 : 16;
  for (const n of nodes) {
    const chosen = state.park === n.id || (selected && [selected[T.origin], selected[T.via], selected[T.dest]].includes(n.id));
    ctx.globalAlpha = focused && !chosen ? 0.5 : 1;
    const ring = nodeRadius + 4 + Math.sqrt(n.stock / maxStock) * (width < 520 ? 8 : 13);
    ctx.beginPath();
    ctx.arc(n.x, n.y, ring, 0, Math.PI * 2);
    ctx.fillStyle = chosen ? '#efb76c16' : '#73d1ba12';
    ctx.fill();
    ctx.strokeStyle = chosen ? '#d7ab6b55' : '#6bb6a233';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(n.x, n.y, nodeRadius, 0, Math.PI * 2);
    ctx.fillStyle = chosen ? '#71573b' : '#244e54';
    ctx.fill();
    ctx.strokeStyle = chosen ? '#ffcc8e' : '#7bb7b0';
    ctx.lineWidth = chosen ? 2 : 1.2;
    ctx.stroke();
    ctx.fillStyle = '#effaf7';
    ctx.font = `600 ${width < 520 ? 10 : 12}px Inter,Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n.id), n.x, n.y);
    if (chosen || (width > 800 && n.stock > maxStock * 0.58)) {
      const label = fmt(n.stock) + ' 箱';
      ctx.font = '11px Inter,Arial';
      const size = ctx.measureText(label).width;
      ctx.fillStyle = '#0c272dd9';
      ctx.fillRect(n.x - size / 2 - 5, n.y + 23, size + 10, 18);
      ctx.fillStyle = chosen ? '#ffdaaa' : '#b5d5ca';
      ctx.fillText(label, n.x, n.y + 32);
    }
    hits.push({ ...n, node: n.id });
  }
  ctx.globalAlpha = 1;
  state.hits = hits;
  const scope = state.park !== null ? '园区 ' + state.park : selected ? '已选 ' + routeText(selected) : '全网 ' + state.data.parks.length + ' 个园区';
  $('#mapScope').textContent = `${now.current.length} 辆在途 · ${scope}`;
}

// ---------- Panels ----------

function paintMetrics(t) {
  const metrics = [
    ['累计到货', fmt(t.input), '箱', `自 ${Number(state.index.inputStart.slice(5, 7))} 月 1 日起`],
    ['月台待装', fmt(t.stock), '箱', '包括已预留货物'],
    ['在途货物', fmt(t.inTransit), '箱', fmt(t.current.length) + ' 辆正在运输'],
    ['累计送达', fmt(t.delivered), '箱', '已到达目的园区'],
    ['已承诺运费', wan(t.cost), '万元', '发车时计入整趟费用'],
  ];
  $('#stageMetrics').innerHTML = metrics
    .map(([label, value, unit, note], i) => `<div class="stage-stat ${i === 1 ? 'stock-stat' : ''}"><span>${label}</span><strong>${value}<small>${unit}</small></strong><p>${note}</p></div>`)
    .join('');
}

const visibleEvents = () => state.events.filter(e => e.policy === state.policy && matchesCargo(e.trip));

function paintActivity() {
  const counts = Array(96).fill(0);
  for (const t of state.data[state.policy].trips) if (matchesCargo(t) && t[T.depart] >= 0 && t[T.depart] < 1440) counts[Math.floor(t[T.depart] / 15)]++;
  const max = Math.max(1, ...counts);
  $('#replayActivity').innerHTML = counts.map((n, i) => `<i style="height:${n ? Math.max(2, (n / max) * 100) : 0}%" data-activity-bin="${i}"></i>`).join('');
}

function currentRule(minute) {
  if (state.policy === 'baseline') return '满载即发 · 到期发尾车';
  const absolute = Date.parse(state.day + 'T00:00:00Z') + minute * 60000;
  const rule = [...state.index.results[String(state.dt)].adaptive.parameters.calibration].reverse().find(r => Date.parse(r.activeAt.replace(' ', 'T') + ':00Z') <= absolute);
  return rule?.margin == null ? '当前规则：直发' : `当前规则：${Math.round(rule.margin * 100)}% 费用缓冲保护`;
}

function paint(force = false) {
  if (!state.data || state.data.dt !== state.dt || state.data.date !== state.day || !isHere()) return;
  applyTime();
  const now = totals();
  paintScene(now);
  const minute = Math.floor(state.time);
  $('#playClock').textContent = clockText(state.time);
  $('#playDate').textContent = state.day;
  const timeInput = $('#replayClockInput');
  if (document.activeElement !== timeInput) timeInput.value = clockText(state.time);
  const slider = $('#replayTime');
  slider.value = minute;
  slider.setAttribute('aria-valuetext', clockText(state.time));
  slider.style.setProperty('--progress', `${(minute / LAST_MINUTE) * 100}%`);
  const toggle = $('#playToggle');
  $('#playToggleText').textContent = state.playing ? '暂停' : '播放';
  toggle.classList.toggle('playing', state.playing);
  toggle.setAttribute('aria-label', state.playing ? '暂停仿真' : '播放仿真');
  const sceneState = $('#sceneState');
  sceneState.textContent = state.playing ? '回放中' : minute === LAST_MINUTE ? '本日回放结束' : '已暂停';
  sceneState.classList.toggle('running', state.playing);
  $('#playRule').textContent = currentRule(minute);
  const pools = state.data.adaptive.trips.some(t => isPooled(t) && t[T.depart] >= 0 && t[T.depart] < 1440 && matchesCargo(t));
  $('#nextPool').disabled = !pools;
  $('#nextPool').title = pools ? '跳转到滚动策略的一趟集货车' : '该日所选货类没有集货车次';
  $('#nextEvent').disabled = !visibleEvents().some(e => e.minute > state.time);
  $('#clearSelection').hidden = !(state.selected || state.park !== null);
  if (force || minute !== state.lastMinute) {
    paintMetrics(now);
    paintInspector();
    paintJourneyMarkers();
    for (const bar of document.querySelectorAll('#replayActivity i')) bar.classList.toggle('elapsed', Number(bar.dataset.activityBin) * 15 <= minute);
    state.lastMinute = minute;
  }
}

function eventRows(list) {
  return list
    .map(e => {
      const t = e.trip;
      const boxes = e.kind === 'pickup' ? '装入 ' + t[T.viaLoad] : e.kind === 'arrival' ? '送达 ' + (t[T.firstLoad] + t[T.viaLoad]) : '装载 ' + t[T.firstLoad];
      return `<button type="button" class="stage-event" data-replay-event="${e.policy},${t[T.id]},${e.minute}"><time>${clockText(e.minute)}</time><span><b>${e.type}</b><span>${routeText(t)}</span><small>${cargoName(t)} · ${boxes} 箱</small></span><i class="event-kind ${e.kind}"></i></button>`;
    })
    .join('');
}

function paintInspector() {
  const t = selectedTrip();
  const content = $('#playInspector');
  $('#inspectorBack').hidden = !(t || state.park !== null);
  $('#inspectorLabel').textContent = t ? '车辆旅程' : state.park !== null ? '园区月台' : '现场动态';
  if (t) {
    content.innerHTML = tripInspector(t);
    return;
  }
  if (state.park !== null) {
    content.innerHTML = parkInspector(state.park);
    return;
  }
  const recent = visibleEvents().filter(e => e.minute <= state.time).slice(-6).reverse();
  const ranked = state.data.parks.map(id => [id, parkStock(id)]).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const parks = ranked
    .map(([id, q]) => `<button type="button" data-replay-park="${id}"><span class="park-number">${id}</span><span>园区 ${id}<small>${state.cargo === 'all' ? '全部货类' : CARGO_NAMES[state.cargo]}</small></span><b>${fmt(q)}<small>箱</small></b></button>`)
    .join('');
  content.innerHTML = `<p class="stage-panel-intro">观察货物等待、车辆发出和抵达的过程。点选地图或事件查看详情。</p><div class="stage-section-title"><h2>月台待装</h2><span>箱量最多的园区</span></div><div class="stage-park-list">${parks}</div><div class="stage-section-title"><h2>最近事件</h2><span>点击回到发生时刻</span></div><div class="stage-event-list">${eventRows(recent) || '<p class="stage-panel-intro">这个时刻之前暂无车辆事件，可点击“下一事件”。</p>'}</div>`;
}

function parkInspector(park) {
  const index = state.data.parks.indexOf(park);
  const stock = state.scenes[state.policy].stock;
  const trips = state.data[state.policy].trips;
  const next = trips.filter(t => t[T.origin] === park && t[T.depart] >= state.time && t[T.depart] < 1440 && matchesCargo(t)).slice(0, 5);
  const incoming = trips.filter(t => t[T.dest] === park && t[T.depart] <= state.time && t[T.arrive] > state.time && matchesCargo(t));
  const byCargo = cargoIndices()
    .map(c => `<div><span>${CARGO_NAMES[state.data.classes[c]]}</span><b>${fmt(stock[index * 3 + c])} 箱</b></div>`)
    .join('');
  const planned =
    next
      .map(t => `<button type="button" class="stage-planned-trip" data-replay-trip="${state.policy},${t[T.id]}"><time>${clockText(t[T.depart])}</time><span>${routeText(t)}<small>${cargoName(t)} · 首发 ${fmt(t[T.firstLoad])} 箱</small></span>${icon('next', true)}</button>`)
      .join('') || '<p class="stage-panel-intro">本日所选货类没有后续出发计划。</p>';
  return `<div class="stage-object-title"><span class="park-number large">${park}</span><div><h2>园区 ${park}</h2><p>${clockText(state.time, true)}</p></div></div><div class="stage-stock-total"><span>当前月台待装</span><strong>${fmt(parkStock(park))}<small>箱</small></strong></div><div class="stage-cargo-stock">${byCargo}</div><p class="stage-panel-intro">月台待装汇总各目的地，包含已预留等待集货车的货物。</p><div class="stage-section-title"><h3>正在送往这里</h3><span>${incoming.length} 辆</span></div><p class="stage-panel-intro">当前在途实载 ${fmt(incoming.reduce((n, t) => n + tripLoad(t), 0))} 箱。</p><div class="stage-section-title"><h3>本日后续出发</h3><span>回放计划</span></div>${planned}`;
}

/** Earliest delivery deadline among the batches on this truck, or null if unknown. */
function tripDeadline(t) {
  const direct = origin => app.network.links.find(r => r.o === origin && r.d === t[T.dest])?.minutes;
  const first = direct(t[T.origin]);
  const second = isPooled(t) ? direct(t[T.via]) : null;
  if (first == null || (isPooled(t) && second == null)) return null;
  return Math.min(t[T.firstReady] + state.dt + first, isPooled(t) ? t[T.viaReady] + state.dt + second : Infinity);
}

function tripInspector(t) {
  const pooled = isPooled(t);
  const loaded = tripLoad(t);
  const delivered = state.time >= t[T.arrive];
  const total = t[T.firstLoad] + t[T.viaLoad];
  const deadline = tripDeadline(t);
  const waited = t[T.depart] - t[T.firstReady];
  const status =
    state.time < t[T.firstReady] ? '首批货尚未到月台' : state.time < t[T.depart] ? '月台等候' : delivered ? '已送达' : pooled && state.time < t[T.pickup] ? '前往集货园区' : '前往目的园区';
  const reason = pooled
    ? `首发装入 ${t[T.firstLoad]} 箱，途经园区 ${t[T.via]} 再装 ${t[T.viaLoad]} 箱，同货类送往园区 ${t[T.dest]}。`
    : t[T.firstLoad] === t[T.capacity]
      ? `货物已装满 ${t[T.capacity]} 箱，执行满载直发。`
      : t[T.depart] === t[T.firstReady] + state.dt
        ? `首批货已等 ${state.dt} 分钟，执行到期直发，实际装载 ${t[T.firstLoad]} 箱。`
        : `本车按计划直发，实际装载 ${t[T.firstLoad]} 箱，首批货等待 ${waited} 分钟。`;
  const stops = [
    { time: t[T.firstReady], name: '首批货进入月台', detail: `园区 ${t[T.origin]} · 此后等待 ${waited} 分钟` },
    { time: t[T.depart], name: `从园区 ${t[T.origin]} 出发`, detail: `装入 ${t[T.firstLoad]} 箱` },
    ...(pooled ? [{ time: t[T.pickup], name: `途经园区 ${t[T.via]} 装货`, detail: `再装 ${t[T.viaLoad]} 箱 · 即到即走` }] : []),
    { time: t[T.arrive], name: `送达园区 ${t[T.dest]}`, detail: `交付 ${total} 箱` },
  ];
  const journey = stops
    .map((s, i) => {
      const done = state.time >= s.time;
      const current = done && (i === stops.length - 1 || state.time < stops[i + 1].time);
      return `<button type="button" class="${done ? 'done' : ''} ${current ? 'current' : ''}" data-replay-step="${s.time}"><i></i><span><b>${s.name}</b><small>${s.detail}</small></span><time>${clockText(s.time)}<small>${clockText(s.time, true).slice(5, 10)}</small></time></button>`;
    })
    .join('');
  const shown = delivered ? total : loaded;
  const facts =
    deadline !== null
      ? `<div><span>最早到达截止</span><strong>${clockText(deadline, true).slice(5)}</strong></div><div><span>${delivered ? '送达时限余量' : '计划送达时限余量'}</span><strong>${deadline - t[T.arrive]} 分钟</strong></div>`
      : '';
  return `<div class="stage-trip-heading"><span class="stage-trip-type ${pooled ? 'pooled' : ''}">${pooled ? '集货车辆' : '直发车辆'}</span><span class="stage-trip-status">${status}</span><h2>${routeText(t)}</h2><p>${cargoName(t)} · 车次 ${state.selected.policy}-${String(state.dt).padStart(3, '0')}-${t[T.id]}</p></div>
  <div class="stage-load"><div><span>${delivered ? '已交付箱数' : '当前车上实载'}</span><strong>${fmt(shown)}<small> / ${t[T.capacity]} 箱</small></strong></div><div class="stage-load-track"><i style="width:${(shown / t[T.capacity]) * 100}%"></i></div>${pooled && state.time < t[T.pickup] ? `<p>途经装货后：${total} / ${t[T.capacity]} 箱</p>` : ''}</div>
  <div class="stage-decision"><h3>${pooled ? '集货安排' : '发车依据'}</h3><p>${reason}</p></div>
  <div class="stage-section-title"><h3>运输过程</h3><span>点时间逐步查看</span></div><div class="stage-journey">${journey}</div>
  <div class="stage-trip-facts"><div><span>整趟运费</span><strong>¥ ${fmt(t[T.cost])}</strong></div>${facts}</div><p class="stage-panel-intro">时限取本车所装各批货的最早截止；车辆位置按标准在途时间推进。</p>`;
}

function paintJourneyMarkers() {
  const t = selectedTrip();
  const points = t ? [[t[T.depart], '出发'], ...(isPooled(t) ? [[t[T.pickup], '装货']] : []), [t[T.arrive], '送达']] : [];
  $('#journeyMarkers').innerHTML = points
    .filter(([m]) => m >= 0 && m < 1440)
    .map(([m, name]) => `<button type="button" style="left:${(m / LAST_MINUTE) * 100}%" data-replay-step="${m}" aria-label="跳转到${name} ${clockText(m)}" title="${name} ${clockText(m)}"></button>`)
    .join('');
}

// ---------- Playback control ----------

function seek(value) {
  stopPlayback();
  state.time = Math.max(0, Math.min(LAST_MINUTE, Number(value)));
  paint(true);
}

function seekClockInput(input) {
  if (!input.value || !input.validity.valid) {
    input.reportValidity();
    return;
  }
  const [hour, minute] = input.value.split(':').map(Number);
  seek(hour * 60 + minute);
}

/** Jump to a minute that may fall on the previous or next day. */
function jump(minute) {
  const target = new Date(Date.parse(state.day + 'T00:00:00Z') + minute * 60000);
  const day = target.toISOString().slice(0, 10);
  const value = target.getUTCHours() * 60 + target.getUTCMinutes();
  if (day === state.day) return seek(value);
  if (!state.index.dates.includes(day)) return;
  state.day = day;
  state.time = value;
  render();
}

function tick(now) {
  if (!state.playing || !isHere()) return;
  const elapsed = Math.min(250, now - state.lastReal);
  state.lastReal = now;
  state.time = Math.min(LAST_MINUTE, state.time + (elapsed * state.speed) / 1000);
  if (now - state.lastPaint >= 70) {
    paint();
    state.lastPaint = now;
  }
  if (state.time >= LAST_MINUTE) {
    stopPlayback();
    paint(true);
    return;
  }
  state.frame = requestAnimationFrame(tick);
}

function togglePlayback() {
  if (!state.data) return;
  if (state.playing) {
    stopPlayback();
    paint(true);
    return;
  }
  if (state.time >= LAST_MINUTE) seek(0);
  state.playing = true;
  state.lastReal = performance.now();
  state.frame = requestAnimationFrame(tick);
  paint(true);
}

function hitTest(event) {
  const rect = event.target.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  return state.hits
    .map(h => ({ ...h, distance: Math.hypot(h.x - x, h.y - y) }))
    .filter(h => h.distance < (h.trip ? 10 : 22))
    .sort((a, b) => a.distance - b.distance)[0];
}

function clearSelection() {
  state.selected = null;
  state.park = null;
  paint(true);
}

const dataReady = () => state.data && state.data.dt === state.dt && state.data.date === state.day;

function setPolicy(policy) {
  stopPlayback();
  Object.assign(state, { policy, selected: null, park: null });
  if (dataReady()) {
    paintActivity();
    paint(true);
  }
}

function updateExpansion() {
  const stage = $('#simulationStage');
  if (!stage) return;
  stage.classList.toggle('expanded', state.expanded);
  document.body.classList.toggle('replay-expanded', state.expanded);
  const active = state.expanded || Boolean(document.fullscreenElement);
  const button = stage.querySelector('[data-play="fullscreen"]');
  button.setAttribute('aria-pressed', String(active));
  button.setAttribute('aria-label', active ? '退出展开' : '展开演示');
  button.title = active ? '退出展开' : '展开演示';
  paint(true);
}

async function toggleExpansion() {
  if (document.fullscreenElement) await document.exitFullscreen();
  else if (state.expanded) state.expanded = false;
  else {
    try {
      await $('#simulationStage').requestFullscreen();
    } catch {
      state.expanded = true;
    }
  }
  updateExpansion();
}

function showMethod() {
  showModal(
    '回放说明',
    `<p class="explain">本页回放资料包历史货物与已计算的车次。可选择全部直发或已通过官方逐车校验的滚动校准策略。</p><p class="explain">顶部指标自月初累计至回放时刻，切换日期不会清零。到货箱数 = 月台待装 + 在途实载 + 已送达。月台待装含已预留货物；车辆到达目的地后不再计入在途。</p><p class="explain">圆环大小表示各园区月台库存。园区采用标准时效拓扑布局，不代表真实地理坐标；车辆位置按标准在途时间插值，途经装货即到即走。</p><p class="explain">发车时计入整趟运费。本页可查看计划中的后续车次，这属于历史回放，不表示算法在决策时已知未来实际到货。</p>`,
  );
}

const CONTROLS = {
  toggle: togglePlayback,
  back: () => seek(Math.floor(state.time) - 1),
  forward: () => seek(Math.floor(state.time) + 1),
  nextEvent: () => {
    const next = visibleEvents().find(e => e.minute > state.time);
    if (!next) return;
    selectTrip(next.policy, next.trip);
    seek(next.minute);
  },
  nextPool: () => {
    const pools = state.data.adaptive.trips.filter(t => isPooled(t) && t[T.depart] >= 0 && t[T.depart] < 1440 && matchesCargo(t)).sort((a, b) => a[T.depart] - b[T.depart]);
    const next = pools.find(t => t[T.depart] > state.time) || pools[0];
    if (!next) return;
    selectTrip('adaptive', next);
    paintActivity();
    seek(next[T.depart]);
  },
  clear: clearSelection,
  zoomIn: () => {
    state.view.scale = Math.min(3, state.view.scale * 1.2);
    paint();
  },
  zoomOut: () => {
    state.view.scale = Math.max(0.65, state.view.scale / 1.2);
    paint();
  },
  resetView: () => {
    state.view = { scale: 1, x: 0, y: 0 };
    paint();
  },
  fullscreen: toggleExpansion,
  retry: load,
  method: showMethod,
};

// ---------- Events ----------

on('click', '[data-play]', element => CONTROLS[element.dataset.play]?.());
on('click', '[data-replay-park]', element => {
  stopPlayback();
  state.selected = null;
  state.park = Number(element.dataset.replayPark);
  paint(true);
});
on('click', '[data-replay-trip], [data-replay-event]', element => {
  const [policy, id, minute] = (element.dataset.replayTrip || element.dataset.replayEvent).split(',');
  const trip = state.data[policy].trips.find(t => t[T.id] === Number(id));
  if (!trip) return;
  selectTrip(policy, trip);
  if (minute !== undefined) seek(Number(minute));
  else {
    stopPlayback();
    paint(true);
  }
});
on('click', '[data-replay-step]', element => jump(Number(element.dataset.replayStep)));
on('click', '#replayCanvas', (canvas, event) => {
  if (state.dragged) {
    state.dragged = false;
    return;
  }
  const hit = hitTest(event);
  if (!hit) return;
  stopPlayback();
  if (hit.trip) selectTrip(state.policy, hit.trip);
  else {
    state.selected = null;
    state.park = hit.node;
  }
  paint(true);
});

const CHANGES = {
  replayPolicy: element => setPolicy(element.value),
  replayClockInput: element => seekClockInput(element),
  replayDt: element => {
    Object.assign(state, { dt: Number(element.value), selected: null, park: null });
    render();
  },
  replayDay: element => {
    if (!state.index?.dates.includes(element.value)) {
      element.value = state.day;
      $('#playStatus').textContent = '请选择回放日期范围内的一天。';
      return;
    }
    Object.assign(state, { day: element.value, selected: null, park: null });
    if (element.value > state.index.inputEnd.slice(0, 10)) state.time = 0;
    render();
  },
  replayCargo: element => {
    stopPlayback();
    Object.assign(state, { cargo: element.value, selected: null, park: null });
    if (dataReady()) {
      paintActivity();
      paint(true);
    }
  },
  replaySpeed: element => (state.speed = Number(element.value)),
};
on('change', Object.keys(CHANGES).map(id => '#' + id).join(','), element => CHANGES[element.id](element));
on('input', '#replayTime', element => seek(element.value));
on('focusin', '#replayClockInput', () => {
  stopPlayback();
  paint(true);
});
on('keydown', '#replayClockInput', (element, event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  seekClockInput(element);
  element.blur();
  paint(true);
});

on('pointerdown', '#replayCanvas', (canvas, event) => {
  if (event.button !== 0) return;
  state.drag = { x: event.clientX, y: event.clientY, viewX: state.view.x, viewY: state.view.y };
  state.dragged = false;
  canvas.setPointerCapture(event.pointerId);
});
on('pointermove', '#replayCanvas', (canvas, event) => {
  const tooltip = $('#mapTooltip');
  if (state.drag) {
    const dx = event.clientX - state.drag.x;
    const dy = event.clientY - state.drag.y;
    if (Math.hypot(dx, dy) > 4) state.dragged = true;
    if (state.dragged) {
      state.view.x = state.drag.viewX + dx;
      state.view.y = state.drag.viewY + dy;
      tooltip.hidden = true;
      paint();
    }
    return;
  }
  const hit = hitTest(event);
  canvas.style.cursor = hit ? 'pointer' : 'grab';
  if (!hit) {
    tooltip.hidden = true;
    return;
  }
  tooltip.textContent = hit.trip ? `${routeText(hit.trip)} · 实载 ${fmt(tripLoad(hit.trip))} 箱` : `园区 ${hit.node} · 月台待装 ${fmt(hit.stock)} 箱`;
  const rect = canvas.getBoundingClientRect();
  tooltip.hidden = false;
  tooltip.style.left = Math.max(8, Math.min(rect.width - tooltip.offsetWidth - 8, event.clientX - rect.left + 14)) + 'px';
  tooltip.style.top = Math.max(48, Math.min(rect.height - 80, event.clientY - rect.top - 38)) + 'px';
});
on('pointerup', '#replayCanvas', () => (state.drag = null));
on('pointerout', '#replayCanvas', () => {
  const tooltip = $('#mapTooltip');
  if (tooltip) tooltip.hidden = true;
});
document.addEventListener('pointercancel', () => (state.drag = null));
window.addEventListener('resize', () => {
  if (isHere()) paint(true);
});
window.addEventListener('fw-settings-change', e => {
  const nextDt = Number(e.detail?.defaultDt);
  if (app.deltas.includes(nextDt) && nextDt !== state.dt) {
    state.dt = nextDt;
    if (isHere()) {
      const sel = document.querySelector('#replayDt');
      if (sel) sel.value = String(nextDt);
      render();
    }
  }
});
document.addEventListener('fullscreenchange', () => {
  if (isHere()) updateExpansion();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && state.expanded && !modalOpen()) {
    state.expanded = false;
    updateExpansion();
  }
});

// ---------- Page ----------

function page() {
  const p = state;
  const setting = (label, control) => `<label class="stage-setting"><span>${label}</span>${control}</label>`;
  return `<section class="simulation-stage ${p.expanded ? 'expanded' : ''}" id="simulationStage" aria-label="园区运输仿真">
  <header class="stage-header"><div class="stage-title"><div><div class="stage-eyebrow">${pageInfo('playback').group}</div><h1>${pageInfo('playback').label}<span>全网动态运筹仿真</span></h1></div></div>
    <div class="stage-settings">
      ${setting('回放场景', `<select id="replayPolicy" aria-label="回放场景">${options(Object.entries(POLICIES), p.policy)}</select>`)}
      ${setting('回放日期', `<input type="date" id="replayDay" aria-label="回放日期" value="${p.day}">`)}
      ${setting('回放时间', `<input type="time" id="replayClockInput" aria-label="回放时分" value="${clockText(p.time)}" min="00:00" max="23:59" step="60" required>`)}
      ${setting('时效档位', `<select id="replayDt" aria-label="回放时效档位">${options(app.deltas.map(n => [n, n + ' 分钟']), p.dt)}</select>`)}
      ${setting('货物类型', `<select id="replayCargo" aria-label="回放货类">${options(cargoOptions(), p.cargo)}</select>`)}
      <button type="button" class="stage-expand" data-play="fullscreen" aria-label="${p.expanded ? '退出展开' : '展开演示'}" title="${p.expanded ? '退出展开' : '展开演示'}" aria-pressed="${p.expanded}">${icon('scan')}</button></div></header>
  <div id="playStatus" role="status" aria-live="polite"></div>
  <div class="stage-stats" id="stageMetrics" aria-label="截至回放时刻的运输状态"><p class="stage-loading">正在读取逐车计划…</p></div>
  <div class="stage-workspace"><div class="stage-map" id="stageMap"><canvas id="replayCanvas" aria-label="园区时效拓扑，移动标记代表在途车辆；可拖动平移，通过右侧园区和事件按钮查看明细"></canvas>
    <div class="stage-map-caption"><span class="stage-state" id="sceneState">已暂停</span><span id="mapScope">全网运输</span></div>
    <div class="stage-map-actions"><button type="button" data-play="nextPool" id="nextPool" disabled>查看集货场景 ${icon('next', true)}</button><button type="button" data-play="clear" id="clearSelection" hidden>取消选择 ${icon('x', true)}</button></div>
    <div class="stage-map-tooltip" id="mapTooltip" hidden></div><div class="stage-map-help">点园区查看月台 · 点车辆查看旅程 · 拖动平移</div>
    <div class="stage-map-tools"><button type="button" data-play="zoomIn" aria-label="放大地图">＋</button><button type="button" data-play="zoomOut" aria-label="缩小地图">−</button><button type="button" data-play="resetView" aria-label="复位地图">◎</button></div>
    <div class="stage-map-key"><span><i class="direct"></i>直发车辆</span><span><i class="pool"></i>集货车辆</span><span>圆环大小表示月台库存</span><small>时效拓扑示意 · 非地理坐标</small></div></div>
    <section class="stage-inspector" aria-label="仿真详情"><div class="stage-inspector-head"><span id="inspectorLabel">现场动态</span><button type="button" class="textbtn" data-play="clear" id="inspectorBack" hidden>返回动态</button></div><div id="playInspector" class="stage-inspector-content"><p class="stage-loading">正在还原月台与车辆…</p></div></section></div>
  <footer class="stage-timeline"><div class="stage-transport"><div class="stage-clock"><time id="playClock">${clockText(p.time)}</time><span id="playDate">${p.day}</span></div>
    <div class="stage-play-buttons"><button type="button" class="stage-step" data-play="back" aria-label="后退一分钟" title="后退一分钟">−1′</button><button type="button" class="stage-play" data-play="toggle" id="playToggle" disabled aria-label="播放仿真"><span class="play-glyph"></span><span id="playToggleText">播放</span></button><button type="button" class="stage-step" data-play="forward" aria-label="前进一分钟" title="前进一分钟">+1′</button><button type="button" class="stage-next" data-play="nextEvent" id="nextEvent" disabled>下一事件 ${icon('next', true)}</button></div>
    <label class="stage-speed"><span>播放速度</span><select id="replaySpeed" aria-label="播放速度">${options(SPEEDS.map(n => [n, n + ' 分钟 / 秒']), p.speed)}</select></label><span class="stage-rule" id="playRule"></span></div>
    <div class="stage-scrubber"><div class="stage-activity" id="replayActivity" aria-hidden="true"></div><input id="replayTime" aria-label="拖动回放时间轴" aria-valuetext="${clockText(p.time)}" type="range" min="0" max="${LAST_MINUTE}" step="1" value="${Math.floor(p.time)}"><div id="journeyMarkers" class="stage-journey-markers"></div><div class="timeline-ticks"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:59</span></div></div>
    <div class="stage-bottom-note"><span id="playSource">按实际车次回放</span><span>柱高：每 15 分钟发车数 <button type="button" class="textbtn" data-play="method">回放说明</button></span></div></footer></section>`;
}

export default {
  id: 'playback',
  layout: 'stage',
  render: page,
  mount: load,
  unmount({ leaving }) {
    stopPlayback();
    if (leaving) {
      state.expanded = false;
      document.body.classList.remove('replay-expanded');
    }
  },
};
