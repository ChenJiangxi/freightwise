// Control-tower sidebar, sticky global command bar, 6-theme luminous-first palette switcher, and shared notes.

import { currentUser, showPortal } from './auth.js';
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
    sub: '明亮通透 · 商务默认',
    mode: 'light',
    metaColor: '#f4f8fd',
    swatch: 'linear-gradient(135deg, #ffffff 0%, #38bdf8 60%, #05967e 100%)',
  },
  {
    id: 'skyline',
    name: '晴空极光',
    sub: '明亮冷白 · 电光蓝紫',
    mode: 'light',
    metaColor: '#f6f7fe',
    swatch: 'linear-gradient(135deg, #ffffff 0%, #3b82f6 58%, #7c3aed 100%)',
  },
  {
    id: 'jade',
    name: '翡翠玉白',
    sub: '明亮玉白 · 清新生态',
    mode: 'light',
    metaColor: '#f1f8f6',
    swatch: 'linear-gradient(135deg, #ffffff 0%, #10b981 60%, #05856c 100%)',
  },
  {
    id: 'champagne',
    name: '暖阳香槟',
    sub: '明亮象牙 · 轻奢咨询',
    mode: 'light',
    metaColor: '#faf7f2',
    swatch: 'linear-gradient(135deg, #fffdf9 0%, #f59e0b 60%, #0f766e 100%)',
  },
  {
    id: 'obsidian',
    name: '星曜黑曜',
    sub: '深空暗色 · 现场投影',
    mode: 'dark',
    metaColor: '#050811',
    swatch: 'linear-gradient(135deg, #0b1220 0%, #00d8ff 65%, #10e5b2 100%)',
  },
  {
    id: 'aurora',
    name: '赛博极光',
    sub: '幻紫暗色 · 霓虹大屏',
    mode: 'dark',
    metaColor: '#080514',
    swatch: 'linear-gradient(135deg, #171030 0%, #a855f7 60%, #38bdf8 100%)',
  },
];

const THEME_BY_ID = new Map(THEMES.map(t => [t.id, t]));
const LEGACY_MAP = { light: 'daylight', platinum: 'daylight', dark: 'obsidian', gilded: 'obsidian' };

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
    localStorage.setItem(info.mode === 'dark' ? 'fw_last_dark_theme' : 'fw_last_light_theme', next);
  } catch {
    // Ignore storage errors in sandboxed iframes.
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', info.metaColor);
  updateThemePicker();
  window.dispatchEvent(new CustomEvent('fw-theme-change', { detail: { theme: next, mode: info.mode } }));
}

export function toggleTheme() {
  const idx = THEMES.findIndex(t => t.id === getTheme());
  setTheme(THEMES[(idx + 1) % THEMES.length].id);
}

function closeThemeMenu() {
  document.querySelector('#themePopover')?.classList.remove('open');
  document.querySelector('[data-action="toggleThemeMenu"]')?.setAttribute('aria-expanded', 'false');
}

function updateThemePicker() {
  const active = THEME_BY_ID.get(getTheme()) || THEMES[0];
  const label = document.querySelector('#themeBtnLabel');
  if (label) label.textContent = active.name;
  document.querySelectorAll('[data-set-theme]').forEach(el => {
    const isOn = el.dataset.setTheme === active.id;
    el.classList.toggle('active', isOn);
    const ck = el.querySelector('.theme-opt-check');
    if (ck) ck.textContent = isOn ? '✓' : '';
  });
}

let sidebarBuilt = false;
let barBuiltForUser = null;

function auditPillHtml() {
  const a = app.audit;
  if (!a || !a.totalFiles) {
    return `<span class="bar-pill-dot"></span><span class="bar-pill-full">官方校验已连接</span><span class="bar-pill-short">已连接</span>`;
  }
  const champLabel = a.champVal?.total ? ` + ${a.champVersion || 'V13'} ${a.champVal.passed}/${a.champVal.total}` : '';
  const title = `主实验 ${a.mainVal.passed}/${a.mainVal.total} + 前瞻试验 ${a.heurVal.passed}/${a.heurVal.total}${champLabel} 共 ${a.totalPassed}/${a.totalFiles} 份通过官方逐车校验；${a.truncFiles} 份截断重跑${a.truncAllPassed ? ' 0 差异' : '待核'}`;
  return {
    title,
    inner: `<span class="bar-pill-dot"></span><span class="bar-pill-full">${a.totalPassed}/${a.totalFiles} 校验 · ${a.truncFiles}截断${a.truncAllPassed ? '0差' : '待核'}</span><span class="bar-pill-short">${a.totalPassed}/${a.totalFiles} 校验</span>`,
  };
}

