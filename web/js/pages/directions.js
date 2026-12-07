// 方向概览 (#directions): four improvement directions, each with its evidence,
// what to do next and the conditions it still depends on.

import { loadSimulations, loadStructure, loadV13, loadWindows } from '../core/api.js';
import { app, CARGO_NAMES, describeCertification, describeGroupSavings } from '../core/context.js';
import { on } from '../core/events.js';
import { beijingTime, esc, fmt, moneyNum, moneyUnit, pct, signedRate, wan } from '../core/format.js';
import { showModal } from '../core/modal.js';
import { currentId, go } from '../core/nav.js';
import { pageHeader } from '../core/shell.js';
import { failure, icon, loading, pager, route, smallGrid, table, tag, textButton } from '../core/ui.js';
import { CASE_DT } from './case-data.js';
import { corridorTo5 } from './flow.js';
import { openSimulations } from './simulations.js';
import { forWait, uniform } from './windows-model.js';

const state = { request: 0, sim: null, v13: null };

async function load() {
  const request = ++state.request;
  try {
    const [sim, flow, windows, v13] = await Promise.all([loadSimulations(), loadStructure(), loadWindows(), loadV13()]);
    state.sim = sim;
    state.v13 = v13;
    if (request !== state.request || currentId() !== 'directions') return;
    document.querySelector('#directionBody').innerHTML = content(sim, flow, windows, v13);
    const updated = new Date(
      Math.max(
        Date.parse(sim.meta.assembledAt),
        Date.parse(flow.meta.generatedAt),
        v13?.meta?.generatedAt ? Date.parse(v13.meta.generatedAt) : 0,
      ),
    ).toISOString();
    document.querySelector('#pageMeta').innerHTML = `<span>${icon('clock', true)}输入记录 ${esc(flow.meta.sourceStart)} — ${esc(flow.meta.sourceEnd)}</span><span>最近证据快照 ${beijingTime(updated)}</span>`;
  } catch (error) {
    if (currentId() === 'directions') document.querySelector('#directionBody').innerHTML = failure(error.message || '改进方向的数据读取失败', 'data-direction="retry"');
  }
}

function card({ badge, icon: name, title, value, valueClass = '', caption = '', text, how, limits, actions }) {
  return `<article class="panel direction-card"><div class="phead">${badge}${icon(name)}</div><h2>${title}</h2><div class="direction-value ${valueClass}">${value}</div>${caption}<p>${text}</p><dl><dt>具体做法</dt><dd>${how}</dd><dt>适用边界</dt><dd>${limits}</dd></dl><div class="direction-actions">${actions}</div></article>`;
}

function windowsCard(windows) {
  const policy = windows.policies[windows.meta.recommended];
  const base = uniform(windows, windows.meta.baseDt);
  const result = forWait(windows, policy.levels, base.meanWait);
  const saving = base.cost - result.cost;
  return card({
    badge: tag('分段检验稳定 · 需下游确认', 'amber'),
    icon: 'sliders',
    title: '按线路分档设定等待时长',
    value: `${moneyNum(saving)}<small>${moneyUnit(' / 月')} · 平均等待不变</small>`,
    text: `货量大、车基本装得满的线路缩短时限，货少的线路延长。分 ${policy.levels.join(' / ')} 分钟三档，全网平均每箱等待保持 ${base.meanWait.toFixed(2)} 分钟，全部直发少花 ${pct(saving, base.cost, 2)}；前 21 天定档、其余天检验仍省 ${pct(policy.holdout.savings, policy.holdout.baselineCost, 2)}。`,
    how: '调度系统按线路配置时限，每周用最近一周数据重算档位；先在节省最集中的线路试点。',
    limits: '延长线路超出统一时限的承诺，属于调整时效约束，需要下游确认能接受更晚到达；未叠加拼车。',
    actions: `<a class="btn primary" href="#windows">看按线路定时限</a>`,
  });
}

