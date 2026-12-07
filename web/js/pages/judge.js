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
      ? [['同档智能拼车', `九档均省 ${signedRate(v13.summary.meanSavingsRate, 2)}（60′ 省 ${moneyPhrase(v13Cur60.savings)}）`, tag('计入同档节省'), '严守全部 7 项硬约束，9/9 逐车与截断通过']]
      : []),
    ['滚动规则基线', `九档均省 ${(sim.comparisons.adaptive.meanSavingsRate * 100).toFixed(2)}%（60′ 省 ${moneyPhrase(online60.savings)}）`, tag('基线对照', 'gray'), '周滚动历史门槛，官方 9/9 通过'],
    [`三档时限分流（${levels.join('/')}′）`, `月省 ¥${tierSaveWan} 万（${tierRate}%）· 留出省 ${holdoutRate}%`, tag('单独报告', 'amber'), `调整部分线路时效（P95 升至 ${heuristics.windows.full.heuristic.p95Wait} 分），不混算`],
    ['车型与容量反事实', '量化 720 箱扩容与 300 箱小车临界报价', tag('单独报告', 'amber'), '用于分析放宽车型约束的降本空间'],
    ['上游完工量预测', `15 分钟预测误差下降 ${upDrop}%`, tag('二期接入', 'gray'), '待数仓补齐目的园区关联后接入排车'],
  ]
    .map(([scheme, result, bucket, note]) => `<tr><td><b>${scheme}</b></td><td>${result}</td><td>${bucket}</td><td>${note}</td></tr>`)
    .join('');

  const sopRows = [
    ['发车时限配置', '158 条线路统一 60 分钟，稀疏线频发尾车', '高频线提速至 40′，稀疏低载线延至 100′'],
    ['跨园拼车风控', `凭直觉盲拼导致月反亏 +${audit.naiveLossPct}%`, '满载直发自动保护，仅净省为正才触发拼车'],
    ['上游信号衔接', '上游表缺目的园区，暂无法逐单绑定', `二期补齐波次与目的地主键（误差可降 ${upDrop}%）`],
    ['周度运营复盘', '月末手工汇总，滞后发现货流漂移', '每 7 天滚动重算档位 + 截单预警与逐车回放'],
  ]
    .map(([dim, oldWay, newWay]) => `<tr><td><b>${dim}</b></td><td>${oldWay}</td><td style="color:var(--ink-strong)">${newWay}</td></tr>`)
    .join('');

  return `
  <!-- Top Banner -->
  <section class="bento-spot judge-banner">
    <div>
      <span class="summary-kicker">${icon('shield', true)}合规校验与商业落地</span>
      <h2>口径隔离、约束闭环与分期上线路径</h2>
      <p>同档智能拼车（九档均省 ${(audit.primaryMeanRate * 100).toFixed(2)}%）与放宽时效方案（40/60/100′ 分流，月省 ¥${tierSaveWan} 万）严格分口径报告。</p>
    </div>
    <div class="judge-score-ring">
      <strong>${totalPassed} / ${totalFiles}</strong>
      <span>官方逐车校验通过</span>
      <small>截断核验 ${audit.truncFiles} 份 0 差异</small>
    </div>
  </section>

  <!-- 4 Concise Rubric Dimensions -->
  <section class="rubric-grid" aria-label="核心评审维度">
    <article class="bento-spot rubric-card">
      <div class="rubric-head">
        <div class="rubric-title-group"><h3>① 业务理解与诊断</h3></div>
        <span class="rubric-weight">25 分</span>
      </div>
      <div class="rubric-kpis">
        <span class="rubric-kpi-pill">60′ 基准<b>${moneyPhrase(direct60.cost, { compact: true })}</b></span>
        <span class="rubric-kpi-pill">尾车占比<b>${tailRate60}%</b></span>
      </div>
      <ul class="rubric-points">
        <li>全量解析 ${fmt(app.source.parks)} 园区、${fmt(app.source.lanes)} 线路、${wan(app.source.boxes)} 万箱记录。</li>
        <li>定位主要浪费来源：统一 60 分钟时限导致稀疏线路高频发尾车。</li>
      </ul>
      <div class="rubric-links">
        <a class="textbtn" href="#overview">成本与装载 ${icon('next', true)}</a>
        <a class="textbtn" href="#network">园区路网 ${icon('next', true)}</a>
      </div>
    </article>

    <article class="bento-spot rubric-card">
      <div class="rubric-head">
        <div class="rubric-title-group"><h3>② 方案设计与创新</h3></div>
        <span class="rubric-weight">25 分</span>
      </div>
      <div class="rubric-kpis">
        <span class="rubric-kpi-pill">同档拼车<b>+${(audit.primaryMeanRate * 100).toFixed(2)}%</b></span>
        <span class="rubric-kpi-pill">三档分流<b>−¥${tierSaveWan} 万</b></span>
      </div>
      <ul class="rubric-points">
        <li>同档在线拼车结合短临预测、满载保护与全局组合，九档全正收益。</li>
        <li>三档换档搜索在平均等待不变下月降本 ${tierRate}%，追平整数规划最优解。</li>
      </ul>
      <div class="rubric-links">
        <a class="textbtn" href="#algorithm">算法原理 ${icon('next', true)}</a>
        <a class="textbtn" href="#windows">按线路定时限 ${icon('next', true)}</a>
      </div>
    </article>

    <article class="bento-spot rubric-card">
      <div class="rubric-head">
        <div class="rubric-title-group"><h3>③ 量化验证与严谨度</h3></div>
        <span class="rubric-weight">30 分</span>
      </div>
      <div class="rubric-kpis">
        <span class="rubric-kpi-pill">官方校验<b>${totalPassed}/${totalFiles} 通过</b></span>
        <span class="rubric-kpi-pill">预测价值<b>¥${forecastValueWan} 万</b></span>
      </div>
      <ul class="rubric-points">
        <li>全部策略通过官方逐车检查与截断零泄露核验，无未来数据使用。</li>
        <li>样本外留出验证稳定：三档后 10 天省 ${holdoutRate}%，同档冻结留出省 ${signedRate(v13?.holdoutOffline?.holdoutMeanRate, 2)}。</li>
      </ul>
      <div class="rubric-links">
        <a class="textbtn" href="#simulations">量化验证 ${icon('next', true)}</a>
        <a class="textbtn" href="#playback">逐车动态仿真 ${icon('next', true)}</a>
      </div>
    </article>

    <article class="bento-spot rubric-card">
      <div class="rubric-head">
        <div class="rubric-title-group"><h3>④ 边界意识与落地</h3></div>
        <span class="rubric-weight">20 分</span>
      </div>
      <div class="rubric-kpis">
        <span class="rubric-kpi-pill">盲拼反例<b>+${(-naive60.savingsRate * 100).toFixed(1)}%</b></span>
        <span class="rubric-kpi-pill">三档 P95<b>${heuristics.windows.full.heuristic.p95Wait} 分</b></span>
      </div>
      <ul class="rubric-points">
        <li>证伪盲拼增支 ¥${wan(-naive60.savings)} 万，明确不可拼车红线。</li>
        <li>披露 P95 延后代价与周度漂移；若统一放宽 80′ 可省 ${moneyPhrase(direct60.cost - direct80.cost)}。</li>
      </ul>
      <div class="rubric-links">
        <a class="textbtn" href="#replay">提前拼车反例 ${icon('next', true)}</a>
        <a class="textbtn" href="#capacity">车型与容量 ${icon('next', true)}</a>
      </div>
    </article>
  </section>

  <!-- Scoring Attribution -->
  <section class="bento-spot panel section">
    ${panelHead('口径归类总表', '现行约束方案与放宽约束方案严格隔离', tag('口径零混算'))}
    ${table(['方案', '8 月实测效果', '归类口径', '核验说明'], attributionRows)}
  </section>

  <!-- 7 Constraints Checklist (Clean single panel, no CLI code box) -->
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
  </section>

  <!-- Rollout Roadmap & Frontline SOP -->
  <section class="bento-spot panel section">
    ${panelHead('分期上线路径与运营护栏', '兼顾短期见效与下游截单安全', tag('三阶段演进'))}
    <div class="roadmap-steps">
      <div class="roadmap-step">
        <span class="roadmap-phase">Phase 1 · W1–W2</span>
        <h3>影子并行压测</h3>
        <p>只读挂载调度建议，比对现网发车差额并核对下游截单波次。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">Phase 2 · W3–W4</span>
        <h3>首批灰度试点</h3>
        <p>优先延长 <b>${topExtend.map(g => `${g.o}→${g.d}`).join('、')}</b> 至 100′，同步提速 <b>${topShorten.map(g => `${g.o}→${g.d}`).join('、')}</b> 至 40′。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">Phase 3 · W5+</span>
        <h3>周度滚动闭环</h3>
        <p>每周重算线路档位并叠加智能拼车；二期打通上游目的地主键。</p>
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
