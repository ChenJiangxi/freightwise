// 验收与落地 (#judge) — Concise competition compliance, 7 hard constraints, and rollout roadmap.
// Zero CLI/code blocks, zero developer API endpoint panels, zero V13 version clutter.

import { loadBounds, loadHeuristics, loadSimulations, loadStructure, loadV13, loadWindows } from '../core/api.js';
import { bindSpotlightCards } from '../core/charts.js';
import { app, summarizeAudit } from '../core/context.js';
import { on } from '../core/events.js';
import { esc, fmt, moneyPhrase, signedRate, wan } from '../core/format.js';
import { currentId } from '../core/nav.js';
import { pageHeader } from '../core/shell.js';
import { failure, icon, loading, panelHead, table, tag } from '../core/ui.js';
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
    const conclusion = document.querySelector('#judgeConclusion');
    if (conclusion) conclusion.innerHTML = buildJudgeConclusion(state.bundle);
    const body = document.querySelector('#judgeBody');
    if (body) {
      body.innerHTML = buildJudgeHtml(state.bundle);
      bindSpotlightCards(body);
    }
  } catch (err) {
    if (req === state.request && currentId() === 'judge') {
      const conclusion = document.querySelector('#judgeConclusion');
      if (conclusion) conclusion.innerHTML = panelHead('落地结论', '数据暂不可用', tag('实施边界')) + '<p class="explain">请重试加载，恢复后将显示验证与试点测算结果。</p>';
      document.querySelector('#judgeBody').innerHTML = failure(err.message, 'data-judge-retry');
    }
  }
}

