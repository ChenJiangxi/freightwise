// App sidebar, minimal global topbar, 2-theme monochrome switcher (晨光皓白 / 星耀黑曜), and shared modals.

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
    name: '晨光皓白',
    sub: '浅色 · 极简白黑',
    mode: 'light',
    metaColor: '#ffffff',
    swatch: 'linear-gradient(135deg, #ffffff 0%, #f4f4f5 52%, #111113 100%)',
  },
  {
    id: 'obsidian',
    name: '星耀黑曜',
    sub: '深色 · 极简黑白',
    mode: 'dark',
    metaColor: '#09090b',
    swatch: 'linear-gradient(135deg, #09090b 0%, #18181c 52%, #fafafa 100%)',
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

function updateThemeButton() {
  const isDark = getTheme() === 'obsidian';
  const btn = document.querySelector('#barThemeToggle');
  if (btn) {
    btn.innerHTML = icon(isDark ? 'sun' : 'moon');
    btn.title = isDark ? '切换为晨光皓白（浅色）' : '切换为星耀黑曜（深色）';
    btn.setAttribute('aria-label', btn.title);
  }
}

export function refreshAuditPill() {
  // Kept as a no-op hook for main.js compatibility; topbar remains clean without status badge clutter.
}

export function renderChrome(id) {
  const current = pageInfo(id);
  const s = app.source;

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
        <button type="button" class="sourcebox" data-action="dataMethod">
          <b>${icon('db', true)}${monthLabel()}全量数据</b>
          <small>${fmt(s.parks)} 园区 · ${fmt(s.lanes)} 线路</small>
        </button>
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
        <button type="button" class="bar-icon-btn" id="barThemeToggle" data-action="toggleTheme" title="${isDark ? '切换为晨光皓白（浅色）' : '切换为星耀黑曜（深色）'}" aria-label="${isDark ? '切换为晨光皓白' : '切换为星耀黑曜'}">
          ${icon(isDark ? 'sun' : 'moon')}
        </button>
        <button type="button" class="bar-icon-btn" data-action="gotoCoverPortal" title="返回产品封面" aria-label="返回产品封面">
          ${icon('flag')}
        </button>
        <button type="button" class="bar-icon-btn" data-action="toggleSettings" title="系统设置" aria-label="系统设置">
          ${icon('sliders')}
        </button>
        <button type="button" class="bar-ai-btn" data-action="toggleCopilot" title="打开智能检索助手">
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

function monthLabel() {
  const month = Number((app.source.start || '').slice(5, 7));
  return month ? `${month} 月` : '';
}

export function pageHeader(desc, controls = '', meta = sourceMeta()) {
  const page = pageInfo(currentId());
  return `<header class="page-head"><div><p class="page-eyebrow">${page.group}</p><h1>${page.label}</h1>${desc ? `<p class="page-desc">${desc}</p>` : ''}</div>${controls ? `<div class="actions">${controls}</div>` : ''}</header><div class="page-meta" id="pageMeta">${meta}</div>`;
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
  gotoCoverPortal: () => showPortal('cover'),
  timeDetails,
  dataMethod,
});

on('click', '[data-set-theme]', el => {
  setTheme(el.dataset.setTheme);
});

on('click', '#sidebar a, #sidebar button', () => document.body.classList.remove('navopen'));
on('click', '#shade', () => document.body.classList.remove('navopen'));
