// App sidebar, minimal global topbar, 2-theme switcher (浅色模式 / 深色模式), and shared modals.

import { showPortal } from './auth.js';
import { app } from './context.js';
import { on, registerActions } from './events.js';
import { beijingTime, esc, fmt, wan } from './format.js';
import { showModal } from './modal.js';
import { NAV, currentId, pageInfo } from './nav.js';
import { icon, sourceMeta } from './ui.js';

export const THEMES = [
  {
    id: 'daylight',
    name: '浅色模式',
    sub: '明亮清爽 · 日间办公',
    mode: 'light',
    metaColor: '#f4f8fd',
    swatch: 'linear-gradient(135deg, #ffffff 0%, #e0f2fe 52%, #05967e 100%)',
  },
  {
    id: 'obsidian',
    name: '深色模式',
    sub: '深邃护眼 · 暗色大屏',
    mode: 'dark',
    metaColor: '#050811',
    swatch: 'linear-gradient(135deg, #050811 0%, #0b192e 52%, #00d8ff 100%)',
  },
];

const THEME_BY_ID = new Map(THEMES.map(t => [t.id, t]));
const LEGACY_MAP = {
  light: 'daylight',
  platinum: 'daylight',
  skyline: 'daylight',
  jade: 'daylight',
  champagne: 'daylight',
  dark: 'obsidian',
  gilded: 'obsidian',
  aurora: 'obsidian',
};

export function normalizeTheme(id) {
  const mapped = LEGACY_MAP[id] || id;
  return THEME_BY_ID.has(mapped) ? mapped : 'daylight';
}

export function getTheme() {
  return normalizeTheme(document.documentElement.dataset.theme);
}

export function getThemeMode() {
  return (THEME_BY_ID.get(getTheme()) || THEMES[0]).mode;
}

