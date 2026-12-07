// 算法原理 (#algorithm) — Concise visual overview of the online pooling architecture & 6-step walkthrough.
// Zero code-like snippets, zero internal version lineage clutter.

import { loadV13 } from '../core/api.js';
import { bindChartTooltips, bindSpotlightCards } from '../core/charts.js';
import { on } from '../core/events.js';
import { esc, moneyPhrase, signedRate } from '../core/format.js';
import { currentId } from '../core/nav.js';
import { pageHeader } from '../core/shell.js';
import { failure, icon, loading, panelHead, subNavTabs, tag } from '../core/ui.js';

const state = {
  v13: null,
  activeStage: 0,
  simStep: 0,
  simPlaying: false,
  simTimer: 0,
  req: 0,
};

const ARCH_MODULES = [
  {
    num: '01',
    tabLabel: '数据底座',
    short: '双源实时数据与因果隔离',
    layer: '输入层',
    summary: '按「目的园 × 货类」硬隔离月台队列，杜绝跨类混装；单向推进时间指针，任何决策仅读取当前时刻及之前的历史数据。',
    points: [
      '实时接入月台在库明细、上游完工脉冲与路网运价容限',
      '严格固化 67 号园 600 箱容量特例与整箱不可拆约束',
    ],
  },
  {
    num: '02',
    tabLabel: '到货预测',
    short: '短临到货概率预测',
    layer: '感知层',
    summary: '结合本线历史节奏与上游传送带完工脉冲，预测剩余等待时间内的到货分布，而不是单点均值。',
    points: [
      '同时估计期望到货量、波动范围与零到货概率',
      '零外部历史冷启动，随业务流入在线滚动校准',
    ],
  },
  {
    num: '03',
    tabLabel: '物理估值',
    short: '护满载门控与多站候选',
    layer: '运筹层',
    summary: '先识别“可能自然装满”的直发车并自动保护，避免盲目拼车拆散整车；再按时效档位生成合法两站或顺路三站候选。',
    points: [
      '精准估算抵站实装量与扣除绕行后的即时净省',
      '逐箱核验时效截止时间，确保不超时、不超载',
    ],
  },
  {
    num: '04',
    tabLabel: '组合决策',
    short: '长期价值修正与无冲突打包',
    layer: '决策层',
    summary: '综合即时运费节省与后续队列影响给候选打分，再对同一分钟共享站点的候选做全局无冲突最优组合。',
    points: [
      '兼顾当下省费与两小时后的尾车风险，避免顾此失彼',
      '同分钟全局求解无冲突派车组合，优于贪心逐条排序',
    ],
  },
  {
    num: '05',
    tabLabel: '滚动更新',
    short: '零历史在线滚动自进化',
    layer: '闭环层',
    summary: '不依赖任何外部历史数据，按固定周期回看已发生窗口滚动更新预测系数与价值权重，并平滑融合防止策略震荡。',
    points: [
      '所有更新严格限定在当前检查点之前，杜绝未来信息泄露',
      '平滑更新机制保持九档收益稳定，全月分组零负损',
    ],
  },
];

const CORE_PILLARS = [
  {
    num: '01',
    title: '短临概率预测',
    tagText: '看清即将到来的货',
    desc: '融合月台历史与上游完工流，输出到货分布而非单点均值，减少冷启动偏差。',
  },
  {
    num: '02',
    title: '满载直发保护',
    tagText: '避开盲拼 −47.6% 陷阱',
    desc: '自然等待可装满的直发车自动放行不拆散，仅对真正尾车评估顺路拼车。',
  },
  {
    num: '03',
    title: '同分钟全局打包',
    tagText: '消除站点争抢冲突',
    desc: '当多条候选线路共享同一站点时，直接求全局收益最高的无冲突组合。',
  },
  {
    num: '04',
    title: '零历史滚动闭环',
    tagText: '官方校验与截断 0 差异',
    desc: '只用已发生历史在线滚动更新模型，兼顾长期队列影响与严格因果合规。',
  },
];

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

