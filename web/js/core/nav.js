// Site map organized around the 1 + 4 narrative framework:
//   一页结论 + 问题诊断(2) + 优化方案(2) + 量化验证(2) + 应用落地(2)

export const NAV = [
  {
    title: '核心总览',
    pages: [{ id: 'summary', label: '一页结论', icon: 'flag' }],
  },
  {
    title: '问题诊断',
    pages: [
      { id: 'overview', label: '成本与装载诊断', icon: 'grid' },
      { id: 'insights', label: '时段与线路深挖', icon: 'clock' },
    ],
  },
  {
    title: '优化方案',
    pages: [
      { id: 'algorithm', label: '整体框架', icon: 'cpu' },
      { id: 'algorithm-forecast', label: '短临到货预测', icon: 'trend' },
      { id: 'algorithm-value', label: '反事实价值学习', icon: 'spark' },
      { id: 'algorithm-decision', label: '在线拼车决策', icon: 'merge' },
    ],
  },
  {
    title: '量化验证',
    pages: [
      { id: 'upstream', label: '预测效果验证', icon: 'trend' },
      { id: 'simulations', label: '优化方法验证', icon: 'bars' },
      { id: 'playback', label: '逐车动态仿真', icon: 'replay' },
    ],
  },
  {
    title: '应用落地',
    pages: [
      { id: 'judge', label: '边界与落地路线', icon: 'shield' },
      { id: 'windows', label: '按线路调整等待时限', icon: 'sliders' },
    ],
  },
];

export const SUBPAGES = [
  { id: 'network', label: '园区路网拓扑', icon: 'location', group: '问题诊断', parent: 'overview' },
  { id: 'structure', label: '货类结构分析', icon: 'pie', group: '问题诊断', parent: 'overview' },
  { id: 'lanes', label: '全量线路明细', icon: 'lanes', group: '问题诊断', parent: 'overview' },
  { id: 'replay', label: '盲拼反例解剖', icon: 'merge', group: '量化验证', parent: 'simulations' },
  { id: 'capacity', label: '车型与容量边界', icon: 'box', group: '应用落地', parent: 'windows' },
  { id: 'directions', label: '改进方向全景', icon: 'truck', group: '应用落地', parent: 'judge' },
];

export const HOME = 'summary';

/** Old links that should keep working. */
const ALIASES = { sources: 'overview' };

const byId = new Map([
  ...NAV.flatMap(group => group.pages.map(page => [page.id, { ...page, group: group.title, parent: null }])),
  ...SUBPAGES.map(page => [page.id, page]),
]);

export const pageInfo = id => byId.get(id);

export function currentId() {
  const hash = decodeURIComponent(location.hash.slice(1));
  const id = ALIASES[hash] || hash;
  return byId.has(id) ? id : HOME;
}

export function go(id) {
  location.hash = id;
}
