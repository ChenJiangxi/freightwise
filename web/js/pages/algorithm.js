// 作品算法深度剖析 (#algorithm)
// Structured judge-facing deep dive:
//   1. Flagship Hero (unified Neural-OR engine positioning + live /api/v13 certified metrics)
//   2. Multi-Layer Interactive Solver Architecture Blueprint (4 tiers + clickable 5-module inspector)
//   3. Five Distilled Core Scientific Innovations (Pain Point vs Breakthrough + Verified Quantitative Proof)
//   4. Multi-Dimensional Visual Analytics (Innovation Waterfall Attribution, EVPI Ceiling Decomposition,
//      Interactive 6-Step Single-Minute Micro-Decision Sandbox, 31-Day Online Evolution & 8-Head Damped Fusion)
//   5. Complete 14-Generation R&D Lineage Provenance Table (V0 → V1–V13 ★ → V14 Audit)

import { loadV13 } from '../core/api.js';
import { bindChartTooltips, bindSpotlightCards } from '../core/charts.js';
import { on } from '../core/events.js';
import { esc, fmt, moneyPhrase } from '../core/format.js';
import { currentId } from '../core/nav.js';
import { pageHeader } from '../core/shell.js';
import { failure, icon, loading, panelHead, table, tag } from '../core/ui.js';

const state = {
  v13: null,
  activeStage: 0, // 0..4 for 5-module solver architecture blueprint
  simStep: 0, // 0..5 for 6-step micro-decision walkthrough
  simPlaying: false,
  simTimer: 0,
  linFilter: 'all', // 'all' | 'certified' | 'physics' | 'neural'
  req: 0,
};

const ARCH_MODULES = [
  {
    id: 'ingest',
    num: '01',
    short: '双源数据接入与物理质量守恒底座',
    tabLabel: '01 数据底座',
    layer: '数据输入层 · 单向因果防火墙',
    tone: '#0284c7',
    contradiction: '传统调度只看月台滞留库存，对“马上要冲到月台的上游货流”完全盲视，且极易在批量建模中误读未来时段数据。',
    io: [
      '输入：149.4 万行月台实时明细（4,866 万箱）、166 万行上游完工流水、158 条有向路网运价与整车容限（含 67 号园 600 箱特例）',
      '输出：19 个「目的园 × 货类」解耦子系统的分钟级 FIFO 队列、上游 5/15/30 分钟守恒脉冲张量与 O(1) 严格因果前缀和',
    ],
    mechanism: [
      '按目的园区与三大货类（补货 / RBC / 非 RBC）硬隔离，从数据结构层彻底杜绝非法混装',
      '构建单向推进时间指针与事件驱动最小堆时钟，自动跳过无事件空分钟，整月百万级推演提速 10 倍',
      '预构建每组全部合法 2 站拼车邻接表与动态 3–4 站顺路延伸候选集（严格校验总行车 ≤ 235 分钟）',
    ],
    guard: '严格单向时间扫描（任意查询仅可访问 ≤ t 的历史前缀）；67 号园 600 箱特例与整箱不可拆约束在底座层强制固化。',
  },
  {
    id: 'nowcast',
    num: '02',
    short: '第一层 · 因果概率感知层',
    tabLabel: '02 因果感知',
    layer: '感知层 · 物理质量守恒短临预测',
    tone: '#0d9488',
    contradiction: '点估计预测无法刻画“刚好差 20 箱没满载”的非线性风险，且在零历史冷启动首两日误差剧烈抖动。',
    io: [
      '输入：当前时刻 ≤ t 的本线路历史到达前缀和、7 日同分时段基线，以及上游 5 / 15 / 30 分钟完工传送带脉冲',
      '输出：目标视野（余时 u_A 与行车耗时 leg_AB）的完整条件概率分布（均值 μ、稳健中位数 m、异方差标准差 σ、零到达概率 P₀）',
    ],
    mechanism: [
      '利用上游完工交接与月台入库之间 1:1 的物理质量守恒关系，以因果线性卷积把上游脉冲映射为未来到达期望',
      '针对零外部历史冷启动，在首日长视野融合 180 分钟平滑流率、次日短视野对昨日 ±15 分钟因果核平滑，压低冷启动方差尖峰',
      '同步拟合异方差波动率与零到达概率模型，使下游运筹层能直接做精确期望积分而非盲目拍脑袋',
    ],
    guard: '所有回归与缩放系数仅在严格早于当前检查点的历史完成窗口拟合；8/25 截断前后预测结果位级完全一致（max diff = 0）。',
  },
  {
    id: 'physics',
    num: '03',
    short: '第二层 · 物理运筹估值与动作空间层',
    tabLabel: '03 物理运筹',
    layer: '运筹层 · 非对称报童与动态多站',
    tone: '#059669',
    contradiction: '“有货就拼”把原本能自然装满的直发整车提前拆散导致暴亏 −47.6%；而死板的 2 站规则又错失高时效多站联运红利。',
    io: [
      '输入：感知层概率分布 (μ, σ, P₀)、各站 FIFO 月台实时库存、在途车辆预留容量锁与当前等待上限 ΔT 档位',
      '输出：候选拼车方案集合、每条候选的物理解析净省初评值，以及 88 维严格因果决策状态特征',
    ],
    mechanism: [
      '仅在三大物理临界事件触发决策：主站临期发车、副站临期预警、两站库存之和触发联合满载',
      '使用截断正态解析期望 E[min(余容, X)] 精确计算抵站实装量，并引入非对称报童保护门控严防误拆自然满载直发车',
      '按时效分机制释放动作空间：短时效（≤60′）解锁安全局部拆装；中短时效开放低风险繁忙起点协同；高时效（≥140′）解锁主动三站联运与在途动态延伸',
    ],
    guard: '严格校核车内每一箱抵站与发出时刻均不晚于入月台 + ΔT + 标准行车时长，自然满载整车自动保护直发。',
  },
  {
    id: 'critic',
    num: '04',
    short: '第三层 · 异构集成价值决策与精确打包层',
    tabLabel: '04 价值与打包',
    layer: '决策层 · 残差精判 + Exact MWIS',
    tone: '#7c3aed',
    contradiction: '单看当下省 80 元的拼车可能抽干途经站库存、害两小时后多发尾车；同一分钟多条候选路线争抢同一站点时贪心易落次优。',
    io: [
      '输入：物理运筹初评净省、88 维严格因果队列状态向量、当前收敛的八头异构集成价值网络与当分钟全部候选集合',
      '输出：全局无冲突、长期总净省最大的当分钟最优派车指令集合',
    ],
    mechanism: [
      '以“物理初评 + 长期价值残差”的神经运筹混合结构运行：6 棵多深度梯度树（抓非线性阈值与 L1 抗噪）叠加 2 个残差神经网络（抓连续斜率），微秒级输出长期队列影子价修正',
      '采用严格无偏盈亏平衡线（> 0 元）执行准入过滤，精准拦下“当下便宜、未来添堵”的陷阱单',
      '针对同分钟共享站点的候选冲突图，运行精确最大权独立集（Exact MWIS）分支定界求解全局最优互不冲突派车组合（< 0.05 ms）',
    ],
    guard: '全月 9 档 × 19 组实现 171/171（100%）零负损，所有派车指令直接满足官方 7 大硬约束与单分元金额一致。',
  },
  {
    id: 'evolve',
    num: '05',
    short: '周期闭环 · 零历史在线因果自进化与双认证',
    tabLabel: '05 自进化闭环',
    layer: '进化层 · 再生耦合 + 阻尼三阶迭代',
    tone: '#d97706',
    contradiction: '离线预训练依赖外部历史且容易泄露；而零历史在线迭代若步子迈得过大，样本不足时易引发高阶策略过冲与性能倒退。',
    io: [
      '输入：严格早于当前检查点 cut_m 的已发生过去数据窗口、上一周期在策略价值网络与官方双认证校验链',
      '输出：经信赖域阻尼融合的新一代感知系数与八头集成网络，及 100% 通过双认证的官方标准排车方案',
    ],
    mechanism: [
      '全程零外部历史（无需 --history），在 Day 1 / 2 / 4 / 7 / 10 / 14 / 21 / 28 八个严格因果检查点仅回看已过去数据完成逐周进化',
      '将八头集成蒸馏为 9 微秒混合代理（65% 编译树 + 35% 残差网），在历史流上对边界候选做再生耦合反事实双轨推演（拼 vs 不拼直至队列重合，未重合处接更新贝尔曼终值）',
      '通过信赖域阻尼融合（0.35 × 二阶锚点 + 0.65 × 三阶精修）根治在线过冲，稳步逼近因果在线理论前沿约 97%–98.5%',
    ],
    guard: '每次在线训练提前 240 分钟截止快照采集，数学确保 8/25 12:00 截断前后 826,219 趟车次 0 差异、全月 1,044,817 趟 0 错误。',
  },
];

const CORE_INNOVATIONS = [
  {
    num: '01',
    layer: '感知机制创新',
    badge: 'WMAPE 30.2%–36.9% · 冷启动误差再降 5.2%–9.6%',
    title: '基于物理质量守恒与冷启动平滑的因果概率短临预测',
    before: '传统规则仅凭静态在库箱数拍板，或只做单点均值预测；零历史冷启动首两日预测方差剧烈抖动，极易引发“车到站没货”或误判尾车。',
    after: '发现上游完工流水与下游月台到达存在 1:1 物理质量守恒，以因果卷积引入传送带脉冲，并首创首日长视野流率融合 + 次日因果核平滑，直接输出完整到达分布 (μ, σ, P₀)。',
    proof: '使下游运筹决策从“盲猜单点”升级为“概率分布积分”，为整套求解器筑牢精准感知底座。',
  },
  {
    num: '02',
    layer: '运筹建模创新',
    badge: '扭转盲拼 −47.6% 暴亏 · 纯物理层推升至 +3.18%',
    title: '非对称报童防误拆门控 × 分时效动态多站动作空间',
    before: '“有货就拼”把原本可自然满载直发的整车强行拆散，多派补车反而暴亏 −47.6%；传统保守规则又局限于静态 2 站拼车，白白放弃顺路 3–4 站与在途补货红利。',
    after: '用截断正态解析期望核算抵站实装量，配合非对称报童保护门控严防拆散准满载整车；同时按等待时效 ΔT 自动分机制解锁安全局部拆装、低风险起点协同、主动三站联运与在途动态延伸。',
    proof: '仅凭纯运筹物理机制即较原主线（+0.718%）实现超过 4 倍的稳健降本飞跃，彻底根治负优化风险。',
  },
  {
    num: '03',
    layer: '组合优化创新',
    badge: '单代协同跃升 +0.96% · 求解耗时 < 0.05 ms',
    title: '站点冲突图上的精确最大权独立集（Exact MWIS）全局打包',
    before: '同一决策分钟内多条候选路线争抢同一个途经站点时，逐条贪心排序往往因先选了一条局部高分路线，而同时堵死两条总收益高得多的互不冲突路线。',
    after: '将每分钟通过估值门控的候选拼车抽象为站点冲突图，运行轻量精确分支定界算法求解全局最大权独立集，在毫秒内锁出无冲突、总净省最大的派车组合。',
    proof: '以极低算力开销彻底消除同分钟站点资源争抢导致的次优损耗，直接贡献近一个百分点的结构性净省。',
  },
  {
    num: '04',
    layer: '神经运筹创新',
    badge: '推升至 +3.607% · 171/171 全分组零负损',
    title: '再生耦合反事实双轨评估 × 多深度异构集成长期残差决策',
    before: '局部物理公式看不见跨小时队列连锁反应——当下看似省 ¥80 的拼车可能抽干途经站库存，害两小时后多发一趟低载尾车；而纯端到端黑盒网络又缺乏物理可解释性与鲁棒性。',
    after: '保留可解释运筹初评作为锚点，由八头异构集成（6 棵多深度 L2/L1 梯度树 + 2 个残差网）专注学习「长期队列价值残差」；训练真值由 9μs 混合蒸馏代理驱动“拼 vs 不拼”再生耦合反事实推演严格生成。',
    proof: '兼得运筹学的可解释边界与深度集成的跨小时前瞻能力，在全部 9 档 × 19 组做到 100% 零负损。',
  },
  {
    num: '05',
    layer: '系统自进化与理论封箱创新（旗舰收官）',
    badge: '全月 +3.6481%（主线 5.08×）· 兑现因果上限 97%–98.5%',
    title: '零外部历史信赖域阻尼三阶在线自进化与 EVPI 因果边界证明',
    before: '离线训练依赖外部历史难以规避未来泄露嫌疑；而严格零历史在线场景下，激进的高阶策略迭代（PI-3）在样本积累早期极易过冲震荡，甚至出现“越迭代越差”。',
    after: '设计全程零外部历史的 8 检查点在线自进化机制，并以 Polyak 信赖域阻尼（0.35·PI₂ + 0.65·PI₃）锚定二阶基准、彻底抑制三阶过冲；同步开展全知信息价值（EVPI）审计，定量证明与上帝视角差距的 ~85.3% 属不可预测物理随机性，并在 V14 在线回撤验证后科学封箱。',
    proof: '既做到 8/25 截断 826,219 趟 0 差异的铁证合规、全月稳态后 10 天突破 +4.100%，又以严谨数学证明清晰交代了算法的理论边界。',
    capstone: true,
  },
];