function renderArchBlueprintSvg(activeIdx) {
  const isAct = idx => activeIdx === idx;
  const nodeCls = idx => `algo-node ${isAct(idx) ? 'is-active' : ''}`;
  const strokes = ['var(--cyan)', 'var(--cyan)', 'var(--teal)', 'var(--violet)', 'var(--orange)'];
  const strokeOf = idx => (isAct(idx) ? 'var(--gain)' : strokes[idx] || 'var(--line)');
  const swOf = idx => (isAct(idx) ? 2.4 : 1.4);

  return `<svg class="algo-arch-svg" viewBox="0 0 1120 410" role="group" aria-label="在线拼车求解架构图">
    <defs>
      <marker id="mkFlow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--cyan)"/>
      </marker>
      <marker id="mkLoop" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--orange)"/>
      </marker>
      <marker id="mkGain" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--gain)"/>
      </marker>
    </defs>

    <!-- Tier 1: Data Input -->
    <g class="${nodeCls(0)}" data-algo-stage="0" role="button" tabindex="0" aria-label="01 双源实时数据与因果隔离">
      <rect class="algo-node-bg" x="20" y="16" width="760" height="76" rx="12" fill="var(--surface)" stroke="${strokeOf(0)}" stroke-width="${swOf(0)}"/>
      <text x="40" y="44" font-family="var(--font-serif)" font-size="14.5" font-weight="700" fill="var(--ink-strong)">01 · 双源实时数据与货类硬隔离</text>
      <text x="760" y="44" text-anchor="end" font-size="11.5" font-weight="600" fill="var(--cyan)">19 组「目的园 × 货类」独立队列</text>
      <text x="40" y="72" font-size="11.5" fill="var(--muted)">月台实时到货（4,866 万箱） · 上游完工脉冲 · 158 条路网运价与 67 号园容限</text>
    </g>

    <!-- Causal Boundary -->
    <g>
      <rect x="804" y="16" width="296" height="76" rx="12" fill="var(--surface-soft)" stroke="var(--orange)" stroke-dasharray="5 3"/>
      <text x="952" y="46" text-anchor="middle" font-family="var(--font-serif)" font-size="14" font-weight="700" fill="var(--orange)">单向时间因果防火墙</text>
      <text x="952" y="71" text-anchor="middle" font-size="11.5" fill="var(--muted)">任意时刻仅可见已发生历史 · 零泄露</text>
    </g>

    <line x1="150" y1="92" x2="150" y2="124" stroke="var(--cyan)" stroke-width="1.6" marker-end="url(#mkFlow)"/>
    <line x1="400" y1="92" x2="400" y2="124" stroke="var(--cyan)" stroke-width="1.6" marker-end="url(#mkFlow)"/>
    <line x1="650" y1="92" x2="650" y2="124" stroke="var(--cyan)" stroke-width="1.6" marker-end="url(#mkFlow)"/>

    <!-- Tier 2 Left: 3 Online Stages -->
    <g class="${nodeCls(1)}" data-algo-stage="1" role="button" tabindex="0" aria-label="02 短临到货概率预测">
      <rect class="algo-node-bg" x="20" y="128" width="232" height="156" rx="12" fill="var(--surface)" stroke="${strokeOf(1)}" stroke-width="${swOf(1)}"/>
      <text x="38" y="156" font-size="11" font-weight="700" fill="var(--cyan)">02 · 感知层</text>
      <text x="38" y="182" font-family="var(--font-serif)" font-size="15" font-weight="700" fill="var(--ink-strong)">短临到货预测</text>
      <text x="38" y="210" font-size="11.5" fill="var(--ink)">• 融合历史节奏与上游脉冲</text>
      <text x="38" y="232" font-size="11.5" fill="var(--ink)">• 输出到货期望与波动区间</text>
      <text x="38" y="262" font-size="11" font-weight="600" fill="var(--cyan)">➔ 支撑精准满载判断</text>
    </g>

    <line x1="254" y1="206" x2="280" y2="206" stroke="var(--cyan)" stroke-width="1.8" marker-end="url(#mkFlow)"/>

    <g class="${nodeCls(2)}" data-algo-stage="2" role="button" tabindex="0" aria-label="03 物理估值与多站候选">
      <rect class="algo-node-bg" x="284" y="128" width="232" height="156" rx="12" fill="var(--surface)" stroke="${strokeOf(2)}" stroke-width="${swOf(2)}"/>
      <text x="302" y="156" font-size="11" font-weight="700" fill="var(--teal)">03 · 运筹层</text>
      <text x="302" y="182" font-family="var(--font-serif)" font-size="15" font-weight="700" fill="var(--ink-strong)">物理估值与门控</text>
      <text x="302" y="210" font-size="11.5" fill="var(--ink)">• 保护自然满载直发车</text>
      <text x="302" y="232" font-size="11.5" fill="var(--ink)">• 生成合法两站 / 多站候选</text>
      <text x="302" y="262" font-size="11" font-weight="600" fill="var(--teal)">➔ 剔除亏损盲拼方案</text>
    </g>

    <line x1="518" y1="206" x2="544" y2="206" stroke="var(--cyan)" stroke-width="1.8" marker-end="url(#mkFlow)"/>

    <g class="${nodeCls(3)}" data-algo-stage="3" role="button" tabindex="0" aria-label="04 长期价值修正与无冲突打包">
      <rect class="algo-node-bg" x="548" y="128" width="232" height="156" rx="12" fill="var(--surface)" stroke="${strokeOf(3)}" stroke-width="${swOf(3)}"/>
      <text x="566" y="156" font-size="11" font-weight="700" fill="var(--violet)">04 · 决策层</text>
      <text x="566" y="182" font-family="var(--font-serif)" font-size="15" font-weight="700" fill="var(--ink-strong)">价值修正与打包</text>
      <text x="566" y="210" font-size="11.5" fill="var(--ink)">• 修正跨小时队列连锁影响</text>
      <text x="566" y="232" font-size="11.5" fill="var(--ink)">• 同分钟全局无冲突组合</text>
      <text x="566" y="262" font-size="11" font-weight="600" fill="var(--violet)">➔ 输出最优派车指令</text>
    </g>

    <!-- Tier 2 Right: Rolling Self-Evolution -->
    <g class="${nodeCls(4)}" data-algo-stage="4" role="button" tabindex="0" aria-label="05 零历史在线滚动更新">
      <rect class="algo-node-bg" x="804" y="128" width="296" height="156" rx="12" fill="var(--surface)" stroke="${strokeOf(4)}" stroke-width="${swOf(4)}"/>
      <text x="822" y="156" font-size="11" font-weight="700" fill="var(--orange)">05 · 闭环层</text>
      <text x="822" y="182" font-family="var(--font-serif)" font-size="15" font-weight="700" fill="var(--ink-strong)">在线滚动自学习</text>
      <text x="822" y="210" font-size="11.5" fill="var(--ink)">• 零外部历史，定期回看已发生流</text>
      <text x="822" y="232" font-size="11.5" fill="var(--ink)">• 平滑融合更新，防止策略震荡</text>
      <text x="822" y="262" font-size="11" font-weight="600" fill="var(--orange)">⬅ 周期回传校准参数与权重</text>
    </g>

    <!-- Feedback Line -->
    <path d="M 804 308 H 146 Q 136 308 136 298 V 288" fill="none" stroke="var(--orange)" stroke-width="1.5" stroke-dasharray="5 3" marker-end="url(#mkLoop)"/>
    <line x1="664" y1="308" x2="664" y2="288" stroke="var(--orange)" stroke-width="1.5" stroke-dasharray="5 3" marker-end="url(#mkLoop)"/>

    <!-- Tier 3: Execution Bar -->
    <line x1="664" y1="284" x2="664" y2="334" stroke="var(--gain)" stroke-width="1.8" marker-end="url(#mkGain)"/>
    <rect x="20" y="338" width="1080" height="56" rx="12" fill="var(--surface-soft)" stroke="var(--gain)" stroke-opacity="0.45"/>
    <text x="42" y="371" font-size="12.5" font-weight="700" fill="var(--gain)">执行交付闭环</text>
    <text x="168" y="371" font-size="12" fill="var(--ink)">① 扣减起点库存 → ② 写入在途容量锁 → ③ 抵站动态实装 → ④ 官方逐车校验 9/9 通过 · 截断 0 差异</text>
  </svg>`;
}

