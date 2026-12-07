// Hash router. Each page module registers { id, layout?, render(), mount?(), unmount?() }:
//   render()  returns the page HTML (synchronous, from data already in memory);
//   mount()   runs after the HTML is in the DOM and may fetch more data;
//   unmount() runs before the page is replaced or re-rendered ({ leaving } tells which).

import { hideTooltip } from './charts.js';
import { app } from './context.js';
import { closeModal } from './modal.js';
import { currentId, pageInfo } from './nav.js';
import { renderChrome } from './shell.js';

// Pages with their own data-driven conclusion cards (overview, upstream,
// simulations, windows and replay) render those cards themselves.
const pageTakeaways = {
  insights: ['诊断要点', '按日期、货类和时限查看低装载车次与成本，定位尾车集中出现的时段和线路；筛选条件改变后，下方结果随之更新。'],
  'algorithm-forecast': ['方法要点', '利用当前及历史可见的月台到货与上游完工信息，预测近期到货和波动，为满载保护及途经园装载估计提供依据。'],
  'algorithm-value': ['方法要点', '从同一状态对照执行与跳过候选动作的后续成本，学习即时估值之外的价值修正，帮助决策兼顾后续队列影响。'],
  'algorithm-decision': ['方法要点', '先检查时效、容量与货类等约束，再结合即时收益和价值修正评分，选择站点不冲突的派车组合。'],
  judge: ['落地要点', '现行时限内先验证拼车调度；调整等待时限或车型属于额外方案，应单独评估时效、成本和现场实施条件。'],
  playback: ['回放要点', '选择方案、日期和等待时限，可沿时间轴查看车辆发车、途经和到达，以及园区库存变化；这是计划回放，不代表真实现场运行。'],
  network: ['路网要点', '结合园区货流、直发费用与可行路径，识别潜在途经集货机会；是否派车还要满足货类、容量和时效约束。'],
  lanes: ['线路要点', '按线路、货类和时段查看箱量、装载及运费，定位尾车与低装载成本集中的位置。'],
  structure: ['货类分析要点', '不同货类的流量、可混装条件和装载表现不同，需按货类比较成本与拼车空间，不能只看全网平均值。'],
  capacity: ['车型分析要点', '车型容量变化和报价会共同影响运费；页面展示条件测算及盈亏平衡价格，实际应用需核实报价与装卸条件。'],
  directions: ['方案要点', '先比较现行时限内的拼车优化，再单独评估调整时限和车型等扩展方案及其实施条件。'],
};

const pages = new Map();
const main = document.querySelector('#main');
let active = null;
let lastCurrency = null;
let lastDefaultDt = null;

export function registerPage(page) {
  pages.set(page.id, page);
}

export function render() {
  hideTooltip();
  const id = currentId();
  const page = pages.get(id);
  if (active?.page.unmount) active.page.unmount({ leaving: active.id !== id });
  if (location.hash && location.hash.slice(1) !== id) history.replaceState(null, '', '#' + id);

  document.body.classList.toggle('playback-layout', page.layout === 'stage');
  renderChrome(id);
  main.classList.remove('fw-stage-enter');
  main.innerHTML = page.render();
  const takeaway = pageTakeaways[id];
  if (takeaway) {
    const card = `<section class="exec-lead page-takeaway" aria-label="${takeaway[0]}"><div class="phead"><h2>${takeaway[0]}</h2></div><p class="explain">${takeaway[1]}</p></section>`;
    const anchor = main.querySelector(page.layout === 'stage' ? '.stage-header' : '.page-meta');
    anchor?.insertAdjacentHTML('afterend', card);
  }
  if (page.layout !== 'stage') {
    void main.offsetWidth;
    main.classList.add('fw-stage-enter');
  }
  active = { id, page };
  page.mount?.();

  const info = pageInfo(id);
  document.title = `Freightwise · ${info.label}`;
}

export function start() {
  window.addEventListener('hashchange', () => {
    document.body.classList.remove('navopen');
    closeModal();
    render();
    window.scrollTo(0, 0);
  });
  // Site-wide reactive currencyUnit & defaultDt settings sync across all 14 pages
  window.addEventListener('fw-settings-change', e => {
    const detail = e.detail || {};
    const curChanged = detail.currencyUnit && detail.currencyUnit !== lastCurrency;
    const dtChanged = detail.defaultDt && detail.defaultDt !== lastDefaultDt;
    if (curChanged) lastCurrency = detail.currencyUnit;
    if (dtChanged) {
      lastDefaultDt = detail.defaultDt;
      if (app.deltas.includes(Number(detail.defaultDt))) app.dt = Number(detail.defaultDt);
    }
    if ((curChanged || dtChanged) && active && active.page.layout !== 'stage') {
      render();
    }
  });
  render();
}
