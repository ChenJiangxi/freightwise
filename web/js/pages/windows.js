// 按线路定时限 (#windows): keep the network average wait, but give each lane × cargo group
// its own waiting limit. Shortening lanes that fill up anyway and lengthening sparse lanes
// saves direct-shipping cost without adding average delay.

import { loadWindows } from '../core/api.js';
import { bindChartTooltips, bindSpotlightCards } from '../core/charts.js';
import { CARGO_NAMES } from '../core/context.js';
import { on } from '../core/events.js';
import { beijingTime, esc, fmt, moneyPhrase, moneyUnit, pct, signedMoney, signedMoneySetting, wan } from '../core/format.js';
import { showModal } from '../core/modal.js';
import { currentId } from '../core/nav.js';
import { pageHeader } from '../core/shell.js';
import { failure, icon, kpi, loading, options, panelHead, route, table, tag, textButton } from '../core/ui.js';
import { renderLorenzConcentrationChart, renderWindowButterflyChart } from '../core/viz-panels.js';
import { forWait, frontier, groupChanges, uniform, waitRange } from './windows-model.js';

function downloadWindowsCsv(specName, targetWait, changes) {
  const header = ['出发园区', '目的园区', '货类', '月箱量', '分配时限(分)', '运费变化(元)', '车次变化', '平均等待(分)', '等待变化(分)'];
  const rows = [...changes]
    .sort((a, b) => a.costChange - b.costChange || b.boxes - a.boxes)
    .map(g => [
      g.o,
      g.d,
      CARGO_NAMES[g.cargo] || g.cargo,
      g.boxes,
      g.dt,
      Math.round(g.costChange),
      g.tripChange,
      g.meanWait.toFixed(2),
      g.waitChange.toFixed(2),
    ]);
  const csv = '\uFEFF' + [header, ...rows].map(r => r.map(v => `"${String(v).replaceAll('"', '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `freightwise-tiering-${targetWait.toFixed(1)}min.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const state = { data: null, set: null, target: null, view: 'longer', all: false, request: 0 };
const SHOWN = 12;

const policySpec = () => state.data.policies[state.set];
const minutes = value => value.toFixed(2);

async function load() {
  const request = ++state.request;
  try {
    state.data = await loadWindows();
    if (request !== state.request || currentId() !== 'windows') return;
    state.set ??= state.data.meta.recommended;
    state.target ??= uniform(state.data, state.data.meta.baseDt).meanWait;
    paintAll();
    const meta = state.data.meta;
    document.querySelector('#pageMeta').innerHTML = `<span>${icon('clock', true)}模拟发车 ${esc(meta.departuresStart)} — ${esc(meta.departuresEnd)} · 九档全部直发逐线路结果</span><button type="button" data-win="method">测算生成 ${beijingTime(meta.generatedAt)}</button>`;
  } catch (error) {
    if (request === state.request && currentId() === 'windows') document.querySelector('#windowsBody').innerHTML = failure(error.message, 'data-win="retry"');
  }
}

function current() {
  const data = state.data;
  const base = uniform(data, data.meta.baseDt);
  const result = forWait(data, policySpec().levels, state.target);
  const changes = groupChanges(data, result.assignment);
  return { base, result, changes };
}

function paintAll() {
  const [low, high] = waitRange(state.data, policySpec().levels);
  state.target = Math.min(high, Math.max(low, state.target));
  document.querySelector('#windowsBody').innerHTML = skeleton(low, high);
  paintResults();
}

function skeleton(low, high) {
  const base = uniform(state.data, state.data.meta.baseDt);
  const sets = Object.entries(state.data.policies).map(([key, p]) => [key, p.name]);
  const picker = `<label class="sel">${icon('filter', true)}<span class="sr">分档方式</span><select id="winSet" aria-label="分档方式">${options(sets, state.set)}</select></label>`;
  const slider = `<label class="win-target"><span>全网平均每箱等待上限</span><input type="range" id="winTarget" min="${Math.ceil(low*10)/10}" max="${Math.floor(high*10)/10}" step="0.1" value="${state.target.toFixed(1)}"><output id="winTargetValue">${minutes(state.target)} 分钟</output>${textButton('恢复统一 60 分钟的平均等待', 'data-win="resetTarget"')}</label>`;
  return `<section class="exec-lead" id="winConclusion" aria-label="分档试点核心结论"></section>
  <div class="win-sticky-bar" role="region" aria-label="按线路调整时限的测算控制栏">
    ${picker}
    ${slider}
    <div class="win-sticky-right">
      <span class="win-live-pill" id="winLivePill">—</span>
      <button type="button" class="btn" data-win="exportCsv">${icon('download', true)}导出当前分档 CSV</button>
    </div>
  </div>
  <section class="kpis" id="winKpis"></section>
  <section class="panel section">${panelHead('同一平均等待预算，按线路分配能少花多少', `横轴为平均等待预算，纵轴为月运费；绿色阶梯为已找到的可行分档。当前为“${policySpec().name}”`, tag('全部直发 · 不含拼车', 'gray'))}
    <div class="line-legend"><span><i style="--c:#7a8c88"></i>全网统一时限</span><span><i style="--c:#0f7d68"></i>按线路分配</span><span><i class="dot" style="--c:#cf7b28"></i>当前选择</span></div>
    <div id="winChart"></div>
    <p class="chartfoot">${icon('info', true)}统一 ${state.data.meta.baseDt} 分钟时平均每箱等待 ${minutes(base.meanWait)} 分钟。同一横坐标下，曲线越低越省钱。</p></section>
  <section class="panel bento-spot section" id="winButterfly"></section>
  <div class="duo section">
    <section class="panel bento-spot" id="winLorenz"></section>
    <section class="panel bento-spot" id="winLevels"></section>
  </div>
  <section class="panel section" id="winCheck"></section>
  <section class="panel section" id="winTable"></section>
  <section class="panel section">${panelHead('适用边界')}
    <div class="gap-grid">
      <div><b>这是调整时效约束的测算</b><p>延长到 ${Math.max(...policySpec().levels)} 分钟的线路超出统一 ${state.data.meta.baseDt} 分钟的承诺。按赛题规则属于放宽约束，单独报告，不计入同档节省。</p></div>
      <div><b>本页测算范围</b><p>这里展示调整等待时限对直发运费的影响。拼车优化效果可在“优化方法验证”页面查看；两种方案同时使用的效果需要另行测算。</p></div>
      <div><b>平均等待相同，不等于每箱都不变</b><p>延长线路上的货最多等到该线路的时限；按线路的 95% 分位等待没有单独计算。需要下游确认这些货流能接受更晚到达。</p></div>
      <div><b>所有货类用同一个等待价格</b><p>如果补货和拣货的延迟代价不同，应分货类设价格，档位分配会随之变化。档位需按最近一段历史定期重算。</p></div>
    </div></section>`;
}

function paintResults() {
  const { base, result, changes } = current();
  const spec = policySpec();
  const saving = base.cost - result.cost;
  const boxes = result.boxes;
  const shorter = changes.filter(g => g.dt < state.data.meta.baseDt).reduce((n, g) => n + g.boxes, 0);
  const longer = changes.filter(g => g.dt > state.data.meta.baseDt).reduce((n, g) => n + g.boxes, 0);
  const matched = Math.abs(state.target - base.meanWait) < 0.05;
  const holdout = spec.holdout;
  const conclusionEl = document.querySelector('#winConclusion');
  if (conclusionEl) {
    conclusionEl.innerHTML =
      panelHead('按线路调时限结论', `当前方案：${spec.name} · 与全网统一 ${state.data.meta.baseDt}′ 对比`, tag('放宽时效 · 单独报告')) +
      `<p class="explain">${matched ? '以统一时限方案的平均等待为上限' : `当前选择的平均每箱等待上限为 ${minutes(state.target)} 分钟`}，在 <b>${spec.levels.join(' / ')} 分钟</b>中为不同线路选择等待时限，测算月运费<b>${saving >= 0 ? '减少' : '增加'} ${moneyPhrase(Math.abs(saving))}（${pct(Math.abs(saving), base.cost, 2)}）</b>，实际平均等待 <b>${minutes(result.meanWait)} 分钟</b>（统一 ${state.data.meta.baseDt} 分钟基准为 ${minutes(base.meanWait)} 分钟）。部分线路的等待上限可能延长；此测算仅含直发，与拼车收益分开统计。前 21 天定档、后 ${dayCount(holdout.test)} 天的冻结留出结果为省 <b>${pct(holdout.savings, holdout.baselineCost, 2)}</b>，不随滑块变化。</p>`;
  }
  const livePill = document.querySelector('#winLivePill');
  if (livePill) {
    livePill.classList.toggle('is-loss', saving < 0);
    livePill.textContent = `${saving >= 0 ? '月省' : '多花'} ${moneyPhrase(Math.abs(saving))} · ${saving >= 0 ? '−' : '+'}${pct(Math.abs(saving), base.cost, 2)}`;
  }
  document.querySelector('#winKpis').innerHTML = [
    kpi('相对统一 60 分钟的月运费', signedMoneySetting(-saving), moneyUnit(), `${saving >= 0 ? '少花' : '多花'} <b>${pct(Math.abs(saving), base.cost, 2)}</b> · 全部直发`, 'cost'),
    kpi('平均每箱等待', minutes(result.meanWait), '分钟', `统一 60 分钟为 ${minutes(base.meanWait)} 分钟`, 'clock', 'blue'),
    kpi('时间留出检验', pct(holdout.savings, holdout.baselineCost, 2).slice(0, -1), '%', `前 21 天定档，后 ${dayCount(holdout.test)} 天同批货检验`, 'scan', 'sage'),
    kpi('调整时限的箱量', pct(shorter + longer, boxes, 1).slice(0, -1), '%', `缩短 <b>${pct(shorter, boxes, 1)}</b> · 延长 <b>${pct(longer, boxes, 1)}</b>`, 'box', 'orange'),
  ].join('');
  document.querySelector('#winChart').innerHTML = chart(result);
  document.querySelector('#winButterfly').innerHTML =
    panelHead('主要受益与提速线路 TOP8（随上方滑块实时重算）', '左栏按月净省金额降序（稀疏线延长攒车），右栏按释放等待总量降序（高频线缩短提速），彼此独立排序', tag('实时联动')) +
    renderWindowButterflyChart(changes, state.data.meta.baseDt);
  document.querySelector('#winLorenz').innerHTML =
    panelHead('节省运费集中在哪些线路', '按线路查看节省金额的累计分布，辅助确定优先试点范围', tag('线路贡献')) +
    renderLorenzConcentrationChart(changes, state.data.meta.baseDt);
  document.querySelector('#winLevels').innerHTML = levelsPanel(changes, boxes);
  document.querySelector('#winCheck').innerHTML = checkPanel(matched);
  document.querySelector('#winTable').innerHTML = groupTable(changes);
  document.querySelector('#winTargetValue').textContent = `${minutes(state.target)} 分钟`;
  const winRoot = document.querySelector('#windowsBody');
  if (winRoot) {
    bindChartTooltips(winRoot);
    bindSpotlightCards(winRoot);
  }
}

const shortDate = iso => `${Number(iso.slice(5, 7))} 月 ${Number(iso.slice(8, 10))} 日`;
const dayCount = ([from, to]) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;

function chart(result) {
  const data = state.data;
  const levels = policySpec().levels;
  const points = frontier(data, levels);
  const uniformPoints = data.uniform.filter(u => u.dt >= Math.min(...levels));
  const W = 1000;
  const H = 316;
  const left = 58;
  const right = W - 26;
  const top = 26;
  const bottom = H - 38;
  const allPoints = [...points, ...uniformPoints, result];
  const xMin = Math.max(0, Math.floor(Math.min(...allPoints.map(p => p.meanWait)) / 5) * 5);
  const xMax = Math.max(xMin + 5, Math.ceil((Math.max(...allPoints.map(p => p.meanWait)) + 1.2) / 5) * 5);
  const yMin = Math.floor((Math.min(...allPoints.map(p => p.cost / 10000)) - 140) / 500) * 500;
  const yMax = Math.ceil((Math.max(...allPoints.map(p => p.cost / 10000)) + 180) / 500) * 500;
  const x = v => left + ((v - xMin) / (xMax - xMin)) * (right - left);
  const y = v => bottom - ((v / 10000 - yMin) / (yMax - yMin)) * (bottom - top);
  const path = list => list.map((p, i) => `${i ? 'L' : 'M'}${x(p.meanWait).toFixed(1)} ${y(p.cost).toFixed(1)}`).join(' ');
  const staircase = list => list.map((p, i) => i ? `H${x(p.meanWait).toFixed(1)}V${y(p.cost).toFixed(1)}` : `M${x(p.meanWait).toFixed(1)} ${y(p.cost).toFixed(1)}`).join(' ');
  const xTicks = Array.from({length: Math.floor((xMax-xMin)/5)+1}, (_,i) => xMin+i*5);
  const yStep = Math.max(500, Math.ceil((yMax-yMin)/5/500)*500);
  const yStart = Math.ceil(yMin/yStep)*yStep;
  const yTicks = Array.from({length: Math.floor((yMax-yStart)/yStep)+1}, (_,i) => yStart+i*yStep);
  const grid =
    yTicks.map(v => `<path d="M${left} ${y(v * 10000)}H${right}" stroke="var(--chart-grid)" stroke-dasharray="3 4"/><text x="${left - 8}" y="${y(v * 10000) + 4}" text-anchor="end">${fmt(v)}</text>`).join('') +
    xTicks.map(v => `<text x="${x(v)}" y="${bottom + 18}" text-anchor="middle">${v}</text>`).join('');
  const dots = uniformPoints
    .map(u => {
      const tip = esc(`<b>全网统一 ΔT = ${u.dt} 分钟（全部直发）</b><br>月运费：<b>${moneyPhrase(u.cost)}</b><br>平均每箱等待：<b>${u.meanWait.toFixed(2)} 分钟</b>`);
      const labelDy = u.dt === 160 ? 15 : -8;
      return `<g tabindex="0" role="group" data-tip="${tip}"><circle cx="${x(u.meanWait)}" cy="${y(u.cost)}" r="8" fill="transparent"/><circle cx="${x(u.meanWait)}" cy="${y(u.cost)}" r="3.8" fill="var(--surface)" stroke="var(--muted)" stroke-width="1.6"/><text x="${x(u.meanWait) + 6}" y="${y(u.cost) + labelDy}" class="win-dt">${u.dt}′</text></g>`;
    })
    .join('');
  const curTip = esc(`<b>当前三档分流选择</b><br>月运费：<b>${moneyPhrase(result.cost)}</b><br>实际平均等待：<b>${result.meanWait.toFixed(2)} 分钟</b>`);
  return `<svg class="win-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="平均等待预算与月运费：全网统一时限和局部搜索找到的分档"><defs><clipPath id="winClip"><rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}"/></clipPath></defs>${grid}<text x="${left}" y="${top - 10}" class="win-axis">万元</text><text x="${right}" y="${bottom + 34}" text-anchor="end" class="win-axis">平均等待预算 / 分钟</text><g clip-path="url(#winClip)"><path d="${path(uniformPoints)}" fill="none" stroke="var(--muted)" stroke-width="1.6" stroke-dasharray="5 4"/><path d="${staircase(points)}" fill="none" stroke="var(--teal)" stroke-width="2.8"/></g>${dots}<g tabindex="0" role="group" data-tip="${curTip}"><circle cx="${x(result.meanWait)}" cy="${y(result.cost)}" r="10" fill="transparent"/><circle cx="${x(result.meanWait)}" cy="${y(result.cost)}" r="6" fill="var(--orange)" stroke="var(--surface)" stroke-width="2"/></g></svg>`;
}

function levelsPanel(changes, boxes) {
  const base = state.data.meta.baseDt;
  const summary = policySpec().levels.map(dt => {
    const list = changes.filter(g => g.dt === dt);
    return { dt, groups: list.length, boxes: list.reduce((n, g) => n + g.boxes, 0), cost: list.reduce((n, g) => n + g.costChange, 0) };
  });
  const shorter = summary.filter(s => s.dt < base);
  const longer = summary.filter(s => s.dt > base);
  const sum = (list, key) => list.reduce((n, s) => n + s[key], 0);
  const rows = policySpec()
    .levels.map(dt => {
      const list = changes.filter(g => g.dt === dt);
      const share = list.reduce((n, g) => n + g.boxes, 0);
      const cost = list.reduce((n, g) => n + g.costChange, 0);
      const trips = list.reduce((n, g) => n + g.tripChange, 0);
      return `<tr><td>${dt} 分钟${dt === base ? '<small class="cell-sub">与现行相同</small>' : ''}</td><td>${fmt(list.length)}</td><td>${pct(share, boxes, 1)}</td><td class="${cost > 0 ? 'loss' : cost < 0 ? 'gain' : ''}">${signedMoney(cost)}</td><td>${trips > 0 ? '+' : ''}${fmt(trips)}</td></tr>`;
    })
    .join('');
  return `${panelHead('各档分到了哪些货流', '运费与车次变化相对统一 60 分钟')}
    ${table(['时限', '线路×货类', '箱量占比', '运费变化 / 万元', '车次变化'], rows, 'compact')}
    <p class="explain">缩短时限的 ${fmt(sum(shorter, 'groups'))} 组多花 ${wan(sum(shorter, 'cost'))} 万元，换来 ${pct(sum(shorter, 'boxes'), boxes, 1)} 的箱子提前发出；延长时限的 ${fmt(sum(longer, 'groups'))} 组集中在货少的线路，多等一档常能省下一整趟车，合计省 ${wan(-sum(longer, 'cost'))} 万元。</p>`;
}

function checkPanel(matched) {
  const rows = Object.entries(state.data.policies)
    .map(([key, p]) => {
      const weekly = p.weekly.map(w => (w.savingsRate * 100).toFixed(1)).join(' / ');
      const exceeded = p.weekly.filter(w => w.meanWait > w.baselineMeanWait).length;
      return `<tr class="${key === state.set ? 'sim-highlight' : ''}"><td>${p.name}${key === state.data.meta.recommended ? tag('建议') : ''}</td><td>${(p.savingsRate * 100).toFixed(2)}%</td><td>${(p.holdout.savingsRate * 100).toFixed(2)}%<small class="cell-sub">实际等待 ${minutes(p.holdout.meanWait)} / 基准 ${minutes(p.holdout.baselineMeanWait)} 分钟</small></td><td>${weekly}%<small class="cell-sub">${exceeded}/3 段实际平均等待超过基准</small></td></tr>`;
    })
    .join('');
  return `${panelHead('换一段数据还成立吗', '训练期限制等待预算；验证期冻结档位，实际等待变化另行核对')}
    ${table(['分档方式', '全月', '前 21 天定档', '逐周定档'], rows, 'compact')}
    <p class="explain">“前 21 天定档”用 ${shortDate(policySpec().holdout.train[0])}—${shortDate(policySpec().holdout.train[1])} 的入月台货物选档，在其余日期的同一批货物上检验。每段从空台开始、全部尾货结清。“逐周定档”用前一周选档、后一周检验。平均等待在新样本中可能超过基准，不能承诺每周都不增加。${matched ? '' : '滑块只调整全月诊断方案，不改变本表的训练与验证规则。'}</p>`;
}

function groupTable(changes) {
  const base = state.data.meta.baseDt;
  const views = {
    longer: ['延长时限', g => g.dt > base],
    shorter: ['缩短时限', g => g.dt < base],
    same: ['保持 60 分钟', g => g.dt === base],
  };
  const [, keep] = views[state.view];
  const list = changes.filter(keep).sort((a, b) => a.costChange - b.costChange || b.boxes - a.boxes);
  const shown = state.all ? list : list.slice(0, SHOWN);
  const toggle = `<div class="segment">${Object.entries(views)
    .map(([key, [label, test]]) => `<button type="button" data-win-view="${key}" class="${state.view === key ? 'on' : ''}">${label} ${changes.filter(test).length}</button>`)
    .join('')}</div>`;
  const rows =
    shown
      .map(
        g =>
          `<tr><td>${route(g.o, g.d)}<small class="cell-sub">${CARGO_NAMES[g.cargo]}</small></td><td>${fmt(g.boxes)}</td><td>${g.dt} 分钟</td><td class="${g.costChange > 0 ? 'loss' : g.costChange < 0 ? 'gain' : ''}">${g.costChange > 0 ? '+' : ''}${fmt(g.costChange)}</td><td>${g.tripChange > 0 ? '+' : ''}${fmt(g.tripChange)}</td><td>${minutes(g.meanWait)}<small class="cell-sub">${g.waitChange >= 0 ? '+' : ''}${minutes(g.waitChange)}</small></td></tr>`,
      )
      .join('') || '<tr><td colspan="6">当前设置下没有这类货流。</td></tr>';
  const more = list.length > SHOWN ? textButton(state.all ? '收起' : `显示全部 ${list.length} 组`, 'data-win="toggleAll"') : '';
  return `${panelHead('逐条线路的分档', '运费变化为整月、相对统一 60 分钟；等待为每箱平均分钟数', toggle)}
    ${table(['线路 / 货类', '月箱量', '分到的时限', '运费变化 / 元', '车次变化', '平均等待 / 分钟'], rows)}<div class="row" style="margin-top:10px">${more}</div>`;
}

function method() {
  const meta = state.data.meta;
  showModal(
    '按线路定时限怎么算',
    `<p class="explain">全部直发时，各条线路与货类独立排车。先用等待价格选初始档位，再尝试同时改变一组或两组线路的档位；只接受不突破总等待预算、能降低运费的调整，同价时优先减少等待。</p><p class="explain">档位离散，因此实际平均等待可以低于预算，不强制相等。绿色阶梯连接已找到的可行方案，不表示已证明整条曲线全局最优。默认三档、全月基准预算的结果另与整数规划核对。</p><p class="hint">${esc(meta.method)} 训练和验证按入月台时间切分，同一批货全量结清；各组延长时限仍属于调整业务约束。</p>`,
  );
}

on('change', '#winSet', element => {
  state.set = element.value;
  state.all = false;
  paintAll();
});
on('input', '#winTarget', element => {
  state.target = Number(element.value);
  paintResults();
});
on('click', '[data-win-view]', element => {
  state.view = element.dataset.winView;
  state.all = false;
  document.querySelector('#winTable').innerHTML = groupTable(current().changes);
});
on('click', '[data-win]', element => {
  const action = element.dataset.win;
  if (action === 'retry') return load();
  if (!state.data) return;
  if (action === 'method') return method();
  if (action === 'toggleAll') {
    state.all = !state.all;
    document.querySelector('#winTable').innerHTML = groupTable(current().changes);
  }
  if (action === 'resetTarget') {
    state.target = uniform(state.data, state.data.meta.baseDt).meanWait;
    document.querySelector('#winTarget').value = state.target.toFixed(1);
    paintResults();
  }
  if (action === 'exportCsv') {
    downloadWindowsCsv(policySpec().name, state.target, current().changes);
  }
});

export default {
  id: 'windows',
  render: () =>
    pageHeader('比较统一等待时限与按线路设置不同等待时限：调整平均等待上限，查看运费变化及受影响线路。此测算仅含直发，部分线路可能延长等待。', tag('调整时效 · 单独测算', 'amber')) +
    `<div id="windowsBody">${loading('正在读取逐线路的九档直发结果…')}</div>`,
  mount: load,
};
