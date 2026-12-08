// 算法原理 (#algorithm) — Concise visual overview of the online pooling architecture & 6-step walkthrough.
// Zero code-like snippets, zero internal version lineage clutter.

import { loadV13 } from '../core/api.js';
import { bindChartTooltips, bindSpotlightCards } from '../core/charts.js';
import { on } from '../core/events.js';
import { esc, moneyPhrase, signedRate } from '../core/format.js';
import { currentId } from '../core/nav.js';
import { pageHeader } from '../core/shell.js';
import { failure, icon, loading, panelHead, tag } from '../core/ui.js';

const state = {
  v13: null,
  simStep: 0,
  simPlaying: false,
  simTimer: 0,
  req: 0,
};

const MICRO_STEPS = [
  {
    step: '01',
    shortTitle: '捕捉临期尾车',
    title: '识别临期发车与上游流入',
    badge: '14:48 · ΔT = 60′',
    desc: '园区 A 积存 260 箱、距截止仅剩 12 分钟；上游显示园区 B 近期刚完工 185 箱正流入月台。',
    kvs: [
      ['园区 A 现状', '260/600 箱 · 剩 12′'],
      ['园区 B 现货 + 在途', '110 + 185 箱'],
      ['分别直发运费', '¥520 + ¥480 = ¥1,000'],
      ['顺路拼车运费', '¥610（绕行 +10′）'],
    ],
  },
  {
    step: '02',
    shortTitle: '预测到货分布',
    title: '评估两园未来到货概率',
    badge: '因果短临预测',
    desc: 'A 园剩余 12 分钟自然装满概率仅 2.1%（必然发尾车）；18 分钟后抵 B 园预计可装 286 箱。',
    kvs: [
      ['A 园满载概率', '2.1%（确认尾车）'],
      ['B 园预期实装', '286 箱（余容 340）'],
      ['合装满载率', '91.0%（546/600 箱）'],
      ['信息边界', '仅用 ≤ 14:48 历史'],
    ],
  },
  {
    step: '03',
    shortTitle: '物理净省初评',
    title: '核算即时经济账与安全缓冲',
    badge: '护满载门控',
    desc: '综合两园直发机会成本，扣除风险缓冲与绕行运费 ¥610，即时初评净省 +¥78。',
    kvs: [
      ['A 园尾车价值', '+¥442'],
      ['B 园清尾估值', '+¥305'],
      ['风险缓冲与车费', '−¥669'],
      ['物理初评净省', '+¥78（通过保护）'],
    ],
  },
  {
    step: '04',
    shortTitle: '长期价值修正',
    title: '评估对后续队列的长期影响',
    badge: '多模型集成评估',
    desc: '多模型一致判断本次顺路可减少 B 园后续尾车，叠加长期正向修正 +¥46，综合得分 +¥124。',
    kvs: [
      ['物理初评', '+¥78'],
      ['长期价值修正', '+¥46'],
      ['分歧波动范围', '±¥4.8（稳健）'],
      ['综合决策分', '+¥124（准入）'],
    ],
  },
  {
    step: '05',
    shortTitle: '消除站点冲突',
    title: '同分钟全局无冲突组合',
    badge: '全局最优打包',
    desc: '三条候选路线存在站点争抢；全局组合避开冲突项，锁定组合 {① + ③}，单分钟净省 +¥216。',
    kvs: [
      ['同分钟候选', '3 条（存在节点冲突）'],
      ['单选次优解', '+¥110'],
      ['无冲突最优解', '{①, ③} 合计 +¥216'],
      ['求解速度', '< 0.05 毫秒'],
    ],
  },
  {
    step: '06',
    shortTitle: '合法发车锁容',
    title: '准点发车、写入容量锁与核验',
    badge: '执行闭环',
    desc: '14:48 发车并锁定 B 园在途容量防止重复派车；15:06 抵 B 园实装 292 箱，总装载率升至 92%。',
    kvs: [
      ['满载率提升', '43.3% → 92.0%'],
      ['单趟净省', '¥1,000 → ¥610'],
      ['时效余量', '全部早于截止 ≥ 2′'],
      ['校验结果', '官方逐车检查 0 错'],
    ],
  },
];

function stopSimPlay() {
  state.simPlaying = false;
  if (state.simTimer) {
    clearInterval(state.simTimer);
    state.simTimer = 0;
  }
}

