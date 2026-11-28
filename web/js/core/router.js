// Hash router. Each page module registers { id, layout?, render(), mount?(), unmount?() }:
//   render()  returns the page HTML (synchronous, from data already in memory);
//   mount()   runs after the HTML is in the DOM and may fetch more data;
//   unmount() runs before the page is replaced or re-rendered ({ leaving } tells which).

import { closeModal } from './modal.js';
import { currentId, pageInfo } from './nav.js';
import { renderChrome } from './shell.js';

const pages = new Map();
const main = document.querySelector('#main');
let active = null;

export function registerPage(page) {
  pages.set(page.id, page);
}

export function render() {
  const id = currentId();
  const page = pages.get(id);
  if (active?.page.unmount) active.page.unmount({ leaving: active.id !== id });
  if (location.hash && location.hash.slice(1) !== id) history.replaceState(null, '', '#' + id);

  document.body.classList.toggle('playback-layout', page.layout === 'stage');
  renderChrome(id);
  main.innerHTML = page.render();
  active = { id, page };
  page.mount?.();

  const info = pageInfo(id);
  document.title = `${info.label} · ${info.group} · Freightwise`;
}

export function start() {
  window.addEventListener('hashchange', () => {
    document.body.classList.remove('navopen');
    closeModal();
    render();
    window.scrollTo(0, 0);
  });
  render();
}