export function setTheme(id) {
  const next = normalizeTheme(id);
  const info = THEME_BY_ID.get(next);
  document.documentElement.dataset.theme = next;
  document.documentElement.dataset.mode = info.mode;
  try {
    localStorage.setItem('fw_theme_v5', next);
  } catch {
    // Ignore storage errors in sandboxed iframes.
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', info.metaColor);
  updateThemeButton();
  window.dispatchEvent(new CustomEvent('fw-theme-change', { detail: { theme: next, mode: info.mode } }));
}

export function toggleTheme() {
  setTheme(getTheme() === 'obsidian' ? 'daylight' : 'obsidian');
}

let sidebarBuilt = false;
let barBuilt = false;

function closeAccountMenu() {
  document.querySelector('#accountPopover')?.classList.remove('open');
  document.querySelector('[data-action="toggleAccountMenu"]')?.setAttribute('aria-expanded', 'false');
}

function updateThemeButton() {
  const isDark = getTheme() === 'obsidian';
  const btn = document.querySelector('#barThemeToggle');
  if (btn) {
    btn.innerHTML = icon(isDark ? 'sun' : 'moon');
    btn.title = isDark ? '切换为浅色模式' : '切换为深色模式';
    btn.setAttribute('aria-label', btn.title);
  }
}

export function refreshAuditPill() {
  // Kept as a no-op hook for main.js compatibility; topbar remains clean without status badge clutter.
}

export function renderChrome(id) {
  const current = pageInfo(id);

  const sidebar = document.querySelector('#sidebar');
  if (!sidebarBuilt || !sidebar.querySelector('.nav')) {
    sidebarBuilt = true;
    sidebar.innerHTML = `
      <a class="brand" href="#summary">
        <span class="brand-logo"><svg aria-hidden="true"><use href="#i-brand"/></svg></span>
        <div>
          <strong>Freightwise</strong>
          <small>园区转运决策平台</small>
        </div>
      </a>
      <nav class="nav" aria-label="主导航">${NAV.map(
        group => `<div class="nav-group"><p class="nav-title">${group.title}</p>${group.pages
          .map(page => `<a href="#${page.id}" data-nav-id="${page.id}" title="${page.label}">${icon(page.icon)}<span>${page.label}</span></a>`)
          .join('')}</div>`,
      ).join('')}</nav>
      <div class="sidefoot">
        <div class="side-account-wrap">
          <div class="account-popover" id="accountPopover" role="menu" aria-label="账户与工作台选项">
            <div class="user-pop-head">
              <b>Freightwise 团队</b>
              <small>访客 · 决策工作台</small>
            </div>
            <button type="button" class="user-pop-item" data-account-menu="settings" role="menuitem">${icon('sliders', true)}<span>系统设置</span></button>
            <button type="button" class="user-pop-item" data-account-menu="dataMethod" role="menuitem">${icon('db', true)}<span>数据与口径</span></button>
            <div class="user-pop-sep"></div>
            <button type="button" class="user-pop-item" data-account-menu="cover" role="menuitem">${icon('flag', true)}<span>返回产品封面</span></button>
          </div>
          <button type="button" class="account-card" data-action="toggleAccountMenu" aria-haspopup="true" aria-expanded="false" title="账户与系统设置">
            <span class="account-avatar" aria-hidden="true">FW</span>
            <span class="account-meta">
              <b>Freightwise 团队</b>
              <small>访客 · 决策工作台</small>
            </span>
            <span class="account-caret" aria-hidden="true">${icon('next', true)}</span>
          </button>
        </div>
      </div>`;
  }
  const activeNavId = current.parent || id;
  sidebar.querySelectorAll('a[data-nav-id]').forEach(a => {
    const isAct = a.dataset.navId === activeNavId;
    a.classList.toggle('active', isAct);
    if (isAct) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });

  const bar = document.querySelector('#bar');

  if (!barBuilt || !bar.querySelector('.bar-right')) {
    barBuilt = true;
    const isDark = getTheme() === 'obsidian';

    bar.innerHTML = `
      <div class="bar-left">
        <button type="button" class="iconbtn mobile" aria-label="打开导航" data-action="menu">${icon('menu')}</button>
        <span class="bar-crumb-group" id="barCrumbGroup">${current.group}</span>
        ${icon('next', true)}
        <span class="bar-crumb-page" id="barCrumbPage">${current.label}</span>
      </div>
      <div class="bar-right">
        <button type="button" class="bar-cmd-btn" data-action="openCmd" title="快速跳转或检索 (⌘K)">
          ${icon('search', true)}<kbd>⌘K</kbd>
        </button>
        <button type="button" class="bar-icon-btn" id="barThemeToggle" data-action="toggleTheme" title="${isDark ? '切换为浅色模式' : '切换为深色模式'}" aria-label="${isDark ? '切换为浅色模式' : '切换为深色模式'}">
          ${icon(isDark ? 'sun' : 'moon')}
        </button>
        <button type="button" class="bar-ai-btn" data-action="toggleCopilot" title="打开智能助手">
          ${icon('spark', true)}<span>AI 助手</span>
        </button>
      </div>`;
  } else {
    const cg = document.querySelector('#barCrumbGroup');
    const cp = document.querySelector('#barCrumbPage');
    if (cg) cg.textContent = current.group;
    if (cp) cp.textContent = current.label;
    updateThemeButton();
  }
}

export function pageHeader(desc, controls = '', meta = sourceMeta()) {
  const page = pageInfo(currentId());
  return `<header class="page-head"><div><p class="page-eyebrow">${page.group}</p><h1>${page.label}</h1>${desc ? `<p class="page-desc">${desc}</p>` : ''}</div>${controls ? `<div class="actions">${controls}</div>` : ''}</header><div class="page-meta" id="pageMeta" hidden>${meta}</div>`;
}

function timeDetails() {
  const s = app.source;
  showModal(
    '数据时间范围',
    `<p class="explain"><b>原始到货</b>：${esc(s.sourceStart)} 至 ${esc(s.sourceEnd)}。</p><p class="explain"><b>模拟发车</b>：${esc(s.departuresStart)} 至 ${esc(s.departuresEnd)}（含月底结清）。</p><p class="hint">分析生成于 ${beijingTime(s.generatedAt)}</p>`,
  );
}

function dataMethod() {
  const s = app.source;
  showModal(
    '数据与计算口径',
    `<p class="explain"><b>数据范围</b>：${esc(s.start)} 至 ${esc(s.end)}，${wan(s.boxes)} 万箱，${fmt(s.parks)} 个园区，${fmt(s.lanes)} 条有向线路。</p><p class="explain"><b>直发基准</b>：同线路同货类先到先装，满载或到达等待上限发车，九档总成本与官方参考一致。</p><p class="explain"><b>装载定义</b>：低于 100% 计尾车，低于 50% 计低装载。</p><p class="hint">分析生成 ${beijingTime(s.generatedAt)}</p>`,
  );
}

registerActions({
  menu: () => document.body.classList.toggle('navopen'),
  toggleTheme,
  toggleAccountMenu: () => {
    const pop = document.querySelector('#accountPopover');
    const btn = document.querySelector('[data-action="toggleAccountMenu"]');
    if (!pop) return;
    const opening = !pop.classList.contains('open');
    pop.classList.toggle('open', opening);
    btn?.setAttribute('aria-expanded', String(opening));
  },
  gotoCoverPortal: () => showPortal('cover'),
  timeDetails,
  dataMethod,
});

on('click', '[data-set-theme]', el => {
  setTheme(el.dataset.setTheme);
});

on('click', '[data-account-menu]', el => {
  const act = el.dataset.accountMenu;
  closeAccountMenu();
  document.body.classList.remove('navopen');
  if (act === 'settings') {
    window.dispatchEvent(new CustomEvent('fw-open-settings'));
  } else if (act === 'dataMethod') {
    dataMethod();
  } else if (act === 'cover') {
    showPortal('cover');
  }
});

document.addEventListener('click', e => {
  if (!e.target.closest('.side-account-wrap')) closeAccountMenu();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeAccountMenu();
});

on('click', '#sidebar a', () => document.body.classList.remove('navopen'));
on('click', '#shade', () => document.body.classList.remove('navopen'));