function renderMicroSimSvg(stepIdx) {
  if (stepIdx === 0) {
    return `<svg class="algo-sim-svg" viewBox="0 0 540 245" aria-label="步骤1 月台状态">
      <rect x="20" y="30" width="144" height="148" rx="12" fill="var(--surface)" stroke="var(--orange)" stroke-width="1.8"/>
      <text x="34" y="56" font-size="13" font-weight="700" fill="var(--ink-strong)">出发园 A（临期）</text>
      <text x="34" y="76" font-size="11" fill="var(--orange)" font-weight="600">首箱余时 12 分钟</text>
      <rect x="34" y="92" width="116" height="14" rx="6" fill="var(--line-soft)"/>
      <rect x="34" y="92" width="50" height="14" rx="6" fill="var(--orange)"/>
      <text x="34" y="128" font-family="var(--font-num)" font-size="13" font-weight="700" fill="var(--ink-strong)">260 / 600 箱</text>
      <text x="34" y="148" font-size="11" fill="var(--muted)">直发 D 运费 ¥520</text>

      <rect x="200" y="30" width="164" height="148" rx="12" fill="var(--surface)" stroke="var(--teal)" stroke-width="1.6"/>
      <text x="214" y="56" font-size="13" font-weight="700" fill="var(--ink-strong)">顺路途经园 B</text>
      <text x="214" y="76" font-size="11" fill="var(--muted)">上游新流入 +185 箱</text>
      <rect x="214" y="92" width="136" height="14" rx="6" fill="var(--line-soft)"/>
      <rect x="214" y="92" width="25" height="14" rx="6" fill="var(--teal)"/>
      <rect x="241" y="92" width="42" height="14" rx="4" fill="var(--teal)" fill-opacity="0.28" stroke="var(--teal)" stroke-dasharray="3 2"/>
      <text x="214" y="128" font-family="var(--font-num)" font-size="13" font-weight="700" fill="var(--ink-strong)">在库 110 + 185</text>
      <text x="214" y="148" font-size="11" fill="var(--muted)">直发 D 运费 ¥480</text>

      <rect x="404" y="60" width="116" height="88" rx="12" fill="var(--surface-soft)" stroke="var(--line)" stroke-width="1.6"/>
      <text x="462" y="96" text-anchor="middle" font-size="13" font-weight="700" fill="var(--ink-strong)">目的园 D</text>
      <text x="462" y="120" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--gain)">拼车总价 ¥610</text>

      <line x1="166" y1="104" x2="196" y2="104" stroke="var(--muted)" stroke-width="2"/>
      <line x1="366" y1="104" x2="400" y2="104" stroke="var(--muted)" stroke-width="2"/>
      <text x="20" y="212" font-size="11.5" fill="var(--muted)">两园分别直发需 ¥1,000，A 顺路带 B 仅 ¥610，前提是精准判断不会拆散满载车。</text>
    </svg>`;
  }
  if (stepIdx === 1) {
    return `<svg class="algo-sim-svg" viewBox="0 0 540 245" aria-label="步骤2 到货概率分布">
      <rect x="18" y="24" width="244" height="196" rx="12" fill="var(--surface)" stroke="var(--line)"/>
      <text x="32" y="50" font-size="12.5" font-weight="700" fill="var(--ink-strong)">A 园未来 12 分钟到达分布</text>
      <path d="M 38 158 C 68 158, 84 80, 114 80 C 144 80, 160 158, 198 158" fill="rgba(180,83,9,0.16)" stroke="var(--orange)" stroke-width="2"/>
      <line x1="226" y1="64" x2="226" y2="158" stroke="var(--loss)" stroke-width="1.6" stroke-dasharray="4 3"/>
      <text x="114" y="178" text-anchor="middle" font-size="11" fill="var(--ink-strong)" font-weight="700">期望 35 箱</text>
      <text x="220" y="78" text-anchor="end" font-size="10" fill="var(--loss)">满载需 340</text>
      <text x="32" y="204" font-size="11.5" fill="var(--orange)" font-weight="700">自然装满概率 2.1% → 确认尾车</text>

      <rect x="278" y="24" width="244" height="196" rx="12" fill="var(--surface)" stroke="var(--line)"/>
      <text x="292" y="50" font-size="12.5" font-weight="700" fill="var(--ink-strong)">抵 B 园时可用库存分布</text>
      <path d="M 298 158 C 330 158, 360 76, 404 76 C 448 76, 468 158, 502 158" fill="rgba(21,128,61,0.15)" stroke="var(--gain)" stroke-width="2"/>
      <line x1="454" y1="64" x2="454" y2="158" stroke="var(--teal)" stroke-width="1.6" stroke-dasharray="4 3"/>
      <text x="404" y="178" text-anchor="middle" font-size="11" fill="var(--ink-strong)" font-weight="700">期望 295 箱</text>
      <text x="448" y="78" text-anchor="end" font-size="10" fill="var(--muted)">余容 340</text>
      <text x="292" y="204" font-size="11.5" fill="var(--gain)" font-weight="700">预期实装 286 箱</text>
    </svg>`;
  }
  if (stepIdx === 2) {
    return `<svg class="algo-sim-svg" viewBox="0 0 540 245" aria-label="步骤3 物理净省拆解">
      <line x1="36" y1="196" x2="516" y2="196" stroke="var(--line)" stroke-width="1.4"/>
      <rect x="52" y="86" width="76" height="110" rx="8" fill="var(--teal)" fill-opacity="0.82"/>
      <text x="90" y="78" text-anchor="middle" font-family="var(--font-num)" font-size="12.5" font-weight="700" fill="var(--ink-strong)">+¥442</text>
      <text x="90" y="216" text-anchor="middle" font-size="11" fill="var(--muted)">A 尾车估值</text>
      <rect x="156" y="120" width="76" height="76" rx="8" fill="var(--gain)" fill-opacity="0.82"/>
      <text x="194" y="112" text-anchor="middle" font-family="var(--font-num)" font-size="12.5" font-weight="700" fill="var(--gain)">+¥305</text>
      <text x="194" y="216" text-anchor="middle" font-size="11" fill="var(--muted)">B 清尾估值</text>
      <rect x="260" y="160" width="76" height="36" rx="8" fill="var(--orange)" fill-opacity="0.78"/>
      <text x="298" y="152" text-anchor="middle" font-family="var(--font-num)" font-size="12.5" font-weight="700" fill="var(--orange)">−¥59</text>
      <text x="298" y="216" text-anchor="middle" font-size="11" fill="var(--muted)">安全缓冲</text>
      <rect x="364" y="48" width="60" height="148" rx="8" fill="var(--loss)" fill-opacity="0.7"/>
      <text x="394" y="40" text-anchor="middle" font-family="var(--font-num)" font-size="12" font-weight="700" fill="var(--loss)">−¥610</text>
      <text x="394" y="216" text-anchor="middle" font-size="11" fill="var(--muted)">拼车运价</text>
      <rect x="448" y="140" width="60" height="56" rx="8" fill="var(--gain)"/>
      <text x="478" y="132" text-anchor="middle" font-family="var(--font-num)" font-size="13.5" font-weight="800" fill="var(--gain)">+¥78</text>
      <text x="478" y="216" text-anchor="middle" font-size="11" font-weight="700" fill="var(--gain)">物理初评</text>
    </svg>`;
  }
  if (stepIdx === 3) {
    return `<svg class="algo-sim-svg" viewBox="0 0 540 245" aria-label="步骤4 长期价值修正">
      <rect x="34" y="46" width="136" height="142" rx="12" fill="var(--surface)" stroke="var(--line)"/>
      <text x="102" y="92" text-anchor="middle" font-size="12" fill="var(--muted)">即时物理初评</text>
      <text x="102" y="132" text-anchor="middle" font-family="var(--font-num)" font-size="26" font-weight="700" fill="var(--ink-strong)">+¥78</text>

      <text x="196" y="124" text-anchor="middle" font-size="22" font-weight="700" fill="var(--muted)">+</text>

      <rect x="222" y="46" width="136" height="142" rx="12" fill="var(--surface)" stroke="var(--line)"/>
      <text x="290" y="92" text-anchor="middle" font-size="12" fill="var(--muted)">长期队列修正</text>
      <text x="290" y="132" text-anchor="middle" font-family="var(--font-num)" font-size="26" font-weight="700" fill="var(--ink-strong)">+¥46</text>
      <text x="290" y="160" text-anchor="middle" font-size="10.5" fill="var(--muted)">多模型评估一致</text>

      <text x="384" y="124" text-anchor="middle" font-size="22" font-weight="700" fill="var(--muted)">=</text>

      <rect x="410" y="46" width="106" height="142" rx="12" fill="var(--surface-soft)" stroke="var(--gain)" stroke-width="1.8"/>
      <text x="463" y="92" text-anchor="middle" font-size="12" font-weight="700" fill="var(--gain)">综合得分</text>
      <text x="463" y="132" text-anchor="middle" font-family="var(--font-num)" font-size="26" font-weight="800" fill="var(--gain)">+¥124</text>
      <text x="463" y="160" text-anchor="middle" font-size="11" font-weight="600" fill="var(--gain)">通过准入</text>
    </svg>`;
  }
  if (stepIdx === 4) {
    return `<svg class="algo-sim-svg" viewBox="0 0 540 245" aria-label="步骤5 消除站点冲突">
      <rect x="24" y="34" width="150" height="72" rx="12" fill="var(--surface)" stroke="var(--gain)" stroke-width="2"/>
      <text x="38" y="58" font-size="12.5" font-weight="700" fill="var(--gain)">✓ 候选 ① A→B→D</text>
      <text x="38" y="80" font-family="var(--font-num)" font-size="15" font-weight="800" fill="var(--gain)">+¥124</text>
      <text x="38" y="96" font-size="10.5" fill="var(--muted)">站点：{A, B}</text>

      <rect x="196" y="120" width="150" height="72" rx="12" fill="var(--surface)" stroke="var(--loss)" stroke-width="1.5" stroke-dasharray="5 3"/>
      <text x="210" y="144" font-size="12.5" font-weight="700" fill="var(--loss)">✕ 候选 ② C→B→D</text>
      <text x="210" y="166" font-family="var(--font-num)" font-size="15" font-weight="700" fill="var(--loss)">+¥110</text>
      <text x="210" y="182" font-size="10.5" fill="var(--muted)">与①冲突 B · 与③冲突 C</text>

      <rect x="366" y="34" width="150" height="72" rx="12" fill="var(--surface)" stroke="var(--gain)" stroke-width="2"/>
      <text x="380" y="58" font-size="12.5" font-weight="700" fill="var(--gain)">✓ 候选 ③ C→E→D</text>
      <text x="380" y="80" font-family="var(--font-num)" font-size="15" font-weight="800" fill="var(--gain)">+¥92</text>
      <text x="380" y="96" font-size="10.5" fill="var(--muted)">站点：{C, E}</text>

      <line x1="145" y1="106" x2="215" y2="124" stroke="var(--loss)" stroke-width="1.5" stroke-dasharray="4 3"/>
      <line x1="395" y1="106" x2="328" y2="124" stroke="var(--loss)" stroke-width="1.5" stroke-dasharray="4 3"/>
      <text x="270" y="224" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--ink-strong)">全局无冲突组合 {① + ③} = +¥216，高于冲突单选 {②} (+¥110)</text>
    </svg>`;
  }
  return `<svg class="algo-sim-svg" viewBox="0 0 540 245" aria-label="步骤6 合法发车">
    <line x1="68" y1="100" x2="472" y2="100" stroke="var(--teal)" stroke-width="3"/>
    <circle cx="68" cy="100" r="22" fill="var(--teal)"/>
    <text x="68" y="105" text-anchor="middle" font-size="13" font-weight="800" fill="var(--accent-contrast)">A</text>
    <text x="68" y="64" text-anchor="middle" font-family="var(--font-num)" font-size="11.5" font-weight="700" fill="var(--ink-strong)">14:48 发车</text>
    <text x="68" y="140" text-anchor="middle" font-size="11" fill="var(--muted)">装 260 箱</text>

    <circle cx="270" cy="100" r="22" fill="var(--teal)"/>
    <text x="270" y="105" text-anchor="middle" font-size="13" font-weight="800" fill="var(--accent-contrast)">B</text>
    <text x="270" y="64" text-anchor="middle" font-family="var(--font-num)" font-size="11.5" font-weight="700" fill="var(--ink-strong)">15:06 抵站</text>
    <text x="270" y="140" text-anchor="middle" font-size="11" fill="var(--muted)">动态装 +292 箱</text>

    <circle cx="472" cy="100" r="22" fill="var(--gain)"/>
    <text x="472" y="105" text-anchor="middle" font-size="13" font-weight="800" fill="#ffffff">D</text>
    <text x="472" y="64" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--gain)">准时到达 ✓</text>
    <text x="472" y="140" text-anchor="middle" font-size="11" font-weight="700" fill="var(--gain)">552/600 (92%)</text>

    <rect x="20" y="174" width="500" height="50" rx="10" fill="var(--surface)" stroke="var(--line)"/>
    <text x="270" y="196" text-anchor="middle" font-size="12" font-weight="700" fill="var(--gain)">✓ 通过官方逐车硬约束核验，无超时、无混装、无超载</text>
    <text x="270" y="214" text-anchor="middle" font-size="11" fill="var(--muted)">路线 A→B→D · 装载 552/600 箱 · 运费 ¥610（较直发净省 ¥390）</text>
  </svg>`;
}

