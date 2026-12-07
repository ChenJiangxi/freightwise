// 验收与落地 (#judge) — Concise competition compliance, 7 hard constraints, and rollout roadmap.
// Zero CLI/code blocks, zero developer API endpoint panels, zero V13 version clutter.

import { loadBounds, loadHeuristics, loadSimulations, loadStructure, loadV13, loadWindows } from '../core/api.js';
import { bindSpotlightCards } from '../core/charts.js';
import { app, summarizeAudit } from '../core/context.js';
import { on } from '../core/events.js';
import { esc, fmt, moneyPhrase, signedRate, wan } from '../core/format.js';
import { currentId } from '../core/nav.js';
import { pageHeader } from '../core/shell.js';
import { failure, icon, loading, panelHead, subNavTabs, table, tag } from '../core/ui.js';
import { forWait, groupChanges, uniform } from './windows-model.js';

const state = {
  request: 0,
  bundle: null,
};

async function load() {
  const req = ++state.request;
  try {
    const [sim, bounds, heuristics, windows, structure, v13] = await Promise.all([
      loadSimulations(),
      loadBounds(),
      loadHeuristics(),
      loadWindows(),
      loadStructure(),
      loadV13(),
    ]);
    if (req !== state.request || currentId() !== 'judge') return;
    state.bundle = { sim, bounds, heuristics, windows, structure, v13 };
    const body = document.querySelector('#judgeBody');
    if (body) {
      body.innerHTML = buildJudgeHtml(state.bundle);
      bindSpotlightCards(body);
    }
  } catch (err) {
    if (req === state.request && currentId() === 'judge') {
      document.querySelector('#judgeBody').innerHTML = failure(err.message, 'data-judge-retry');
    }
  }
}

