// 线路分析 (#lanes): every lane × cargo group of the direct-shipping baseline,
// plus the lane table, lane detail modal and CSV export reused by 成本与装载.

import { app, baseline, CARGO_NAMES, cargoOptions } from '../core/context.js';
import { on, registerActions } from '../core/events.js';
import { esc, fmt, pad2, pct } from '../core/format.js';
import { closeModal, showModal } from '../core/modal.js';
import { currentId, go } from '../core/nav.js';
import { render } from '../core/router.js';
import { pageHeader } from '../core/shell.js';
import { button, icon, panelHead, pager, route, select, smallGrid, tag, table, waitSelect } from '../core/ui.js';
import { showLaneOnMap } from './network.js';

// Lane row layout from api/analysis → deltas[dt].lanes[i]
const L = {
  o: 0, d: 1, cargo: 2, trips: 3, cost: 4, tails: 5, tailCost: 6, low: 7, lowCost: 8,
  lowFill20: 9, near: 10, nearFill20: 11, boxes: 12, load: 13, lowCostByHour4: 14,
};
const PAGE_SIZE = 12;
const state = { query: '', cargo: 'all', order: 'low', page: 0 };

const laneKey = row => [row[L.o], row[L.d], row[L.cargo]].join(',');

export function laneTable(rows) {
  const body = rows
    .map(
      r =>
        `<tr><td>${route(r[L.o], r[L.d])}</td><td>${CARGO_NAMES[r[L.cargo]]}</td><td>${fmt(r[L.trips])}</td><td>${pct(r[L.tails], r[L.trips])}</td><td>¥${fmt(r[L.lowCost])}</td><td><button type="button" class="textbtn" data-lane="${laneKey(r)}">明细</button></td></tr>`,
    )
    .join('');
  return (
    table(['出发 → 目的园区', '货物类型', '直发车次', '尾车占比', '不足半载运费', '查看'], body) +
    (rows.length ? '' : '<div class="empty">没有匹配的线路，试试园区编号或调整货类。</div>')
  );
}

function filtered() {
  const q = state.query
    .trim()
    .replace(/(?:号|园区)|\s+/g, '')
    .replace(/(?:->|>|至|到)/g, '→');
  const matches = r =>
    (state.cargo === 'all' || state.cargo === r[L.cargo]) &&
    (!q || (q.includes('→') ? `${r[L.o]}→${r[L.d]}` === q : [String(r[L.o]), String(r[L.d])].includes(q)));
  const order = {
    low: (a, b) => b[L.lowCost] - a[L.lowCost],
    cost: (a, b) => b[L.cost] - a[L.cost],
    tail: (a, b) => b[L.tails] / b[L.trips] - a[L.tails] / a[L.trips],
  }[state.order];
  return baseline().lanes.filter(matches).sort(order);
}

function tablePage() {
  const rows = filtered();
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages - 1);
  return (
    laneTable(rows.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE)) +
    pager(`共 ${rows.length} 组 · 第 ${state.page + 1} / ${pages} 页`, 'data-lanes-page="-1"', 'data-lanes-page="1"', state.page === 0, state.page + 1 >= pages)
  );
}

const refreshRows = () => {
  const host = document.querySelector('#laneRows');
  if (host) host.innerHTML = tablePage();
};

export const exportButton = () => button(`${icon('download', true)}导出数据`, 'data-action="exportLanes"');