function buildHtml(v13) {
  const s = v13.summary;
  const curStep = MICRO_STEPS[state.simStep] || MICRO_STEPS[0];

  return `
  <section class="algo-hero">
    <div class="algo-hero-top">
      <span class="algo-kicker">${icon('cpu', true)}核心优化算法</span>
      <span class="tag">严格零历史 · 9/9 官方校验通过</span>
    </div>
    <h2 class="algo-hero-title">短临预测与反事实价值协同驱动的在线智能优化算法</h2>
    <p class="algo-hero-sub">不改变现行时限和车型约束、不使用外部历史，8 月九档平均降本 <b>${signedRate(s.meanSavingsRate, 2)}</b>（平均月省 <b>${moneyPhrase(s.totalSavings / (v13.runs?.length || 9))}</b>）。</p>
    <div class="algo-hero-metrics">
      <div class="algo-metric is-champ">
        <small>全月九档平均节约率</small>
        <strong>${signedRate(s.meanSavingsRate, 2)}</strong>
        <span>平均月省 ${moneyPhrase(s.totalSavings / (v13.runs?.length || 9))}</span>
      </div>
      <div class="algo-metric">
        <small>分组收益稳定性</small>
        <strong>${s.groupPositivity.positive} / ${s.groupPositivity.total}</strong>
        <span>全部分组档位非负</span>
      </div>
      <div class="algo-metric">
        <small>后 10 天留出验证</small>
        <strong>${signedRate(v13.holdoutOffline?.holdoutMeanRate, 2)}</strong>
        <span>冻结参数样本外实测</span>
      </div>
      <div class="algo-metric">
        <small>官方校验与截断审计</small>
        <strong>9 / 9</strong>
        <span>逐车 0 错 · 截断 0 差异</span>
      </div>
    </div>
  </section>

  <section class="panel bento-spot section" aria-label="算法拆解">
    ${panelHead('算法拆解：短临预测、反事实价值评估与在线决策', '先看清楚三个环节分别解决什么问题，再看求解流程与单分钟示例', tag('算法概览'))}
    <div class="roadmap-steps">
      <div class="roadmap-step">
        <span class="roadmap-phase">01 · 到货预测</span>
        <h3>预测剩余时间来多少货</h3>
        <p>结合历史到达规律与上游完工量，估计剩余等待时间内的到货分布，决策时只使用当前及之前的数据。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">02 · 价值评估</span>
        <h3>兼顾后续几小时的车次</h3>
        <p>不只看眼下这一趟省多少钱，同时评估带走途经园区库存后对后续队列的影响，避免眼下省小钱、后面多发尾车。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">03 · 拼车决策与红线</span>
        <h3>保护满载车，消除冲突</h3>
        <p>预计能自然装满的直发车、绕行超时或算下来不省钱的组合<b>一律直发不拼</b>；同一分钟多条路线争抢同一站点时，直接求全局最省的无冲突组合。</p>
      </div>
    </div>
  </section>

  <section class="panel bento-spot section" id="algoArchSec">
    ${panelHead('求解流程：三模块协同', '以当前可见信息为边界，预测未来到货、学习动作价值，并生成可执行派车方案', tag('在线滚动优化'))}
    <div class="framework-input"><b>实时状态与已发生数据</b><span>月台库存 · 上游完工 · 在途车辆 · 路网与约束</span></div>
    <div class="framework-connector" aria-hidden="true">↓</div>
    <div class="framework-grid">
      <a class="framework-node" href="#algorithm-forecast"><span class="framework-num">01 / 预测</span><h3>短临到货预测</h3><p>估计等待与抵站时段的货量及不确定性。</p><ul><li>近期到货节奏与上游信息</li><li>多时长预测与在线校准</li></ul><strong>查看预测流程 →</strong></a>
      <a class="framework-node" href="#algorithm-value"><span class="framework-num">02 / 学习</span><h3>反事实价值学习</h3><p>比较候选动作的后续影响，学习价值修正。</p><ul><li>决策状态与反事实回放</li><li>集成学习与策略迭代</li></ul><strong>查看学习流程 →</strong></a>
      <a class="framework-node" href="#algorithm-decision"><span class="framework-num">03 / 决策</span><h3>在线拼车决策</h3><p>综合预测和价值评估，选择可执行方案。</p><ul><li>约束筛选与候选评分</li><li>无冲突组合与发车执行</li></ul><strong>查看决策流程 →</strong></a>
    </div>
    <div class="framework-output"><b>滚动执行与反馈</b><span>发车、更新库存与在途状态；预测及价值模型按检查点利用已发生数据更新</span></div>
  </section>

  <section class="panel bento-spot section method-process">
    ${panelHead('在线更新与时间边界', '模型随已发生的数据逐步更新，每次决策只使用当时可获得的信息', tag('时间顺序'))}
    <div class="method-timeline"><div><span>01</span><b>业务开始</b><p>从当前可用数据出发，冷启动运行。</p></div><div><span>02</span><b>检查点更新</b><p>利用此前已发生的历史窗口更新预测与价值模型。</p></div><div><span>03</span><b>持续决策</b><p>结合当前库存、到货预测和在途状态滚动派车。</p></div><div><span>04</span><b>截断对照</b><p>在指定截点截取数据，检查共同前缀的车次是否一致。</p></div></div>
  </section>

  <!-- 2. Interactive 6-Step Single-Minute Decision Walkthrough -->
  <section class="panel bento-spot section" id="algoMicroSim">
    ${panelHead(
      '单分钟派车过程演示',
      '示意案例：逐步查看一趟拼车从触发、预测、估值到发车的过程，数值仅用于说明',
      `<button type="button" class="btn ${state.simPlaying ? 'primary' : ''}" data-algo-play>${state.simPlaying ? '⏸ 暂停' : '▶ 自动演示'}</button>`,
    )}
    <div class="algo-step-bar" id="algoStepBar">
      ${MICRO_STEPS.map(
        (m, i) => `<button type="button" class="algo-step-pill ${i === state.simStep ? 'on' : ''}" data-algo-step="${i}">
          <small>STEP ${m.step}</small>
          <b>${esc(m.shortTitle)}</b>
        </button>`,
      ).join('')}
    </div>
    <div class="algo-sim-grid" id="algoSimGrid">
      <div class="algo-sim-stage">${renderMicroSimSvg(state.simStep)}</div>
      <div class="algo-sim-explain">
        <div>
          <span class="tag" style="margin-bottom:8px">${esc(curStep.badge)}</span>
          <h3>步骤 ${curStep.step} · ${esc(curStep.title)}</h3>
          <p>${esc(curStep.desc)}</p>
          <div class="algo-sim-kv">
            ${curStep.kvs.map(([k, v]) => `<div><small>${esc(k)}</small><strong>${esc(v)}</strong></div>`).join('')}
          </div>
        </div>
        <div class="algo-sim-controls">
          <button type="button" class="btn" data-algo-prev ${state.simStep === 0 ? 'disabled' : ''}>← 上一步</button>
          <span style="font-size:12px;color:var(--muted);font-family:var(--font-num)">${state.simStep + 1} / ${MICRO_STEPS.length}</span>
          <button type="button" class="btn primary" data-algo-next>${state.simStep === MICRO_STEPS.length - 1 ? '重头演示 ↺' : '下一步 →'}</button>
        </div>
      </div>
    </div>
  </section>`;
}