export function refreshAuditPill() {
  const pill = document.querySelector('#barAuditPill');
  if (!pill) return;
  const info = auditPillHtml();
  if (typeof info === 'string') {
    pill.innerHTML = info;
  } else {
    pill.title = info.title;
    pill.innerHTML = info.inner;
  }
}

export function renderChrome(id) {
  const current = pageInfo(id);
  const s = app.source;
  const activeTheme = THEME_BY_ID.get(getTheme()) || THEMES[0];

  // Build #sidebar once to preserve keyboard navigation focus across route changes
  const sidebar = document.querySelector('#sidebar');
  if (!sidebarBuilt || !sidebar.querySelector('.nav')) {
    sidebarBuilt = true;
    sidebar.innerHTML = `
      <a class="brand" href="#summary">
        <span class="brand-logo"><svg aria-hidden="true"><use href="#i-brand"/></svg></span>
        <div>
          <strong>Freightwise <span class="brand-badge">F2 AI</span></strong>
          <small>SHEIN 园区智联履约控制塔</small>
        </div>
      </a>
      <nav class="nav" aria-label="主导航">${NAV.map(
        group => `<div class="nav-group"><p class="nav-title">${group.title}</p>${group.pages
          .map(page => `<a href="#${page.id}" data-nav-id="${page.id}" title="${page.label}">${icon(page.icon)}<span>${page.label}</span></a>`)
          .join('')}</div>`,
      ).join('')}</nav>
      <div class="sidefoot">
        <div class="side-portal-row">
          <button type="button" class="side-mini-btn" data-action="gotoCoverPortal" title="预览产品动态封面（不退出当前会话）">✦ 演示封面</button>
          <button type="button" class="side-mini-btn" data-action="gotoLoginPortal" title="打开内部管理登录与视角切换">🔐 登录门户</button>
        </div>
        <button type="button" class="sourcebox" data-action="dataMethod">
          <b>${icon('db', true)}${monthLabel()}全量转运数据</b>
          <small>${fmt(s.parks)} 个活跃园区 · ${fmt(s.lanes)} 条线路</small>
        </button>
      </div>`;
  }
  sidebar.querySelectorAll('a[data-nav-id]').forEach(a => {
    const isAct = a.dataset.navId === id;
    a.classList.toggle('active', isAct);
    if (isAct) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });

  const user = currentUser();
  const userSig = user ? `${user.id}:${user.name}` : 'anon';
  const bar = document.querySelector('#bar');

  if (barBuiltForUser !== userSig || !bar.querySelector('.bar-right')) {
    barBuiltForUser = userSig;
    const userPill = user
      ? `<button type="button" class="bar-user-pill" data-action="openAccountModal" title="当前视角：${esc(user.name)} · ${esc(user.title)}（点击切换视角或管理账号）">
          <span class="bar-user-avatar">${esc(user.avatar)}</span>
          <span>${esc(user.name)}</span>
          <span class="bar-user-role">${esc(user.badge)}</span>
        </button>`
      : '';

    bar.innerHTML = `
      <div class="bar-left">
        <button type="button" class="iconbtn mobile" aria-label="打开导航" data-action="menu">${icon('menu')}</button>
        <span class="bar-crumb-group" id="barCrumbGroup">${current.group}</span>
        ${icon('next', true)}
        <span class="bar-crumb-page" id="barCrumbPage">${current.label}</span>
        <span class="bar-pill" id="barAuditPill"></span>
      </div>
      <div class="bar-right">
        <button type="button" class="bar-cmd-btn" data-action="openCmd" title="快速检索页面、主题与指标 (⌘K / Ctrl+K)">
          ${icon('search', true)}<span>速查</span><kbd>⌘K</kbd>
        </button>
        <div class="bar-theme-wrap">
          <button type="button" class="bar-theme-btn" data-action="toggleThemeMenu" aria-haspopup="true" aria-expanded="false" title="切换 6 套高定视觉主题（4 套明亮通透 + 2 套深空大屏）">
            <span class="bar-theme-dot"></span>
            <span id="themeBtnLabel">${esc(activeTheme.name)}</span>
            <span style="opacity:.65;font-size:10px">▾</span>
          </button>
          <div class="theme-popover" id="themePopover" role="menu" aria-label="选择视觉主题">
            <div class="theme-pop-head">视觉主题皮肤（4 明亮通透 · 2 深空大屏）</div>
            ${THEMES.map(
              t => `<button type="button" class="theme-opt ${t.id === activeTheme.id ? 'active' : ''}" data-set-theme="${t.id}" role="menuitem">
                <span class="theme-swatch" style="background:${t.swatch}"></span>
                <span class="theme-opt-meta">
                  <b>${esc(t.name)}</b>
                  <small>${esc(t.sub)}</small>
                </span>
                <span class="theme-opt-check">${t.id === activeTheme.id ? '✓' : ''}</span>
              </button>`,
            ).join('')}
          </div>
        </div>
        <button type="button" class="bar-portal-btn" data-action="gotoLoginPortal" title="打开企业内部登录门户或返回演示封面（不销毁当前会话）">
          ${icon('shield', true)}<span>门户</span>
        </button>
        <button type="button" class="bar-settings-btn" data-action="toggleSettings" title="打开控制塔系统设置（主题/答辩大屏/动效/口径）">
          ${icon('sliders', true)}<span>设置</span>
        </button>
        <button type="button" class="bar-ai-btn" data-action="toggleCopilot" title="打开全站快照检索与控制副驾">
          ${icon('spark', true)}<span>AI 副驾</span>
        </button>
        ${userPill}
      </div>`;
  } else {
    const cg = document.querySelector('#barCrumbGroup');
    const cp = document.querySelector('#barCrumbPage');
    if (cg) cg.textContent = current.group;
    if (cp) cp.textContent = current.label;
    updateThemePicker();
  }
  refreshAuditPill();
}

