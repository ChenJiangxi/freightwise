// Site map organized around the 1 + 4 narrative framework:
//   一页结论 + 一、问题诊断 + 二、优化方案 + 三、量化验证 + 四、应用落地

export const NAV = [
  {
    title: '核心总览',
    pages: [{ id: 'summary', label: '一页结论', icon: 'flag' }],
  },
  {
    title: '一、问题诊断',
    pages: [
      { id: 'overview', label: '成本与装载诊断', icon: 'grid' },
      { id: 'insights', label: '时段与线路深挖', icon: 'clock' },
    ],
  },
  {
    title: '二、优化方案',
    pages: [{ id: 'algorithm', label: '预测与决策方案', icon: 'cpu' }],
  },
  {
    title: '三、量化验证',
    pages: [
      { id: 'simulations', label: '全档位量化对比', icon: 'bars' },
      { id: 'playback', label: '逐车动态仿真', icon: 'replay' },
    ],
  },
  {
    title: '四、应用落地',
    pages: [
      { id: 'judge', label: '边界与落地路线', icon: 'shield' },
      { id: 'windows', label: '分档试点沙盘', icon: 'sliders' },
    ],
  },
];

export const SUBPAGES = [
  { id: 'network', label: '园区路网拓扑', icon: 'location', group: '一、问题诊断', parent: 'overview' },
  { id: 'structure', label: '货类结构分析', icon: 'pie', group: '一、问题诊断', parent: 'overview' },
  { id: 'lanes', label: '全量线路明细', icon: 'lanes', group: '一、问题诊断', parent: 'insights' },
  { id: 'upstream', label: '上游先导信号', icon: 'trend', group: '二、优化方案', parent: 'algorithm' },
  { id: 'replay', label: '盲拼反例解剖', icon: 'merge', group: '三、量化验证', parent: 'simulations' },
  { id: 'capacity', label: '车型与容量边界', icon: 'box', group: '四、应用落地', parent: 'windows' },
  { id: 'directions', label: '改进方向全景', icon: 'truck', group: '四、应用落地', parent: 'judge' },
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
