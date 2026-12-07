// Small HTML builders shared by the pages. All return strings for innerHTML.

import { app } from './context.js';
import { beijingTime, esc } from './format.js';

export const icon = (name, small = false) =>
  `<svg class="ic${small ? ' small' : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

export const tag = (text, tone = '') => `<span class="tag ${tone}">${text}</span>`;

export const route = (...ids) => `<span class="route">${ids.join('<em>→</em>')}</span>`;

export const options = (items, selected) =>
  items
    .map(([value, label]) => `<option value="${value}" ${String(value) === String(selected) ? 'selected' : ''}>${label}</option>`)
    .join('');

/** Compact select with a leading icon, used in page headers and filter bars. */
export const select = (id, items, selected, label, iconName = 'filter') =>
  `<label class="sel">${icon(iconName, true)}<span class="sr">${label}</span><select id="${id}" aria-label="${label}">${options(items, selected)}</select></label>`;

export const waitSelect = (id, selected, label = '等待上限') =>
  select(id, app.deltas.map(v => [v, `等待 ${v} 分钟`]), selected, label, 'clock');

export const button = (label, attrs, tone = '') => `<button type="button" class="btn ${tone}" ${attrs}>${label}</button>`;

export const textButton = (label, attrs) => `<button type="button" class="textbtn" ${attrs}>${label}</button>`;

export function kpi(label, value, unit, footer, iconName, tone = '') {
  return `<article class="card kpi"><div class="klabel"><span class="kicon ${tone}">${icon(iconName, true)}</span>${label}</div><div class="value">${value}<small>${unit}</small></div><div class="kfoot">${footer}</div></article>`;
}

export const smallGrid = items =>
  `<div class="detailgrid">${items.map(([label, value]) => `<div><span>${label}</span><strong>${value}</strong></div>`).join('')}</div>`;

export const metricRows = items =>
  `<div class="metricrows">${items.map(([label, value]) => `<div><span>${label}</span><b>${value}</b></div>`).join('')}</div>`;

/** Scrollable data table. `rows` is the already-rendered <tr> markup. */
export const table = (headers, rows, className = '') =>
  `<div class="tablewrap"><table class="datat ${className}"><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;

export const panelHead = (title, subtitle = '', aside = '', level = 2) =>
  `<div class="phead"><div><h${level}>${title}</h${level}>${subtitle ? `<p class="sub">${subtitle}</p>` : ''}</div>${aside}</div>`;

export const pager = (text, attrsPrev, attrsNext, prevDisabled, nextDisabled) =>
  `<div class="pagination"><span>${text}</span><span class="row">${button('上一页', `${attrsPrev} ${prevDisabled ? 'disabled' : ''}`)}${button('下一页', `${attrsNext} ${nextDisabled ? 'disabled' : ''}`)}</span></div>`;

export const loading = text => `<p class="empty">${text}</p>`;

export const failure = (message, retryAttrs) =>
  `<p class="empty">${esc(message)} ${retryAttrs ? textButton('重试', retryAttrs) : ''}</p>`;

/** Default data-time line shown under every analysis page header. */
export function sourceMeta() {
  const s = app.source;
  return `<span>${icon('clock', true)}月台记录 ${esc(s.sourceStart || s.start)} — ${esc(s.sourceEnd || s.end)}</span><button type="button" data-action="timeDetails">分析生成 ${beijingTime(s.generatedAt)}</button>`;
}

/** Replace the data-time line after a page has loaded its own snapshot. */
export function setPageMeta(html) {
  const meta = document.querySelector('#pageMeta');
  if (meta) meta.innerHTML = html;
}

/** Contextual horizontal pill tab bar for switching between primary views and drill-down subpages. */
export function subNavTabs(items, activeId, ariaLabel = '板块子视图切换') {
  return `<nav class="subnav-tabs" aria-label="${esc(ariaLabel)}">${items
    .map(
      ([id, label, ic]) =>
        `<a class="subnav-tab ${id === activeId ? 'active' : ''}" href="#${id}" ${id === activeId ? 'aria-current="page"' : ''}>${ic ? icon(ic, true) : ''}<span>${esc(label)}</span></a>`,
    )
    .join('')}</nav>`;
}