function monthLabel() {
  const month = Number((app.source.start || '').slice(5, 7));
  return month ? `${month} 月` : '';
}

export function pageHeader(desc, controls = '', meta = sourceMeta()) {
  const page = pageInfo(currentId());
  return `<header class="page-head"><div><p class="page-eyebrow">${page.group}</p><h1>${page.label}</h1><p class="page-desc">${desc}</p></div>${controls ? `<div class="actions">${controls}</div>` : ''}</header><div class="page-meta" id="pageMeta">${meta}</div>`;
}

function timeDetails() {
  const s = app.source;
  showModal(
    '数据时间与回放时间',
    `<p class="explain"><b>原始到货时间</b><br>${esc(s.sourceStart)} 至 ${esc(s.sourceEnd)}。按资料包分钟记录展示，原文件没有时区字段。</p><p class="explain"><b>模拟发车范围</b><br>${esc(s.departuresStart)} 至 ${esc(s.departuresEnd)}。月底进入月台的部分货物在次日发出。</p><p class="explain"><b>分析生成时间</b><br>${beijingTime(s.generatedAt)}。来自数据库构建记录，不随页面刷新变化。</p><p class="hint">“时段与线路”的日期筛选按模拟发车时间。全月基准和九档成本对比包含月底剩货结清；原始记录和模拟车次均可查看具体时间。</p>`,
  );
}

function dataMethod() {
  const s = app.source;
  showModal(
    '数据与计算口径',
    `<p class="explain"><b>范围</b>　${esc(s.start)} 至 ${esc(s.end)}，${wan(s.boxes)} 万箱，${fmt(s.parks)} 个活跃园区，${fmt(s.lanes)} 条有向线路。数据来自赛题 F2 资料包。</p><p class="explain"><b>直发基准</b>　按同线路、同货类先到先装，满载即走；最早一箱到等待上限也要发。九档的总成本、车次、尾车数、平均装载率均与官方参考表核对。</p><p class="explain"><b>装载率</b>　实际装车箱数 ÷ 该车容量。小于 100% 计尾车；不足 50% 计低装载。运费按趟计，并非全部低装载运费都可节省。</p><p class="explain"><b>分时统计</b>　线路明细按直发车的发车小时合并全月数据。等待诊断额外观察 20 分钟，只用于解释原因。</p><p class="explain"><b>拼车证据</b>　全网事后配对与两条线路的局部规则回放均为 60 分钟档。前者是已知全月信息下的机会，后者由官方校验程序核对车次可行性。</p><p class="hint">分析生成 ${beijingTime(s.generatedAt)}</p>`,
  );
}

registerActions({
  menu: () => document.body.classList.toggle('navopen'),
  toggleTheme,
  toggleThemeMenu: () => {
    const pop = document.querySelector('#themePopover');
    const btn = document.querySelector('[data-action="toggleThemeMenu"]');
    if (!pop) return;
    const opening = !pop.classList.contains('open');
    pop.classList.toggle('open', opening);
    btn?.setAttribute('aria-expanded', String(opening));
  },
  gotoCoverPortal: () => showPortal('cover'),
  gotoLoginPortal: () => showPortal('login'),
  timeDetails,
  dataMethod,
});

on('click', '[data-set-theme]', el => {
  setTheme(el.dataset.setTheme);
  closeThemeMenu();
});

document.addEventListener('click', e => {
  if (!e.target.closest('.bar-theme-wrap')) closeThemeMenu();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeThemeMenu();
});

on('click', '#sidebar a, #sidebar button', () => document.body.classList.remove('navopen'));
on('click', '#shade', () => document.body.classList.remove('navopen'));
