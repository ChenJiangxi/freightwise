// 提前拼车反例 (#replay): why pooling whatever is on the dock right now raised the
// month's bill on two lanes, even though a single pooled trip looks cheaper.

import { baseline } from '../core/context.js';
import { on } from '../core/events.js';
import { fmt, pct } from '../core/format.js';
import { render } from '../core/router.js';
import { pageHeader } from '../core/shell.js';
import { button, metricRows, panelHead, tag } from '../core/ui.js';
import { CASE_CAPACITY, CASE_DT, DEST, START, VIA, caseFacts } from './case-data.js';
import { showCaseOnMap } from './network.js';

const state = { step: 0 };

function steps(f) {
  return [
    [f.viaFirst, `${VIA} 号园区首箱到月台`, `这批同类货按直达时效，最晚 ${f.viaLatest} 从 ${VIA} 号发车。`],
    [f.leaveStart, `${START} 号园区发车`, `本车装 ${f.startBoxes} 箱。绕行多花 ${f.detour} 分钟，首箱从 ${f.startFirst} 起已等满可用的 ${f.waitAllowance} 分钟。`],
    [f.leaveVia, `途经 ${VIA} 号园区`, `准时接走已预留的 ${f.viaBoxes} 箱，即到即走。全车 ${f.loaded} / ${CASE_CAPACITY} 箱。`],
    [f.arrive, `抵达 ${DEST} 号园区`, `按 ${VIA}→${DEST} 标准耗时 ${f.secondLegMinutes} 分钟抵达。单趟拼车费用 ${f.pooledFare} 元。`],
  ];
}

on('click', '[data-step]', element => {
  state.step = Number(element.dataset.step);
  render();
});
on('click', '[data-case-map]', () => showCaseOnMap());

export default {
  id: 'replay',
  render() {
    const f = caseFacts();
    const direct = baseline(CASE_DT)
      .lanes.filter(v => [START, VIA].includes(v[0]) && v[1] === DEST)
      .reduce((sum, v) => [sum[0] + v[3], sum[1] + v[4]], [0, 0]);
    const change = f.cost - direct[1];
    const [month, day] = f.date.slice(5).split('-').map(Number);
    const stepList = steps(f)
      .map(
        ([time, title, body], i) =>
          `<button type="button" class="step ${i === state.step ? 'on' : ''}" data-step="${i}" aria-expanded="${i === state.step}"><time>${time}</time><span><b>${title}</b>${i === state.step ? `<small>${body}</small>` : ''}</span></button>`,
      )
      .join('');
    return (
      pageHeader(
        `仅对照 ${START}→${DEST}、${VIA}→${DEST} 两条线路，查看提前拼车怎样改变后续车次。`,
        `<a class="btn" href="#simulations">← 返回量化验证</a>` + tag(`${CASE_DT} 分钟档`) + tag('两条线路局部仿真', 'gray') + button('查看车次路径', 'data-case-map'),
      ) +
      `<section class="panel bento-spot section" aria-label="反例核心结论">
        ${panelHead('反例核心结论：为什么“单趟看起来省、整月反而多花钱”？', `${START}→${DEST} 与 ${VIA}→${DEST} 局部实证`, tag('禁止盲拼红线'))}
        <p class="explain" style="margin:0">单趟拼车运费（${f.pooledFare} 元）虽低于两趟直发之和（${f.separateFare} 元），但提前带走当前月台库存会<b>打断两地后续自然装满的整车</b>，叠加绕行加价后整月反增支 <b>+${pct(Math.abs(change), direct[1], 2)}（+¥${fmt(Math.abs(change))}）</b>。这直接证明：拼车前必须先做未来到货预测与满载保护门控。</p>
      </section>
      <div class="casegrid"><section class="panel">${panelHead('一次跨园集货', `${month} 月 ${day} 日 · 非 RBC 拣货 · 模拟车次`, tag('通过车次校验'))}
        <div class="journey"><div class="stop"><b>${START}</b><small>首发园区</small></div><div class="rail">${f.firstLegMinutes} 分钟</div><div class="stop"><b>${VIA}</b><small>途经园区</small></div><div class="rail">${f.secondLegMinutes} 分钟</div><div class="stop"><b>${DEST}</b><small>目的园区</small></div></div>
        <div class="steplist">${stepList}</div></section>
      <section class="panel">${panelHead('两条线路的整月账单', `${START}→${DEST}、${VIA}→${DEST} · 当月全部货物`)}
        ${metricRows([
          ['全部直发', `¥${fmt(direct[1])} · ${fmt(direct[0])} 趟`],
          ['能合就合', `¥${fmt(f.cost)} · ${fmt(f.trips)} 趟`],
          ['其中拼车', `${fmt(f.pools)} 趟`],
          ['运费变化', `<span class="negative">${change >= 0 ? '+' : '−'}¥${fmt(Math.abs(change))}（${change >= 0 ? '+' : '−'}${pct(Math.abs(change), direct[1], 2)}）</span>`],
        ])}
        <p class="blurb">两辆分别直发的运费是 ${f.separateFare} 元，合成一趟是 ${f.pooledFare} 元。只有确实替代了两辆车，这 ${f.separateFare - f.pooledFare} 元差额才会兑现。</p>
        <p class="explain">两地各自等待时，后续到货可以继续装车。提前带走现有货物会改变后续装载，整月车次与绕行费用要一起算。</p></section></div>`
    );
  },
};
