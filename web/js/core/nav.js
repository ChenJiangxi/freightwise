// Site map organized around the official SHEIN F2 100-point rubric mental model.
// Every page appears once in the sidebar under its scoring-aligned group.

export const NAV = [
  {
    title: '核心结论',
    pages: [
      { id: 'summary', label: '一页结论', icon: 'flag' },
      { id: 'algorithm', label: 'V13 算法全景', icon: 'cpu' },
      { id: 'judge', label: '评委验收与落地', icon: 'shield' },
    ],
  },
  {
    title: '业务诊断 · 25分',
    pages: [
      { id: 'overview', label: '成本与装载', icon: 'grid' },
      { id: 'network', label: '园区路网', icon: 'location' },
      { id: 'insights', label: '时段与线路', icon: 'clock' },
      { id: 'structure', label: '货类结构', icon: 'pie' },
      { id: 'lanes', label: '线路分析', icon: 'lanes' },
    ],
  },
  {
    title: '同档拼车与边界 · 30分',
    pages: [
      { id: 'playback', label: '逐车回放', icon: 'replay' },
      { id: 'simulations', label: '同档仿真与上界', icon: 'bars' },
      { id: 'replay', label: '提前拼车反例', icon: 'merge' },
    ],
  },
  {
    title: '商业方案与演进 · 20分',
    pages: [
      { id: 'windows', label: '按线路定时限', icon: 'sliders' },
      { id: 'upstream', label: '上游信息', icon: 'trend' },
      { id: 'capacity', label: '车型与容量', icon: 'box' },
      { id: 'directions', label: '方向概览', icon: 'truck' },
    ],
  },
];

export const HOME = 'summary';

/** Old links that should keep working. */
const ALIASES = { sources: 'overview' };

const byId = new Map(NAV.flatMap(group => group.pages.map(page => [page.id, { ...page, group: group.title }])));

export const pageInfo = id => byId.get(id);

export function currentId() {
  const hash = decodeURIComponent(location.hash.slice(1));
  const id = ALIASES[hash] || hash;
  return byId.has(id) ? id : HOME;
}

export function go(id) {
  location.hash = id;
}
