import { pageHeader } from '../core/shell.js';
import { loadV13 } from '../core/api.js';
import { panelHead, tag } from '../core/ui.js';

const technical = {
  'algorithm-forecast': {
    flowInput: '当前库存 · 近期到货 · 上游完工', flowOutput: '输出：不同时间范围的到货预测，供候选估值使用',
    title: '预测对象与误差口径', subtitle: '预测结果服务于具体候选方案的等待与到站时点',
    formula: 'Q̂(t, h) = E[未来 h 分钟到货量 | 时刻 t 可见信息]',
    explanation: 't 为当前决策时刻，h 为预测时长。模型还提供波动等信息；实际估值会结合不同预测时长和库存状态。这里的公式表达预测目标，不代表完整的模型计算式。',
    evidenceTitle: '60 分钟档 · 预测查询误差',
    evidenceNote: '来自 V13 全月运行快照的预测查询 WMAPE；仅针对策略实际发起并记录的预测查询，不代表所有线路或所有时间窗的预测误差。',
  },
  'algorithm-value': {
    flowInput: '已发生窗口 · 候选状态与动作', flowOutput: '输出：候选动作的价值修正，供评分使用',
    title: '从反事实回放到价值修正', subtitle: '同一状态下比较执行与跳过候选动作的后续成本',
    formula: '动作收益 = 跳过动作的后续成本 − 执行动作的后续成本',
    explanation: '两条回放轨迹若在截止前汇合，以累计成本差形成样本；未汇合时加入终端成本估计。训练时从收益样本中扣除即时物理估值，学习剩余的价值修正；实现中还对样本和目标进行裁剪、加权。',
    evidenceTitle: '冻结留出 · 整体策略结果',
    evidenceNote: '8 月 22 日固定检查点后不再重训，从空队列回放至 8 月 31 日。该结果检验完整策略，不是价值学习模块的单独贡献。',
  },
  'algorithm-decision': {
    flowInput: '当前状态 · 到货预测 · 价值修正', flowOutput: '输出：满足约束且站点不冲突的派车组合',
    title: '评分与组合决策', subtitle: '先核验可行性，再评估收益并消除站点冲突',
    formula: '候选评分 = 即时物理收益 + α × 学得的价值修正 − 风险调整',
    explanation: '此式概括价值模型参与评分的情况：α 为价值修正权重；风险调整仅在相应条件下触发。未启用价值模型的候选以物理收益等规则评估。随后在可行候选中选择站点不冲突的组合。',
    evidenceTitle: '60 分钟档 · 全月实际回放',
    evidenceNote: '2026 年 8 月全月、同档直发对照；该结果来自完整 V13 策略，不能归因于单一模块。',
  },
};

const pages = {
  'algorithm-forecast': {
    number: '01', label: '短临到货预测', eyebrow: 'PERCEPTION / 感知',
    title: '看见即将到达的货量',
    intro: '结合已发生的到货节奏与上游完工信息，估计决策时刻之后短时间内的到货量，为发车和拼车判断提供依据。',
    question: '当前尾货需要发车，还是稍等就能装满？途经园区在车辆抵达时会有多少货？',
    stages: [
      ['01 / 信息', '汇集当前可见数据', '按线路获取月台已到货量、上游完工与历史到货记录，不读取未来实际到货。'],
      ['02 / 特征', '提取短时与历史信号', '构造近期到货节奏、上游完工脉冲与历史同时段变化等特征。'],
      ['03 / 预测', '估计不同时间范围的到货', '基于冷启动规则或已训练模型预测多个时间锚点，并在锚点之间插值。'],
      ['04 / 应用', '支撑候选方案估值', '结合到货波动，判断等待期间的满载机会和车辆抵站时的可装货量。'],
    ],
    noteTitle: '预测在这里发挥什么作用？',
    note: '预测不是直接给出派车指令。预测结果与现有库存、运输时间、容量和费用一起进入候选方案评估；实际到站装货仍取决于当时可用库存。',
    next: ['algorithm-value', '继续了解价值学习 →'],
  },
  'algorithm-value': {
    number: '02', label: '反事实价值学习', eyebrow: 'LEARNING / 学习',
    title: '衡量一次拼车的后续影响',
    intro: '当前拼走一部分货，可能减少眼前的车次，也可能改变后续队列。价值学习通过对照回放，估计候选动作相对基准的收益修正。',
    question: '这一趟看起来省钱，但它会不会让后面的货更难拼、增加尾车？',
    stages: [
      ['01 / 采样', '采集候选决策点', '在已发生窗口采集候选动作及队列、库存、在途和预约状态。'],
      ['02 / 回放', '比较执行与跳过', '从同一状态分别执行和跳过候选动作，沿相同后续事件推进两条轨迹。'],
      ['03 / 标签', '计算动作收益与残差', '汇合时比较累计成本；未汇合则加入终端成本估计，再扣除即时物理收益。'],
      ['04 / 训练', '拟合价值修正', '利用加权样本训练树模型与神经网络集成，估计候选动作的收益修正。'],
      ['05 / 更新', '策略迭代与部署', '使用蒸馏代理辅助策略迭代，按检查点利用已发生数据更新模型并参与候选评分。'],
    ],
    noteTitle: '价值学习不是单独的派车规则',
    note: '在模型可用且候选满足相应条件时，价值修正与即时物理收益共同构成决策评分；部分场景还考虑模型分歧。冷启动和其他情况仍由物理估值与规则支撑。',
    next: ['algorithm-decision', '继续了解拼车决策 →'],
  },
  'algorithm-decision': {
    number: '03', label: '在线拼车决策', eyebrow: 'DECISION / 决策',
    title: '把预测与价值转化为可执行派车',
    intro: '围绕当前库存和待发货物，生成可行路线，综合即时经济性与价值修正，并处理候选路线之间的资源冲突。',
    question: '哪些货可以一起运，何时发车，如何避免多辆车同时争用同一站点？',
    stages: [
      ['01 / 状态', '识别当前队列', '按目的地与货类组织库存，识别临期货物、在途车辆及预约占用。'],
      ['02 / 候选', '生成可行路线', '结合线路、车辆容量、行程和货物时限，生成并筛选拼车候选。'],
      ['03 / 估值', '计算即时物理收益', '结合预测到货、装载量、运费与机会成本评估，并保护具有自然满载机会的队列。'],
      ['04 / 修正', '加入后续价值', '模型可用且满足条件时叠加价值修正；部分情况按模型分歧进行风险调整。'],
      ['05 / 组合', '选择无冲突路线', '综合同一时刻的候选得分，选择不争用站点的派车组合。'],
      ['06 / 执行', '发车并更新状态', '扣减已装货量并记录在途及预约占用，随新事件到达继续滚动决策。'],
    ],
    noteTitle: '决策遵守现实约束',
    note: '算法在现行运输时效、车型容量和货类等约束下运行。预测和价值学习用于辅助选择，不能替代可行性检查。',
    next: ['algorithm', '返回整体框架 →'],
  },
};