const MICRO_STEPS = [
  {
    step: '01',
    shortTitle: '入库与上游脉冲',
    title: '月台事件捕获与上游脉冲接入',
    badge: 't = 14:48 · ΔT = 60′ · 目的园 D',
    desc: '新一批货物刷入园区 A 月台，此时园区 A 积存 260 箱（满载 600 箱），最早一箱距 60 分钟截止仅剩 12 分钟；与此同时，上游传送带监控捕获园区 B 过去 15 分钟刚完工 185 箱正流向月台。',
    kvs: [
      ['园区 A 现货 / 余时', '260 箱 · 剩 12 分钟'],
      ['园区 B 现货 + 上游脉冲', '110 箱 + 185 箱在途'],
      ['直发成本 (A→D / B→D)', '¥520 / ¥480'],
      ['绕行拼车成本 (A→B→D)', '¥610（绕行增时 +10′）'],
    ],
  },
  {
    step: '02',
    shortTitle: '短临概率预测',
    title: '感知层输出概率分布（不靠拍脑袋）',
    badge: '物理质量守恒短临预测推理',
    desc: '短临流预测器融合质量守恒传送带脉冲与 7 日同分时段基线，算出：A 园剩 12 分钟预计仅再增 35±18 箱（自然装满 600 箱概率仅 2.1%，铁定发尾车）；车行 18 分钟抵 B 园时，B 园预计可用 295±32 箱，经截断正态积分预期实装 286 箱。',
    kvs: [
      ['A 园自然满载概率', '2.1%（确认属尾车）'],
      ['抵 B 园预期实装量', '286 箱（余容 340 箱）'],
      ['两园合装满载率', '91.0%（546 / 600 箱）'],
      ['预测调用严格时间界', '仅用 ≤ 14:48 历史'],
    ],
  },
  {
    step: '03',
    shortTitle: '非对称报童初评',
    title: '非对称报童物理初评（防盲拼亏钱）',
    badge: '运筹物理估值层 · 扣除安全缓冲',
    desc: '计算清掉 A 园尾车节省的直发机会价值 ¥442，加上顺路清空 B 园队列避免未来尾车的更新报酬估值 ¥305，再扣除 8% 非对称报童风险缓冲与拼车运费 ¥610，得到物理初评净省 +¥78（落入精判区间，交由价值层复核长期影响）。',
    kvs: [
      ['A 园尾车释放价值', '+¥442'],
      ['B 园清尾更新报酬估值', '+¥305'],
      ['扣除 8% 缓冲与车费 ¥610', '物理初评净省 +¥78'],
      ['自然满载车保护门控', '通过（未拆散满载车）'],
    ],
  },
  {
    step: '04',
    shortTitle: '八头集成修正',
    title: '八头异构集成给出长期价值修正',
    badge: '88 维因果状态 · 纯 NumPy 28μs',
    desc: '提取 88 维严格因果特征（含 B 园未来 20 分钟竞争影子价、传送带滞后与空载风险），输入八头多深度集成网络。8 个异构模型一致看好该单能避免 B 园后续产生低载尾车，给出长期残差修正 +¥46（分歧度仅 ±¥4.8），最终综合得分 +¥124 > 0！',
    kvs: [
      ['6 棵多深度 GBDT 投票', '+¥39 ~ +¥54'],
      ['2 个残差神经网络投票', '+¥46 / +¥43'],
      ['八头加权长期修正', '+¥46（低方差一致）'],
      ['最终综合决策得分', '+¥124 > 0（准入！）'],
    ],
  },
  {
    step: '05',
    shortTitle: '独立集去冲突',
    title: '精确最大权独立集消除站点冲突',
    badge: 'Exact MWIS 全局最优打包',
    desc: '同一分钟 14:48 组内同时浮现 3 条候选路线：路线① A→B→D（+¥124）、路线② C→B→D（+¥110，与①争抢 B 园）、路线③ C→E→D（+¥92）。贪心若误选②会堵死①和③；精确最大权独立集全局求解，一键锁选 {① + ③}，单分钟总净省 +¥216 创全局最优！',
    kvs: [
      ['候选组合总数', '3 条（含 B/C 节点冲突）'],
      ['次优单选方案 {②}', '总净省 +¥110'],
      ['精确独立集最优解 {①, ③}', '总净省 +¥216（+96%）'],
      ['单分钟求解耗时', '< 0.05 毫秒'],
    ],
  },
  {
    step: '06',
    shortTitle: '合法发车与锁容',
    title: '合法发车、写入容量锁与在途延伸',
    badge: '执行闭环 · 官方双认证零误差',
    desc: '14:48 准点发出 A→B→D 集货车（实装 A 园 260 箱），实时向 B 园写入「15:06 抵达 · 余容 340 箱」在途锁防重复派车；15:06 抵 B 园后动态装走当下全部合法在库 292 箱（总装 552/600 箱），若车厢仍空余 ≥25 箱且时效富裕，自动触发第 3 站动态延伸评估，最终写入官方车次表。',
    kvs: [
      ['实装满载率跃升', '43.3% ➔ 92.0%（552 箱）'],
      ['单趟净省实际运费', '两车 ¥1,000 ➔ 一车 ¥610'],
      ['每箱时效合规核验', '全部早于截止时间 ≥ 2′'],
      ['写入官方输出表', '通过 check_allocation 校验'],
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

/* ============================================================================
   Section 1: Bespoke 4-Tier Hierarchical Solver Architecture Blueprint SVG
   ============================================================================ */
function renderArchBlueprintSvg(activeIdx) {
  const isAct = idx => activeIdx === idx;
  const nodeCls = idx => `algo-node ${isAct(idx) ? 'is-active' : ''}`;
  const strokeOf = (idx, fallback) => (isAct(idx) ? '#059669' : fallback);
  const swOf = idx => (isAct(idx) ? 2.6 : 1.4);

  return `<svg class="algo-arch-svg" viewBox="0 0 1120 454" role="group" aria-label="作品神经运筹整体求解架构图">
    <!-- ========== TIER 1: Dual-Source Data Foundation + Causal Firewall ========== -->
    <g class="${nodeCls(0)}" data-algo-stage="0" role="button" tabindex="0" aria-label="01 双源数据接入与物理质量守恒底座">
      <rect class="algo-node-bg" x="18" y="14" width="796" height="84" rx="13" fill="var(--surface)" stroke="${strokeOf(0, 'var(--line)')}" stroke-width="${swOf(0)}"/>
      <rect x="18" y="14" width="796" height="5" rx="2.5" fill="#0284c7"/>
      <rect x="32" y="27" width="30" height="19" rx="5" fill="rgba(2,132,199,0.14)"/>
      <text x="47" y="40.5" text-anchor="middle" font-family="var(--font-num)" font-size="11" font-weight="800" fill="#0284c7">01</text>
      <text x="72" y="41" font-family="var(--font-serif)" font-size="14" font-weight="800" fill="var(--ink-strong)">双源实时数据接入与物理质量守恒底座</text>
      <text x="798" y="40" text-anchor="end" font-size="10.8" fill="var(--muted)">19 组「目的园 × 货类」硬隔离 · 事件驱动最小堆</text>
      <!-- 3 Data Source Chips -->
      <rect x="32" y="54" width="244" height="32" rx="8" fill="var(--surface-soft)" stroke="var(--line-soft)"/>
      <text x="154" y="74" text-anchor="middle" font-size="11" font-weight="600" fill="var(--ink)">月台入库明细 · 149.4万行 FIFO</text>
      <rect x="288" y="54" width="250" height="32" rx="8" fill="var(--surface-soft)" stroke="var(--line-soft)"/>
      <text x="413" y="74" text-anchor="middle" font-size="11" font-weight="600" fill="var(--ink)">上游完工流水 · 166万行守恒脉冲</text>
      <rect x="550" y="54" width="250" height="32" rx="8" fill="var(--surface-soft)" stroke="var(--line-soft)"/>
      <text x="675" y="74" text-anchor="middle" font-size="11" font-weight="600" fill="var(--ink)">路网运价容限 · 158路段 / 67园特例</text>
    </g>

    <!-- Top-Right Causal Firewall Banner -->
    <rect x="832" y="14" width="270" height="84" rx="13" fill="rgba(217,119,6,0.07)" stroke="#d97706" stroke-width="1.5" stroke-dasharray="5 3"/>
    <text x="967" y="40" text-anchor="middle" font-family="var(--font-serif)" font-size="13.5" font-weight="800" fill="#b45309">严格单向时间防火墙</text>
    <text x="967" y="61" text-anchor="middle" font-size="11" font-weight="600" fill="var(--ink)">决策时刻 t 仅可见 ≤ t 因果历史</text>
    <text x="967" y="80" text-anchor="middle" font-size="10.5" fill="#b45309">零外部历史 · 零未来数据泄露红线</text>

    <!-- Downward Bus Arrows: Tier 1 -> Tier 2 -->
    <line x1="148" y1="98" x2="148" y2="140" stroke="var(--teal)" stroke-width="2" class="algo-flow-dash"/>
    <polygon points="148,144 143,136 153,136" fill="var(--teal)"/>
    <line x1="416" y1="98" x2="416" y2="140" stroke="var(--teal)" stroke-width="2" class="algo-flow-dash"/>
    <polygon points="416,144 411,136 421,136" fill="var(--teal)"/>
    <line x1="684" y1="98" x2="684" y2="140" stroke="var(--teal)" stroke-width="2" class="algo-flow-dash"/>
    <polygon points="684,144 679,136 689,136" fill="var(--teal)"/>

    <!-- ========== TIER 2 LEFT: Real-Time Online Solving Domain ========== -->
    <rect x="18" y="114" width="796" height="232" rx="15" fill="rgba(5,150,105,0.035)" stroke="rgba(5,150,105,0.34)" stroke-width="1.4" stroke-dasharray="6 4"/>
    <text x="34" y="133" font-size="11.2" font-weight="700" fill="#059669">实时在线求解核心域（事件驱动分钟级推演 · 单次决策 &lt; 0.1 毫秒）</text>

    <!-- Block 02: Perception Layer -->
    <g class="${nodeCls(1)}" data-algo-stage="1" role="button" tabindex="0" aria-label="02 第一层 因果概率感知层">
      <rect class="algo-node-bg" x="32" y="146" width="232" height="146" rx="12" fill="var(--surface)" stroke="${strokeOf(1, 'var(--line)')}" stroke-width="${swOf(1)}"/>
      <rect x="32" y="146" width="232" height="5" rx="2.5" fill="#0d9488"/>
      <rect x="44" y="160" width="30" height="19" rx="5" fill="rgba(13,148,136,0.14)"/>
      <text x="59" y="173.5" text-anchor="middle" font-family="var(--font-num)" font-size="11" font-weight="800" fill="#0d9488">02</text>
      <text x="82" y="173.5" font-size="10.8" font-weight="700" fill="var(--muted)">第一层 · 感知层</text>
      <text x="44" y="200" font-family="var(--font-serif)" font-size="14" font-weight="800" fill="var(--ink-strong)">因果概率短临预测</text>
      <text x="44" y="224" font-size="11" fill="var(--ink)">• 质量守恒卷积上游脉冲</text>
      <text x="44" y="244" font-size="11" fill="var(--ink)">• 首两日冷启动因果平滑</text>
      <text x="44" y="264" font-size="11" font-weight="600" fill="#0d9488">➔ 输出全分布 (μ, σ, P₀)</text>
      <text x="44" y="282" font-size="10" fill="var(--muted)">全月 WMAPE 30.2%–36.9%</text>
    </g>

    <!-- Arrow 02 -> 03 -->
    <line x1="266" y1="219" x2="294" y2="219" stroke="var(--teal)" stroke-width="2.4" class="algo-flow-dash"/>
    <polygon points="299,219 291,214 291,224" fill="var(--teal)"/>

    <!-- Block 03: OR Physics Layer -->
    <g class="${nodeCls(2)}" data-algo-stage="2" role="button" tabindex="0" aria-label="03 第二层 物理运筹估值层">
      <rect class="algo-node-bg" x="300" y="146" width="232" height="146" rx="12" fill="var(--surface)" stroke="${strokeOf(2, 'var(--line)')}" stroke-width="${swOf(2)}"/>
      <rect x="300" y="146" width="232" height="5" rx="2.5" fill="#059669"/>
      <rect x="312" y="160" width="30" height="19" rx="5" fill="rgba(5,150,105,0.14)"/>
      <text x="327" y="173.5" text-anchor="middle" font-family="var(--font-num)" font-size="11" font-weight="800" fill="#059669">03</text>
      <text x="350" y="173.5" font-size="10.8" font-weight="700" fill="var(--muted)">第二层 · 运筹层</text>
      <text x="312" y="200" font-family="var(--font-serif)" font-size="14" font-weight="800" fill="var(--ink-strong)">物理估值与动作空间</text>
      <text x="312" y="224" font-size="11" fill="var(--ink)">• 三类物理临界事件触发</text>
      <text x="312" y="244" font-size="11" fill="var(--ink)">• 截断正态实装 + 报童护满载</text>
      <text x="312" y="264" font-size="11" font-weight="600" fill="#059669">➔ 分时效多站动态候选集</text>
      <text x="312" y="282" font-size="10" fill="var(--muted)">输出物理初评 + 88维状态</text>
    </g>

    <!-- Arrow 03 -> 04 -->
    <line x1="534" y1="219" x2="562" y2="219" stroke="var(--teal)" stroke-width="2.4" class="algo-flow-dash"/>
    <polygon points="567,219 559,214 559,224" fill="var(--teal)"/>

    <!-- Block 04: Value Critic & Exact MWIS Layer -->
    <g class="${nodeCls(3)}" data-algo-stage="3" role="button" tabindex="0" aria-label="04 第三层 价值精判与精确打包层">
      <rect class="algo-node-bg" x="568" y="146" width="232" height="146" rx="12" fill="var(--surface)" stroke="${strokeOf(3, 'var(--line)')}" stroke-width="${swOf(3)}"/>
      <rect x="568" y="146" width="232" height="5" rx="2.5" fill="#7c3aed"/>
      <rect x="580" y="160" width="30" height="19" rx="5" fill="rgba(124,58,237,0.14)"/>
      <text x="595" y="173.5" text-anchor="middle" font-family="var(--font-num)" font-size="11" font-weight="800" fill="#7c3aed">04</text>
      <text x="618" y="173.5" font-size="10.8" font-weight="700" fill="var(--muted)">第三层 · 决策层</text>
      <text x="580" y="200" font-family="var(--font-serif)" font-size="14" font-weight="800" fill="var(--ink-strong)">残差精判与精确打包</text>
      <text x="580" y="224" font-size="11" fill="var(--ink)">• 八头多深度异构残差评分</text>
      <text x="580" y="244" font-size="11" fill="var(--ink)">• 无偏盈亏平衡线 (&gt; 0) 门控</text>
      <text x="580" y="264" font-size="11" font-weight="600" fill="#7c3aed">➔ 精确 MWIS 消除站点冲突</text>
      <text x="580" y="282" font-size="10" fill="var(--muted)">全局最优派车 · 171/171 零负损</text>
    </g>

    <!-- Vertical Causal Isolation Line -->
    <line x1="823" y1="112" x2="823" y2="440" stroke="#d97706" stroke-width="1.5" stroke-dasharray="5 4" opacity="0.7"/>

    <!-- ========== TIER 2 RIGHT: Periodic Causal Self-Evolution Engine ========== -->
    <g class="${nodeCls(4)}" data-algo-stage="4" role="button" tabindex="0" aria-label="05 在线因果自进化引擎">
      <rect class="algo-node-bg" x="832" y="114" width="270" height="232" rx="15" fill="var(--surface)" stroke="${strokeOf(4, 'rgba(217,119,6,0.5)')}" stroke-width="${swOf(4)}"/>
      <rect x="832" y="114" width="270" height="6" rx="3" fill="#d97706"/>
      <rect x="846" y="130" width="30" height="19" rx="5" fill="rgba(217,119,6,0.16)"/>
      <text x="861" y="143.5" text-anchor="middle" font-family="var(--font-num)" font-size="11" font-weight="800" fill="#b45309">05</text>
      <text x="884" y="143.5" font-size="10.8" font-weight="700" fill="#b45309">周期进化域 · 零历史自学习</text>
      <text x="846" y="172" font-family="var(--font-serif)" font-size="15" font-weight="800" fill="var(--ink-strong)">阻尼三阶在线自进化引擎</text>
      <text x="846" y="198" font-size="11" fill="var(--ink)">① 仅回看严格早于当前历史窗口</text>
      <text x="846" y="221" font-size="11" fill="var(--ink)">② 9μs 蒸馏代理反事实双轨推演</text>
      <text x="846" y="244" font-size="11" fill="var(--ink)">③ 信赖域阻尼三阶防策略过冲</text>
      <text x="846" y="267" font-size="11" fill="var(--ink)">④ 8 个检查点逐周逼近理论前沿</text>
      <rect x="846" y="284" width="242" height="46" rx="9" fill="rgba(124,58,237,0.08)" stroke="rgba(124,58,237,0.3)"/>
      <text x="967" y="303" text-anchor="middle" font-family="var(--font-num)" font-size="11.5" font-weight="800" fill="#6d28d9">V_deploy = 0.35·PI₂ + 0.65·PI₃</text>
      <text x="967" y="321" text-anchor="middle" font-size="10.2" fill="var(--muted)">EVPI 审计已兑现因果极限 97%–98.5%</text>
    </g>

    <!-- Closed-Loop Feedback Bus (Stage 05 -> Stage 04 & Stage 02, sits cleanly in y=318 lane) -->
    <path d="M 832 322 H 148 V 298" fill="none" stroke="#7c3aed" stroke-width="2" stroke-dasharray="6 4" class="algo-flow-dash"/>
    <path d="M 684 322 V 298" fill="none" stroke="#7c3aed" stroke-width="2"/>
    <polygon points="684,293 679,301 689,301" fill="#7c3aed"/>
    <polygon points="148,293 143,301 153,301" fill="#7c3aed"/>
    <rect x="256" y="310" width="320" height="23" rx="11.5" fill="var(--surface)" stroke="rgba(124,58,237,0.4)"/>
    <text x="416" y="325.5" text-anchor="middle" font-size="10.8" font-weight="700" fill="#6d28d9">周期因果闭环回传：更新短临校准系数与八头集成权重</text>

    <!-- Downward Output Arrow: Tier 2 (Decision) -> Tier 3 (Execution) -->
    <line x1="684" y1="346" x2="684" y2="366" stroke="#059669" stroke-width="2.4"/>
    <polygon points="684,371 679,363 689,363" fill="#059669"/>

    <!-- ========== TIER 3: Execution Loop & Dual-Certification Output Strip ========== -->
    <rect x="18" y="372" width="246" height="64" rx="11" fill="var(--surface)" stroke="var(--line)"/>
    <text x="32" y="396" font-size="12" font-weight="800" fill="var(--ink-strong)">执行 ① 无冲突指令下发</text>
    <text x="32" y="418" font-size="10.6" fill="var(--muted)">扣减起点 FIFO 库存 · 严守不混装</text>

    <line x1="266" y1="404" x2="282" y2="404" stroke="var(--teal)" stroke-width="2"/>
    <polygon points="286,404 279,400 279,408" fill="var(--teal)"/>

    <rect x="288" y="372" width="246" height="64" rx="11" fill="var(--surface)" stroke="var(--line)"/>
    <text x="302" y="396" font-size="12" font-weight="800" fill="var(--ink-strong)">执行 ② 写入在途容量锁</text>
    <text x="302" y="418" font-size="10.6" fill="var(--muted)">登记预计抵站时间与余容防重派</text>

    <line x1="536" y1="404" x2="552" y2="404" stroke="var(--teal)" stroke-width="2"/>
    <polygon points="556,404 549,400 549,408" fill="var(--teal)"/>

    <rect x="558" y="372" width="256" height="64" rx="11" fill="var(--surface)" stroke="var(--line)"/>
    <text x="572" y="396" font-size="12" font-weight="800" fill="var(--ink-strong)">执行 ③ 抵站动态实装与延伸</text>
    <text x="572" y="418" font-size="10.6" fill="var(--muted)">按实时在库满装 · 余容评估顺路 3 站</text>

    <line x1="816" y1="404" x2="828" y2="404" stroke="#059669" stroke-width="2"/>
    <polygon points="832,404 825,400 825,408" fill="#059669"/>

    <rect x="832" y="372" width="270" height="64" rx="11" fill="rgba(5,150,105,0.10)" stroke="#059669" stroke-width="1.8"/>
    <text x="967" y="396" text-anchor="middle" font-size="12.2" font-weight="800" fill="#059669">✓ 官方双认证零误差交付</text>
    <text x="967" y="418" text-anchor="middle" font-size="10.6" font-weight="600" fill="var(--ink)">逐车 1,044,817 趟 0 错 · 截断 0 差</text>
  </svg>`;
}

function renderStageInspector(idx) {
  const s = ARCH_MODULES[idx] || ARCH_MODULES[0];
  return `<div class="algo-stage-inspector">
    <div class="algo-insp-head">
      <h3>模块 ${s.num} · ${esc(s.short)}</h3>
      <span class="tag">${esc(s.layer)}</span>
    </div>
    <div class="algo-insp-grid">
      <div class="algo-insp-box">
        <small>① 直击核心科学矛盾</small>
        <p>${esc(s.contradiction)}</p>
      </div>
      <div class="algo-insp-box">
        <small>② 输入与输出边界</small>
        <ul>${s.io.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
      <div class="algo-insp-box">
        <small>③ 核心数学与求解机理</small>
        <ul>${s.mechanism.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
      <div class="algo-insp-box">
        <small>④ 合规与零泄露红线保障</small>
        <p>${esc(s.guard)}</p>
      </div>
    </div>
  </div>`;
}

/* ============================================================================
   Section 2: 5 Distilled Core Innovations HTML
   ============================================================================ */
function renderInnovationsGrid() {
  return `<div class="algo-inno-grid">
    ${CORE_INNOVATIONS.map(
      item => `<article class="algo-inno-card ${item.capstone ? 'is-capstone' : ''}">
        <div class="algo-inno-top">
          <span class="algo-inno-num"><i>创新 ${item.num}</i>${esc(item.layer)}</span>
          <span class="tag">${esc(item.badge)}</span>
        </div>
        <h3>${esc(item.title)}</h3>
        <div class="algo-inno-vs">
          <div class="algo-inno-before">
            <small>✕ 传统做法痛点</small>
            ${esc(item.before)}
          </div>
          <div class="algo-inno-after">
            <small>✓ 本作品原创机理突破</small>
            ${esc(item.after)}
          </div>
        </div>
        <p class="algo-inno-proof"><b>量化验证结论：</b>${esc(item.proof)}</p>
      </article>`,
    ).join('')}
  </div>`;
}

/* ============================================================================
   Section 3A: Innovation Attribution Waterfall Chart SVG (Live from /api/v13)
   ============================================================================ */
function renderWaterfallSvg(v13) {
  const evo = v13?.evolution || [];
  const rateByKey = (key, fallback) => {
    const hit = evo.find(e => e.key === key);
    const r = hit?.fullRate ?? hit?.meanSavingsRate;
    return Number.isFinite(r) ? r * 100 : fallback;
  };
  const r0 = rateByKey('adaptive', 0.7175);
  const r5 = rateByKey('v5', 1.8046);
  const r7 = rateByKey('v7', 2.6834);
  const r10 = rateByKey('v101', 3.3360);
  const r12 = rateByKey('v12', 3.6071);
  const r13 = rateByKey('v13', 3.6481);

  const steps = [
    { l1: '主线规则', l2: '基线 V0', start: 0, end: r0, val: r0, kind: 'base', col: '#64748b' },
    { l1: '物理运筹', l2: '在途多站', start: r0, end: r5, val: r5 - r0, kind: 'delta', col: '#0284c7' },
    { l1: '残差网络', l2: '长期估值', start: r5, end: r7, val: r7 - r5, kind: 'delta', col: '#0d9488' },
    { l1: '再生耦合', l2: '在线迭代', start: r7, end: r10, val: r10 - r7, kind: 'delta', col: '#10b981' },
    { l1: '异构集成', l2: '分机制释', start: r10, end: r12, val: r12 - r10, kind: 'delta', col: '#059669' },
    { l1: '冷启阻尼', l2: '三阶精修', start: r12, end: r13, val: r13 - r12, kind: 'delta', col: '#7c3aed' },
    { l1: '本作品', l2: '实测总省', start: 0, end: r13, val: r13, kind: 'total', col: '#047857' },
  ];

  const yBase = 224;
  const yTop = 36;
  const maxV = 4.25;
  const yOf = v => yBase - (v / maxV) * (yBase - yTop);
  const xStart = 50;
  const slotW = 68;
  const barW = 42;

  const grid = [0, 1, 2, 3, 4]
    .map(
      v => `<line x1="42" y1="${yOf(v).toFixed(1)}" x2="522" y2="${yOf(v).toFixed(1)}" stroke="var(--chart-grid)" stroke-dasharray="3 4"/>
        <text x="36" y="${(yOf(v) + 3.5).toFixed(1)}" text-anchor="end" font-family="var(--font-num)" font-size="10" fill="var(--muted)">${v}%</text>`,
    )
    .join('');

  const connectors = steps
    .slice(0, -1)
    .map((st, i) => {
      const x1 = xStart + i * slotW + barW;
      const x2 = xStart + (i + 1) * slotW;
      const y = yOf(st.end);
      return `<line x1="${x1}" y1="${y.toFixed(1)}" x2="${x2}" y2="${y.toFixed(1)}" stroke="var(--line)" stroke-width="1.2" stroke-dasharray="3 2"/>`;
    })
    .join('');

  const bars = steps
    .map((st, i) => {
      const x = xStart + i * slotW;
      const y1 = yOf(st.end);
      const y2 = yOf(st.start);
      const h = Math.max(4, y2 - y1);
      const cx = x + barW / 2;
      const lbl = st.kind === 'delta' ? `+${st.val.toFixed(2)}%` : `${st.val.toFixed(2)}%`;
      const lblY = st.kind === 'delta' && st.val < 0.08 ? y1 - 8 : y1 - 6;
      const tip = esc(`<b>${st.l1} · ${st.l2}</b><br>${st.kind === 'delta' ? `增量贡献：<b>+${st.val.toFixed(3)}%</b>（累计推进至 <b>+${st.end.toFixed(3)}%</b>）` : `全月 9 档均省：<b>+${st.val.toFixed(3)}%</b>`}`);
      return `<g tabindex="0" role="group" data-tip="${tip}">
        <rect x="${x}" y="${y1.toFixed(1)}" width="${barW}" height="${h.toFixed(1)}" rx="5" fill="${st.col}" fill-opacity="${st.kind === 'total' ? '0.96' : '0.86'}"/>
        <text x="${cx}" y="${lblY.toFixed(1)}" text-anchor="middle" font-family="var(--font-num)" font-size="10.2" font-weight="800" fill="${st.kind === 'total' ? '#047857' : 'var(--ink-strong)'}">${lbl}</text>
        <text x="${cx}" y="242" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--ink-strong)">${st.l1}</text>
        <text x="${cx}" y="256" text-anchor="middle" font-size="9.8" fill="var(--muted)">${st.l2}</text>
      </g>`;
    })
    .join('');

  const ceilY = yOf(3.73);
  return `<svg class="algo-diag-svg" viewBox="0 0 540 282" role="img" aria-label="五大核心创新层对全月净节约率的瀑布归因图">
    ${grid}
    <!-- Causal Theoretical Ceiling Reference -->
    <line x1="42" y1="${ceilY.toFixed(1)}" x2="522" y2="${ceilY.toFixed(1)}" stroke="#7c3aed" stroke-width="1.6" stroke-dasharray="5 3"/>
    <text x="48" y="${(ceilY - 6).toFixed(1)}" text-anchor="start" font-size="10.2" font-weight="700" fill="#7c3aed">全月因果在线理论上限 ~3.70%–3.76%</text>
    ${connectors}
    ${bars}
    <text x="42" y="274" font-size="10.4" fill="var(--muted)">全月 8/1–31 官方双认证实测归因：物理运筹打下近半壁江山，神经残差与在线迭代共同逼近因果极限</text>
  </svg>`;
}

/* ============================================================================
   Section 3B: EVPI Ceiling & Scientific Stopping Visual Decomposition SVG
   ============================================================================ */
function renderEvpiSvg(v13) {
  const cs = v13?.ceilingStudy || {
    v13CaptureRatioPct: [97.0, 98.5],
    causalCeilingFullAug: [0.037, 0.0376],
    evpiIrreducibleSharePct: 85.3,
    perfectMuSharePct: 14.7,
    v14MaxStaticGainPct: 0.029,
    v14OnlineW2Dt60DiffPct: -0.425,
  };
  const s = v13?.summary || { meanSavingsRate: 0.036481 };
  const v13Pct = s.meanSavingsRate * 100;
  const maxBar = 4.2;
  const barX = 148;
  const barWMax = 304;
  const wOf = v => (v / maxBar) * barWMax;
  const ceilX = barX + wOf(3.73);

  const irrPct = cs.evpiIrreducibleSharePct;
  const muPct = cs.perfectMuSharePct;
  const stackX = 24;
  const stackW = 492;
  const irrW = (irrPct / 100) * stackW;
  const muW = stackW - irrW;

  return `<svg class="algo-diag-svg" viewBox="0 0 540 282" role="img" aria-label="因果在线天花板与全知信息价值EVPI分解图">
    <text x="20" y="22" font-size="11.5" font-weight="800" fill="var(--ink-strong)">① 全月 9 档净节约前沿对照（已触及因果在线天花板）</text>

    <!-- Row 1: Adaptive baseline -->
    <text x="140" y="51" text-anchor="end" font-size="10.8" fill="var(--muted)">主线规则基线</text>
    <rect x="${barX}" y="39" width="${barWMax}" height="16" rx="8" fill="var(--line-soft)"/>
    <rect x="${barX}" y="39" width="${wOf(0.7175).toFixed(1)}" height="16" rx="8" fill="#64748b"/>
    <text x="${(barX + barWMax + 8)}" y="51" font-family="var(--font-num)" font-size="11" font-weight="700" fill="var(--muted)">+0.718%</text>

    <!-- Row 2: Our Neural-OR Engine -->
    <text x="140" y="80" text-anchor="end" font-size="11" font-weight="800" fill="#059669">本作品引擎 ★</text>
    <rect x="${barX}" y="68" width="${barWMax}" height="18" rx="9" fill="var(--line-soft)"/>
    <rect x="${barX}" y="68" width="${wOf(v13Pct).toFixed(1)}" height="18" rx="9" fill="#059669"/>
    <text x="${(barX + barWMax + 8)}" y="81" font-family="var(--font-num)" font-size="11.5" font-weight="900" fill="#059669">+${v13Pct.toFixed(3)}%</text>

    <!-- Row 3: Causal Theoretical Frontier -->
    <text x="140" y="109" text-anchor="end" font-size="10.8" font-weight="700" fill="#7c3aed">因果在线上限</text>
    <rect x="${barX}" y="97" width="${barWMax}" height="16" rx="8" fill="var(--line-soft)"/>
    <rect x="${barX}" y="97" width="${wOf(3.76).toFixed(1)}" height="16" rx="8" fill="rgba(124,58,237,0.28)" stroke="#7c3aed" stroke-dasharray="3 2"/>
    <text x="${(barX + barWMax + 8)}" y="109" font-family="var(--font-num)" font-size="10.8" font-weight="700" fill="#7c3aed">~3.70–3.76%</text>

    <!-- Vertical ceiling hairline -->
    <line x1="${ceilX.toFixed(1)}" y1="34" x2="${ceilX.toFixed(1)}" y2="120" stroke="#7c3aed" stroke-width="1.5" stroke-dasharray="4 3"/>
    <rect x="296" y="12" width="144" height="19" rx="9.5" fill="rgba(5,150,105,0.12)" stroke="rgba(5,150,105,0.35)"/>
    <text x="368" y="25" text-anchor="middle" font-size="10.2" font-weight="800" fill="#059669">已兑现极限 ${cs.v13CaptureRatioPct[0]}%–${cs.v13CaptureRatioPct[1]}%</text>

    <!-- Divider -->
    <line x1="20" y1="134" x2="520" y2="134" stroke="var(--line-soft)"/>

    <!-- Bottom Half: EVPI Gap Decomposition -->
    <text x="20" y="156" font-size="11.5" font-weight="800" fill="var(--ink-strong)">② 全知信息价值审计（EVPI）：为什么不应继续盲目堆模型？</text>
    <rect x="${stackX}" y="168" width="${irrW.toFixed(1)}" height="32" rx="7" fill="rgba(100,116,139,0.22)" stroke="#64748b" stroke-width="1.2"/>
    <text x="${(stackX + irrW / 2).toFixed(1)}" y="188" text-anchor="middle" font-size="11" font-weight="700" fill="var(--ink-strong)">≈ ${irrPct}% 不可预测物理到达随机性（因果算法不可突破）</text>
    <rect x="${(stackX + irrW + 3).toFixed(1)}" y="168" width="${(muW - 3).toFixed(1)}" height="32" rx="7" fill="rgba(13,148,136,0.22)" stroke="#0d9488" stroke-width="1.4"/>
    <text x="${(stackX + irrW + muW / 2).toFixed(1)}" y="188" text-anchor="middle" font-family="var(--font-num)" font-size="10.8" font-weight="800" fill="#0f766e">${muPct}%</text>

    <text x="516" y="216" text-anchor="end" font-size="10.2" font-weight="700" fill="#0f766e">↑ 完美均值理论剩余空间仅占 14.7%（实操残余 &lt; 0.11%）</text>

    <!-- V14 Scientific Stopping Proof Box -->
    <rect x="20" y="228" width="500" height="44" rx="10" fill="rgba(217,119,6,0.08)" stroke="rgba(217,119,6,0.38)"/>
    <text x="34" y="247" font-size="10.8" font-weight="800" fill="#b45309">科学停机验证（V14 审计铁证）：</text>
    <text x="192" y="247" font-size="10.6" fill="var(--ink)">强行扩展模型离线静态最多仅增 +${cs.v14MaxStaticGainPct.toFixed(3)}%，</text>
    <text x="34" y="264" font-size="10.6" fill="var(--ink)">而在严格零历史在线第 2 周反因过拟合回撤 <tspan font-weight="800" fill="#dc2626">${cs.v14OnlineW2Dt60DiffPct.toFixed(3)}%</tspan>，证实本作品已达因果实操最优并果断封箱。</text>
  </svg>`;
}

/* ============================================================================
   Section 3C: Interactive 6-Step Single-Minute Micro-Decision Simulator SVG
   ============================================================================ */
function renderMicroSimSvg(stepIdx) {
  if (stepIdx === 0) {
    return `<svg class="algo-sim-svg" viewBox="0 0 540 270" aria-label="步骤1 月台数据与上游脉冲可视化">
      <text x="16" y="24" font-family="var(--font-serif)" font-size="13.5" font-weight="700" fill="var(--ink-strong)">t = 14:48 实时状态快照（ΔT = 60′）</text>
      <rect x="20" y="52" width="144" height="148" rx="12" fill="var(--surface)" stroke="#d97706" stroke-width="2"/>
      <text x="34" y="76" font-size="13" font-weight="700" fill="var(--ink-strong)">出发园 A（临期！）</text>
      <text x="34" y="95" font-size="11" fill="#b45309" font-weight="600">首箱距截止仅剩 12′</text>
      <rect x="34" y="110" width="116" height="16" rx="6" fill="var(--line-soft)"/>
      <rect x="34" y="110" width="50" height="16" rx="6" fill="#f59e0b"/>
      <text x="34" y="145" font-family="var(--font-num)" font-size="13" font-weight="800" fill="var(--ink-strong)">260 / 600 箱</text>
      <text x="34" y="164" font-size="11" fill="var(--muted)">装载率 43.3%（尾车）</text>
      <text x="34" y="185" font-size="11" fill="var(--muted)">直发 D 运费：¥520</text>
      <rect x="200" y="52" width="164" height="148" rx="12" fill="var(--surface)" stroke="#0284c7" stroke-width="2"/>
      <text x="214" y="76" font-size="13" font-weight="700" fill="var(--ink-strong)">顺路途经园 B</text>
      <text x="214" y="95" font-size="11" fill="#0284c7" font-weight="600">上游 15′ 脉冲 +185 箱流入</text>
      <rect x="214" y="110" width="136" height="16" rx="6" fill="var(--line-soft)"/>
      <rect x="214" y="110" width="25" height="16" rx="6" fill="#0284c7"/>
      <rect x="241" y="110" width="42" height="16" rx="4" fill="#38bdf8" fill-opacity="0.55" stroke="#0284c7" stroke-dasharray="3 2"/>
      <text x="214" y="145" font-family="var(--font-num)" font-size="13" font-weight="800" fill="var(--ink-strong)">在库 110 + 脉冲 185</text>
      <text x="214" y="164" font-size="11" fill="var(--muted)">A➔B 行车 18′（绕行+10′）</text>
      <text x="214" y="185" font-size="11" fill="var(--muted)">直发 D 运费：¥480</text>
      <rect x="404" y="84" width="116" height="90" rx="12" fill="rgba(5,150,105,0.08)" stroke="#059669" stroke-width="2"/>
      <text x="462" y="118" text-anchor="middle" font-size="13" font-weight="700" fill="#059669">目的园 D</text>
      <text x="462" y="138" text-anchor="middle" font-size="11" fill="var(--muted)">同货类统一汇聚</text>
      <text x="462" y="158" text-anchor="middle" font-size="11" font-weight="700" fill="var(--ink-strong)">拼车总价 ¥610</text>
      <line x1="165" y1="126" x2="196" y2="126" stroke="var(--teal)" stroke-width="2.4" class="algo-flow-dash"/>
      <polygon points="200,126 192,121 192,131" fill="var(--teal)"/>
      <line x1="365" y1="126" x2="400" y2="126" stroke="var(--teal)" stroke-width="2.4" class="algo-flow-dash"/>
      <polygon points="404,126 396,121 396,131" fill="var(--teal)"/>
      <text x="20" y="226" font-size="11" fill="var(--muted)">物理矛盾：两园分别直发需 ¥520 + ¥480 = ¥1,000，A 顺路带 B 总运价仅 ¥610；</text>
      <text x="20" y="246" font-size="11" font-weight="600" fill="var(--ink)">关键挑战：必须在 14:48 当下精准预判两园未来到货，才能判断这趟拼车是否真赚！</text>
    </svg>`;
  }
  if (stepIdx === 1) {
    return `<svg class="algo-sim-svg" viewBox="0 0 540 270" aria-label="步骤2 因果短临概率分布曲线">
      <text x="16" y="24" font-family="var(--font-serif)" font-size="13.5" font-weight="700" fill="var(--ink-strong)">感知层：输出条件分布 (μ, σ, P₀) 与截断正态实装期望</text>
      <rect x="18" y="44" width="244" height="198" rx="12" fill="var(--surface)" stroke="var(--line)"/>
      <text x="32" y="68" font-size="12.5" font-weight="700" fill="var(--ink-strong)">A 园未来 12 分钟到达分布</text>
      <path d="M 38 178 C 68 178, 84 96, 114 96 C 144 96, 160 178, 198 178" fill="rgba(245,158,11,0.18)" stroke="#d97706" stroke-width="2.2"/>
      <line x1="114" y1="96" x2="114" y2="178" stroke="#d97706" stroke-dasharray="3 3"/>
      <line x1="226" y1="78" x2="226" y2="178" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="4 3"/>
      <text x="114" y="196" text-anchor="middle" font-size="10.5" fill="var(--ink-strong)" font-weight="700">μ=35箱 (σ=18)</text>
      <text x="220" y="92" text-anchor="end" font-size="10" fill="#dc2626" font-weight="700">满载线 340箱</text>
      <text x="32" y="222" font-size="11.5" fill="#b45309" font-weight="700">自然装满概率仅 2.1% ➔ 必然发尾车</text>
      <rect x="278" y="44" width="244" height="198" rx="12" fill="var(--surface)" stroke="var(--line)"/>
      <text x="292" y="68" font-size="12.5" font-weight="700" fill="var(--ink-strong)">15:06 抵 B 园时可用库存分布</text>
      <path d="M 298 178 C 330 178, 360 92, 404 92 C 448 92, 468 178, 502 178" fill="rgba(5,150,105,0.18)" stroke="#059669" stroke-width="2.2"/>
      <line x1="404" y1="92" x2="404" y2="178" stroke="#059669" stroke-dasharray="3 3"/>
      <line x1="454" y1="78" x2="454" y2="178" stroke="#0284c7" stroke-width="1.8" stroke-dasharray="4 3"/>
      <text x="404" y="196" text-anchor="middle" font-size="10.5" fill="var(--ink-strong)" font-weight="700">μ=295箱</text>
      <text x="448" y="92" text-anchor="end" font-size="10" fill="#0284c7" font-weight="700">余容线 340箱</text>
      <text x="292" y="222" font-size="11.5" fill="#059669" font-weight="700">截断正态积分 E[min(340, X)] = 286 箱</text>
    </svg>`;
  }
  if (stepIdx === 2) {
    return `<svg class="algo-sim-svg" viewBox="0 0 540 270" aria-label="步骤3 非对称报童物理净省桥">
      <text x="16" y="24" font-family="var(--font-serif)" font-size="13.5" font-weight="700" fill="var(--ink-strong)">运筹物理估值桥：单趟拼车的即时经济账</text>
      <line x1="36" y1="212" x2="516" y2="212" stroke="var(--line)" stroke-width="1.5"/>
      <rect x="52" y="102" width="78" height="110" rx="8" fill="#0284c7" fill-opacity="0.85"/>
      <text x="91" y="94" text-anchor="middle" font-family="var(--font-num)" font-size="12.5" font-weight="800" fill="#0284c7">+¥442</text>
      <text x="91" y="232" text-anchor="middle" font-size="11" fill="var(--ink-strong)">A 尾车估值</text>
      <rect x="156" y="136" width="78" height="76" rx="8" fill="#10b981" fill-opacity="0.88"/>
      <text x="195" y="128" text-anchor="middle" font-family="var(--font-num)" font-size="12.5" font-weight="800" fill="#059669">+¥305</text>
      <text x="195" y="232" text-anchor="middle" font-size="11" fill="var(--ink-strong)">B 清尾估值</text>
      <rect x="260" y="176" width="78" height="36" rx="8" fill="#f59e0b" fill-opacity="0.82"/>
      <text x="299" y="168" text-anchor="middle" font-family="var(--font-num)" font-size="12.5" font-weight="800" fill="#b45309">−¥59</text>
      <text x="299" y="232" text-anchor="middle" font-size="11" fill="var(--ink-strong)">8% 报童缓冲</text>
      <rect x="364" y="64" width="60" height="148" rx="8" fill="#ef4444" fill-opacity="0.72"/>
      <text x="394" y="56" text-anchor="middle" font-family="var(--font-num)" font-size="12" font-weight="800" fill="#dc2626">−¥610</text>
      <text x="394" y="232" text-anchor="middle" font-size="11" fill="var(--ink-strong)">拼车运价</text>
      <rect x="448" y="156" width="60" height="56" rx="8" fill="#059669"/>
      <text x="478" y="148" text-anchor="middle" font-family="var(--font-num)" font-size="13.5" font-weight="900" fill="#059669">+¥78</text>
      <text x="478" y="232" text-anchor="middle" font-size="11" font-weight="700" fill="#059669">物理初评</text>
      <text x="36" y="256" font-size="11" fill="var(--muted)">物理初评 +¥78 落入边界精判带，自动交由八头异构集成层研判长期队列影响</text>
    </svg>`;
  }
  if (stepIdx === 3) {
    const votes = [
      ['L2 梯度树 · 深度 4 (a)', 49, '#059669'],
      ['L2 梯度树 · 深度 4 (b)', 44, '#059669'],
      ['L2 梯度树 · 深度 4 (c)', 47, '#0d9488'],
      ['L2 梯度树 · 深度 5', 54, '#0284c7'],
      ['L2 梯度树 · 深度 3', 39, '#0284c7'],
      ['L1 中位稳健树 · 深度 4', 42, '#7c3aed'],
      ['残差神经网络 · 头 1', 46, '#6d28d9'],
      ['残差神经网络 · 头 2', 43, '#6d28d9'],
    ];
    const rows = votes
      .map(([name, val, col], i) => {
        const y = 44 + i * 24;
        const w = (val / 60) * 214;
        return `<text x="20" y="${y + 13}" font-size="11" fill="var(--ink)">${name}</text>
          <rect x="176" y="${y + 2}" width="214" height="12" rx="6" fill="var(--line-soft)"/>
          <rect x="176" y="${y + 2}" width="${w.toFixed(1)}" height="12" rx="6" fill="${col}" fill-opacity="0.86"/>
          <text x="400" y="${y + 13}" font-family="var(--font-num)" font-size="11.5" font-weight="700" fill="var(--ink-strong)">+¥${val}</text>`;
      })
      .join('');
    return `<svg class="algo-sim-svg" viewBox="0 0 540 270" aria-label="步骤4 八头异构集成投票图">
      <text x="16" y="24" font-family="var(--font-serif)" font-size="13.5" font-weight="700" fill="var(--ink-strong)">八头异构集成残差投票（88 维严格因果特征输入）</text>
      ${rows}
      <rect x="444" y="54" width="84" height="170" rx="12" fill="rgba(5,150,105,0.09)" stroke="#059669" stroke-width="1.8"/>
      <text x="486" y="84" text-anchor="middle" font-size="10.5" fill="var(--muted)">物理初评</text>
      <text x="486" y="103" text-anchor="middle" font-family="var(--font-num)" font-size="14" font-weight="700" fill="var(--ink-strong)">+¥78</text>
      <text x="486" y="128" text-anchor="middle" font-size="10.5" fill="#7c3aed">八头修正</text>
      <text x="486" y="147" text-anchor="middle" font-family="var(--font-num)" font-size="14" font-weight="800" fill="#7c3aed">+¥46</text>
      <line x1="458" y1="162" x2="514" y2="162" stroke="var(--line)"/>
      <text x="486" y="184" text-anchor="middle" font-size="10.5" fill="#059669" font-weight="700">最终综合分</text>
      <text x="486" y="208" text-anchor="middle" font-family="var(--font-num)" font-size="18" font-weight="900" fill="#059669">+¥124</text>
      <text x="20" y="256" font-size="11" fill="var(--muted)">低方差 8 头集成（标准差仅 ±¥4.8），以无偏盈亏平衡线 &gt; 0 准入，精准过滤陷阱单</text>
    </svg>`;
  }
  if (stepIdx === 4) {
    return `<svg class="algo-sim-svg" viewBox="0 0 540 270" aria-label="步骤5 精确最大权独立集打包">
      <text x="16" y="24" font-family="var(--font-serif)" font-size="13.5" font-weight="700" fill="var(--ink-strong)">精确最大权独立集（MWIS）：消除同分钟站点冲突</text>
      <rect x="24" y="54" width="150" height="72" rx="12" fill="rgba(5,150,105,0.12)" stroke="#059669" stroke-width="2.4"/>
      <text x="38" y="78" font-size="12.5" font-weight="800" fill="#059669">✓ 候选 ① A➔B➔D</text>
      <text x="38" y="98" font-family="var(--font-num)" font-size="15" font-weight="900" fill="#059669">+¥124</text>
      <text x="38" y="116" font-size="10.5" fill="var(--muted)">占用站点：{A, B}</text>
      <rect x="196" y="142" width="150" height="72" rx="12" fill="rgba(239,68,68,0.06)" stroke="#dc2626" stroke-width="1.6" stroke-dasharray="5 3"/>
      <text x="210" y="166" font-size="12.5" font-weight="700" fill="#dc2626">✕ 候选 ② C➔B➔D</text>
      <text x="210" y="186" font-family="var(--font-num)" font-size="15" font-weight="800" fill="#dc2626">+¥110</text>
      <text x="210" y="204" font-size="10.5" fill="var(--muted)">与①冲突 B，与③冲突 C</text>
      <rect x="366" y="54" width="150" height="72" rx="12" fill="rgba(5,150,105,0.12)" stroke="#059669" stroke-width="2.4"/>
      <text x="380" y="78" font-size="12.5" font-weight="800" fill="#059669">✓ 候选 ③ C➔E➔D</text>
      <text x="380" y="98" font-family="var(--font-num)" font-size="15" font-weight="900" fill="#059669">+¥92</text>
      <text x="380" y="116" font-size="10.5" fill="var(--muted)">占用站点：{C, E}</text>
      <line x1="145" y1="126" x2="215" y2="145" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="4 3"/>
      <text x="150" y="148" font-size="10" fill="#dc2626" font-weight="700">冲突 B</text>
      <line x1="395" y1="126" x2="328" y2="145" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="4 3"/>
      <text x="355" y="148" font-size="10" fill="#dc2626" font-weight="700">冲突 C</text>
      <rect x="24" y="230" width="492" height="28" rx="8" fill="var(--surface)" stroke="var(--line)"/>
      <text x="270" y="248" text-anchor="middle" font-size="11.5" font-weight="700" fill="#059669">精确分支定界锁选 {① + ③} = +¥216，比冲突次优解 {②} (+¥110) 净多省 ¥106！</text>
    </svg>`;
  }
  return `<svg class="algo-sim-svg" viewBox="0 0 540 270" aria-label="步骤6 合法发车与在途容量锁闭环">
    <text x="16" y="24" font-family="var(--font-serif)" font-size="13.5" font-weight="700" fill="var(--ink-strong)">执行闭环：在途容量锁 + 抵站实装 + 官方零错凭证</text>
    <line x1="68" y1="112" x2="472" y2="112" stroke="#059669" stroke-width="3.5" class="algo-flow-dash"/>
    <circle cx="68" cy="112" r="24" fill="#059669"/>
    <text x="68" y="117" text-anchor="middle" font-size="13" font-weight="800" fill="#fff">A</text>
    <text x="68" y="76" text-anchor="middle" font-family="var(--font-num)" font-size="11.5" font-weight="700" fill="var(--ink-strong)">14:48 发车</text>
    <text x="68" y="152" text-anchor="middle" font-size="11" font-weight="700" fill="var(--ink)">装 260 箱</text>
    <text x="68" y="168" text-anchor="middle" font-size="10" fill="var(--muted)">剩余空位 340</text>
    <rect x="116" y="62" width="112" height="32" rx="8" fill="rgba(2,132,199,0.12)" stroke="#0284c7"/>
    <text x="172" y="82" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0284c7">🔒 写 B 园在途锁</text>
    <circle cx="270" cy="112" r="24" fill="#0284c7"/>
    <text x="270" y="117" text-anchor="middle" font-size="13" font-weight="800" fill="#fff">B</text>
    <text x="270" y="76" text-anchor="middle" font-family="var(--font-num)" font-size="11.5" font-weight="700" fill="var(--ink-strong)">15:06 抵站</text>
    <text x="270" y="152" text-anchor="middle" font-size="11" font-weight="700" fill="#0284c7">动态装 +292 箱</text>
    <text x="270" y="168" text-anchor="middle" font-size="10" fill="var(--muted)">余容 48 ➔ 评估 3 站</text>
    <circle cx="472" cy="112" r="24" fill="#0f766e"/>
    <text x="472" y="117" text-anchor="middle" font-size="13" font-weight="800" fill="#fff">D</text>
    <text x="472" y="76" text-anchor="middle" font-family="var(--font-num)" font-size="11.5" font-weight="700" fill="#059669">准时签收 ✓</text>
    <text x="472" y="152" text-anchor="middle" font-size="11" font-weight="800" fill="#059669">552/600 (92%)</text>
    <text x="472" y="168" text-anchor="middle" font-size="10" fill="var(--muted)">总运费 ¥610</text>
    <rect x="20" y="196" width="500" height="54" rx="10" fill="var(--surface)" stroke="rgba(5,150,105,0.35)"/>
    <text x="34" y="218" font-size="11.5" font-weight="700" fill="#059669">✓ 官方车次凭证已写入并通过 check_allocation 100% 校验</text>
    <text x="34" y="238" font-family="var(--font-mono)" font-size="10.5" fill="var(--muted)">route: A&gt;B&gt;D | boxes: 552/600 | cost: ¥610 (vs 直发 ¥1,000, 净省 ¥390) | 0 延误违约</text>
  </svg>`;
}

/* ============================================================================
   Section 3D: 31-Day Causal Timeline + 8-Head Polyak Damping Dual Diagrams
   ============================================================================ */
function renderTimelineSvg(v13) {
  const regs = v13?.regimes || [
    { label: 'Day 0', v13Rate: 0.02045 },
    { label: '首周余下', v13Rate: 0.02934 },
    { label: '第 2 周', v13Rate: 0.03509 },
    { label: '第 3 周', v13Rate: 0.04067 },
    { label: '第 4 周', v13Rate: 0.04127 },
    { label: '月末', v13Rate: 0.04041 },
  ];
  const pts = [
    { x: 56, label: 'D0', rate: (regs[0]?.v13Rate || 0.02045) * 100, dy: -10 },
    { x: 140, label: 'W1余', rate: (regs[1]?.v13Rate || 0.02934) * 100, dy: -10 },
    { x: 234, label: 'W2', rate: (regs[2]?.v13Rate || 0.03509) * 100, dy: -10 },
    { x: 332, label: 'W3', rate: (regs[3]?.v13Rate || 0.04067) * 100, dy: 16 },
    { x: 432, label: 'W4', rate: (regs[4]?.v13Rate || 0.04127) * 100, dy: -10 },
    { x: 494, label: '月末', rate: (regs[5]?.v13Rate || 0.04041) * 100, dy: 16 },
  ];
  const yOf = v => 192 - (v / 5.0) * 124;
  const poly = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${yOf(p.rate).toFixed(1)}`).join(' ');
  const area = `${poly} L${pts.at(-1).x} 192 H${pts[0].x} Z`;
  const marks = [
    [76, 'D1'],
    [108, 'D2'],
    [156, 'D4'],
    [196, 'D7'],
    [234, 'D10'],
    [284, 'D14'],
    [354, 'D21'],
    [456, 'D28'],
  ];
  return `<svg class="algo-diag-svg" viewBox="0 0 536 254" role="img" aria-label="31天零历史严格因果在线进化时间轴">
    <defs>
      <linearGradient id="algoEvoArea" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#10b981" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="#10b981" stop-opacity="0.02"/>
      </linearGradient>
    </defs>
    ${[1, 2, 3, 4]
      .map(v => `<line x1="42" y1="${yOf(v).toFixed(1)}" x2="516" y2="${yOf(v).toFixed(1)}" stroke="var(--chart-grid)" stroke-dasharray="3 4"/><text x="36" y="${(yOf(v) + 4).toFixed(1)}" text-anchor="end" font-family="var(--font-num)" font-size="10" fill="var(--muted)">${v}%</text>`)
      .join('')}
    <rect x="42" y="${yOf(4.24).toFixed(1)}" width="474" height="${(yOf(4.10) - yOf(4.24)).toFixed(1)}" fill="rgba(124,58,237,0.14)"/>
    <text x="48" y="${(yOf(4.24) - 6).toFixed(1)}" text-anchor="start" font-size="10" font-weight="700" fill="#7c3aed">稳态因果理论上限 ~4.12%–4.20%</text>
    <line x1="392" y1="34" x2="392" y2="192" stroke="#dc2626" stroke-width="1.6" stroke-dasharray="5 3"/>
    <rect x="332" y="10" width="184" height="20" rx="6" fill="rgba(220,38,38,0.10)"/>
    <text x="424" y="24" text-anchor="middle" font-size="10" font-weight="700" fill="#dc2626">8/25 截断审计：826,219 趟 0 差</text>
    <path d="${area}" fill="url(#algoEvoArea)"/>
    <path d="${poly}" fill="none" stroke="#059669" stroke-width="2.8"/>
    ${pts
      .map(
        p => `<circle cx="${p.x}" cy="${yOf(p.rate).toFixed(1)}" r="4.5" fill="#059669" stroke="var(--surface)" stroke-width="1.8"/>
          <text x="${p.x}" y="${(yOf(p.rate) + p.dy).toFixed(1)}" text-anchor="middle" font-family="var(--font-num)" font-size="10.5" font-weight="800" fill="var(--ink-strong)">+${p.rate.toFixed(2)}%</text>`,
      )
      .join('')}
    <line x1="42" y1="192" x2="516" y2="192" stroke="var(--line)"/>
    ${marks
      .map(
        ([x, lbl]) => `<line x1="${x}" y1="192" x2="${x}" y2="199" stroke="#0284c7" stroke-width="1.8"/>
          <text x="${x}" y="213" text-anchor="middle" font-family="var(--font-num)" font-size="9.5" font-weight="700" fill="#0284c7">${lbl}</text>`,
      )
      .join('')}
    <text x="42" y="236" font-size="10.6" fill="var(--muted)">蓝色刻度为 8 个严格因果在线迭代检查点：D1/D2 快速冷启动建网 ➔ D4 起升级持续阻尼三阶迭代</text>
  </svg>`;
}

function renderEnsembleSvg() {
  const heads = [
    ['L2树·深4a', '19%', '#059669'],
    ['L2树·深4b', '17%', '#059669'],
    ['L2树·深4c', '14%', '#0d9488'],
    ['L2树·深5', '12%', '#0284c7'],
    ['L2树·深3', '9%', '#0284c7'],
    ['L1中位树', '13%', '#7c3aed'],
    ['残差网 1', '9%', '#6d28d9'],
    ['残差网 2', '7%', '#6d28d9'],
  ];
  const boxes = heads
    .map(([nm, wt, col], i) => {
      const colIdx = i % 2;
      const rowIdx = Math.floor(i / 2);
      const x = 18 + colIdx * 116;
      const y = 38 + rowIdx * 42;
      return `<rect x="${x}" y="${y}" width="106" height="32" rx="7" fill="var(--surface)" stroke="${col}" stroke-width="1.3"/>
        <text x="${x + 8}" y="${y + 20}" font-size="10.5" font-weight="700" fill="var(--ink-strong)">${nm}</text>
        <text x="${x + 98}" y="${y + 20}" text-anchor="end" font-family="var(--font-num)" font-size="10.5" font-weight="800" fill="${col}">${wt}</text>`;
    })
    .join('');

  return `<svg class="algo-diag-svg" viewBox="0 0 536 254" role="img" aria-label="八头多深度异构集成与信赖域阻尼三阶融合架构">
    <text x="18" y="22" font-size="11.5" font-weight="700" fill="var(--ink-strong)">① 八头多深度异构集成（88 维严格因果输入）</text>
    ${boxes}
    <path d="M 244 118 H 276" stroke="var(--teal)" stroke-width="2.2"/>
    <polygon points="282,118 274,113 274,123" fill="var(--teal)"/>
    <rect x="284" y="34" width="234" height="74" rx="11" fill="rgba(2,132,199,0.07)" stroke="#0284c7" stroke-width="1.4"/>
    <text x="298" y="56" font-size="11.5" font-weight="700" fill="#0284c7">② 混合蒸馏代理（9 微秒/次）</text>
    <text x="298" y="75" font-size="10.8" fill="var(--ink)">65% 编译梯度树 + 35% 残差神经网络</text>
    <text x="298" y="94" font-size="10.5" fill="var(--muted)">加速再生耦合反事实双轨采样 15×</text>
    <path d="M 401 108 V 126" stroke="#7c3aed" stroke-width="2"/>
    <polygon points="401,132 396,124 406,124" fill="#7c3aed"/>
    <rect x="284" y="134" width="234" height="74" rx="11" fill="rgba(5,150,105,0.08)" stroke="#059669" stroke-width="1.8"/>
    <text x="298" y="156" font-size="11.5" font-weight="800" fill="#059669">③ 信赖域阻尼三阶融合（Polyak）</text>
    <text x="298" y="176" font-family="var(--font-num)" font-size="12" font-weight="800" fill="var(--ink-strong)">V_deploy = 0.35·PI₂ + 0.65·PI₃</text>
    <text x="298" y="195" font-size="10.5" fill="var(--muted)">锁住二阶锚点，彻底抑制三阶定点过冲</text>
    <text x="18" y="236" font-size="10.6" fill="var(--muted)">纯 NumPy 编译推理零外部黑盒依赖：树模型抓突变阈值 + 残差网抓连续斜率 + L1 锚点抗离群噪点</text>
  </svg>`;
}

/* ============================================================================
   Section 4: Complete 14-Generation R&D Lineage Provenance Table
   ============================================================================ */
function renderLineageTable(v13) {
  const all = v13?.fullLineage || [];
  const filtered = all.filter(item => {
    if (state.linFilter === 'certified') return item.certified;
    if (state.linFilter === 'physics') return item.stageGroup.includes('基线') || item.stageGroup.includes('物理');
    if (state.linFilter === 'neural') return item.stageGroup.includes('神经') || item.stageGroup.includes('在线') || item.stageGroup.includes('极限');
    return true;
  });
  const rows = filtered
    .map(item => {
      const trCls = item.isChampion ? 'is-champ' : item.isCeiling ? 'is-ceil' : '';
      const bCls = item.isChampion ? 'is-champ' : item.isCeiling ? 'is-ceil' : '';
      const scopeTag = item.certified ? tag(item.scope) : item.isCeiling ? tag(item.scope, 'amber') : tag(item.scope, 'gray');
      return `<tr class="${trCls}">
        <td><span class="algo-ver-badge ${bCls}">${esc(item.version)}</span><small class="cell-sub">${esc(item.stageGroup)}</small></td>
        <td><b>${esc(item.fullName)}</b></td>
        <td>${esc(item.problemSolved)}</td>
        <td>${esc(item.breakthrough)}</td>
        <td><b>${esc(item.metricText)}</b><div style="margin-top:4px">${scopeTag}</div></td>
      </tr>`;
    })
    .join('');
  return table(['代数与阶段', '算法完整名称', '直击核心痛点', '较上代关键进步机制', '实测成绩与核验口径'], rows, 'algo-lin-table');
}

function buildHtml(v13) {
  const s = v13.summary;
  const cert = v13.certification;
  const cs = v13.ceilingStudy;
  const curStep = MICRO_STEPS[state.simStep] || MICRO_STEPS[0];

  return `
  <!-- Flagship Editorial Hero -->
  <section class="algo-hero">
    <div class="algo-hero-top">
      <span class="algo-kicker">${icon('cpu', true)}FREIGHTWISE 核心算法深度剖析 · 零泄露神经运筹求解引擎（Neural-OR）</span>
      <span class="tag">封箱定稿：V13 双认证冠军 · ${cert.checkAllocation.passed}/${cert.checkAllocation.total} 零错 · 截断 ${fmt(cert.compareTruncated.comparedTrips)} 趟 0 差</span>
    </div>
    <h2 class="algo-hero-title">以因果概率预测为眼、运筹精确求解为骨、在线自进化为脑的跨园拼车引擎</h2>
    <p class="algo-hero-sub">直击跨园转运“<b>盲拼暴亏 −47.6%</b>、<b>静态规则天花板薄 +0.72%</b>、<b>离线模型易泄露</b>”三大核心痛点，本作品在不依赖任何历史先验的严格因果条件下，将全月 9 档均省推升至 <b>+${(s.meanSavingsRate * 100).toFixed(4)}%</b>（原主线 <b>${s.multipleOverAdaptive.toFixed(2)}×</b>，累计净省 <b>${moneyPhrase(s.totalSavings)}</b>），经 EVPI 全知信息价值审计证实已兑现因果在线理论前沿 <b>${cs.v13CaptureRatioPct[0]}%–${cs.v13CaptureRatioPct[1]}%</b>。</p>
    <div class="algo-hero-metrics">
      <div class="algo-metric is-champ">
        <small>全月九档平均净节约率 (8/1–31)</small>
        <strong>+${(s.meanSavingsRate * 100).toFixed(4)}%</strong>
        <span>累计净省 ${moneyPhrase(s.totalSavings)} · 原主线 ${s.multipleOverAdaptive.toFixed(2)}×</span>
      </div>
      <div class="algo-metric">
        <small>全分组无负损鲁棒性 (19 组 × 9 档)</small>
        <strong>${s.groupPositivity.positive} / ${s.groupPositivity.total}</strong>
        <span>100% 零负损 · 核心 6 档 114/114 全正</span>
      </div>
      <div class="algo-metric">
        <small>严格零泄露实时后 10 天 / 离线 W4</small>
        <strong>+${(s.liveHoldoutMeanRate * 100).toFixed(3)}%</strong>
        <span>离线冻结 W4 达 +${((v13.holdoutOffline?.week4MeanRate || 0) * 100).toFixed(3)}%</span>
      </div>
      <div class="algo-metric">
        <small>因果信息天花板兑现度 (EVPI 审计)</small>
        <strong>${cs.v13CaptureRatioPct[0]}%–${cs.v13CaptureRatioPct[1]}%</strong>
        <span>全知差距约 ${cs.evpiIrreducibleSharePct}% 属不可预测随机性</span>
      </div>
    </div>
    <div class="algo-hero-actions">
      <button type="button" class="btn primary" data-algo-scroll="algoArchSec">${icon('grid', true)}① 整体求解架构图 ↓</button>
      <button type="button" class="btn" data-algo-scroll="algoInnoSec">${icon('flag', true)}② 五大核心创新提炼 ↓</button>
      <button type="button" class="btn" data-algo-scroll="algoVizSec">${icon('bars', true)}③ 归因瀑布与可视化沙盘 ↓</button>
      <button type="button" class="btn" data-algo-scroll="algoLineageSec">${icon('trend', true)}④ 完整 14 代研发演进 ↓</button>
      <button type="button" class="btn" data-copy-repro>${icon('shield', true)}复制官方一键双认证复跑命令</button>
    </div>
  </section>

  <!-- Section 1: Multi-Layer Interactive Solver Architecture Blueprint -->
  <section class="panel bento-spot section" id="algoArchSec">
    ${panelHead(
      '一、作品算法整体求解架构图（点击任意求解层展开深度解剖）',
      '纵向贯通「双源数据底座 ➔ 实时三层在线求解域 ➔ 无冲突现场执行与双认证输出」，右侧由单向时间防火墙隔离「周期因果自进化引擎」并通过紫线闭环反哺进化',
      tag(`当前解剖：模块 ${ARCH_MODULES[state.activeStage].num}`),
    )}
    <div class="algo-arch-tabs" id="algoArchTabs" role="tablist" aria-label="架构模块快捷选择">
      ${ARCH_MODULES.map(
        (m, i) => `<button type="button" class="algo-arch-tab ${i === state.activeStage ? 'on' : ''}" data-algo-stage="${i}"><b>${m.num}</b>${esc(m.tabLabel.slice(3))}</button>`,
      ).join('')}
    </div>
    <div id="algoArchSvgHost">${renderArchBlueprintSvg(state.activeStage)}</div>
    <div id="algoStageInspHost">${renderStageInspector(state.activeStage)}</div>
  </section>

  <!-- Section 2: Five Distilled Core Innovations -->
  <section class="panel bento-spot section" id="algoInnoSec">
    ${panelHead(
      '二、本作品五大核心算法创新深度提炼',
      '围绕跨园转运“盲拼必亏、贪心次优、跨小时队列冲突、在线过冲与历史泄露”五大难题，逐一总结本作品的原创求解突破与实测量化贡献',
      tag('5 大核心机理创新 · 全部实测闭环'),
    )}
    ${renderInnovationsGrid()}
  </section>

  <!-- Section 3: Multi-Dimensional Visualizations -->
  <div id="algoVizSec" class="algo-dual-grid section">
    <section class="panel bento-spot">
      ${panelHead('三 · 可视化 ①：五大创新层净节约贡献瀑布归因图', '清晰拆解从 +0.718% 主线基线一路跃升至 +3.648% 的每一段实测增量来源', tag('官方双认证实时驱动'))}
      ${renderWaterfallSvg(v13)}
    </section>
    <section class="panel bento-spot">
      ${panelHead('三 · 可视化 ②：因果前沿兑现度与 EVPI 理论边界分解', '用全知信息价值审计直观呈现“为何已达因果极限 97%–98.5% 并果断封箱”', tag('理论边界科学证明'))}
      ${renderEvpiSvg(v13)}
    </section>
  </div>

  <!-- Section 3C: Interactive 6-Step Single-Minute Decision Walkthrough -->
  <section class="panel bento-spot section" id="algoMicroSim">
    ${panelHead(
      '三 · 可视化 ③：单分钟微观决策 6 步交互沙盘（亲眼见证一次拼车如何诞生）',
      '点击下方步骤或「自动逐步演示」，直观透视从月台刷入、概率分布预测、非对称报童初评、八头投票到独立集去冲突与合法发车的全链路动作',
      `<button type="button" class="btn ${state.simPlaying ? 'primary' : ''}" data-algo-play>${state.simPlaying ? '⏸ 暂停演示' : '▶ 自动逐步演示'}</button>`,
    )}
    <div class="algo-step-bar" id="algoStepBar">
      ${MICRO_STEPS.map(
        (m, i) => `<button type="button" class="algo-step-pill ${i === state.simStep ? 'on' : ''}" data-algo-step="${i}">
          <small>STEP ${m.step}</small>
          <b>${esc(m.shortTitle || m.title)}</b>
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
  </section>

  <!-- Section 3D: Dual Online Evolution & 8-Head Damped Fusion Diagrams -->
  <div class="algo-dual-grid section">
    <section class="panel bento-spot">
      ${panelHead('三 · 可视化 ④：31 天零历史在线因果进化时间轴', '无需任何外部历史，随业务数据自然流入逐周收敛并严格通过 8/25 截断审计', tag('8 个严格因果检查点'))}
      ${renderTimelineSvg(v13)}
    </section>
    <section class="panel bento-spot">
      ${panelHead('三 · 可视化 ⑤：八头多深度异构集成与信赖域阻尼融合', '微秒级蒸馏代理支撑再生耦合采样，Polyak 阻尼锚点彻底根治在线策略过冲', tag('纯 NumPy · 零黑盒依赖'))}
      ${renderEnsembleSvg()}
    </section>
  </div>

  <!-- Section 4: Full 14-Generation Algorithm Lineage Table -->
  <section class="panel bento-spot section" id="algoLineageSec">
    ${panelHead(
      '四、研发实证溯源：完整 14 代算法演进全谱系（V0 基线 → V1–V13 逐代进化 → V14 边界封箱）',
      '每一代均完整列明中文全称、直击痛点、核心机理突破与如实标注的核验口径，清晰还原作品算法从 +0.718% 一步步演化至 +3.6481% 的完整科研脉络',
      `<div class="algo-lin-filters" role="tablist" aria-label="代数筛选">
        <button type="button" class="algo-lin-btn ${state.linFilter === 'all' ? 'on' : ''}" data-lin-filter="all">全部 15 阶段</button>
        <button type="button" class="algo-lin-btn ${state.linFilter === 'certified' ? 'on' : ''}" data-lin-filter="certified">全月官方核验 (8)</button>
        <button type="button" class="algo-lin-btn ${state.linFilter === 'physics' ? 'on' : ''}" data-lin-filter="physics">基线与物理筑基 (V0–V6)</button>
        <button type="button" class="algo-lin-btn ${state.linFilter === 'neural' ? 'on' : ''}" data-lin-filter="neural">神经运筹与封箱 (V7–V14)</button>
      </div>`,
    )}
    <div id="algoLineageHost">${renderLineageTable(v13)}</div>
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
  if (tagEl) tagEl.textContent = `当前解剖：模块 ${ARCH_MODULES[state.activeStage].num}`;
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
    playBtn.textContent = state.simPlaying ? '⏸ 暂停演示' : '▶ 自动逐步演示';
  }
}

async function load() {
  const req = ++state.req;
  try {
    state.v13 = await loadV13();
    if (req !== state.req || currentId() !== 'algorithm') return;
    if (!state.v13) throw new Error('尚未检测到核心算法核验快照（/api/v13）');
    paint();
    const cert = state.v13.certification;
    const meta = document.querySelector('#pageMeta');
    if (meta) {
      meta.innerHTML = `<span>${icon('cpu', true)}零泄露神经运筹求解引擎（封箱版 V13）</span><span>${icon('shield', true)}官方逐车 ${cert.checkAllocation.passed}/${cert.checkAllocation.total}（${fmt(cert.checkAllocation.totalTrips)} 趟）· 截断 ${fmt(cert.compareTruncated.comparedTrips)} 趟 0 差异</span>`;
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
  const body = document.querySelector('#algoBody');
  if (body) body.innerHTML = loading('正在重试装载算法快照');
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
    }, 3200);
  }
});

on('click', '[data-lin-filter]', el => {
  if (currentId() !== 'algorithm') return;
  state.linFilter = el.dataset.linFilter || 'all';
  document.querySelectorAll('[data-lin-filter]').forEach(b => b.classList.toggle('on', b.dataset.linFilter === state.linFilter));
  const host = document.querySelector('#algoLineageHost');
  if (host && state.v13) host.innerHTML = renderLineageTable(state.v13);
});

on('click', '[data-algo-scroll]', el => {
  if (currentId() !== 'algorithm') return;
  const target = document.getElementById(el.dataset.algoScroll);
  if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

on('click', '[data-copy-repro]', async el => {
  if (currentId() !== 'algorithm') return;
  const cmd = state.v13?.reproducibility?.quickCertifyCommand || 'python3 simulation/run.py --policy v13 --waits 60 --output out_v13';
  try {
    await navigator.clipboard.writeText(cmd);
    el.textContent = '✓ 已复制官方一键双认证命令';
    setTimeout(() => {
      el.innerHTML = `${icon('shield', true)}复制官方一键双认证复跑命令`;
    }, 2200);
  } catch {
    window.prompt('复制以下官方双认证复跑命令：', cmd);
  }
});

export default {
  id: 'algorithm',
  render() {
    return `${pageHeader(
      '面向跨园转运的零泄露神经运筹求解框架：系统剖析整体求解架构、五大核心机理创新与多维实测可视化。',
    )}<div id="algoBody">${loading('正在装载作品算法深度剖析与双认证实测快照')}</div>`;
  },
  mount() {
    stopSimPlay();
    load();
  },
  unmount() {
    stopSimPlay();
  },
};