function content(sim, flow, windows, v13) {
  const get = (policy, dt) => sim.runs.find(r => r.policy === policy && r.dt === dt);
  const a = get('baseline', CASE_DT);
  const b = get('baseline', CASE_DT + 20);
  const online = get('adaptive', CASE_DT);
  const v13Cur = v13?.runs?.find(r => r.dt === CASE_DT) || null;
  const blind = get('current', CASE_DT);
  const corridor = corridorTo5(flow);
  const extraTrips = corridor.reduce((n, r) => n + r.smallTrips - r.baselineTrips, 0);
  const loads = corridor.map(r => r.meanLoad);
  const ratios = corridor.map(r => r.breakEvenRatio);
  const origins = corridor.map(r => r.origin).join('、');
  const u = flow.upstream;
  const improved = u.groups.filter(g => g.upstreamWmape !== null && g.upstreamWmape < g.baselineWmape).length;
  return `<div class="direction-cards">
  ${windowsCard(windows)}
  ${card(
    v13 && v13Cur
      ? {
          badge: tag('同档终极冠军 · 官方双认证'),
          icon: 'truck',
          title: '以在线神经运筹 V13 替代静态规则做跨园拼车',
          value: `${(v13.summary.meanSavingsRate * 100).toFixed(4)}<small>% 九档平均净节约率（主线 ${v13.summary.multipleOverAdaptive.toFixed(2)}×）</small>`,
          text: `盲目“有货就拼”在 ${CASE_DT}′ 档暴亏 +${pct(blind.cost - a.cost, a.cost, 2)}，原滚动校准仅省 ${wan(online.savings)} 万元；终版 V13 在零外部历史下 60′ 档省 ${wan(v13Cur.savings)} 万元（${signedRate(v13Cur.savingsRate, 3)}），9 档累计净省 ¥${wan(v13.summary.totalSavings)} 万且 ${describeGroupSavings(v13.summary)}。`,
          how: '融合无偏保质量冷启动与热月台零黑洞采样、ΔT≥80′ 可执行三站预约与批对齐拆分、精确在途耦合阻尼三阶八头集成与紧时效 LCB 门控，单分钟精确 MWIS 去冲突发车。',
          limits: `${describeCertification(v13)}；离线 8/22 冻结留出达 ${signedRate(v13.holdoutOffline?.holdoutMeanRate, 3)}，跨月正式上线仍需持续监控单日货流漂移。`,
          actions: `<a class="btn primary" href="#algorithm">深度剖析 V13</a><button type="button" class="btn" data-direction="simulation">看策略仿真</button>${textButton('看提前拼车反例', 'data-direction="case"')}`,
        }
      : {
          badge: tag('同档仿真已验证'),
          icon: 'truck',
          title: '让跨园集货按历史成本选择规则',
          value: `${(sim.comparisons.adaptive.meanSavingsRate * 100).toFixed(3)}<small>% 九档平均净节约率</small>`,
          text: `只看当前库存的拼车，在 ${CASE_DT} 分钟档增加 ${pct(blind.cost - a.cost, a.cost, 2)} 的运费。滚动校准该档节省 ${wan(online.savings)} 万元。`,
          how: '按目的地与货类核对整组成本，保留直发兜底，并追查仍然亏损的组合。',
          limits: '当前验证覆盖一站集货和已到货预留，新月份仍需检验。',
          actions: `<button type="button" class="btn primary" data-direction="simulation">看策略仿真</button>${textButton('查事后配对机会', 'data-direction="pairs"')}${textButton('看提前拼车反例', 'data-direction="case"')}`,
        },
  )}
  ${card({
    badge: tag('服务时限待确认', 'amber'),
    icon: 'clock',
    title: '按成本与延迟选择等待上限',
    value: `${moneyNum(a.cost - b.cost)}<small>${moneyUnit()} · 直发 ${a.dt}→${b.dt} 分钟</small>`,
    text: `同一批货平均多等 ${(b.meanWait - a.meanWait).toFixed(2)} 分钟，95% 箱子的等待门槛由 ${a.p95Wait} 增至 ${b.p95Wait} 分钟。`,
    how: '结合补货与拣货的下游截止时间，讨论各类货物可接受的等待预算。',
    limits: '这项节省来自放宽时效，业务需要确认延迟带来的履约代价。',
    actions: `<button type="button" class="btn" data-direction="waiting">看九档成本与等待</button>`,
  })}
  ${card({
    badge: tag('条件试验 · 报价待补', 'amber'),
    icon: 'box',
    title: '向长期低载线路核算小车型报价',
    value: `+${fmt(extraTrips)}<small>趟 · ${corridor.length} 条线路改用 300 箱车</small>`,
    text: `${origins}→5 的非 RBC 货流，原车平均装载约 ${Math.round(Math.min(...loads) * 100)}%–${Math.round(Math.max(...loads) * 100)}%。300 箱车的临界单价约为原价的 ${Math.round(Math.min(...ratios) * 100)}%。`,
    how: '将这组线路作为询价清单，按各自的车次变化核算盈亏平衡报价。',
    limits: '需要真实车型、报价、物理装载条件和可用运力。',
    actions: `<a class="btn" href="#capacity">看车型与容量试验</a>`,
  })}
  ${card({
    badge: tag('预测已验证 · 成本待测', 'gray'),
    icon: 'scan',
    title: '将上游完工量用于到货预测',
    value: `${pct(u.aggregate.baselineWmape, 1, 2)} → ${pct(u.aggregate.upstreamWmape, 1, 2)}`,
    valueClass: 'compact',
    caption: '<small class="direction-caption">验证期 WMAPE · 园区×货类 · 下一 15 分钟</small>',
    text: `${u.groups.length} 组中有 ${improved} 组误差下降。上游缺少目的地字段，接入调度前还需要映射到具体线路。`,
    how: '结合历史流向分配预测货量，在同一套排车规则下比较运费变化。',
    limits: '当前验证了到货预测精度，运输收益还需接入排车做消融实验。',
    actions: `<a class="btn" href="#upstream">看上游预测验证</a>`,
  })}
  </div>`;
}