// 内容对应 V13 的实际实现；示例只说明计算关系，不表示真实车次。
const details = {
  'algorithm-forecast': {
    heading: '预测模型如何构造', subtitle: '按线路和预测时长组织输入，结合冷启动与在线拟合',
    cards: [
      ['01 / 特征', '从已知信息提取信号', '按起点、目的地与货类汇总近期月台到货；结合上游短时完工脉冲、近期变化与历史同时间节奏，构造在线特征。'],
      ['02 / 多时长', '对齐等待和车辆到站', '模型设置 10、25、45、80、140 分钟锚点；预测时根据目标时长在锚点间插值，并进行时间尺度调整。'],
      ['03 / 更新', '从冷启动逐步适配', '缺少历史时使用冷启动规则；积累已完成的历史样本后，以正则化回归拟合预测，结合线路历史残差刻画波动。'],
    ],
    exampleTitle: '预测怎样进入装载判断',
    example: '例如某途经园现有 100 箱、车辆约 25 分钟后到达，预测期间新增 80 箱；若该车剩余容量为 150 箱，则可用于估值的装载量会受到 150 箱容量上限约束。实际装载以到站时可用库存为准。',
    exampleFormula: '示意：可装载量 ≤ min（车辆剩余容量，现有库存 + 新增到货）',
  },
  'algorithm-value': {
    heading: '反事实价值如何学出来', subtitle: '对照同一起点下的执行与跳过，学习即时估值以外的影响',
    cards: [
      ['01 / 配对回放', '保持相同初始状态', '对采集到的候选动作分别执行与跳过，从同一队列、在途与预约状态继续回放，比较两条轨迹的费用。'],
      ['02 / 构造标签', '成本差减去即时估值', '若轨迹达到状态汇合，用累计成本差；否则在截点补充终端成本估计。再扣除即时物理收益，得到模型拟合的残差目标。'],
      ['03 / 集成迭代', '训练、蒸馏并更新', '由 6 个梯度提升树模型和 2 个残差神经网络构成集成；策略迭代使用蒸馏代理辅助回放，并在检查点更新。'],
    ],
    exampleTitle: '价值修正的含义',
    example: '假设配对回放中，跳过该动作的总成本为 1,300 元、执行后为 1,180 元，动作收益为 120 元；若即时物理收益为 80 元，剩余 40 元可视为待学习的后续影响。实际训练还包括标签裁剪与样本加权。',
    exampleFormula: '示意：价值修正目标 = （1,300 − 1,180）− 80 = 40 元',
  },
  'algorithm-decision': {
    heading: '从候选路线到发车组合', subtitle: '把可行性、即时经济性和后续影响放在同一个决策过程中',
    cards: [
      ['01 / 可行性', '库存、时限与车型', '按目的地和货类组织队列，检查路线行程、货物截止时间和车辆容量；在途与预约容量也参与可行性判断。'],
      ['02 / 经济性', '估算物理收益与风险', '结合当前库存、预测到货和绕行成本估算候选收益；对可能自然装满的队列进行保护，并视条件加入价值修正和风险门控。'],
      ['03 / 组合执行', '避免站点争用', '同一时刻多条路线可能共享起点或途经点，采用最大权重的不相交组合，选出可同时执行的候选并更新系统状态。'],
    ],
    exampleTitle: '为什么要做无冲突组合',
    example: '假设候选 A、B 共享一个站点，得分分别为 100 和 80；候选 C 与 A 冲突但与 B 不冲突，得分为 70。可同时选 B 和 C，组合得分 150，高于单选 A 的 100。数字仅用于说明。',
    exampleFormula: '示意：max { A = 100，B + C = 150 } = 150',
  },
};