function renderStageInspector(idx) {
  const s = ARCH_MODULES[idx] || ARCH_MODULES[0];
  return `<div class="algo-stage-inspector">
    <div class="algo-insp-head">
      <h3>${s.num} · ${esc(s.short)}</h3>
      <span class="tag">${esc(s.layer)}</span>
    </div>
    <p style="font-size:13.5px;color:var(--ink);line-height:1.65;margin-bottom:10px">${esc(s.summary)}</p>
    <ul style="margin:0;padding-left:18px;font-size:12.5px;color:var(--muted);line-height:1.65">
      ${s.points.map(x => `<li>${esc(x)}</li>`).join('')}
    </ul>
  </div>`;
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
      <span class="algo-kicker">${icon('cpu', true)}在线智能拼车求解引擎</span>
      <span class="tag">严格零历史 · 9/9 官方校验通过</span>
    </div>
    <h2 class="algo-hero-title">短临预测、满载保护与全局组合协同的跨园拼车框架</h2>
    <p class="algo-hero-sub">在严格遵守全部现行业务约束、不使用外部历史的条件下，全月九档平均降本 <b>${signedRate(s.meanSavingsRate, 2)}</b>（累计净省 <b>${moneyPhrase(s.totalSavings)}</b>）。</p>
    <div class="algo-hero-metrics">
      <div class="algo-metric is-champ">
        <small>全月九档平均节约率</small>
        <strong>${signedRate(s.meanSavingsRate, 2)}</strong>
        <span>累计净省 ${moneyPhrase(s.totalSavings)}</span>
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

  <section class="panel bento-spot section" aria-label="痛点与三支柱映射结论">
    ${panelHead('由浅入深看方案：核心痛点 → 三支柱优化机制 → 禁止红线', '先明确“解决什么问题、什么情况坚决不拼”，再下钻系统架构与单分钟执行', tag('方法总纲'))}
    <div class="roadmap-steps">
      <div class="roadmap-step">
        <span class="roadmap-phase">支柱 1 · 因果短临预测</span>
        <h3>破解“未来货量看不见”</h3>
        <p>融合本线历史到达节奏与上游完工脉冲，输出剩余等待时间内的到货概率分布（仅使用当前时刻及之前数据，零未来泄露）。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">支柱 2 · Learning 价值评估</span>
        <h3>破解“短视拼车害后续发尾车”</h3>
        <p>在物理即时净省之上叠加多模型集成的长期队列价值修正，评估抽走途经园库存对未来数小时车次的连锁影响。</p>
      </div>
      <div class="roadmap-step">
        <span class="roadmap-phase">支柱 3 · 启发式决策与红线</span>
        <h3>破解“盲拼反亏与站点冲突”</h3>
        <p>自然等待可装满的直发车、绕行超时或净省为负的候选<b>一律直发不拼</b>；同分钟多候选共享站点时，求解全局无冲突最优打包。</p>
      </div>
    </div>
  </section>

  <!-- 1. Interactive 4-Layer Architecture -->
  <section class="panel bento-spot section" id="algoArchSec">
    ${panelHead(
      '一、整体求解架构（点击模块查看说明）',
      '从双源实时数据接入、短临概率预测、满载门控估值到同分钟无冲突组合的完整闭环',
      tag(`模块 ${ARCH_MODULES[state.activeStage].num}`),
    )}
    <div class="algo-arch-tabs" id="algoArchTabs" role="tablist" aria-label="架构模块">
      ${ARCH_MODULES.map(
        (m, i) => `<button type="button" class="algo-arch-tab ${i === state.activeStage ? 'on' : ''}" data-algo-stage="${i}"><b>${m.num}</b>${esc(m.tabLabel)}</button>`,
      ).join('')}
    </div>
    <div id="algoArchSvgHost">${renderArchBlueprintSvg(state.activeStage)}</div>
    <div id="algoStageInspHost">${renderStageInspector(state.activeStage)}</div>
  </section>

  <!-- 2. 4 Concise Core Pillars -->
  <section class="panel bento-spot section" id="algoInnoSec">
    ${panelHead('二、四项核心设计机制', '聚焦业务痛点与合规边界的关键求解思路')}
    <div class="algo-inno-grid">
      ${CORE_PILLARS.map(
        item => `<article class="algo-inno-card">
          <div class="algo-inno-top">
            <span class="algo-inno-num"><i>${item.num}</i>${esc(item.title)}</span>
            <span class="tag">${esc(item.tagText)}</span>
          </div>
          <p style="margin:4px 0 0;font-size:13px;line-height:1.65;color:var(--muted)">${esc(item.desc)}</p>
        </article>`,
      ).join('')}
    </div>
  </section>

  <!-- 3. Interactive 6-Step Single-Minute Decision Walkthrough -->
  <section class="panel bento-spot section" id="algoMicroSim">
    ${panelHead(
      '三、单分钟决策过程演示',
      '逐步查看一趟合法拼车从触发、预测、估值到发车的完整过程',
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

function updateArchOnly() {
  const svgHost = document.querySelector('#algoArchSvgHost');
  const inspHost = document.querySelector('#algoStageInspHost');
  const tagEl = document.querySelector('#algoArchSec .phead .tag');
  if (svgHost) svgHost.innerHTML = renderArchBlueprintSvg(state.activeStage);
  if (inspHost) inspHost.innerHTML = renderStageInspector(state.activeStage);
  if (tagEl) tagEl.textContent = `模块 ${ARCH_MODULES[state.activeStage].num}`;
  document.querySelectorAll('#algoArchTabs [data-algo-stage]').forEach(btn => {
    btn.classList.toggle('on', Number(btn.dataset.algoStage) === state.activeStage);
  });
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
      meta.innerHTML = `<span>${icon('cpu', true)}在线智能拼车引擎</span><span>${icon('shield', true)}官方逐车 9/9 通过 · 截断核验 0 差异</span>`;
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

on('click', '[data-algo-stage]', el => {
  if (currentId() !== 'algorithm') return;
  state.activeStage = Number(el.dataset.algoStage) || 0;
  updateArchOnly();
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
    return `${pageHeader('核心优化方案：因果短临预测 ＋ Learning 长期价值评估 ＋ 启发式运筹决策。')}${subNavTabs([['algorithm', '预测与决策方案', 'cpu'], ['upstream', '上游先导信号', 'trend']], 'algorithm', '优化方案子视图')}<div id="algoBody">${loading('正在加载优化方案架构…')}</div>`;
  },
  mount() {
    stopSimPlay();
    load();
  },
  unmount() {
    stopSimPlay();
  },
};
