// Site map: every page appears once in the sidebar under its group.
// The page label is used verbatim in the sidebar, the page title and the browser tab.

export const NAV = [
  {
    title: '结论',
    pages: [{ id: 'summary', label: '一页结论', icon: 'flag' }],
  },
  {
    title: '仿真回放',
    pages: [
      { id: 'playback', label: '逐车回放', icon: 'replay' },
      { id: 'simulations', label: '仿真对照', icon: 'bars' },
    ],
  },
  {
    title: '业务总览',
    pages: [
      { id: 'overview', label: '成本与装载', icon: 'grid' },
      { id: 'network', label: '园区路网', icon: 'location' },
      { id: 'lanes', label: '线路分析', icon: 'lanes' },
    ],
  },
  {
    title: '问题诊断',
    pages: [
      { id: 'insights', label: '时段与线路', icon: 'clock' },
      { id: 'structure', label: '货类结构', icon: 'pie' },
      { id: 'upstream', label: '上游信息', icon: 'trend' },
    ],
  },
  {
    title: '改进方向',
    pages: [
      { id: 'directions', label: '方向概览', icon: 'truck' },
      { id: 'windows', label: '按线路定时限', icon: 'sliders' },
      { id: 'capacity', label: '车型与容量', icon: 'box' },
      { id: 'replay', label: '提前拼车反例', icon: 'merge' },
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