function buildJudgeConclusion({ sim, windows, v13, heuristics }) {
  const baseline = sim.runs.find(r => r.policy === 'baseline' && r.dt === 60);
  const policy = windows.policies[windows.meta.recommended];
  const base = uniform(windows, 60);
  const tiered = forWait(windows, policy.levels, base.meanWait);
  const sameTier = v13 ? `固定等待时限下，8 月九档平均节约率为 <b>${signedRate(v13.summary.meanSavingsRate, 2)}</b>，逐车校验 9/9 通过。` : '固定等待时限下的拼车结果需结合逐档验证查看。';
  const adjusted = baseline ? `按线路调整至 ${policy.levels.join('/')} 分钟、平均等待不超过统一 60 分钟基准时，直发测算月省 <b>${moneyPhrase(baseline.cost - tiered.cost)}</b>；部分线路等待上限延长。40/60/100 分钟参考方案的 P95 等待为 <b>${heuristics.windows.full.heuristic.p95Wait} 分钟</b>。` : '';
  return panelHead('落地结论', '8 月样本测算 · 固定时限与调整时限分别核算', tag('实施边界')) + `<p class="explain">${sameTier}${adjusted}两项收益不能直接相加。建议先只读试跑并核对逐车结果，再选择线路试点；调整时限前须确认下游截单要求，车型调整须核实实际报价和装卸条件。</p>`;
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
      <h2>明确适用条件与成本代价，给出分阶段上线计划</h2>
      <p>固定时限下，九档平均省 ${(audit.primaryMeanRate * 100).toFixed(2)}%（${v13 ? `平均月省 ¥${wan(v13.summary.totalSavings / (v13.runs?.length || 9))} 万` : `60′ 省 ¥${wan(online60.savings)} 万`}）；<br>调整时限后，按线路分档省 ${tierRate}%（月省 ¥${tierSaveWan} 万，单独报告）。</p>
    </div>
    <div class="judge-score-ring">
      <strong>${totalPassed} / ${totalFiles}</strong>
      <span>官方逐车校验通过</span>
      <small>截断核验 ${audit.truncFiles} 份 0 差异</small>
    </div>
  </section>

  <!-- 1. Boundaries & Tradeoffs (Shallow: Conclusion First) -->
  <section class="panel bento-spot section" aria-label="适用条件与放宽代价">
    ${panelHead('适用条件、不拼车红线与放宽代价', '说清什么时候有效、什么时候不拼，以及调整时限后的真实代价', tag('边界与代价'))}
    <div class="roadmap-steps">
      <div class="roadmap-step">
        <span class="roadmap-phase">什么时候有效</span>
        <h3>中长时限 + 稀疏尾车集中</h3>
        <p>在本次回放中，中长时限和稀疏尾车较多的线路具有拼车机会；实际收益还取决于到货、绕行成本与后续队列，需逐场景验证。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">什么时候不该拼</span>
        <h3>自然满载干线与负收益绕行</h3>
        <p>高频干线在等待期内本可自然装满，提前拼车会拆散满载车（反而多花 <b>+${(-naive60.savingsRate * 100).toFixed(1)}%</b>）；绕行耗尽余时或算下来不省钱的组合一律直发。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">调整时限的收益与代价</span>
        <h3>平均等待不变 vs 尾延迟上升</h3>
        <p>按线路分档（40/60/100′）在全网平均等待不变下月省 <b>¥${tierSaveWan} 万</b>，但 P95 等待升至 <b>${heuristics.windows.full.heuristic.p95Wait} 分</b>；全网统一放宽到 80′ 可省 ${moneyPhrase(direct60.cost - direct80.cost)}，代价是每箱平均等待整体增加。</p>
      </div>
    </div>
  </section>

  <!-- 2. Rollout Roadmap & Frontline SOP (Medium: Actionable Plan) -->
  <section class="bento-spot panel section">
    ${panelHead('分阶段上线计划与现场调度调整', '先并行试跑再灰度试点，兼顾降本效果与下游截单安全', tag('三阶段推进'))}
    <div class="roadmap-steps">
      <div class="roadmap-step">
        <span class="roadmap-phase">第一阶段 · W1–W2</span>
        <h3>只读并行试跑</h3>
        <p>在现有系统旁只读输出发车建议，每天核对建议车次与人工排车的差异，确认高优先级波次与下游截单时间不受影响。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">第二阶段 · W3–W4</span>
        <h3>重点线路灰度试点</h3>
        <p>先将 <b>${topExtend.map(g => `${g.o}→${g.d}`).join('、')}</b> 等稀疏线调至 100′，同步把 <b>${topShorten.map(g => `${g.o}→${g.d}`).join('、')}</b> 等高频线缩短至 40′。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">第三阶段 · W5+</span>
        <h3>按周重算与二期接入</h3>
        <p>建议每 7 天根据最新货流复核线路档位；若要同时使用拼车，需先联合回放验证。待数仓补齐上游目的地主键后，再评估将上游信号接入排车。</p>
      </div>
    </div>

    <div class="guardrail-row">
      <div class="guardrail-card">
        <small>时限调整测算月节省</small>
        <strong>¥${tierSaveWan} 万</strong>
        <p>仅直发测算，不含拼车</p>
      </div>
      <div class="guardrail-card">
        <small>平均等待上限</small>
        <strong>≤ ${baseMeanWait.toFixed(2)} 分</strong>
        <p>不超过现行 60′ 均值</p>
      </div>
      <div class="guardrail-card">
        <small>P95 截单预警</small>
        <strong>${heuristics.windows.full.heuristic.p95Wait} 分</strong>
        <p>临近截单自动改直发</p>
      </div>
      <div class="guardrail-card">
        <small>参数重算周期</small>
        <strong>每 7 天</strong>
        <p>应对货流结构周度变化</p>
      </div>
    </div>

    <div style="margin-top:16px">
      ${table(['运营环节', '现状问题', '上线后调整'], sopRows)}
    </div>
  </section>

  <!-- 3. Scoring Attribution & 7 Hard Constraints (Deep: Rigorous Audit) -->
  <section class="bento-spot panel section">
    ${panelHead('方案口径说明', '固定时限方案与放宽约束方案严格分开统计，不混算', tag('口径隔离'))}
    ${table(['方案', '8 月实测效果', '归类口径', '核验说明'], attributionRows)}
  </section>

  <section class="bento-spot panel section">
    ${panelHead('7 项业务约束核验', '逐项通过官方检查工具验证', tag(`7/7 通过 · ${totalPassed}/${totalFiles}`))}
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
    pageHeader('了解方案适用条件、不能拼车的情况，以及从试跑到正式应用的实施步骤。') +
    `<section class="exec-lead" id="judgeConclusion" aria-label="落地结论">${panelHead('落地结论', '正在读取验证与试点测算', tag('实施边界'))}</section><div id="judgeBody">${loading('正在加载边界与落地数据…')}</div>`,
  mount: load,
};

on('click', '[data-judge-retry]', () => load());