function makePage(id) {
  const p = pages[id];
  const t = technical[id];
  const d = details[id];
  return {
    id,
    render() {
      return `${pageHeader(`${p.label}：在线拼车优化方法拆解。`)}
        <section class="method-hero algo-hero">
          <div class="algo-hero-top"><span class="algo-kicker">${p.label}</span><span class="tag">方法模块 ${p.number} / 03</span></div>
          <h2 class="algo-hero-title">${p.title}</h2><p class="algo-hero-sub">${p.intro}</p>
          <div class="method-question"><small>要回答的问题</small><strong>${p.question}</strong></div>
        </section>
        <section class="panel bento-spot section method-process method-flow-${id}">
          ${panelHead('内部流程', '沿着输入、处理和输出，查看各步骤如何衔接', tag(`${p.stages.length} 个关键步骤`))}
          <div class="method-flow-input"><b>输入</b><span>${t.flowInput}</span></div>
          <div class="framework-connector" aria-hidden="true">↓</div>
          <div class="method-stages">${p.stages.map(([n, title, text]) => `<article class="method-stage"><span>${n}</span><h3>${title}</h3><p>${text}</p></article>`).join('')}</div>
          <div class="framework-connector" aria-hidden="true">↓</div>
          <div class="method-flow-output">${t.flowOutput}</div>
        </section>
        <section class="panel bento-spot section method-process">
          ${panelHead(t.title, t.subtitle, tag('方法说明'))}
          <div class="method-formula">${t.formula}</div><p class="method-explanation">${t.explanation}</p>
        </section>
        <section class="panel bento-spot section method-process">
          ${panelHead(d.heading, d.subtitle, tag('核心机制'))}
          <div class="framework-grid method-detail-grid">${d.cards.map(([num, title, text]) => `<article class="framework-node"><span class="framework-num">${num}</span><h3>${title}</h3><p>${text}</p></article>`).join('')}</div>
          <div class="method-example"><div class="method-example-label">${d.exampleTitle} · 示意</div><p>${d.example}</p><div class="method-formula">${d.exampleFormula}</div></div>
        </section>
        <section class="panel bento-spot section method-process">
          ${panelHead(t.evidenceTitle, t.evidenceNote, tag('实际回放数据'))}
          <div class="algo-hero-metrics method-evidence" id="methodEvidence"><span class="sub">正在读取 V13 结果快照…</span></div>
        </section>
        <section class="method-note"><div><small>在整体框架中的位置</small><h3>${p.noteTitle}</h3><p>${p.note}</p></div><a href="#${p.next[0]}">${p.next[1]}</a></section>`;
    },
    async mount() {
      const v = await loadV13().catch(() => null);
      const host = document.querySelector('#methodEvidence');
      if (!host || location.hash !== `#${id}`) return;
      const r = v?.runs?.find(x => x.dt === 60);
      if (!r) { host.textContent = '结果快照暂不可用'; return; }
      const pct = x => Number.isFinite(x) ? `${(x * 100).toFixed(2)}%` : '—';
      const money = x => Number.isFinite(x) ? `¥${(x / 10000).toFixed(2)} 万` : '—';
      const entries = id === 'algorithm-forecast' ? [
        ['预测查询 WMAPE', pct(r.wmape), '60 分钟档 · 全月'],
        ['等待上限', '60 分钟', '指定场景'],
        ['数据期间', '8 / 1—8 / 31', '2026 年'],
      ] : id === 'algorithm-value' ? [
        ['留出九档平均节约率', pct(v.holdoutOffline?.holdoutMeanRate), '冻结检查点 · 完整策略'],
        ['检查点', '8 月 22 日', '之后不重训'],
        ['价值模型', '8 个成员', '树模型与神经网络集成'],
      ] : [
        ['同档直发运费', money(r.baselineCost), '60 分钟档'],
        ['优化后运费', money(r.cost), '60 分钟档'],
        ['节约率', pct(r.savingsRate), `节省 ${money(r.savings)}`],
        ['拼车车次', Number(r.pools).toLocaleString('zh-CN'), '全月回放'],
      ];
      host.innerHTML = entries.map(([label, value, sub]) => `<div class="algo-metric"><small>${label}</small><strong>${value}</strong><span>${sub}</span></div>`).join('');
    },
  };
}

export const forecastPage = makePage('algorithm-forecast');
export const valuePage = makePage('algorithm-value');
export const decisionPage = makePage('algorithm-decision');