function paint() {
  const body = document.querySelector('#algoBody');
  if (!body || !state.v13) return;
  body.innerHTML = buildHtml(state.v13);
  bindChartTooltips(body);
  bindSpotlightCards(body);
}

function updateMicroOnly() {
  const curStep = MICRO_STEPS[state.simStep] || MICRO_STEPS[0];
  document.querySelectorAll('#algoStepBar [data-algo-step]').forEach(btn => {
    btn.classList.toggle('on', Number(btn.dataset.algoStep) === state.simStep);
  });
  const grid = document.querySelector('#algoSimGrid');
  if (grid) {
    grid.innerHTML = `
      <div class="algo-sim-stage">${renderMicroSimSvg(state.simStep)}</div>
      <div class="algo-sim-explain">
        <div>
          <span class="tag" style="margin-bottom:8px">${esc(curStep.badge)}</span>
          <h3>步骤 ${curStep.step} · ${esc(curStep.title)}</h3>
          <p>${esc(curStep.desc)}</p>
          <div class="algo-sim-kv">
            ${curStep.kvs.map(([k, v]) => `<div><small>${esc(k)}</small><strong>${esc(v)}</strong></div>`).join('')}
          </div>
        </div>
        <div class="algo-sim-controls">
          <button type="button" class="btn" data-algo-prev ${state.simStep === 0 ? 'disabled' : ''}>← 上一步</button>
          <span style="font-size:12px;color:var(--muted);font-family:var(--font-num)">${state.simStep + 1} / ${MICRO_STEPS.length}</span>
          <button type="button" class="btn primary" data-algo-next>${state.simStep === MICRO_STEPS.length - 1 ? '重头演示 ↺' : '下一步 →'}</button>
        </div>
      </div>`;
  }
  const playBtn = document.querySelector('[data-algo-play]');
  if (playBtn) {
    playBtn.classList.toggle('primary', state.simPlaying);
    playBtn.textContent = state.simPlaying ? '⏸ 暂停' : '▶ 自动演示';
  }
}

