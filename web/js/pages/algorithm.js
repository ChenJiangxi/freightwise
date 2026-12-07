// 作品算法深度剖析 (#algorithm)
// Structured judge-facing deep dive:
//   1. Flagship Hero (unified Neural-OR engine positioning + live /api/v13 certified metrics)
//   2. Multi-Layer Interactive Solver Architecture Blueprint (4 tiers + clickable 5-module inspector)
//   3. Five Distilled Core Scientific Innovations (Pain Point vs Breakthrough + Verified Quantitative Proof)
//   4. Multi-Dimensional Visual Analytics (Innovation Waterfall Attribution, Oracle Arrival Comparison,
//      Interactive 6-Step Single-Minute Micro-Decision Sandbox, 31-Day Online Evolution & 8-Head Damped Fusion)
//   5. Complete 14-Generation R&D Lineage Provenance Table (V0 → V1–V13 ★ → W3 Oracle)

import { loadV13 } from '../core/api.js';
import { bindChartTooltips, bindSpotlightCards } from '../core/charts.js';
import { describeCertification } from '../core/context.js';
import { on } from '../core/events.js';
import { esc, fmt, moneyPhrase, signedRate } from '../core/format.js';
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
      '首日消除视野截断负偏置并引入多尺度保质量传送带流率，首周早期激活近因差分以防跨周末污染，同时在锚点视野间做保率线性插值',
      '同步拟合异方差波动率与零到达概率模型，使下游运筹层能直接做精确期望积分而非盲目拍脑袋',
    ],
    guard: '所有回归与缩放系数仅在严格早于当前检查点的历史完成窗口拟合；8/25 历史截断比对记录的车次一致。',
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
      '按时效分机制释放动作空间：短时效（≤60′）启用局部安全拆装；中高时效（≥80′）全面解锁可执行三站预约（含二三站时效核验与对称在途占容锁）、批对齐主站拆分与在途动态延伸（最多 4 站）',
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
      '以“物理初评 + 长期价值残差”的神经运筹混合结构运行：在 88 维严格因果特征（全面激活含在途延伸潜力、枢纽活跃度与线路异方差乘子在内的全量槽位）上，由 6 棵多深度梯度树与 2 个样本加权残差网输出长期队列影子价修正',
      '引入树网分歧与全方差分解的不确定度估计，在紧时效区间（≤80′）对负物理初评投机单施加温和下置信界（LCB）风险保护，达成全月 171/171 分组零负损',
      '针对同分钟共享站点的候选冲突图，运行精确最大权独立集（Exact MWIS）分支定界求解全局最优互不冲突派车组合（< 0.05 ms）',
    ],
    guard: '按目的园、货类和等待档位汇总收益；逐车约束与费用以官方复算结果为准。',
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
      '输出：经信赖域阻尼融合的新一代感知系数与八头集成网络，以及用于官方逐车检查和截断对照的排车明细',
    ],
    mechanism: [
      '全程零外部历史（无需 --history），采用「热月台零黑洞采样窗」（预热前序队列并无缝衔接晚高峰 20:00–24:00 样本），在 D0.5 / D1 / D2 / D3 / D5 / D7 / D10 / D14 / D21 / D28 严格因果检查点持续进化',
      '将八头集成做决策边界聚焦蒸馏为微秒级混合代理（65% 编译树 + 35% 残差网），在历史流上执行含在途车辆与预约锁判等的精确枢纽再生耦合反事实双轨推演（拼 vs 不拼直至状态完全重合）',
      '通过信赖域阻尼融合（0.35 × 二阶锚点 + 0.65 × 三阶精修）平滑价值模型更新，彻底杜绝高阶策略迭代过冲',
    ],
    guard: '训练仅使用检查点前的历史窗。指定截断点的前缀一致性与逐车复算状态由结果快照提供。',
  },
];