function waitingTable() {
  const rows = state.sim.runs
    .filter(r => r.policy === 'baseline')
    .sort((a, b) => a.dt - b.dt)
    .map(r => `<tr><td>${r.dt}</td><td>${wan(r.cost)}</td><td>${r.meanWait.toFixed(2)}</td><td>${r.p95Wait}</td></tr>`)
    .join('');
  showModal('同一批货的成本与实际等待', `<p class="explain">完整输入及尾货结清，全部直发，各档分别满足对应的时效上限。</p>${table(['等待上限', '成本 / 万元', '平均等待 / 分钟', 'P95 / 分钟'], rows)}`);
}

on('click', '[data-direction]', element => {
  const actions = {
    retry: load,
    simulation: () => openSimulations(CASE_DT, state.v13 ? 'neural_or_v13' : 'adaptive'),
    waiting: waitingTable,
    case: () => go('replay'),
    pairs: openPairs,
  };
  actions[element.dataset.direction]?.();
});

// ---------- Offline pairing opportunities (modal) ----------

const PAIRS_PER_PAGE = 8;
let pairsPage = 0;

function pairsModal() {
  const o = app.analysis.offline;
  const pages = Math.ceil(o.lanes.length / PAIRS_PER_PAGE);
  const rows = o.lanes
    .slice(pairsPage * PAIRS_PER_PAGE, (pairsPage + 1) * PAIRS_PER_PAGE)
    .map(([a, b, d, c, n, v]) => `<tr><td>${route(a, b, d)}</td><td>${CARGO_NAMES[c]}</td><td>${n}</td><td>${fmt(v)}</td></tr>`)
    .join('');
  showModal(
    '同一目的地的跨园配对机会',
    tag(`${CASE_DT} 分钟 · 事后离线配对`, 'amber') +
      smallGrid([['互不重复的配对', fmt(o.pairs) + ' 对'], ['对应运费差额', wan(o.savings) + ' 万元']]) +
      `<p class="explain">保留两辆原直发尾车的装箱清单，筛掉混装、超载、赶不上截止时间或绕行更贵的组合。按价差由高到低选取，每趟原车最多使用一次。</p>${table(['集货路线', '货类', '配对数', '价差 / 元'], rows)}` +
      pager(`第 ${pairsPage + 1} / ${pages} 页`, 'data-pairs-page="-1"', 'data-pairs-page="1"', pairsPage === 0, pairsPage + 1 >= pages) +
      '<p class="hint">使用了完整月份的已知车次。这是一组可行机会，不能计作在线排车节约率，也不代表最优配对。</p>',
  );
}

function openPairs() {
  pairsPage = 0;
  pairsModal();
}

on('click', '[data-pairs-page]', element => {
  pairsPage += Number(element.dataset.pairsPage);
  pairsModal();
});

export default {
  id: 'directions',
  render: () => pageHeader('从已经发现的问题出发，查看可行方案、验证结果和还需确认的条件。') + `<div id="directionBody">${loading('正在整理诊断与仿真证据…')}</div>`,
  mount: load,
};
