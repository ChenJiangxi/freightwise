// Hash router. Each page module registers { id, layout?, render(), mount?(), unmount?() }:
//   render()  returns the page HTML (synchronous, from data already in memory);
//   mount()   runs after the HTML is in the DOM and may fetch more data;
//   unmount() runs before the page is replaced or re-rendered ({ leaving } tells which).

import { hideTooltip } from './charts.js';
import { app } from './context.js';
import { closeModal } from './modal.js';
import { currentId, pageInfo } from './nav.js';
import { renderChrome } from './shell.js';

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