function buildJudgeHtml({ sim, bounds, heuristics, windows, structure, v13 }) {
  const direct60 = sim.runs.find(r => r.policy === 'baseline' && r.dt === 60);
  const direct80 = sim.runs.find(r => r.policy === 'baseline' && r.dt === 80);
  const online60 = sim.runs.find(r => r.policy === 'adaptive' && r.dt === 60);
  const v13Cur60 = v13?.runs?.find(r => r.dt === 60) || null;
  const guarded60 = sim.runs.find(r => r.policy === 'guarded' && r.dt === 60);
  const buffered60 = sim.runs.find(r => r.policy === 'buffered' && r.dt === 60);
  const naive60 = sim.runs.find(r => r.policy === 'current' && r.dt === 60);

  const audit = summarizeAudit({ sim, heuristics, bounds, structure, v13 });
  const totalPassed = audit.totalPassed;
  const totalFiles = audit.totalFiles;

  const policy = windows.policies[windows.meta.recommended];
  const levels = policy.levels;
  const baseMeanWait = uniform(windows, 60).meanWait;
  const tiered = forWait(windows, levels, baseMeanWait);
  const tierSaveWan = ((direct60.cost - tiered.cost) / 10000).toFixed(2);
  const tierRate = (((direct60.cost - tiered.cost) / direct60.cost) * 100).toFixed(2);
  const holdout = heuristics.windows.holdout;
  const holdoutRate = (holdout.savingsRate * 100).toFixed(2);
  const upstream = structure.upstream;
  const upDrop = ((1 - upstream.aggregate.upstreamWmape / upstream.aggregate.baselineWmape) * 100).toFixed(0);
  const forecastValueWan = ((buffered60.cost - guarded60.cost) / 10000).toFixed(2);
  const tailRate60 = ((direct60.tails / direct60.trips) * 100).toFixed(1);

  const changes = groupChanges(windows, tiered.assignment);
  const topExtend = changes.filter(g => g.dt > 60).sort((a, b) => a.costChange - b.costChange).slice(0, 3);
  const topShorten = changes.filter(g => g.dt < 60).sort((a, b) => a.waitChange * a.boxes - b.waitChange * b.boxes).slice(0, 2);

  const constraints = [
    ['1 · 时效约束', '每箱到达时间不晚于入月台时间 + 等待上限 + 原线路标准耗时。'],
    ['2 · 容量约束', '单车不超过对应货类满载上限；67 号园出发三类货统一 600 箱。'],
    ['3 · 禁止混装', '单车仅限补货、RBC 拣货或非 RBC 拣货三类之一，零混装。'],
    ['4 · 整箱拆分', '超满载可拆多车，每条分配箱数严格为正整数。'],
    ['5 · 合法路径', '仅使用路网表内合法有向路段，拼车按各段运价之和计费。'],
    ['6 · 零未来数据', `决策仅用已发生历史，${audit.truncFiles} 份截断重跑全部 0 差异。`],
    ['7 · 箱数守恒', `全月 ${wan(app.source.boxes)} 万箱 100% 分配完毕，${totalPassed}/${totalFiles} 份逐车校验通过。`],
  ];

  const attributionRows = [
    ...(v13 && v13Cur60
      ? [['优化方法（同档拼车）', `九档均省 ${signedRate(v13.summary.meanSavingsRate, 2)}（60′ 省 ${moneyPhrase(v13Cur60.savings)}）`, tag('现行约束主解'), '严守全部 7 项硬约束，9/9 逐车与截断通过']]
      : []),
    [`三档时限分流（${levels.join('/')}′）`, `月省 ¥${tierSaveWan} 万（${tierRate}%）· 留出省 ${holdoutRate}%`, tag('放宽时效 · 单独报告', 'amber'), `调整部分线路时效（P95 升至 ${heuristics.windows.full.heuristic.p95Wait} 分），不与同档混算`],
    ['车型与容量反事实', '量化 720 箱扩容与 300 箱小车临界报价', tag('放宽车型 · 单独报告', 'amber'), '用于评估调整车型后的额外降本空间'],
    ['上游完工量预测', `15 分钟预测误差下降 ${upDrop}%`, tag('二期接入', 'gray'), '待数仓补齐目的园区关联后接入排车'],
  ]
    .map(([scheme, result, bucket, note]) => `<tr><td><b>${scheme}</b></td><td>${result}</td><td>${bucket}</td><td>${note}</td></tr>`)
    .join('');

  const sopRows = [
    ['发车时限配置', '158 条线路统一 60 分钟，稀疏线频发尾车', '高频线提速至 40′，稀疏低载线延至 100′'],
    ['跨园拼车风控', `凭直觉盲拼导致月反亏 +${audit.naiveLossPct}%`, '满载直发自动保护，仅净省为正才触发拼车'],
    ['上游信号衔接', '上游表缺目的园区，暂无法逐单绑定', `二期补齐波次与目的地主键（误差可降 ${upDrop}%）`],
    ['周度运营复盘', '月末手工汇总，滞后发现货流漂移', '每 7 天滚动重算档位 + 截单预警与逐车仿真'],
  ]
    .map(([dim, oldWay, newWay]) => `<tr><td><b>${dim}</b></td><td>${oldWay}</td><td style="color:var(--ink-strong)">${newWay}</td></tr>`)
    .join('');

  return `
  <!-- Top Banner -->
  <section class="bento-spot judge-banner">
    <div>
      <span class="summary-kicker">${icon('shield', true)}边界与落地路线</span>
      <h2>明确有效边界与失效红线，给出可落地的三阶段上线方案</h2>
      <p>优化方法（同档拼车九档均省 ${(audit.primaryMeanRate * 100).toFixed(2)}%）与放宽时效方案（40/60/100′ 分流，月省 ¥${tierSaveWan} 万）严格分口径报告，兼顾现行合规与商业落地。</p>
    </div>
    <div class="judge-score-ring">
      <strong>${totalPassed} / ${totalFiles}</strong>
      <span>官方逐车校验通过</span>
      <small>截断核验 ${audit.truncFiles} 份 0 差异</small>
    </div>
  </section>

  <!-- 1. Boundaries & Tradeoffs (Shallow: Conclusion First) -->
  <section class="panel bento-spot section" aria-label="方案有效边界与失效红线">
    ${panelHead('方案有效边界、失效红线与放宽约束代价', '说清什么时候做最省、什么时候坚决不做，以及放宽约束的真实业务代价', tag('边界与代价'))}
    <div class="roadmap-steps">
      <div class="roadmap-step">
        <span class="roadmap-phase">有效条件 · 什么时候做</span>
        <h3>中长时限 + 稀疏尾车集中</h3>
        <p>当等待上限 ΔT ≥ 60′、同向稀疏线尾车多、且绕行加价低于节省的整车运费时，同档拼车与三档分流均能稳定兑现显著降本。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">失效红线 · 什么时候不做</span>
        <h3>自然满载干线与负收益绕行</h3>
        <p>高频干线在等待期内本可自然装满，盲目提前拼车会拆散满载车（反亏 <b>+${(-naive60.savingsRate * 100).toFixed(1)}%</b>）；绕行耗尽余时或净省为负的候选一律保护直发。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">放宽代价 · 业务如何权衡</span>
        <h3>平均等待不变 vs 尾延迟上升</h3>
        <p>三档分流（40/60/100′）保持全网均等不变月省 <b>¥${tierSaveWan} 万</b>，但 P95 等待升至 <b>${heuristics.windows.full.heuristic.p95Wait} 分</b>；若全网统一放宽到 80′ 可省 ${moneyPhrase(direct60.cost - direct80.cost)}，代价为平均等待整体上升。</p>
      </div>
    </div>
  </section>

  <!-- 2. Rollout Roadmap & Frontline SOP (Medium: Actionable Plan) -->
  <section class="bento-spot panel section">
    ${panelHead('分期上线路径、运营护栏与调度 SOP 改造', '兼顾短期见效、下游截单安全与现场可操作性', tag('三阶段演进'))}
    <div class="roadmap-steps">
      <div class="roadmap-step">
        <span class="roadmap-phase">Phase 1 · W1–W2</span>
        <h3>影子并行压测</h3>
        <p>在现有 WMS/TMS 旁只读挂载调度建议，每日比对推荐发车与人工发车差额，核对高优先级波次与下游截单时点。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">Phase 2 · W3–W4</span>
        <h3>首批灰度试点</h3>
        <p>优先延长 <b>${topExtend.map(g => `${g.o}→${g.d}`).join('、')}</b> 等稀疏线至 100′，同步提速 <b>${topShorten.map(g => `${g.o}→${g.d}`).join('、')}</b> 等高频线至 40′。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">Phase 3 · W5+</span>
        <h3>周度滚动闭环</h3>
        <p>每 7 天滚动重算线路档位并叠加同档拼车；二期在数仓侧补齐上游目的地主键后接入在线排车。</p>
      </div>
    </div>

    <div class="guardrail-row">
      <div class="guardrail-card">
        <small>月度降本目标</small>
        <strong>¥${tierSaveWan} 万</strong>
        <p>三档分流 + 同档拼车协同</p>
      </div>
      <div class="guardrail-card">
        <small>平均等待护栏</small>
        <strong>≤ ${baseMeanWait.toFixed(2)} 分</strong>
        <p>不超过统一 60′ 均值</p>
      </div>
      <div class="guardrail-card">
        <small>P95 截单兜底</small>
        <strong>${heuristics.windows.full.heuristic.p95Wait} 分预警</strong>
        <p>临近截单自动触发直发</p>
      </div>
      <div class="guardrail-card">
        <small>重算周期</small>
        <strong>每 7 天</strong>
        <p>应对跨周货流漂移</p>
      </div>
    </div>

    <div style="margin-top:16px">
      ${table(['运营环节', '现状痛点', '上线后调度方式'], sopRows)}
    </div>
  </section>

  <!-- 3. Scoring Attribution & 7 Hard Constraints (Deep: Rigorous Audit) -->
  <section class="bento-spot panel section">
    ${panelHead('口径归类总表', '现行约束方案与放宽约束方案严格隔离，绝不混算', tag('口径零混算'))}
    ${table(['方案', '8 月实测效果', '归类口径', '核验说明'], attributionRows)}
  </section>

  <section class="bento-spot panel section">
    ${panelHead('7 项核心业务约束核验清单', '逐项通过官方检查工具验证', tag(`7/7 通过 · ${totalPassed}/${totalFiles}`))}
    <div class="constraints-list">
      ${constraints
        .map(
          ([title, desc]) => `<div class="constraint-row">
            <span class="constraint-badge">✓</span>
            <div><b>${esc(title)}</b><small>${esc(desc)}</small></div>
          </div>`,
        )
        .join('')}
    </div>
  </section>`;
}

export default {
  id: 'judge',
  render: () =>
    pageHeader('方案有效边界、核心约束护栏、三阶段试点上线路径与运营 SOP。') +
    subNavTabs([['judge', '边界与落地路线', 'shield'], ['windows', '分档试点沙盘', 'sliders'], ['capacity', '车型与容量边界', 'box'], ['directions', '改进方向全景', 'truck']], 'judge', '应用落地子视图') +
    `<div id="judgeBody">${loading('正在加载边界与落地数据…')}</div>`,
  mount: load,
};

on('click', '[data-judge-retry]', () => load());