const CORE_INNOVATIONS = [
  {
    num: '01',
    layer: '感知机制创新',
    badge: '无偏冷启动 · 热月台零黑洞采样',
    title: '基于物理质量守恒的无偏冷启动概率短临预测与热月台衔接',
    before: '传统规则仅凭静态在库箱数拍板，或只做单点均值预测；零历史冷启动首日存在视野截断负偏置，且常规日切采样窗会丢失晚高峰 20:00–24:00 的高价值拼车样本。',
    after: '利用上游完工与月台到达 1:1 物理质量守恒，在首日修复视野截断偏置、首周早期激活近因差分并做锚点保率插值；配合「热月台零黑洞滚动窗」无损衔接晚高峰样本与 D0.5/D1/D3/D5 早期检查点。',
    proof: '全档预测 WMAPE 进一步下降，使下游运筹决策从首日起即拥有低偏差、全分布的概率感知底座。',
  },
  {
    num: '02',
    layer: '运筹建模创新',
    badge: '扭转盲拼 −47.6% 暴亏 · ΔT≥80′ 三站兑现率跃升至 90%+',
    title: '非对称报童防误拆门控 × 可执行动态多站与批对齐拆分空间',
    before: '“有货就拼”把原本可自然满载直发的整车强行拆散导致暴亏 −47.6%；而朴素三站预约未校验二三站余时与在途占容，导致大量预约在抵第二站后作废，且高时效段缺乏精准主站拆分。',
    after: '以截断正态解析期望与非对称报童门控严防误拆满载车；在 ΔT≥80′ 全面上线三项物理可行性预检与对称在途占容锁（rsv_inc），将预约三站兑现率推升至 90% 以上，并叠加按真实余时校准的批对齐主站拆分。',
    proof: '仅凭物理动作空间与可行性闭环即在中高时效档位释放大幅纯增益，成为全月突破 3.82%+ 的核心支柱。',
  },
  {
    num: '03',
    layer: '组合优化创新',
    badge: '同一分钟的已评分候选全集',
    title: '同一分钟的精确最大权无冲突组合',
    before: '同一决策分钟内多条候选路线争抢同一个途经站点时，逐条贪心排序往往因先选了一条局部高分路线，而同时堵死两条总收益高得多的互不冲突路线。',
    after: '对当前分钟通过估值门控的候选按取货站点建立冲突约束，使用动态规划选择总分最高的无冲突组合。指定的第三站也参与同一分钟的冲突检测。',
    proof: '最优性对应当前分钟的候选及其评分。后续到货和在途装载仍由后续决策处理。',
  },
  {
    num: '04',
    layer: '神经运筹创新',
    badge: '精确在途耦合 · 边界聚焦蒸馏 · 171/171 零负损',
    title: '精确枢纽再生耦合评估 × 边界聚焦八头异构集成与紧时效风险门控',
    before: '局部物理公式看不见跨小时队列连锁反应，而简化耦合判等忽略在途车辆与预约锁差异；同时全量均匀采样容易淹没小枢纽与临界边界样本，紧时效档位易受价值估计方差干扰。',
    after: '升级含在途车次与预约占容锁的精确枢纽耦合，叠加分组幂律分层采样、决策边界聚焦蒸馏、样本加权残差网与 13 维结构特征激活，并在 ΔT≤80′ 施加基于全方差分解的投机下置信界（LCB）保护。',
    proof: '实现 9 档 × 19 组共 171/171 分组档位 100% 零负损，并与冷启动与多站动作空间产生超线性正交协同。',
  },
  {
    num: '05',
    layer: '在线更新与全知到货对照',
    badge: '严格零外部历史 · 官方 9/9 双认证',
    title: '零外部历史信赖域阻尼三阶在线自进化与第 3 周全知到货对照',
    before: '离线训练依赖外部历史难以规避未来泄露嫌疑；而严格零历史在线场景下，激进的高阶策略迭代（PI-3）在样本积累早期极易过冲震荡，甚至出现“越迭代越差”。',
    after: '以 Polyak 阻尼融合二阶与三阶价值模型，全月仅回看严格过去的已结束历史窗口滚动更新，并用第 3 周全知到货对照与 8/22 离线冻结留出独立检验泛化边界。',
    proof: '当前终版 8 月全月 9/9 档均通过官方逐车复算与 8/25 截断 0 差异双认证，并同步完成同引擎冻结留出与第 3 周全知对照。',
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
    desc: '提取 88 维严格因果特征（全面激活含在途延伸潜力、枢纽活跃度与线路异方差乘子在内的全量槽位），输入八头多深度异构集成网络。8 个模型一致看好该单能避免 B 园后续产生低载尾车，给出长期残差修正 +¥46（全方差分歧度仅 ±¥4.8，紧时效 LCB 安全门控放行），最终综合得分 +¥124 > 0！',
    kvs: [
      ['6 棵多深度 GBDT 投票', '+¥39 ~ +¥54'],
      ['2 个样本加权残差网', '+¥46 / +¥43'],
      ['八头长期修正 / 分歧度', '+¥46（±¥4.8 稳健）'],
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
    desc: '14:48 准点发出 A→B→D 集货车（实装 A 园 260 箱），实时向 B 园写入「15:06 抵达 · 余容 340 箱」对称在途占容锁防重复派车；15:06 抵 B 园后动态装走当下全部合法在库 292 箱（总装 552/600 箱），中高时效档位（ΔT≥80′）自动同步核验二三站余时与在途占容锁完成高兑现三站联运（90%+），最终写入官方车次表。',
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
  const swOf = idx => (isAct(idx) ? 2.4 : 1.25);
  const filtOf = idx => (isAct(idx) ? 'url(#algoActiveGlow)' : 'url(#algoCardShadow)');

  return `<svg class="algo-arch-svg" viewBox="0 0 1180 510" role="group" aria-label="作品神经运筹整体求解架构图">
    <defs>
      <filter id="algoCardShadow" x="-6%" y="-8%" width="112%" height="122%">
        <feDropShadow dx="0" dy="3" stdDeviation="4.5" flood-color="#0f172a" flood-opacity="0.06"/>
      </filter>
      <filter id="algoActiveGlow" x="-8%" y="-10%" width="116%" height="126%">
        <feDropShadow dx="0" dy="6" stdDeviation="7" flood-color="#059669" flood-opacity="0.22"/>
      </filter>
      <linearGradient id="agSky" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#0284c7"/><stop offset="100%" stop-color="#38bdf8"/></linearGradient>
      <linearGradient id="agTeal" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#0d9488"/><stop offset="100%" stop-color="#2dd4bf"/></linearGradient>
      <linearGradient id="agEmer" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#059669"/><stop offset="100%" stop-color="#34d399"/></linearGradient>
      <linearGradient id="agViol" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#7c3aed"/><stop offset="100%" stop-color="#a78bfa"/></linearGradient>
      <linearGradient id="agAmbr" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#d97706"/><stop offset="100%" stop-color="#fbbf24"/></linearGradient>
      <linearGradient id="agOnlineBg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#059669" stop-opacity="0.055"/>
        <stop offset="100%" stop-color="#0284c7" stop-opacity="0.03"/>
      </linearGradient>
      <linearGradient id="agCertBg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#059669" stop-opacity="0.14"/>
        <stop offset="100%" stop-color="#0d9488" stop-opacity="0.08"/>
      </linearGradient>
      <marker id="mkTeal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#0d9488"/>
      </marker>
      <marker id="mkViol" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#7c3aed"/>
      </marker>
      <marker id="mkEmer" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#059669"/>
      </marker>
    </defs>

    <!-- ========== LEFT STRUCTURAL TIER RAIL ========== -->
    <rect x="12" y="14" width="32" height="88" rx="9" fill="rgba(2,132,199,0.09)" stroke="rgba(2,132,199,0.28)"/>
    <text x="28" y="58" text-anchor="middle" font-size="11" font-weight="700" fill="#0284c7" writing-mode="tb">数据底座</text>

    <rect x="12" y="122" width="32" height="274" rx="9" fill="rgba(5,150,105,0.09)" stroke="rgba(5,150,105,0.28)"/>
    <text x="28" y="259" text-anchor="middle" font-size="11" font-weight="700" fill="#059669" writing-mode="tb">三层在线求解域</text>

    <rect x="12" y="422" width="32" height="74" rx="9" fill="rgba(124,58,237,0.09)" stroke="rgba(124,58,237,0.28)"/>
    <text x="28" y="459" text-anchor="middle" font-size="11" font-weight="700" fill="#6d28d9" writing-mode="tb">执行交付</text>

    <!-- ========== TIER 1: Dual-Source Data Foundation + Causal Firewall ========== -->
    <g class="${nodeCls(0)}" data-algo-stage="0" role="button" tabindex="0" aria-label="01 双源数据接入与物理质量守恒底座" filter="${filtOf(0)}">
      <rect class="algo-node-bg" x="56" y="14" width="794" height="88" rx="14" fill="var(--surface)" stroke="${strokeOf(0, 'var(--line)')}" stroke-width="${swOf(0)}"/>
      <rect x="56" y="14" width="794" height="5" rx="2.5" fill="url(#agSky)"/>
      <rect x="72" y="27" width="30" height="20" rx="6" fill="rgba(2,132,199,0.14)"/>
      <text x="87" y="41" text-anchor="middle" font-family="var(--font-num)" font-size="11" font-weight="700" fill="#0284c7">01</text>
      <text x="112" y="42" font-family="var(--font-serif)" font-size="14.5" font-weight="700" fill="var(--ink-strong)">双源实时数据接入与物理质量守恒底座</text>
      <text x="834" y="41" text-anchor="end" font-size="11" fill="var(--muted)">19 组「目的园 × 货类」硬隔离 · 事件驱动最小堆</text>
      <!-- 3 Data Source Chips -->
      <rect x="72" y="56" width="244" height="33" rx="8" fill="var(--surface-soft)" stroke="var(--line-soft)"/>
      <text x="194" y="76.5" text-anchor="middle" font-size="11.2" font-weight="600" fill="var(--ink)">月台入库明细 · 149.4万行 FIFO</text>
      <rect x="328" y="56" width="252" height="33" rx="8" fill="var(--surface-soft)" stroke="var(--line-soft)"/>
      <text x="454" y="76.5" text-anchor="middle" font-size="11.2" font-weight="600" fill="var(--ink)">上游完工流水 · 166万行守恒脉冲</text>
      <rect x="592" y="56" width="242" height="33" rx="8" fill="var(--surface-soft)" stroke="var(--line-soft)"/>
      <text x="713" y="76.5" text-anchor="middle" font-size="11.2" font-weight="600" fill="var(--ink)">路网运价容限 · 158路段 / 67园特例</text>
    </g>

    <!-- Top-Right Causal Firewall Banner -->
    <g filter="url(#algoCardShadow)">
      <rect x="872" y="14" width="294" height="88" rx="14" fill="rgba(217,119,6,0.07)" stroke="#d97706" stroke-width="1.4" stroke-dasharray="6 3"/>
      <rect x="942" y="24" width="154" height="20" rx="10" fill="rgba(217,119,6,0.14)"/>
      <text x="1019" y="38" text-anchor="middle" font-size="10.8" font-weight="700" fill="#b45309">CAUSAL TIME FIREWALL</text>
      <text x="1019" y="61" text-anchor="middle" font-family="var(--font-serif)" font-size="14" font-weight="700" fill="var(--ink-strong)">严格单向时间防火墙</text>
      <text x="1019" y="83" text-anchor="middle" font-size="11" fill="#b45309">t 时刻仅可见 ≤ t 历史 · 零外部历史零泄露</text>
    </g>

    <!-- Downward Bus Arrows: Tier 1 -> Tier 2 -->
    <line x1="190" y1="102" x2="190" y2="150" stroke="#0d9488" stroke-width="2" class="algo-flow-dash" marker-end="url(#mkTeal)"/>
    <line x1="454" y1="102" x2="454" y2="150" stroke="#0d9488" stroke-width="2" class="algo-flow-dash" marker-end="url(#mkTeal)"/>
    <line x1="718" y1="102" x2="718" y2="150" stroke="#0d9488" stroke-width="2" class="algo-flow-dash" marker-end="url(#mkTeal)"/>

    <!-- ========== TIER 2 LEFT: Real-Time Online Solving Domain ========== -->
    <rect x="56" y="122" width="794" height="274" rx="16" fill="url(#agOnlineBg)" stroke="rgba(5,150,105,0.34)" stroke-width="1.35" stroke-dasharray="6 4"/>
    <text x="74" y="143" font-size="11.5" font-weight="700" fill="#059669">实时在线求解核心域（事件驱动分钟级推演 · 单次决策 &lt; 0.1 ms）</text>

    <!-- Block 02: Perception Layer -->
    <g class="${nodeCls(1)}" data-algo-stage="1" role="button" tabindex="0" aria-label="02 第一层 因果概率感知层" filter="${filtOf(1)}">
      <rect class="algo-node-bg" x="72" y="156" width="236" height="166" rx="13" fill="var(--surface)" stroke="${strokeOf(1, 'var(--line)')}" stroke-width="${swOf(1)}"/>
      <rect x="72" y="156" width="236" height="5" rx="2.5" fill="url(#agTeal)"/>
      <rect x="86" y="171" width="30" height="20" rx="6" fill="rgba(13,148,136,0.14)"/>
      <text x="101" y="185" text-anchor="middle" font-family="var(--font-num)" font-size="11" font-weight="700" fill="#0d9488">02</text>
      <text x="124" y="185" font-size="10.8" font-weight="600" fill="var(--muted)">第一层 · 感知层</text>
      <text x="86" y="212" font-family="var(--font-serif)" font-size="14.5" font-weight="700" fill="var(--ink-strong)">因果概率短临预测</text>
      <text x="86" y="236" font-size="11.2" fill="var(--ink)">• 质量守恒卷积上游脉冲</text>
      <text x="86" y="257" font-size="11.2" fill="var(--ink)">• 无偏保质量冷启与早期近因</text>
      <text x="86" y="278" font-size="11" fill="var(--muted)">• 锚点保率插值 · 全档降偏</text>
      <rect x="86" y="290" width="208" height="22" rx="6" fill="rgba(13,148,136,0.10)"/>
      <text x="190" y="305" text-anchor="middle" font-size="10.8" font-weight="700" fill="#0d9488">➔ 输出全分布 (μ, σ, P₀)</text>
    </g>

    <!-- Arrow 02 -> 03 -->
    <line x1="310" y1="239" x2="332" y2="239" stroke="#0d9488" stroke-width="2.2" class="algo-flow-dash" marker-end="url(#mkTeal)"/>

    <!-- Block 03: OR Physics Layer -->
    <g class="${nodeCls(2)}" data-algo-stage="2" role="button" tabindex="0" aria-label="03 第二层 物理运筹估值层" filter="${filtOf(2)}">
      <rect class="algo-node-bg" x="336" y="156" width="236" height="166" rx="13" fill="var(--surface)" stroke="${strokeOf(2, 'var(--line)')}" stroke-width="${swOf(2)}"/>
      <rect x="336" y="156" width="236" height="5" rx="2.5" fill="url(#agEmer)"/>
      <rect x="350" y="171" width="30" height="20" rx="6" fill="rgba(5,150,105,0.14)"/>
      <text x="365" y="185" text-anchor="middle" font-family="var(--font-num)" font-size="11" font-weight="700" fill="#059669">03</text>
      <text x="388" y="185" font-size="10.8" font-weight="600" fill="var(--muted)">第二层 · 运筹层</text>
      <text x="350" y="212" font-family="var(--font-serif)" font-size="14.5" font-weight="700" fill="var(--ink-strong)">物理估值与动作空间</text>
      <text x="350" y="236" font-size="11.2" fill="var(--ink)">• 三类物理临界事件触发</text>
      <text x="350" y="257" font-size="11.2" fill="var(--ink)">• 截断正态实装 + 报童护满载</text>
      <text x="350" y="278" font-size="11" fill="var(--muted)">• ΔT≥80′ 可执行三站 + 批拆</text>
      <rect x="350" y="290" width="208" height="22" rx="6" fill="rgba(5,150,105,0.10)"/>
      <text x="454" y="305" text-anchor="middle" font-size="10.8" font-weight="700" fill="#059669">➔ 占容锁预检 + 88维状态</text>
    </g>

    <!-- Arrow 03 -> 04 -->
    <line x1="574" y1="239" x2="596" y2="239" stroke="#0d9488" stroke-width="2.2" class="algo-flow-dash" marker-end="url(#mkTeal)"/>

    <!-- Block 04: Value Critic & Exact MWIS Layer -->
    <g class="${nodeCls(3)}" data-algo-stage="3" role="button" tabindex="0" aria-label="04 第三层 价值精判与精确打包层" filter="${filtOf(3)}">
      <rect class="algo-node-bg" x="600" y="156" width="236" height="166" rx="13" fill="var(--surface)" stroke="${strokeOf(3, 'var(--line)')}" stroke-width="${swOf(3)}"/>
      <rect x="600" y="156" width="236" height="5" rx="2.5" fill="url(#agViol)"/>
      <rect x="614" y="171" width="30" height="20" rx="6" fill="rgba(124,58,237,0.14)"/>
      <text x="629" y="185" text-anchor="middle" font-family="var(--font-num)" font-size="11" font-weight="700" fill="#7c3aed">04</text>
      <text x="652" y="185" font-size="10.8" font-weight="600" fill="var(--muted)">第三层 · 决策层</text>
      <text x="614" y="212" font-family="var(--font-serif)" font-size="14.5" font-weight="700" fill="var(--ink-strong)">残差精判与精确打包</text>
      <text x="614" y="236" font-size="11.2" fill="var(--ink)">• 全量88维八头残差 + LCB门控</text>
      <text x="614" y="257" font-size="11.2" fill="var(--ink)">• 全方差分解护航 171/171 非负</text>
      <text x="614" y="278" font-size="11" fill="var(--muted)">• 同分钟全局最优无冲突组合</text>
      <rect x="614" y="290" width="208" height="22" rx="6" fill="rgba(124,58,237,0.10)"/>
      <text x="718" y="305" text-anchor="middle" font-size="10.8" font-weight="700" fill="#7c3aed">➔ Exact MWIS 消除冲突</text>
    </g>

    <!-- Vertical Causal Isolation Line -->
    <line x1="861" y1="114" x2="861" y2="500" stroke="#d97706" stroke-width="1.4" stroke-dasharray="5 4" opacity="0.65"/>

    <!-- ========== TIER 2 RIGHT: Periodic Causal Self-Evolution Engine ========== -->
    <g class="${nodeCls(4)}" data-algo-stage="4" role="button" tabindex="0" aria-label="05 在线因果自进化引擎" filter="${filtOf(4)}">
      <rect class="algo-node-bg" x="872" y="122" width="294" height="274" rx="16" fill="var(--surface)" stroke="${strokeOf(4, 'rgba(217,119,6,0.48)')}" stroke-width="${swOf(4)}"/>
      <rect x="872" y="122" width="294" height="6" rx="3" fill="url(#agAmbr)"/>
      <rect x="888" y="139" width="30" height="20" rx="6" fill="rgba(217,119,6,0.16)"/>
      <text x="903" y="153" text-anchor="middle" font-family="var(--font-num)" font-size="11" font-weight="700" fill="#b45309">05</text>
      <text x="926" y="153" font-size="11" font-weight="700" fill="#b45309">周期进化域 · 零历史自学习</text>
      <text x="888" y="182" font-family="var(--font-serif)" font-size="15.5" font-weight="700" fill="var(--ink-strong)">阻尼三阶在线自进化引擎</text>
      <text x="888" y="210" font-size="11.3" fill="var(--ink)">① 热月台零黑洞窗（保全晚高峰）</text>
      <text x="888" y="235" font-size="11.3" fill="var(--ink)">② 边界聚焦代理 × 精确在途耦合</text>
      <text x="888" y="260" font-size="11.3" fill="var(--ink)">③ 信赖域阻尼三阶防策略过冲</text>
      <text x="888" y="285" font-size="11.3" fill="var(--ink)">④ D0.5/1/2/3/5/7/10/14/21/28 刷新</text>
      <rect x="888" y="306" width="262" height="72" rx="11" fill="rgba(124,58,237,0.07)" stroke="rgba(124,58,237,0.28)"/>
      <text x="1019" y="328" text-anchor="middle" font-size="10.2" font-weight="700" fill="#7c3aed">POLYAK 阻尼部署融合</text>
      <text x="1019" y="349" text-anchor="middle" font-family="var(--font-mono)" font-size="12" font-weight="600" fill="var(--ink-strong)">V_deploy = 0.35·PI₂ + 0.65·PI₃</text>
      <text x="1019" y="368" text-anchor="middle" font-size="10.4" fill="var(--muted)">第 3 周全知对照差仅 0.5879pp</text>
    </g>

    <!-- Closed-Loop Feedback Bus (Stage 05 -> Stage 04 & Stage 02 in dedicated y=362 lane) -->
    <path d="M 872 362 H 202 Q 190 362 190 350 V 326" fill="none" stroke="#7c3aed" stroke-width="2" class="algo-flow-dash" marker-end="url(#mkViol)"/>
    <path d="M 718 362 V 326" fill="none" stroke="#7c3aed" stroke-width="2" marker-end="url(#mkViol)"/>
    <rect x="278" y="349" width="356" height="25" rx="12.5" fill="var(--surface)" stroke="rgba(124,58,237,0.42)" filter="url(#algoCardShadow)"/>
    <text x="456" y="365.5" text-anchor="middle" font-size="11" font-weight="700" fill="#6d28d9">周期因果闭环回传：更新短临校准系数与八头集成权重</text>

    <!-- Downward Output Arrow: Tier 2 (Decision) -> Tier 3 (Execution) -->
    <line x1="718" y1="396" x2="718" y2="418" stroke="#059669" stroke-width="2.4" marker-end="url(#mkEmer)"/>

    <!-- ========== TIER 3: Execution Loop & Dual-Certification Output Strip ========== -->
    <g filter="url(#algoCardShadow)">
      <rect x="56" y="422" width="246" height="74" rx="12" fill="var(--surface)" stroke="var(--line)"/>
      <text x="72" y="449" font-size="12.2" font-weight="700" fill="var(--ink-strong)">执行 ① 无冲突指令下发</text>
      <text x="72" y="473" font-size="11" fill="var(--muted)">扣减起点 FIFO 库存 · 严守不混装</text>
    </g>

    <line x1="304" y1="459" x2="324" y2="459" stroke="#0d9488" stroke-width="2" marker-end="url(#mkTeal)"/>

    <g filter="url(#algoCardShadow)">
      <rect x="328" y="422" width="246" height="74" rx="12" fill="var(--surface)" stroke="var(--line)"/>
      <text x="344" y="449" font-size="12.2" font-weight="700" fill="var(--ink-strong)">执行 ② 写入对称占容锁</text>
      <text x="344" y="473" font-size="11" fill="var(--muted)">登记抵站时刻与余容 · 抵站自动释放</text>
    </g>

    <line x1="576" y1="459" x2="596" y2="459" stroke="#0d9488" stroke-width="2" marker-end="url(#mkTeal)"/>

    <g filter="url(#algoCardShadow)">
      <rect x="600" y="422" width="250" height="74" rx="12" fill="var(--surface)" stroke="var(--line)"/>
      <text x="616" y="449" font-size="12.2" font-weight="700" fill="var(--ink-strong)">执行 ③ 抵站动态实装与延伸</text>
      <text x="616" y="473" font-size="11" fill="var(--muted)">实时在库满装 · 预约三站兑现 90%+</text>
    </g>

    <line x1="852" y1="459" x2="868" y2="459" stroke="#059669" stroke-width="2" marker-end="url(#mkEmer)"/>

    <g filter="url(#algoActiveGlow)">
      <rect x="872" y="422" width="294" height="74" rx="12" fill="url(#agCertBg)" stroke="#059669" stroke-width="1.8"/>
      <text x="1019" y="449" text-anchor="middle" font-size="12.8" font-weight="700" fill="#059669">✓ 官方双认证零误差交付</text>
      <text x="1019" y="473" text-anchor="middle" font-family="var(--font-num)" font-size="11" font-weight="600" fill="var(--ink)">9/9 逐车 0 错 · 824,515 趟截断 0 差异</text>
    </g>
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
        <small>④ 约束与截断审计</small>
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
  const r13 = v13.summary.meanSavingsRate * 100;

  const steps = [
    { l1: '主线规则', l2: '基线 V0', start: 0, end: r0, val: r0, kind: 'base', col: '#64748b' },
    { l1: '物理运筹', l2: '在途多站', start: r0, end: r5, val: r5 - r0, kind: 'delta', col: '#0284c7' },
    { l1: '残差网络', l2: '长期估值', start: r5, end: r7, val: r7 - r5, kind: 'delta', col: '#0d9488' },
    { l1: '再生耦合', l2: '在线迭代', start: r7, end: r10, val: r10 - r7, kind: 'delta', col: '#10b981' },
    { l1: '异构集成', l2: '分机制释', start: r10, end: r12, val: r12 - r10, kind: 'delta', col: '#059669' },
    { l1: '三路正交', l2: '终版突破', start: r12, end: r13, val: r13 - r12, kind: 'delta', col: '#7c3aed' },
    { l1: '本作品', l2: '实测总省', start: 0, end: r13, val: r13, kind: 'total', col: '#047857' },
  ];

  const yBase = 224;
  const yTop = 36;
  const maxV = 4.35;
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
      const tip = esc(`<b>${st.l1} · ${st.l2}</b><br>${st.kind === 'delta' ? `版本间差值 <b>+${st.val.toFixed(3)} 个百分点</b>` : `全月 9 档均省：<b>+${st.val.toFixed(3)}%</b>`}`);
      return `<g tabindex="0" role="group" data-tip="${tip}">
        <rect x="${x}" y="${y1.toFixed(1)}" width="${barW}" height="${h.toFixed(1)}" rx="5" fill="${st.col}" fill-opacity="${st.kind === 'total' ? '0.96' : '0.86'}"/>
        <text x="${cx}" y="${lblY.toFixed(1)}" text-anchor="middle" font-family="var(--font-num)" font-size="10.2" font-weight="800" fill="${st.kind === 'total' ? '#047857' : 'var(--ink-strong)'}">${lbl}</text>
        <text x="${cx}" y="242" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--ink-strong)">${st.l1}</text>
        <text x="${cx}" y="256" text-anchor="middle" font-size="9.8" fill="var(--muted)">${st.l2}</text>
      </g>`;
    })
    .join('');

  return `<svg class="algo-diag-svg" viewBox="0 0 540 282" role="img" aria-label="历史版本全月净节约率的瀑布图">
    ${grid}
    ${connectors}
    ${bars}
    <text x="42" y="274" font-size="10.4" fill="var(--muted)">历史 8 月版本结果对照，柱间差值包含该阶段的全部变化。</text>
  </svg>`;
}

/* ============================================================================
   Section 3B: Fixed-Policy Oracle Arrival Comparison
   ============================================================================ */
function renderEvpiSvg(v13) {
  const study = v13?.ceilingStudy;
  if (!Number.isFinite(study?.devW3V13Rate) || !Number.isFinite(study?.devW3OracleRate)) {
    return '<p class="explain">当前结果快照尚无全知到货对照。</p>';
  }
  const causalMean = study.devW3V13Rate * 100;
  const oracleMean = study.devW3OracleRate * 100;
  const gain = (study.devW3OracleGapRate * 100).toFixed(4);
  const maxSummary = Math.max(5.5, oracleMean * 1.14);
  const wMean = v => Math.max(10, (Math.max(0, v) / maxSummary) * 280);

  const tiers = (study.tiers || []).map(t => ({
    dt: t.dt,
    c: ((t.baselineCost - t.causalCost) / t.baselineCost) * 100,
    o: ((t.baselineCost - t.oracleCost) / t.baselineCost) * 100,
  }));
  const maxTier = Math.max(7.5, ...tiers.map(t => Math.max(t.c, t.o))) * 1.08;
  const yBase = 244;
  const yTop = 148;
  const yOf = v => yBase - (Math.max(0, v) / maxTier) * (yBase - yTop);

  const tierCols = tiers
    .map((t, i) => {
      const gx = 46 + i * 53;
      const hc = Math.max(2, yBase - yOf(t.c));
      const ho = Math.max(2, yBase - yOf(t.o));
      const gap = (t.o - t.c).toFixed(2);
      const tip = esc(`<b>第 3 周 · ΔT = ${t.dt} 分钟</b><br>常规因果预测：<b>+${t.c.toFixed(3)}%</b><br>全知真实到货：<b>+${t.o.toFixed(3)}%</b><br>全知信息收益差：<b>+${gap} 个百分点</b>`);
      return `<g tabindex="0" role="group" data-tip="${tip}">
        <rect x="${gx}" y="${yOf(t.c).toFixed(1)}" width="15" height="${hc.toFixed(1)}" rx="3" fill="#0284c7" fill-opacity="0.88"/>
        <rect x="${gx + 17}" y="${yOf(t.o).toFixed(1)}" width="15" height="${ho.toFixed(1)}" rx="3" fill="#059669" fill-opacity="0.88"/>
        <text x="${gx + 16}" y="258" text-anchor="middle" font-family="var(--font-num)" font-size="10" font-weight="600" fill="var(--muted)">${t.dt}′</text>
      </g>`;
    })
    .join('');

  return `<svg class="algo-diag-svg" viewBox="0 0 540 282" role="img" aria-label="第 3 周 V13 全知到货九档对照图">
    <rect x="16" y="10" width="508" height="94" rx="11" fill="var(--surface-soft)" stroke="var(--line-soft)"/>
    <text x="30" y="30" font-size="11.5" font-weight="700" fill="var(--ink-strong)">第 3 周（8/15–21）九档均值对照 · 固定终版 V13 决策框架</text>
    <rect x="378" y="16" width="134" height="20" rx="10" fill="rgba(124,58,237,0.12)"/>
    <text x="445" y="29.5" text-anchor="middle" font-family="var(--font-num)" font-size="10.2" font-weight="700" fill="#7c3aed">信息差 +${gain}pp</text>

    <text x="30" y="59" font-size="11" font-weight="600" fill="var(--ink)">常规因果预测</text>
    <rect x="122" y="47" width="${wMean(causalMean).toFixed(1)}" height="16" rx="5" fill="#0284c7"/>
    <text x="${(130 + wMean(causalMean)).toFixed(1)}" y="59.5" font-family="var(--font-num)" font-size="11.5" font-weight="700" fill="#0284c7">+${causalMean.toFixed(4)}%</text>

    <text x="30" y="86" font-size="11" font-weight="600" fill="var(--ink)">全知真实到货</text>
    <rect x="122" y="74" width="${wMean(oracleMean).toFixed(1)}" height="16" rx="5" fill="#059669"/>
    <text x="${(130 + wMean(oracleMean)).toFixed(1)}" y="86.5" font-family="var(--font-num)" font-size="11.5" font-weight="700" fill="#059669">+${oracleMean.toFixed(4)}%</text>

    <text x="18" y="128" font-size="11.2" font-weight="700" fill="var(--ink-strong)">逐档对照（蓝 = 常规因果预测 · 绿 = 全知真实到货 · 悬停看每档差值）</text>
    ${[0, 2, 4, 6]
      .filter(v => v <= maxTier)
      .map(v => `<line x1="40" y1="${yOf(v).toFixed(1)}" x2="522" y2="${yOf(v).toFixed(1)}" stroke="var(--chart-grid)" stroke-dasharray="3 4"/><text x="34" y="${(yOf(v) + 3.5).toFixed(1)}" text-anchor="end" font-family="var(--font-num)" font-size="9.5" fill="var(--muted)">${v}%</text>`)
      .join('')}
    <line x1="40" y1="${yBase}" x2="522" y2="${yBase}" stroke="var(--line)"/>
    ${tierCols}
    <text x="18" y="275" font-size="10.2" fill="var(--muted)">18/18 份对照分配明细均过 check_allocation.py；差值衡量固定策略下分钟级未知随机性的信息极限。</text>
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
  const regs = v13?.regimes || [];
  if (regs.length !== 6 || !regs.every(reg => Number.isFinite(reg.v13Rate))) return '';
  const pts = [
    { x: 56, label: 'D0', rate: regs[0].v13Rate * 100, dy: -10 },
    { x: 140, label: 'W1余', rate: regs[1].v13Rate * 100, dy: -10 },
    { x: 234, label: 'W2', rate: regs[2].v13Rate * 100, dy: -10 },
    { x: 332, label: 'W3', rate: regs[3].v13Rate * 100, dy: 16 },
    { x: 432, label: 'W4', rate: regs[4].v13Rate * 100, dy: -10 },
    { x: 494, label: '月末', rate: regs[5].v13Rate * 100, dy: 16 },
  ];
  const yOf = v => 192 - (v / 5.0) * 124;
  const poly = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${yOf(p.rate).toFixed(1)}`).join(' ');
  const area = `${poly} L${pts.at(-1).x} 192 H${pts[0].x} Z`;
  const marks = [
    [60, 'D0.5'],
    [82, 'D1'],
    [106, 'D2'],
    [130, 'D3'],
    [164, 'D5'],
    [198, 'D7'],
    [236, 'D10'],
    [286, 'D14'],
    [356, 'D21'],
    [458, 'D28'],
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
    <line x1="392" y1="34" x2="392" y2="192" stroke="#dc2626" stroke-width="1.6" stroke-dasharray="5 3"/>
    <rect x="332" y="10" width="184" height="20" rx="6" fill="rgba(220,38,38,0.10)"/>
    <text x="424" y="24" text-anchor="middle" font-size="10" font-weight="700" fill="#dc2626">截断对照覆盖指定前缀范围</text>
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
    <text x="42" y="236" font-size="10.6" fill="var(--muted)">蓝色刻度为严格因果热月台检查点：D0.5/D1 快速冷启动建网 ➔ D3 起升级持续阻尼三阶迭代</text>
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
    <text x="298" y="56" font-size="11.5" font-weight="700" fill="#0284c7">② 边界聚焦混合代理（9 微秒/次）</text>
    <text x="298" y="75" font-size="10.8" fill="var(--ink)">65% 编译梯度树 + 35% 加权残差网</text>
    <text x="298" y="94" font-size="10.5" fill="var(--muted)">精确在途耦合双轨采样 · 15× 加速</text>
    <path d="M 401 108 V 126" stroke="#7c3aed" stroke-width="2"/>
    <polygon points="401,132 396,124 406,124" fill="#7c3aed"/>
    <rect x="284" y="134" width="234" height="74" rx="11" fill="rgba(5,150,105,0.08)" stroke="#059669" stroke-width="1.8"/>
    <text x="298" y="156" font-size="11.5" font-weight="800" fill="#059669">③ 阻尼三阶融合 + 紧时效 LCB</text>
    <text x="298" y="176" font-family="var(--font-mono)" font-size="11.5" font-weight="600" fill="var(--ink-strong)">V_deploy = 0.35·PI₂ + 0.65·PI₃</text>
    <text x="298" y="195" font-size="10.5" fill="var(--muted)">二阶锚点防过冲 · ΔT≤80′ 全方差护航</text>
    <text x="18" y="236" font-size="10.6" fill="var(--muted)">纯 NumPy 编译零外部黑盒：激活全量 88 维严格因果特征，树网分歧+全方差护航 171/171 全分组零负损</text>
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
    if (state.linFilter === 'neural') {
      return (
        item.stageGroup.includes('神经') ||
        item.stageGroup.includes('在线') ||
        item.stageGroup.includes('极限') ||
        item.stageGroup.includes('全知') ||
        item.stageGroup.includes('对照')
      );
    }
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
  const cs = v13.ceilingStudy;
  const curStep = MICRO_STEPS[state.simStep] || MICRO_STEPS[0];

  return `
  <!-- Flagship Editorial Hero -->
  <section class="algo-hero">
    <div class="algo-hero-top">
      <span class="algo-kicker">${icon('cpu', true)}FREIGHTWISE 核心算法深度剖析 · 在线神经运筹求解引擎（Neural-OR）</span>
      <span class="tag">V13 结果 · ${describeCertification(v13)}</span>
    </div>
    <h2 class="algo-hero-title">以因果概率预测为眼、运筹精确求解为骨、在线自进化为脑的跨园拼车引擎</h2>
    <p class="algo-hero-sub">直击跨园转运“<b>盲拼暴亏 −47.6%</b>、<b>静态规则天花板薄 +0.72%</b>、<b>离线模型易泄露</b>”三大核心痛点，本作品在不依赖任何历史先验的严格因果条件下，将全月 9 档均省推升至 <b>${signedRate(s.meanSavingsRate, 4)}</b>（原主线 <b>${s.multipleOverAdaptive.toFixed(2)}×</b>，累计净省 <b>${moneyPhrase(s.totalSavings)}</b>）。以下为当前封箱终版 8 月官方双认证回放指标。</p>
    <div class="algo-hero-metrics">
      <div class="algo-metric is-champ">
        <small>全月九档平均净节约率 (8/1–31)</small>
        <strong>${signedRate(s.meanSavingsRate, 4)}</strong>
        <span>累计净省 ${moneyPhrase(s.totalSavings)} · 原主线 ${s.multipleOverAdaptive.toFixed(2)}×</span>
      </div>
      <div class="algo-metric">
        <small>非负收益的分组档位</small>
        <strong>${s.groupPositivity.positive} / ${s.groupPositivity.total}</strong>
        <span>${s.groupPositivity.total - s.groupPositivity.positive} 个档位分组为负 · 核心 6 档 ${s.coreSixTiersPositivity.positive}/${s.coreSixTiersPositivity.total} 严格节省</span>
      </div>
      <div class="algo-metric">
        <small>全月在线后 10 天 / 冻结第 4 周</small>
        <strong>+${(s.liveHoldoutMeanRate * 100).toFixed(3)}%</strong>
        <span>离线冻结 W4 达 ${signedRate(v13.holdoutOffline?.week4MeanRate)}</span>
      </div>
      <div class="algo-metric">
        <small>第 3 周全知到货对照</small>
        <strong>${cs ? (cs.devW3OracleGapRate * 100).toFixed(4) + ' 个百分点' : '待补'}</strong>
        <span>同一策略替换预测输入后的样本收益差</span>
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
      ${panelHead('三 · 可视化 ①：历史版本节约率变化', '显示各版本全月回放的同档节约率差值', tag('历史版本结果'))}
      ${renderWaterfallSvg(v13)}
    </section>
    <section class="panel bento-spot">
      ${panelHead('三 · 可视化 ②：第 3 周全知到货对照', '保持 V13 决策框架，只替换预测输入并比较九档节约率', tag('指定样本与策略'))}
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
      ${panelHead('三 · 可视化 ④：31 天零历史在线因果进化时间轴', '无需任何外部历史，采用热月台零黑洞采样窗随业务流入逐周收敛，并通过 8/25 截断 0 差异审计', tag('热月台严格因果检查点'))}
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
      '四、研发实证溯源：完整算法演进全谱系（V0 基线 → V1–V13 终版突破 → 第 3 周全知到货对照）',
      '每一代均完整列明中文全称、直击痛点、核心机理突破与如实标注的核验口径，展示各代历史对照与当前 V13 终版的全月官方双认证复跑指标',
      `<div class="algo-lin-filters" role="tablist" aria-label="代数筛选">
        <button type="button" class="algo-lin-btn ${state.linFilter === 'all' ? 'on' : ''}" data-lin-filter="all">全部阶段 (${v13.fullLineage.length})</button>
        <button type="button" class="algo-lin-btn ${state.linFilter === 'certified' ? 'on' : ''}" data-lin-filter="certified">全月官方核验 (${v13.fullLineage.filter(x => x.certified).length})</button>
        <button type="button" class="algo-lin-btn ${state.linFilter === 'physics' ? 'on' : ''}" data-lin-filter="physics">基线与物理筑基 (V0–V6)</button>
        <button type="button" class="algo-lin-btn ${state.linFilter === 'neural' ? 'on' : ''}" data-lin-filter="neural">神经运筹与全知对照 (V7–V13 ★)</button>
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
    const meta = document.querySelector('#pageMeta');
    if (meta) {
      meta.innerHTML = `<span>${icon('cpu', true)}在线神经运筹求解引擎（封箱版 V13）</span><span>${icon('shield', true)}${describeCertification(state.v13)}</span>`;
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
      '面向跨园转运的在线神经运筹求解框架：系统剖析整体求解架构、五大核心机理创新与多维实测可视化。',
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