async function load() {
  const req = ++state.req;
  try {
    state.v13 = await loadV13();
    if (req !== state.req || currentId() !== 'algorithm') return;
    if (!state.v13) throw new Error('算法核验快照尚未生成');
    paint();
    const meta = document.querySelector('#pageMeta');
    if (meta) {
      meta.innerHTML = `<span>${icon('cpu', true)}短临预测与反事实价值协同驱动的在线智能优化算法</span><span>${icon('shield', true)}官方逐车 9/9 通过 · 截断核验 0 差异</span>`;
    }
  } catch (err) {
    if (req === state.req && currentId() === 'algorithm') {
      const body = document.querySelector('#algoBody');
      if (body) body.innerHTML = failure(err.message, 'data-algo-retry');
    }
  }
}

on('click', '[data-algo-retry]', () => {
  if (currentId() !== 'algorithm') return;
  load();
});

on('click', '[data-algo-step]', el => {
  if (currentId() !== 'algorithm') return;
  stopSimPlay();
  state.simStep = Number(el.dataset.algoStep) || 0;
  updateMicroOnly();
});

on('click', '[data-algo-prev]', () => {
  if (currentId() !== 'algorithm') return;
  stopSimPlay();
  if (state.simStep > 0) {
    state.simStep--;
    updateMicroOnly();
  }
});

on('click', '[data-algo-next]', () => {
  if (currentId() !== 'algorithm') return;
  stopSimPlay();
  state.simStep = (state.simStep + 1) % MICRO_STEPS.length;
  updateMicroOnly();
});

on('click', '[data-algo-play]', () => {
  if (currentId() !== 'algorithm') return;
  if (state.simPlaying) {
    stopSimPlay();
    updateMicroOnly();
  } else {
    state.simPlaying = true;
    updateMicroOnly();
    state.simTimer = setInterval(() => {
      if (currentId() !== 'algorithm') {
        stopSimPlay();
        return;
      }
      state.simStep = (state.simStep + 1) % MICRO_STEPS.length;
      updateMicroOnly();
    }, 3000);
  }
});

export default {
  id: 'algorithm',
  render() {
    return `${pageHeader('短临预测与反事实价值协同驱动的在线智能优化算法：整体框架与三模块协同。')}<div id="algoBody">${loading('正在加载算法架构…')}</div>`;
  },
  mount() {
    stopSimPlay();
    load();
  },
  unmount() {
    stopSimPlay();
  },
};
