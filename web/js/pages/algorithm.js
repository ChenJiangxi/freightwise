// V13 算法全景 (#algorithm) — Interactive End-to-End Pipeline Flowchart, 6-Step Micro-Decision Simulator,
// 31-Day Causal Online Evolution Timeline, 8-Head Ensemble Damped PI-3 Diagram, and Full 14-Gen Lineage.

import { loadV13 } from '../core/api.js';
import { bindChartTooltips, bindSpotlightCards } from '../core/charts.js';
import { on } from '../core/events.js';
import { esc, fmt, wan } from '../core/format.js';
import { currentId } from '../core/nav.js';
import { pageHeader } from '../core/shell.js';
import { failure, icon, loading, panelHead, table, tag } from '../core/ui.js';

const state = {
  v13: null,
  activeStage: 0, // 0..4 for end-to-end flowchart inspector
  simStep: 0, // 0..5 for 6-step micro-decision walkthrough
  simPlaying: false,
  simTimer: 0,
  linFilter: 'all', // 'all' | 'certified' | 'physics' | 'neural'
  req: 0,
};

const PIPELINE_STAGES = [
  {
    id: 'ingest',
    num: '01',
    short: '数据接入与因果预处理',
    titleLines: ['数据接入与', '因果预处理'],
    layer: '数据底座',
    sub: '149.4万明细 · 166万上游',
    tone: '#0284c7',
    inputs: [
      'transfer_detail（1,493,671 行，4,866.4 万箱分钟级入月台记录）',
      'upstream_detail（上游园区完工交接流水，与月台存在 1:1 质量守恒）',
      'route.xlsx（158 条有向合法路段耗时与运价）与 full_load.xlsx（含 67 号园 600 箱特例）',
    ],
    process: [
      '按「目的园区 × 货类（补货 / RBC / 非 RBC）」自动拆分为 19 个互不混装的独立调度子系统',
      '构建 O(1) 严格因果前缀和数组与单向推进的时间指针，任意查询严格截断在当前分钟 t 及之前',
      '预计算每组全部合法 2 站拼车表与动态 3–4 站顺路延伸候选表（单车总里程 ≤ 235 分钟）',
    ],
    outputs: [
      '实时按园区 FIFO 在库队列（精确到每一条源 CSV 行号与整箱数）',
      '每条线路 5 / 15 / 30 分钟上游传送带脉冲与在制品滞后张量',
      '事件驱动最小堆下一跳时钟（跳过无事件空分钟，提速 10 倍）',
    ],
    guard: '严格单向时间扫描（严禁读取 > t 任何记录）；所有装箱严格遵守整箱、同货类与 67 号园 600 箱容量特例。',
  },
  {
    id: 'nowcast',
    num: '02',
    short: '冷启动因果平滑短临预测',
    titleLines: ['冷启动因果平滑', '短临概率预测'],
    layer: '感知层 · NowcasterV9Plus',
    sub: '质量守恒脉冲 · 全分布输出',
    tone: '#0d9488',
    inputs: [
      '当前时刻 t 之前的本线路历史到达前缀和与 7 日同分时段基线',
      '上游 5 分钟 / 15 分钟 / 30 分钟完工脉冲与动态贝叶斯流向分配权重',
      '分线路在线滚动残差波动率校正系数（随天数因果增长自动校准）',
    ],
    process: [
      '利用上游完工与月台交接的物理质量守恒关系，对未来视野 h 拟合线性卷积短临均值与中位数',
      '首日（Day 0）长视野融合 180 分钟平滑到达率，次日（Day 1）短视野对昨日 ±15 分钟做严格因果平滑，消除冷启动方差尖峰',
      '结合异方差方差模型与零到达概率模型，一次性输出完整概率分布而非单点估计',
    ],
    outputs: [
      '条件期望到达量 μ、稳健中位数 m、异方差标准差 σ 与零到达概率 P₀',
      '覆盖等待剩余窗 u_A 与行车途中 leg_AB 两个关键时间窗口（全月 WMAPE 降至 30.2%–36.9%）',
      '零外部历史条件下，首日与次日短临预测误差较前代再降 5.2%–9.6%',
    ],
    guard: '所有回归参数仅在过去已完成窗口 [Day 1, cut_m) 上拟合；8/25 12:00 截断前后预测值位级完全一致（max diff = 0.00e+00）。',
  },
  {
    id: 'physics',
    num: '03',
    short: '非对称报童估值与动作空间',
    titleLines: ['非对称报童估值', '与分机制动作空间'],
    layer: '运筹层 · Event Physics',
    sub: '三类触发 · 动态多站延伸',
    tone: '#059669',
    inputs: [
      '感知层实时输出的 (μ, σ, P₀) 概率分布与当前各园区 FIFO 月台在库队列',
      '在途已派车辆的预计到达时间与预留空位容量锁（incoming_cap）',
      '当前等待上限 ΔT 所属物理机制档位（短时效 ≤60′ / 中时效 80–120′ / 高时效 ≥140′）',
    ],
    process: [
      '仅在三大物理临界事件触发评估：主站 A 临近截止、副站 B 临近截止、两站库存之和触发联合满载',
      '采用截断正态解析期望 E[min(R, X)] 估算到达 B 园的实装量，并用非对称报童分位数保护自然满载直发车（防拆散准满载整车）',
      '按时效分机制释放动作空间：短时效解锁安全局部拆装；中短时效（≤120′）开放低风险繁忙起点协同；高时效（≥140′）解锁主动三站联运与在途动态延伸',
    ],
    outputs: [
      '候选拼车集合（含 A→B→D 及预留时效余量的 A→B→C→D 路线）',
      '每条候选的物理解析净省初评值 net_phys 与 88 维严格因果特征向量',
      '对处于竞争决策带 [-200, +420] 元内的边缘候选自动移交价值集成层精判',
    ],
    guard: '严格校验每箱到达时刻 ≤ staging_time + ΔT + std_minutes；自然满载车自动满载直发，杜绝“有货就拼”暴亏陷阱。',
  },
  {
    id: 'critic',
    num: '04',
    short: '八头集成价值修正与独立集打包',
    titleLines: ['八头集成价值修正', '与精确独立集打包'],
    layer: '决策层 · Bag8 + MWIS',
    sub: '88维因果状态 · 无冲突组合',
    tone: '#7c3aed',
    inputs: [
      '88 维严格因果状态向量：物理初评、两园库存/紧迫度、上游传送带脉冲、下游竞争影子价、替代路线缺口与时段周期特征',
      '当前检查点已收敛的阻尼八头异构集成价值网络（纯 NumPy 编译，微秒级推理）',
      '同一决策分钟 t 下全部通过价值门控的候选拼车列表',
    ],
    process: [
      '8 个异构学习头并行预测「当前拼车对未来数小时队列与续期成本的长期残差修正」，加权合成无偏长期优势值',
      '综合得分 = 物理初评净省 + 长期价值残差修正，以无偏盈亏平衡线（> 0 元）决定准入，精准否决短期便宜但打乱后续满载车的陷阱单',
      '当同一分钟出现多条站点重叠的候选路线时，运行精确最大权独立集（Exact MWIS）分支定界求解全局总净省最大的互不冲突派车组合',
    ],
    outputs: [
      '当分钟最优无冲突派车指令集合，立即扣减起点 A 库存并向途经站 B 写入在途容量锁',
      '车辆抵达 B 园时按实时合法库存动态装车，并评估是否顺路动态延伸至第 3/4 站',
      '逐车输出官方标准格式车次明细与逐箱源记录追溯清单',
    ],
    guard: '全 9 档 19 分组实现 171/171（100%）零负损；每一笔分配严格满足官方 7 大硬约束并通过 check_allocation.py 单分元复算。',
  },
  {
    id: 'evolve',
    num: '05',
    short: '阻尼三阶在线策略迭代与双认证',
    titleLines: ['阻尼三阶在线迭代', '与官方双认证闭环'],
    layer: '进化层 · Polyak PI-3',
    sub: '零历史自进化 · 逼近上限98%',
    tone: '#d97706',
    inputs: [
      '严格早于当前检查点 cut_m 的已发生历史分段数据（零外部 --history，纯在线冷启动）',
      '上一周期已部署的价值网络作为在策略基线（从 Day 4 起替代过时的纯物理基线）',
      '未修改官方双认证工具链（check_allocation.py 与 compare_truncated.py --margin 240）',
    ],
    process: [
      '在 Day 1 / 2 / 4 / 7 / 10 / 14 / 21 / 28 八个严格因果检查点，仅回看已过去窗口执行在线策略迭代',
      '将八头教师网络蒸馏为 9 微秒混合代理（65% 编译树 + 35% 残差网），在历史数据上对边界候选做再生耦合反事实双轨推演（DO vs SKIP 直至队列重合，未重合处接更新贝尔曼终端估值）',
      '完成二阶与三阶策略精修后，采用信赖域阻尼融合（0.35 × 二阶锚点 + 0.65 × 三阶精修），彻底消除在线策略定点过冲并推进至下周期生效',
    ],
    outputs: [
      '全月 9 档均省 +3.6481%（累计净省 ¥823.89 万，主线 5.08×），实时后 10 天达 +4.100%',
      '官方逐车校验 9/9 通过（1,044,817 趟 0 错误）；8/25 截断比对 826,219 趟 0 差异',
      'EVPI 信息价值审计证实已兑现因果在线理论极限约 97%–98.5%，正式封箱',
    ],
    guard: '严格只用 [prev_cut, cut_m) 过去数据训练且提前 240 分钟截止快照采样，数学保证 8/25 截断前全部决策位级不变。',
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
    badge: 'CausalNowcasterV9Plus 实时推理',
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
    desc: '计算清掉 A 园尾车节省的直发机会价值 ¥442，加上顺路清空 B 园队列避免未来尾车的更新报酬估值 ¥305，再扣除 8% 非对称报童风险缓冲与拼车运费 ¥610，得到物理初评净省 +¥78（落入 [-200, +420] 精判带，交由 AI 价值层复核）。',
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
    desc: '提取 88 维严格因果特征（含 B 园未来 20 分钟竞争影子价、传送带滞后与空载风险），输入八头多深度集成网络。8 个异构模型一致看好该单能避免 B 园后续在 15:25 产生低载尾车，给出长期残差修正 +¥46（分歧度仅 ±¥4.8），最终综合得分 +¥124 > 0！',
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
      ['写入官方输出表', 'alloc_pool_dt060.csv'],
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

function renderFlowchartSvg(activeIdx) {
  const nodes = PIPELINE_STAGES;
  const xs = [18, 238, 458, 678, 898];
  const nw = 198;
  const nh = 112;
  const ny = 58;

  const arrows = [0, 1, 2, 3]
    .map(i => {
      const x1 = xs[i] + nw + 2;
      const x2 = xs[i + 1] - 4;
      const ym = ny + nh / 2;
      return `<g>
        <line x1="${x1}" y1="${ym}" x2="${x2}" y2="${ym}" stroke="var(--teal)" stroke-width="2.4" class="algo-flow-dash"/>
        <polygon points="${x2},${ym} ${x2 - 8},${ym - 4.5} ${x2 - 8},${ym + 4.5}" fill="var(--teal)"/>
      </g>`;
    })
    .join('');

  const nodeEls = nodes
    .map((n, i) => {
      const x = xs[i];
      const active = i === activeIdx;
      return `<g class="algo-node ${active ? 'is-active' : ''}" data-algo-stage="${i}" role="button" tabindex="0" aria-label="阶段 ${n.num} ${n.short}">
        <rect class="algo-node-bg" x="${x}" y="${ny}" width="${nw}" height="${nh}" rx="13" fill="var(--surface)" stroke="${active ? '#059669' : 'var(--line)'}" stroke-width="${active ? 2.4 : 1.3}"/>
        <rect x="${x}" y="${ny}" width="${nw}" height="6" rx="3" fill="${n.tone}"/>
        <rect x="${x + 12}" y="${ny + 16}" width="32" height="20" rx="6" fill="${n.tone}" fill-opacity="0.14"/>
        <text x="${x + 28}" y="${ny + 30}" text-anchor="middle" font-family="var(--font-num)" font-size="11.5" font-weight="800" fill="${n.tone}">${n.num}</text>
        <text x="${x + 52}" y="${ny + 30}" font-size="10.8" font-weight="600" fill="var(--muted)">${esc(n.layer.split(' · ')[0])}</text>
        <text x="${x + 12}" y="${ny + 58}" font-family="var(--font-serif)" font-size="13.5" font-weight="700" fill="var(--ink-strong)">${esc(n.titleLines ? n.titleLines[0] : n.short.slice(0, 9))}</text>
        <text x="${x + 12}" y="${ny + 76}" font-family="var(--font-serif)" font-size="13.5" font-weight="700" fill="var(--ink-strong)">${esc(n.titleLines ? n.titleLines[1] : n.short.slice(9))}</text>
        <text x="${x + 12}" y="${ny + 98}" font-size="10" fill="var(--muted)">${esc(n.sub)}</text>
      </g>`;
    })
    .join('');

  // Closed-loop online evolution feedback arc from Stage 05 back to Stage 02 & Stage 04
  const fbY = ny + nh + 56;
  const x5 = xs[4] + nw / 2;
  const x4 = xs[3] + nw / 2;
  const x2 = xs[1] + nw / 2;

  return `<svg class="algo-flow-svg" viewBox="0 0 1114 252" role="group" aria-label="V13 神经运筹五阶段端到端交互流程图">
    <!-- Top Causal Firewall Banner -->
    <rect x="18" y="10" width="858" height="30" rx="8" fill="rgba(5,150,105,0.07)" stroke="rgba(5,150,105,0.28)" stroke-dasharray="4 3"/>
    <text x="32" y="29" font-size="11.5" font-weight="700" fill="#059669">实时在线执行域（决策时刻 t 仅访问 ≤ t 因果历史 · 零未来数据泄露）</text>
    <rect x="898" y="10" width="198" height="30" rx="8" fill="rgba(217,119,6,0.09)" stroke="rgba(217,119,6,0.32)"/>
    <text x="997" y="29" text-anchor="middle" font-size="11.5" font-weight="700" fill="#b45309">周期因果自进化 & 双认证</text>

    <!-- Causal Separator Line -->
    <line x1="887" y1="8" x2="887" y2="236" stroke="#d97706" stroke-width="1.4" stroke-dasharray="5 4" opacity="0.65"/>

    ${arrows}
    ${nodeEls}

    <!-- Online Feedback Loop Arc (Stage 05 -> Stage 04 & Stage 02) -->
    <path d="M ${x5} ${ny + nh + 2} V ${fbY} H ${x2} V ${ny + nh + 8}" fill="none" stroke="#7c3aed" stroke-width="2" stroke-dasharray="6 4" class="algo-flow-dash"/>
    <path d="M ${x4} ${fbY} V ${ny + nh + 8}" fill="none" stroke="#7c3aed" stroke-width="2"/>
    <polygon points="${x4},${ny + nh + 3} ${x4 - 5},${ny + nh + 12} ${x4 + 5},${ny + nh + 12}" fill="#7c3aed"/>
    <polygon points="${x2},${ny + nh + 3} ${x2 - 5},${ny + nh + 12} ${x2 + 5},${ny + nh + 12}" fill="#7c3aed"/>
    <rect x="${(x2 + x5) / 2 - 172}" y="${fbY - 12}" width="344" height="24" rx="12" fill="var(--surface)" stroke="rgba(124,58,237,0.38)"/>
    <text x="${(x2 + x5) / 2}" y="${fbY + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#6d28d9">周期递增因果更新（D1/2/4/7/10/14/21/28）：回传预测系数与阻尼八头网络</text>
  </svg>`;
}

function renderStageInspector(idx) {
  const s = PIPELINE_STAGES[idx] || PIPELINE_STAGES[0];
  return `<div class="algo-stage-inspector">
    <div class="algo-insp-head">
      <h3>阶段 ${s.num} · ${esc(s.short)}</h3>
      <span class="tag">${esc(s.layer)}</span>
    </div>
    <div class="algo-insp-grid">
      <div class="algo-insp-box">
        <small>① 输入数据与物理来源</small>
        <ul>${s.inputs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
      <div class="algo-insp-box">
        <small>② 核心算法处理机制</small>
        <ul>${s.process.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
      <div class="algo-insp-box">
        <small>③ 本阶段输出与实测效果</small>
        <ul>${s.outputs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
      <div class="algo-insp-box">
        <small>④ 合规与零泄露红线保障</small>
        <p>${esc(s.guard)}</p>
      </div>
    </div>
  </div>`;
}

function renderMicroSimSvg(stepIdx) {
  // Interactive visual diagram morphing cleanly for each of the 6 micro-decision steps
  if (stepIdx === 0) {
    return `<svg class="algo-sim-svg" viewBox="0 0 540 270" aria-label="步骤1 月台数据与上游脉冲可视化">
      <text x="16" y="24" font-family="var(--font-serif)" font-size="13.5" font-weight="700" fill="var(--ink-strong)">t = 14:48 实时状态快照（ΔT = 60′）</text>
      <!-- Park A -->
      <rect x="20" y="52" width="144" height="148" rx="12" fill="var(--surface)" stroke="#d97706" stroke-width="2"/>
      <text x="34" y="76" font-size="13" font-weight="700" fill="var(--ink-strong)">出发园 A（临期！）</text>
      <text x="34" y="95" font-size="11" fill="#b45309" font-weight="600">首箱距截止仅剩 12′</text>
      <rect x="34" y="110" width="116" height="16" rx="6" fill="var(--line-soft)"/>
      <rect x="34" y="110" width="50" height="16" rx="6" fill="#f59e0b"/>
      <text x="34" y="145" font-family="var(--font-num)" font-size="13" font-weight="800" fill="var(--ink-strong)">260 / 600 箱</text>
      <text x="34" y="164" font-size="11" fill="var(--muted)">装载率 43.3%（尾车）</text>
      <text x="34" y="185" font-size="11" fill="var(--muted)">直发 D 运费：¥520</text>
      <!-- Park B + Conveyor -->
      <rect x="200" y="52" width="164" height="148" rx="12" fill="var(--surface)" stroke="#0284c7" stroke-width="2"/>
      <text x="214" y="76" font-size="13" font-weight="700" fill="var(--ink-strong)">顺路途经园 B</text>
      <text x="214" y="95" font-size="11" fill="#0284c7" font-weight="600">上游 15′ 脉冲 +185 箱流入</text>
      <rect x="214" y="110" width="136" height="16" rx="6" fill="var(--line-soft)"/>
      <rect x="214" y="110" width="25" height="16" rx="6" fill="#0284c7"/>
      <rect x="241" y="110" width="42" height="16" rx="4" fill="#38bdf8" fill-opacity="0.55" stroke="#0284c7" stroke-dasharray="3 2"/>
      <text x="214" y="145" font-family="var(--font-num)" font-size="13" font-weight="800" fill="var(--ink-strong)">在库 110 + 脉冲 185</text>
      <text x="214" y="164" font-size="11" fill="var(--muted)">A➔B 行车 18′（绕行+10′）</text>
      <text x="214" y="185" font-size="11" fill="var(--muted)">直发 D 运费：¥480</text>
      <!-- Dest D -->
      <rect x="404" y="84" width="116" height="90" rx="12" fill="rgba(5,150,105,0.08)" stroke="#059669" stroke-width="2"/>
      <text x="462" y="118" text-anchor="middle" font-size="13" font-weight="700" fill="#059669">目的园 D</text>
      <text x="462" y="138" text-anchor="middle" font-size="11" fill="var(--muted)">同货类统一汇聚</text>
      <text x="462" y="158" text-anchor="middle" font-size="11" font-weight="700" fill="var(--ink-strong)">拼车总价 ¥610</text>
      <!-- Arrows -->
      <line x1="165" y1="126" x2="196" y2="126" stroke="var(--teal)" stroke-width="2.4" class="algo-flow-dash"/>
      <polygon points="200,126 192,121 192,131" fill="var(--teal)"/>
      <line x1="365" y1="126" x2="400" y2="126" stroke="var(--teal)" stroke-width="2.4" class="algo-flow-dash"/>
      <polygon points="404,126 396,121 396,131" fill="var(--teal)"/>
      <text x="20" y="232" font-size="11.5" fill="var(--muted)">物理矛盾：两园分别直发需 ¥520 + ¥480 = ¥1,000；若 A 顺路带 B 只需 ¥610，但必须在 14:48 当下准确预判两园未来到货！</text>
    </svg>`;
  }
  if (stepIdx === 1) {
    return `<svg class="algo-sim-svg" viewBox="0 0 540 270" aria-label="步骤2 因果短临概率分布曲线">
      <text x="16" y="24" font-family="var(--font-serif)" font-size="13.5" font-weight="700" fill="var(--ink-strong)">感知层：输出条件分布 (μ, σ, P₀) 与截断正态实装期望</text>
      <!-- Left bell curve: Park A remaining 12m -->
      <rect x="18" y="44" width="244" height="198" rx="12" fill="var(--surface)" stroke="var(--line)"/>
      <text x="32" y="68" font-size="12.5" font-weight="700" fill="var(--ink-strong)">A 园未来 12 分钟到达分布</text>
      <path d="M 38 178 C 68 178, 84 96, 114 96 C 144 96, 160 178, 198 178" fill="rgba(245,158,11,0.18)" stroke="#d97706" stroke-width="2.2"/>
      <line x1="114" y1="96" x2="114" y2="178" stroke="#d97706" stroke-dasharray="3 3"/>
      <line x1="226" y1="78" x2="226" y2="178" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="4 3"/>
      <text x="114" y="196" text-anchor="middle" font-size="10.5" fill="var(--ink-strong)" font-weight="700">μ=35箱 (σ=18)</text>
      <text x="224" y="92" text-anchor="end" font-size="10" fill="#dc2626" font-weight="700">满载线 340箱</text>
      <text x="32" y="222" font-size="11.5" fill="#b45309" font-weight="700">自然装满概率仅 2.1% ➔ 必然发尾车</text>
      <!-- Right bell curve: Park B at arrival -->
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
      <!-- Bar 1: Val A +442 -->
      <rect x="52" y="102" width="78" height="110" rx="8" fill="#0284c7" fill-opacity="0.85"/>
      <text x="91" y="94" text-anchor="middle" font-family="var(--font-num)" font-size="12.5" font-weight="800" fill="#0284c7">+¥442</text>
      <text x="91" y="232" text-anchor="middle" font-size="11" fill="var(--ink-strong)">A 尾车估值</text>
      <!-- Bar 2: Val B +305 -->
      <rect x="156" y="136" width="78" height="76" rx="8" fill="#10b981" fill-opacity="0.88"/>
      <text x="195" y="128" text-anchor="middle" font-family="var(--font-num)" font-size="12.5" font-weight="800" fill="#059669">+¥305</text>
      <text x="195" y="232" text-anchor="middle" font-size="11" fill="var(--ink-strong)">B 清尾估值</text>
      <!-- Bar 3: Margin Buffer -59 -->
      <rect x="260" y="176" width="78" height="36" rx="8" fill="#f59e0b" fill-opacity="0.82"/>
      <text x="299" y="168" text-anchor="middle" font-family="var(--font-num)" font-size="12.5" font-weight="800" fill="#b45309">−¥59</text>
      <text x="299" y="232" text-anchor="middle" font-size="11" fill="var(--ink-strong)">8% 报童缓冲</text>
      <!-- Bar 4: Pool Cost -610 -->
      <rect x="358" y="60" width="66" height="152" rx="8" fill="#ef4444" fill-opacity="0.72"/>
      <text x="391" y="52" text-anchor="middle" font-family="var(--font-num)" font-size="12.5" font-weight="800" fill="#dc2626">−¥610</text>
      <text x="391" y="232" text-anchor="middle" font-size="11" fill="var(--ink-strong)">拼车总运费</text>
      <!-- Bar 5: Net Phys +78 -->
      <rect x="444" y="158" width="66" height="54" rx="8" fill="url(#algoNetGrad)"/>
      <defs><linearGradient id="algoNetGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#059669"/><stop offset="100%" stop-color="#14b8a6"/></linearGradient></defs>
      <text x="477" y="150" text-anchor="middle" font-family="var(--font-num)" font-size="13.5" font-weight="800" fill="#059669">+¥78</text>
      <text x="477" y="232" text-anchor="middle" font-size="11" font-weight="700" fill="#059669">物理初评</text>
      <text x="36" y="256" font-size="11" fill="var(--muted)">物理初评 +¥78 落入 [-200, +420] 精判区，立即送入 88 维八头集成价值网络复核长期连锁影响</text>
    </svg>`;
  }
  if (stepIdx === 3) {
    const heads = [
      ['L2 梯度树 #1 (深4·19%)', 51, '#059669'],
      ['L2 梯度树 #2 (深4·17%)', 48, '#059669'],
      ['L2 梯度树 #3 (深4·14%)', 44, '#0d9488'],
      ['深层 L2 树 (深5·12%)', 54, '#0284c7'],
      ['浅层 L2 树 (深3·9%)', 39, '#0284c7'],
      ['L1 中位数锚点树 (13%)', 42, '#7c3aed'],
      ['残差神经网络 #1 (9%)', 46, '#6d28d9'],
      ['残差神经网络 #2 (7%)', 43, '#6d28d9'],
    ];
    const rows = heads
      .map(([name, val, col], i) => {
        const y = 44 + i * 24;
        const w = (val / 60) * 210;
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
      <!-- Candidate 1 (Chosen) -->
      <rect x="24" y="54" width="150" height="72" rx="12" fill="rgba(5,150,105,0.12)" stroke="#059669" stroke-width="2.4"/>
      <text x="38" y="78" font-size="12.5" font-weight="800" fill="#059669">✓ 候选 ① A➔B➔D</text>
      <text x="38" y="98" font-family="var(--font-num)" font-size="15" font-weight="900" fill="#059669">+¥124</text>
      <text x="38" y="116" font-size="10.5" fill="var(--muted)">占用站点：{A, B}</text>
      <!-- Candidate 2 (Conflict Rejected) -->
      <rect x="196" y="142" width="150" height="72" rx="12" fill="rgba(239,68,68,0.06)" stroke="#dc2626" stroke-width="1.6" stroke-dasharray="5 3"/>
      <text x="210" y="166" font-size="12.5" font-weight="700" fill="#dc2626">✕ 候选 ② C➔B➔D</text>
      <text x="210" y="186" font-family="var(--font-num)" font-size="15" font-weight="800" fill="#dc2626">+¥110</text>
      <text x="210" y="204" font-size="10.5" fill="var(--muted)">与①冲突 B，与③冲突 C</text>
      <!-- Candidate 3 (Chosen) -->
      <rect x="366" y="54" width="150" height="72" rx="12" fill="rgba(5,150,105,0.12)" stroke="#059669" stroke-width="2.4"/>
      <text x="380" y="78" font-size="12.5" font-weight="800" fill="#059669">✓ 候选 ③ C➔E➔D</text>
      <text x="380" y="98" font-family="var(--font-num)" font-size="15" font-weight="900" fill="#059669">+¥92</text>
      <text x="380" y="116" font-size="10.5" fill="var(--muted)">占用站点：{C, E}</text>
      <!-- Conflict edges -->
      <line x1="145" y1="126" x2="215" y2="145" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="4 3"/>
      <text x="150" y="148" font-size="10" fill="#dc2626" font-weight="700">冲突 B</text>
      <line x1="395" y1="126" x2="328" y2="145" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="4 3"/>
      <text x="355" y="148" font-size="10" fill="#dc2626" font-weight="700">冲突 C</text>
      <!-- Summary pill -->
      <rect x="24" y="230" width="492" height="28" rx="8" fill="var(--surface)" stroke="var(--line)"/>
      <text x="270" y="248" text-anchor="middle" font-size="11.5" font-weight="700" fill="#059669">精确分支定界锁选 {① + ③} = +¥216，比冲突次优解 {②} (+¥110) 净多省 ¥106！</text>
    </svg>`;
  }
  return `<svg class="algo-sim-svg" viewBox="0 0 540 270" aria-label="步骤6 合法发车与在途动态延伸闭环">
    <text x="16" y="24" font-family="var(--font-serif)" font-size="13.5" font-weight="700" fill="var(--ink-strong)">合法派车执行、在途容量锁与动态 3–4 站延伸闭环</text>
    <!-- Route timeline -->
    <line x1="68" y1="112" x2="472" y2="112" stroke="#059669" stroke-width="3.2" class="algo-flow-dash"/>
    <!-- Stop A -->
    <circle cx="68" cy="112" r="22" fill="#059669"/>
    <text x="68" y="117" text-anchor="middle" font-size="13" font-weight="800" fill="#fff">A</text>
    <text x="68" y="76" text-anchor="middle" font-family="var(--font-num)" font-size="11.5" font-weight="700" fill="var(--ink-strong)">14:48 发车</text>
    <text x="68" y="152" text-anchor="middle" font-size="11" fill="var(--ink)">实装 260 箱</text>
    <text x="68" y="168" text-anchor="middle" font-size="10" fill="var(--muted)">剩余空容 340 箱</text>
    <!-- Stop B -->
    <circle cx="222" cy="112" r="22" fill="#0284c7"/>
    <text x="222" y="117" text-anchor="middle" font-size="13" font-weight="800" fill="#fff">B</text>
    <text x="222" y="76" text-anchor="middle" font-family="var(--font-num)" font-size="11.5" font-weight="700" fill="var(--ink-strong)">15:06 抵达</text>
    <text x="222" y="152" text-anchor="middle" font-size="11" fill="#0284c7" font-weight="700">实时补装 292 箱</text>
    <text x="222" y="168" text-anchor="middle" font-size="10" fill="var(--muted)">释放 B 园容量锁</text>
    <!-- Optional C -->
    <circle cx="352" cy="112" r="18" fill="var(--surface)" stroke="#7c3aed" stroke-width="2" stroke-dasharray="4 2"/>
    <text x="352" y="116" text-anchor="middle" font-size="11.5" font-weight="700" fill="#7c3aed">C?</text>
    <text x="352" y="76" text-anchor="middle" font-size="10.5" font-weight="700" fill="#7c3aed">在途动态延伸检</text>
    <text x="352" y="152" text-anchor="middle" font-size="10.5" fill="var(--muted)">余容 48箱(92%满)</text>
    <text x="352" y="168" text-anchor="middle" font-size="10" fill="var(--muted)">直奔目的园 D</text>
    <!-- Dest D -->
    <circle cx="472" cy="112" r="24" fill="#0f766e"/>
    <text x="472" y="117" text-anchor="middle" font-size="13" font-weight="800" fill="#fff">D</text>
    <text x="472" y="76" text-anchor="middle" font-family="var(--font-num)" font-size="11.5" font-weight="700" fill="#059669">准时签收 ✓</text>
    <text x="472" y="152" text-anchor="middle" font-size="11" font-weight="800" fill="#059669">552/600 (92%)</text>
    <text x="472" y="168" text-anchor="middle" font-size="10" fill="var(--muted)">总运费 ¥610</text>
    <!-- Receipt bar -->
    <rect x="20" y="196" width="500" height="54" rx="10" fill="var(--surface)" stroke="rgba(5,150,105,0.35)"/>
    <text x="34" y="218" font-size="11.5" font-weight="700" fill="#059669">✓ 官方车次凭证已写入 alloc_pool_dt060.csv（通过 check_allocation 100% 校验）</text>
    <text x="34" y="238" font-family="var(--font-mono)" font-size="10.5" fill="var(--muted)">route: A&gt;B&gt;D | boxes: 552/600 | cost: ¥610 (vs 直发 ¥1,000, 净省 ¥390) | 0 延误违约</text>
  </svg>`;
}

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
    <!-- Causal steady ceiling band (label placed on clear left sky above D0/W1) -->
    <rect x="42" y="${yOf(4.24).toFixed(1)}" width="474" height="${(yOf(4.10) - yOf(4.24)).toFixed(1)}" fill="rgba(124,58,237,0.14)"/>
    <text x="48" y="${(yOf(4.24) - 6).toFixed(1)}" text-anchor="start" font-size="10" font-weight="700" fill="#7c3aed">稳态因果理论上限 ~4.12%–4.20%</text>
    <!-- 8/25 Truncation Audit Line -->
    <line x1="392" y1="34" x2="392" y2="192" stroke="#dc2626" stroke-width="1.6" stroke-dasharray="5 3"/>
    <rect x="332" y="10" width="184" height="20" rx="6" fill="rgba(220,38,38,0.10)"/>
    <text x="424" y="24" text-anchor="middle" font-size="10" font-weight="700" fill="#dc2626">8/25 截断审计：826,219 趟 0 差</text>
    <!-- Curve -->
    <path d="${area}" fill="url(#algoEvoArea)"/>
    <path d="${poly}" fill="none" stroke="#059669" stroke-width="2.8"/>
    ${pts
      .map(
        p => `<circle cx="${p.x}" cy="${yOf(p.rate).toFixed(1)}" r="4.5" fill="#059669" stroke="var(--surface)" stroke-width="1.8"/>
          <text x="${p.x}" y="${(yOf(p.rate) + p.dy).toFixed(1)}" text-anchor="middle" font-family="var(--font-num)" font-size="10.5" font-weight="800" fill="var(--ink-strong)">+${p.rate.toFixed(2)}%</text>`,
      )
      .join('')}
    <!-- Online Checkpoint Ticks -->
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

  return `<svg class="algo-diag-svg" viewBox="0 0 536 248" role="img" aria-label="八头多深度异构集成与信赖域阻尼三阶融合架构">
    <text x="18" y="22" font-size="11.5" font-weight="700" fill="var(--ink-strong)">① 八头多深度异构集成（88 维严格因果输入）</text>
    ${boxes}
    <!-- Connect to Polyak Damping -->
    <path d="M 244 118 H 276" stroke="var(--teal)" stroke-width="2.2"/>
    <polygon points="282,118 274,113 274,123" fill="var(--teal)"/>
    <!-- Right Column: Distilled Proxy + Polyak Damping -->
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

    <text x="18" y="232" font-size="10.8" fill="var(--muted)">纯 NumPy 编译推理零外部黑盒依赖：树模型抓突变阈值 + 残差网抓连续斜率 + L1 锚点抗离群噪点</text>
  </svg>`;
}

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
      <span class="summary-kicker">${icon('cpu', true)}NEURAL-OR V13 · 终极冠军算法架构全景</span>
      <span class="tag">零外部历史 · 9/9 官方逐车 + 截断 ${fmt(cert.compareTruncated.comparedTrips)} 趟 0 差异</span>
    </div>
    <h2 class="algo-hero-title">三层闭环神经运筹架构：从 149 万条月台流水到因果最优拼车决策</h2>
    <p class="algo-hero-sub">
      面对 SHEIN 跨园转运“盲拼暴亏 +47.6%、规则空间薄如纸”的双重挑战，V13 将<b>质量守恒短临预测（感知层）</b>、<b>非对称报童与精确独立集打包（运筹层）</b>和<b>阻尼三阶在线策略迭代（进化层）</b>深度融合，在零历史冷启动下将全月 9 档均省推至 <b>+${(s.meanSavingsRate * 100).toFixed(4)}%（原主线 ${s.multipleOverAdaptive.toFixed(2)} 倍）</b>，经 EVPI 审计证实已兑现因果在线理论极限约 <b>${cs ? `${cs.v13CaptureRatioPct[0]}%–${cs.v13CaptureRatioPct[1]}%` : '97%–98.5%'}</b>。
    </p>
    <div class="algo-hero-metrics">
      <div class="algo-kpi is-champ">
        <small>全月九档平均净节约率（8/1–31）</small>
        <strong>+${(s.meanSavingsRate * 100).toFixed(4)}%</strong>
        <span>累计净省 ¥${wan(s.totalSavings)} 万 · 原主线 ${s.multipleOverAdaptive.toFixed(2)}×</span>
      </div>
      <div class="algo-kpi">
        <small>全分组无负损鲁棒性（19 组 × 9 档）</small>
        <strong>${s.groupPositivity.positive} / ${s.groupPositivity.total}</strong>
        <span>100% 零负损 · 核心 6 档 114/114 全正</span>
      </div>
      <div class="algo-kpi">
        <small>严格零泄露实时后 10 天 / 离线 W4</small>
        <strong>+${(s.liveHoldoutMeanRate * 100).toFixed(3)}%</strong>
        <span>离线冻结 W4 达 +${((v13.holdoutOffline?.week4MeanRate || 0) * 100).toFixed(3)}%</span>
      </div>
      <div class="algo-kpi">
        <small>因果信息天花板兑现度（EVPI 审计）</small>
        <strong>${cs ? `${cs.v13CaptureRatioPct[0]}%–${cs.v13CaptureRatioPct[1]}%` : '97%–98.5%'}</strong>
        <span>全知差距约 85.3% 属不可预测随机性</span>
      </div>
    </div>
    <div class="algo-hero-nav">
      <a class="btn primary" href="#simulations">${icon('bars', true)}查看九档热力矩阵与数学上界</a>
      <a class="btn" href="#judge">${icon('shield', true)}复制官方一键双认证复跑命令</a>
      <button type="button" class="btn" data-algo-scroll="algoMicroSim">${icon('replay', true)}直达 6 步单分钟决策演示 ↓</button>
      <button type="button" class="btn" data-algo-scroll="algoLineageSec">${icon('trend', true)}直达完整 14 代演进谱系 ↓</button>
    </div>
  </section>

  <!-- Section 1: Interactive 5-Stage End-to-End Flowchart -->
  <section class="panel bento-spot section" id="algoPipelineSec">
    ${panelHead('端到端数据获取、处理与三层神经运筹执行流程图（点击任意节点展开内部解剖）', '紫色虚线闭环表示周期在线自进化路径；橙色竖线严格隔离实时决策域与历史训练域，确保 0 未来数据泄露', tag(`当前解剖：阶段 ${PIPELINE_STAGES[state.activeStage].num}`))}
    <div id="algoFlowSvgHost">${renderFlowchartSvg(state.activeStage)}</div>
    <div id="algoStageInspHost">${renderStageInspector(state.activeStage)}</div>
  </section>

  <!-- Section 2: Interactive 6-Step Single-Minute Decision Walkthrough -->
  <section class="panel bento-spot section" id="algoMicroSim">
    ${panelHead('可视化微观演示：V13 在单分钟内如何完成一趟最优拼车决策（6 步交互沙盘）', '点击下方步骤卡片或「自动逐步演示」，直观透视从原始数据刷入、概率预测、物理估值、八头投票到独立集打包与合规发车的每一步', `<button type="button" class="btn ${state.simPlaying ? 'primary' : ''}" data-algo-play>${state.simPlaying ? '⏸ 暂停演示' : '▶ 自动逐步演示'}</button>`)}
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

  <!-- Section 3: Dual Architectural Diagrams (31-Day Causal Timeline + 8-Head Damped PI-3) -->
  <div class="algo-dual-grid section">
    <section class="panel bento-spot">
      ${panelHead('31 天零历史在线因果进化时间轴', '无需任何外部历史，随业务数据自然流入逐周进化并严格通过 8/25 截断审计', tag('8 个严格因果检查点'))}
      ${renderTimelineSvg(v13)}
    </section>
    <section class="panel bento-spot">
      ${panelHead('八头多深度异构集成与信赖域阻尼三阶融合', '微秒级蒸馏代理支撑再生耦合采样，Polyak 阻尼锚点彻底根治在线策略过冲', tag('纯 NumPy · 零黑盒依赖'))}
      ${renderEnsembleSvg()}
    </section>
  </div>

  <!-- Section 4: Full 14-Generation Algorithm Lineage Table -->
  <section class="panel bento-spot section" id="algoLineageSec">
    ${panelHead(
      '完整 14 代算法研发演进全谱系（V0 基线 → V1–V13 逐代进化 → V14 极限审计封箱）',
      '每一代均列明完整中文名称、直击痛点、核心机制突破与如实标注的验证口径，彻底厘清从 +0.718% 到 +3.6481% 的每一步跃迁来源',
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

function updateFlowOnly() {
  const fHost = document.querySelector('#algoFlowSvgHost');
  const iHost = document.querySelector('#algoStageInspHost');
  const tagEl = document.querySelector('#algoPipelineSec .phead .tag');
  if (fHost) fHost.innerHTML = renderFlowchartSvg(state.activeStage);
  if (iHost) iHost.innerHTML = renderStageInspector(state.activeStage);
  if (tagEl) tagEl.textContent = `当前解剖：阶段 ${PIPELINE_STAGES[state.activeStage].num}`;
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
    if (!state.v13) throw new Error('尚未检测到 V13 算法核验快照（/api/v13）');
    paint();
    const cert = state.v13.certification;
    document.querySelector('#pageMeta').innerHTML = `<span>${icon('cpu', true)}Neural-OR V13 终极冠军 · 零外部历史</span><span>${icon('shield', true)}官方逐车 ${cert.checkAllocation.passed}/${cert.checkAllocation.total}（${fmt(cert.checkAllocation.totalTrips)} 趟）· 截断 ${fmt(cert.compareTruncated.comparedTrips)} 趟 0 差异</span>`;
  } catch (err) {
    if (currentId() === 'algorithm') {
      document.querySelector('#algoBody').innerHTML = failure(err.message, 'data-algo-retry');
    }
  }
}

export default {
  id: 'algorithm',
  render: () =>
    pageHeader('一页透视 V13 冠军算法：端到端数据流流程图、单分钟决策 6 步演示、在线因果进化机制与完整 14 代演进谱系。') +
    `<div id="algoBody">${loading('正在装载 V13 神经运筹算法全景与演进谱系…')}</div>`,
  mount: load,
  unmount: stopSimPlay,
};

on('click', '[data-algo-retry]', () => load());
on('click', '[data-algo-stage]', el => {
  state.activeStage = Number(el.dataset.algoStage) || 0;
  updateFlowOnly();
});
on('click', '[data-algo-step]', el => {
  stopSimPlay();
  state.simStep = Number(el.dataset.algoStep) || 0;
  updateMicroOnly();
});
on('click', '[data-algo-prev]', () => {
  stopSimPlay();
  if (state.simStep > 0) {
    state.simStep -= 1;
    updateMicroOnly();
  }
});
on('click', '[data-algo-next]', () => {
  stopSimPlay();
  state.simStep = (state.simStep + 1) % MICRO_STEPS.length;
  updateMicroOnly();
});
on('click', '[data-algo-play]', () => {
  if (state.simPlaying) {
    stopSimPlay();
    updateMicroOnly();
    return;
  }
  state.simPlaying = true;
  updateMicroOnly();
  state.simTimer = setInterval(() => {
    if (currentId() !== 'algorithm') {
      stopSimPlay();
      return;
    }
    state.simStep = (state.simStep + 1) % MICRO_STEPS.length;
    updateMicroOnly();
  }, 2600);
});
on('click', '[data-lin-filter]', el => {
  state.linFilter = el.dataset.linFilter || 'all';
  document.querySelectorAll('[data-lin-filter]').forEach(b => b.classList.toggle('on', b.dataset.linFilter === state.linFilter));
  const host = document.querySelector('#algoLineageHost');
  if (host && state.v13) host.innerHTML = renderLineageTable(state.v13);
});
on('click', '[data-algo-scroll]', el => {
  document.getElementById(el.dataset.algoScroll)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
