import { pageHeader } from '../core/shell.js';

const pages = {
  'algorithm-forecast': {
    number: '01', label: '短临到货预测', eyebrow: 'PERCEPTION / 感知',
    title: '看见即将到达的货量',
    intro: '结合已发生的到货节奏与上游完工信息，估计决策时刻之后短时间内的到货量，为发车和拼车判断提供依据。',
    question: '当前尾货需要发车，还是稍等就能装满？途经园区在车辆抵达时会有多少货？',
    stages: [
      ['01 / 输入', '当前可见的信息', '使用月台已到货量、线路近期变化和上游完工信息；预测与决策不读取未来实际到货。'],
      ['02 / 预测', '不同时间范围的到货分布', '结合近期节奏与在线特征，估计不同预测时长的到货期望及波动，并在预测时长之间插值。'],
      ['03 / 应用', '支撑候选方案估值', '估计等待期间是否可能装满，以及车辆到达途经园区时可能装载的货量。'],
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
      ['01 / 构造样本', '从已发生窗口选取决策点', '在历史运行窗口中采集候选状态与动作，并保留库存、在途等与后续演化有关的信息。'],
      ['02 / 反事实回放', '比较不同行动的后果', '从相同决策状态出发对照候选动作及基准，结合后续回放和终端价值，形成动作收益样本。'],
      ['03 / 学习与更新', '学习价值修正并用于评分', '集成模型拟合收益修正；策略迭代使用蒸馏代理加速回放，模型按检查点利用已发生数据更新。'],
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
      ['01 / 生成与筛选', '先满足运输约束', '按目的地、货类、车辆容量、路程与等待时限生成候选；考虑在途容量与预约，保护具有自然满载机会的直发车。'],
      ['02 / 方案评分', '综合即时收益与后续影响', '依据预测装载量、运费和机会成本计算物理收益；符合条件时叠加学习得到的价值修正及风险门控。'],
      ['03 / 组合与执行', '选择无冲突方案并滚动更新', '对同一时刻的候选进行站点不冲突组合，执行发车并记录相关占用；随新到货与状态变化继续决策。'],
    ],
    noteTitle: '决策遵守现实约束',
    note: '算法在现行运输时效、车型容量和货类等约束下运行。预测和价值学习用于辅助选择，不能替代可行性检查。',
    next: ['algorithm', '返回整体框架 →'],
  },
};

function makePage(id) {
  const p = pages[id];
  return {
    id,
    render() {
      return `${pageHeader(`${p.label}：在线拼车优化方法拆解。`)}
        <section class="method-hero">
          <div class="method-eyebrow">${p.eyebrow}<span>${p.number} / 03</span></div>
          <p class="method-label">${p.label}</p>
          <h2>${p.title}</h2><p class="method-intro">${p.intro}</p>
          <div class="method-question"><small>要回答的问题</small><strong>${p.question}</strong></div>
        </section>
        <section class="panel section method-process">
          <div class="method-heading"><div><small>HOW IT WORKS</small><h2>从信息到行动</h2></div><span>三个关键步骤</span></div>
          <div class="method-stages">${p.stages.map(([n, title, text]) => `<article class="method-stage"><span>${n}</span><h3>${title}</h3><p>${text}</p></article>`).join('')}</div>
        </section>
        <section class="method-note"><div><small>在整体框架中的位置</small><h3>${p.noteTitle}</h3><p>${p.note}</p></div><a href="#${p.next[0]}">${p.next[1]}</a></section>`;
    },
  };
}

export const forecastPage = makePage('algorithm-forecast');
export const valuePage = makePage('algorithm-value');
export const decisionPage = makePage('algorithm-decision');
