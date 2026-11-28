// 按线路定时限 (#windows): keep the network average wait, but give each lane × cargo group
// its own waiting limit. Shortening lanes that fill up anyway and lengthening sparse lanes
// saves direct-shipping cost without adding average delay.

import { loadWindows } from '../core/api.js';
import { CARGO_NAMES } from '../core/context.js';
import { on } from '../core/events.js';
import { beijingTime, esc, fmt, pct, signedMoney, wan } from '../core/format.js';
import { showModal } from '../core/modal.js';
import { currentId } from '../core/nav.js';
import { pageHeader } from '../core/shell.js';
import { failure, icon, kpi, loading, options, panelHead, route, table, tag, textButton } from '../core/ui.js';
import { forWait, frontier, groupChanges, uniform, waitRange } from './windows-model.js';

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
  const slider = `<label class="win-target">全网平均每箱等待 <input type="range" id="winTarget" min="${low.toFixed(1)}" max="${high.toFixed(1)}" step="0.1" value="${state.target.toFixed(1)}"><output id="winTargetValue">${minutes(state.target)} 分钟</output>${textButton('回到统一 60 分钟的水平', 'data-win="resetTarget"')}</label>`;
  return `<section class="kpis" id="winKpis"></section>
  <section class="panel section">${panelHead('同样的平均等待，按线路分配能少花多少', `横轴为全网平均每箱等待，纵轴为月运费；统一时限的九个点来自官方直发规则。当前为“${policySpec().name}”`, tag('全部直发 · 不含拼车', 'gray'))}
    <div class="win-controls">${picker}${slider}</div>
    <div class="line-legend"><span><i style="--c:#7a8c88"></i>全网统一时限</span><span><i style="--c:#0f7d68"></i>按线路分配</span><span><i class="dot" style="--c:#cf7b28"></i>当前选择</span></div>
    <div id="winChart"></div>
    <p class="chartfoot">${icon('info', true)}统一 ${state.data.meta.baseDt} 分钟时平均每箱等待 ${minutes(base.meanWait)} 分钟。同一横坐标下，曲线越低越省钱。</p></section>
  <section class="panel section" id="winLevels"></section>
  <section class="panel section" id="winCheck"></section>
  <section class="panel section" id="winTable"></section>
  <section class="panel section">${panelHead('适用边界')}
    <div class="gap-grid">
      <div><b>这是调整时效约束的测算</b><p>延长到 ${Math.max(...policySpec().levels)} 分钟的线路超出统一 ${state.data.meta.baseDt} 分钟的承诺。按赛题规则属于放宽约束，单独报告，不计入同档节省。</p></div>
      <div><b>只算了全部直发</b><p>在时限较长的线路上叠加滚动校准拼车还能再省一些，这部分没有重跑仿真。</p></div>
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
  document.querySelector('#winKpis').innerHTML = [
    kpi('相对统一 60 分钟的月运费', signedMoney(-saving), '万元', `${saving >= 0 ? '少花' : '多花'} <b>${pct(Math.abs(saving), base.cost, 2)}</b> · 全部直发`, 'cost'),
    kpi('平均每箱等待', minutes(result.meanWait), '分钟', `统一 60 分钟为 ${minutes(base.meanWait)} 分钟`, 'clock', 'blue'),
    kpi('样本外检验', pct(holdout.savings, holdout.baselineCost, 2).slice(0, -1), '%', `前 21 天定档，后 ${dayCount(holdout.test)} 天检验 · 同等平均等待`, 'scan', 'sage'),
    kpi('调整时限的箱量', pct(shorter + longer, boxes, 1).slice(0, -1), '%', `缩短 <b>${pct(shorter, boxes, 1)}</b> · 延长 <b>${pct(longer, boxes, 1)}</b>`, 'box', 'orange'),
  ].join('');
  document.querySelector('#winChart').innerHTML = chart(result);
  document.querySelector('#winLevels').innerHTML = levelsPanel(changes, boxes);
  document.querySelector('#winCheck').innerHTML = checkPanel(matched);
  document.querySelector('#winTable').innerHTML = groupTable(changes);
  document.querySelector('#winTargetValue').textContent = `${minutes(state.target)} 分钟`;
}

const shortDate = iso => `${Number(iso.slice(5, 7))} 月 ${Number(iso.slice(8, 10))} 日`;
const dayCount = ([from, to]) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;

function chart(result) {
  const data = state.data;
  const levels = policySpec().levels;
  const points = frontier(data, levels);
  const uniformPoints = data.uniform.filter(u => u.dt >= 40);
  const W = 1000;
  const H = 300;
  const left = 58;
  const right = W - 18;
  const top = 14;
  const bottom = H - 34;
  const xMin = 16;
  const xMax = 45;
  const yMin = 1800;
  const yMax = 4200;
  const x = v => left + ((v - xMin) / (xMax - xMin)) * (right - left);
  const y = v => bottom - ((v / 10000 - yMin) / (yMax - yMin)) * (bottom - top);
  const path = list => list.map((p, i) => `${i ? 'L' : 'M'}${x(p.meanWait).toFixed(1)} ${y(p.cost).toFixed(1)}`).join(' ');
  const xTicks = [20, 25, 30, 35, 40, 45];
  const yTicks = [2000, 2500, 3000, 3500, 4000];
  const grid =
    yTicks.map(v => `<path d="M${left} ${y(v * 10000)}H${right}" stroke="#e1e9e4" stroke-dasharray="3 4"/><text x="${left - 8}" y="${y(v * 10000) + 4}" text-anchor="end">${fmt(v)}</text>`).join('') +
    xTicks.map(v => `<text x="${x(v)}" y="${bottom + 18}" text-anchor="middle">${v}</text>`).join('');
  const dots = uniformPoints
    .map(u => `<g><circle cx="${x(u.meanWait)}" cy="${y(u.cost)}" r="3.5" fill="white" stroke="#7a8c88" stroke-width="1.6"/><text x="${x(u.meanWait) + 6}" y="${y(u.cost) - 7}" class="win-dt">${u.dt}′</text></g>`)
    .join('');
  return `<svg class="win-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="平均等待与月运费：全网统一时限和按线路分配"><defs><clipPath id="winClip"><rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}"/></clipPath></defs>${grid}<text x="${left}" y="${top - 2}" class="win-axis">万元</text><text x="${right}" y="${bottom + 32}" text-anchor="end" class="win-axis">平均每箱等待 / 分钟</text><g clip-path="url(#winClip)"><path d="${path(uniformPoints)}" fill="none" stroke="#7a8c88" stroke-width="1.6" stroke-dasharray="5 4"/>${dots}<path d="${path(points)}" fill="none" stroke="#0f7d68" stroke-width="2.6"/><circle cx="${x(result.meanWait)}" cy="${y(result.cost)}" r="6" fill="#cf7b28" stroke="white" stroke-width="2"/></g></svg>`;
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
      return `<tr class="${key === state.set ? 'sim-highlight' : ''}"><td>${p.name}${key === state.data.meta.recommended ? tag('建议') : ''}</td><td>${(p.savingsRate * 100).toFixed(2)}%</td><td>${(p.holdout.savingsRate * 100).toFixed(2)}%<small class="cell-sub">等待 ${minutes(p.holdout.meanWait)} / ${minutes(p.holdout.baselineMeanWait)} 分钟</small></td><td>${weekly}%</td></tr>`;
    })
    .join('');
  return `${panelHead('换一段数据还成立吗', '均在“平均等待与统一 60 分钟相同”的条件下比较节约率')}
    ${table(['分档方式', '全月', '前 21 天定档', '逐周定档'], rows, 'compact')}
    <p class="explain">“前 21 天定档”用 ${shortDate(policySpec().holdout.train[0])}—${shortDate(policySpec().holdout.train[1])} 的数据选档，在其余日期检验；“逐周定档”用前一周选档、在后一周检验，依次列出三次结果。检验期的节约率和平均等待都由检验期的直发结果重算。${matched ? '' : '上方滑块调整的是当前图表，本表固定为同等平均等待。'}</p>`;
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
    `<p class="explain">全部直发时，每条“线路×货类”各自排车、互不影响，所以任意一种分档方式的运费和等待，都等于各组在所分档位下直发结果的加总。各档结果来自与官方参考程序一致的全月直发回放，九档合计与参考成本逐档相同。</p><p class="explain">给定一个等待价格（元 / 箱·分钟），每组选“运费 + 价格 × 该组全部箱子的等待分钟”最小的档位。价格越高越偏向少等，越低越偏向省钱；扫描价格得到图中的曲线。默认价格取使全网平均等待等于统一 ${meta.baseDt} 分钟时的值。</p><p class="hint">${esc(meta.method)} 数据库 ${esc(meta.database)} · SHA-256 ${esc(meta.databaseSha256.slice(0, 16))}…；复算命令 <code>python lane_windows.py</code>。</p>`,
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
});

export default {
  id: 'windows',
  render: () =>
    pageHeader('全网平均等待不变，按线路重新分配等待时长，看比统一 60 分钟每月少花多少运费。', tag('调整时效的测算', 'amber')) +
    `<div id="windowsBody">${loading('正在读取逐线路的九档直发结果…')}</div>`,
  mount: load,
};