function exportCsv() {
  const s = app.source;
  const rows = currentId() === 'lanes' || document.querySelector('#laneRows') ? filtered() : baseline().lanes;
  const header = ['数据开始', '数据结束', '分析生成UTC', '等待分钟', '出发园区', '目的园区', '货类', '直发车次', '总运费', '尾车数', '尾车运费', '不足半载车数', '不足半载运费', '不足半载再等20分钟可满车数', '八成以上尾车', '八成以上再等20分钟可满车数', '总箱数', '平均装载率'];
  const lines = [header, ...rows.map(r => [s.sourceStart, s.sourceEnd, s.generatedAt, app.dt, r[L.o], r[L.d], CARGO_NAMES[r[L.cargo]], ...r.slice(L.trips, L.lowCostByHour4)])];
  const blob = new Blob(['﻿', lines.map(r => r.join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `线路诊断_等待${app.dt}分钟.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function laneDetail(key) {
  const r = baseline().lanes.find(row => laneKey(row) === key);
  if (!r) return;
  const byHour = r[L.lowCostByHour4];
  const max = Math.max(1, ...byHour);
  showModal(
    `${r[L.o]}→${r[L.d]} · ${CARGO_NAMES[r[L.cargo]]}`,
    tag('等待 ' + app.dt + ' 分钟') +
      smallGrid([
        ['直发总运费', '¥' + fmt(r[L.cost])],
        ['尾车 / 全部车次', fmt(r[L.tails]) + ' / ' + fmt(r[L.trips])],
        ['不足半载车', fmt(r[L.low]) + ' 趟'],
        ['不足半载运费', '¥' + fmt(r[L.lowCost])],
      ]) +
      `<h3>不足半载运费按发车时段分布</h3>${byHour
        .map(
          (n, i) =>
            `<div class="minirow"><span>${pad2(i * 4)}:00–${pad2((i + 1) * 4)}:00</span><i><b style="width:${(100 * n) / max}%"></b></i><strong>¥${fmt(n)}</strong></div>`,
        )
        .join('')}<p class="hint">这条线路有 ${fmt(r[L.low])} 趟不足半载；其中 ${fmt(r[L.lowFill20])} 趟在随后 20 分钟内有足够的同线同类到货补满。</p>`,
  );
}

/** Waiting limit shared by 成本与装载, 线路分析 and 园区路网. */
export function changeSharedDt(value) {
  if (!app.deltas.includes(value)) return;
  app.dt = value;
  state.page = 0;
  render();
}

/** Filter the inline lanes table in-place for a clicked park (used by Overview quadrant scatter). */
export function filterParkInPlace(parkId) {
  state.query = String(parkId);
  state.cargo = 'all';
  state.page = 0;
  const searchEl = document.querySelector('#laneSearch');
  const cargoEl = document.querySelector('#laneCargo');
  if (searchEl) searchEl.value = state.query;
  if (cargoEl) cargoEl.value = 'all';
  refreshRows();
  document.querySelector('#inlineLanesSec')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function renderLanesSection() {
  return `<section class="panel section" id="inlineLanesSec">${panelHead('全量线路与货类明细', `${fmt(app.source.lanes)} 条有向线路 · 点击上方园区气泡或在此搜索筛选，点击明细查看分时段成本`, tag('全部直发'))}
  <div class="filters"><label class="searchbox">${icon('search', true)}<input id="laneSearch" aria-label="搜索园区或线路" placeholder="园区或线路，如 25→1" value="${esc(state.query)}"></label>
  ${select('laneCargo', cargoOptions(), state.cargo, '货物类型', 'box')}${select('laneOrder', [['low', '不足半载运费降序'], ['cost', '总运费降序'], ['tail', '尾车占比降序']], state.order, '排序')}<button type="button" class="textbtn" data-action="resetLanes">重置筛选</button></div>
  <div id="laneRows">${tablePage()}</div></section>`;
}

registerActions({
  exportLanes: exportCsv,
  goLanes: () => go('lanes'),
  resetLanes: () => {
    Object.assign(state, { query: '', cargo: 'all', order: 'low', page: 0 });
    const searchEl = document.querySelector('#laneSearch');
    const cargoEl = document.querySelector('#laneCargo');
    const orderEl = document.querySelector('#laneOrder');
    if (searchEl && cargoEl && orderEl) {
      searchEl.value = '';
      cargoEl.value = 'all';
      orderEl.value = 'low';
      refreshRows();
    } else {
      render();
    }
  },
});

on('change', '#dt', element => changeSharedDt(Number(element.value)));
on('click', '[data-lane]', element => laneDetail(element.dataset.lane));
on('click', '[data-lane-map]', element => {
  const [o, d, cargo] = element.dataset.laneMap.split(',');
  closeModal();
  showLaneOnMap(+o, +d, cargo);
});
on('click', '[data-lanes-page]', element => {
  state.page += Number(element.dataset.lanesPage);
  refreshRows();
});
on('change', '#laneCargo, #laneOrder', element => {
  state[element.id === 'laneCargo' ? 'cargo' : 'order'] = element.value;
  state.page = 0;
  refreshRows();
});
on('input', '#laneSearch', element => {
  state.query = element.value;
  state.page = 0;
  refreshRows();
});

export default {
  id: 'lanes',
  render() {
    return (
      pageHeader('按起终点、货类和发车时段，找出低装载运费集中在哪里。', `<a class="btn" href="#overview">← 返回问题诊断</a>` + waitSelect('dt', app.dt) + exportButton()) +
      `<section class="panel">${panelHead('线路与货类', `${fmt(app.source.lanes)} 条有向线路 · 选择明细可查看分时段成本及等货情况`, tag('全部直发'))}
      <div class="filters"><label class="searchbox">${icon('search', true)}<input id="laneSearch" aria-label="搜索园区或线路" placeholder="园区或线路，如 25→1" value="${esc(state.query)}"></label>
      ${select('laneCargo', cargoOptions(), state.cargo, '货物类型', 'box')}${select('laneOrder', [['low', '不足半载运费降序'], ['cost', '总运费降序'], ['tail', '尾车占比降序']], state.order, '排序')}<button type="button" class="textbtn" data-action="resetLanes">重置筛选</button></div>
      <div id="laneRows">${tablePage()}</div></section>`
    );
  },
};
