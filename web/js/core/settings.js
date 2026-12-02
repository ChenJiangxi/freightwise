// Control-Tower Global Settings Studio (Slide-over Drawer, persistent in localStorage, live-applied across CSS, Canvas & Pages).

import { logoutUser, showPortal } from './auth.js';
import { on, registerActions } from './events.js';
import { esc } from './format.js';
import { getTheme, setTheme, THEMES } from './shell.js';
import { icon } from './ui.js';

const SETTINGS_KEY = 'fw_settings_v1';

export const DEFAULT_SETTINGS = {
  density: 'standard', // 'presentation' | 'standard' | 'compact'
  motion: 'vivid', // 'vivid' | 'balanced' | 'reduced'
  spotlight: true,
  skipPortal: false,
  currencyUnit: 'wan', // 'wan' | 'yuan'
  defaultDt: 60,
};

let current = loadSettings();
let drawerOpen = false;
let lastFocusBeforeSettings = null;

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function getSettings() {
  return { ...current };
}

export function saveSettings(patch) {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage errors in sandboxed iframes.
  }
  applySettingsToDom();
  window.dispatchEvent(new CustomEvent('fw-settings-change', { detail: { ...current } }));
  if (drawerOpen) renderSettingsDrawer();
}

export function resetSettings() {
  current = { ...DEFAULT_SETTINGS };
  try {
    localStorage.removeItem(SETTINGS_KEY);
  } catch {
    // Ignore.
  }
  setTheme('daylight');
  applySettingsToDom();
  window.dispatchEvent(new CustomEvent('fw-settings-change', { detail: { ...current } }));
  if (drawerOpen) renderSettingsDrawer();
}

export function applySettingsToDom() {
  const root = document.documentElement;
  root.dataset.density = current.density || 'standard';
  root.dataset.motion = current.motion || 'vivid';
  root.dataset.spotlight = current.spotlight ? 'on' : 'off';
  root.dataset.currency = current.currencyUnit || 'wan';
}

export function formatMoneySetting(yuan) {
  const n = Number(yuan || 0);
  if (current.currencyUnit === 'yuan') {
    return `¥${Math.round(n).toLocaleString('zh-CN')} 元`;
  }
  return `¥${(n / 10000).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 万`;
}

export function initSettings() {
  applySettingsToDom();
  const drawer = document.querySelector('#settingsDrawer');
  if (drawer) drawer.inert = true;
  renderSettingsDrawer();
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && drawerOpen) closeSettings();
  });
  window.addEventListener('fw-theme-change', () => {
    if (drawerOpen) renderSettingsDrawer();
  });
}

function openSettings() {
  lastFocusBeforeSettings = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  drawerOpen = true;
  document.body.classList.add('settings-open');
  const drawer = document.querySelector('#settingsDrawer');
  if (drawer) {
    drawer.inert = false;
    drawer.setAttribute('aria-hidden', 'false');
  }
  renderSettingsDrawer();
  setTimeout(() => document.querySelector('#settingsDrawer .cp-close')?.focus(), 40);
}

export function closeSettings() {
  const wasOpen = drawerOpen;
  drawerOpen = false;
  document.body.classList.remove('settings-open');
  const drawer = document.querySelector('#settingsDrawer');
  if (drawer) {
    drawer.setAttribute('aria-hidden', 'true');
    drawer.inert = true;
  }
  if (wasOpen && lastFocusBeforeSettings?.isConnected) {
    lastFocusBeforeSettings.focus();
  }
  lastFocusBeforeSettings = null;
}

function toggleSettings() {
  if (drawerOpen) closeSettings();
  else openSettings();
}

function renderSettingsDrawer() {
  const el = document.querySelector('#settingsDrawer');
  if (!el) return;
  const activeTheme = getTheme();

  el.innerHTML = `
    <div class="set-head">
      <div class="set-head-title">
        <span class="set-avatar">${icon('sliders', true)}</span>
        <div>
          <strong>控制塔系统设置</strong>
          <small>实时生效 · 本地持久化配置</small>
        </div>
      </div>
      <button type="button" class="cp-close" data-action="closeSettings" aria-label="关闭设置">${icon('x', true)}</button>
    </div>

    <div class="set-body">
      <section class="set-group">
        <div class="set-group-title">视觉主题皮肤（4 明亮通透 · 2 深空大屏）</div>
        <div class="set-theme-grid">
          ${THEMES.map(
            t => `<button type="button" class="set-theme-card ${t.id === activeTheme ? 'active' : ''}" data-set-theme="${t.id}">
              <span class="set-swatch" style="background:${t.swatch}"></span>
              <div><b>${esc(t.name)}</b><small>${esc(t.sub)}</small></div>
            </button>`,
          ).join('')}
        </div>
      </section>

      <section class="set-group">
        <div class="set-group-title">展示密度与答辩大屏缩放</div>
        <div class="set-seg" role="radiogroup" aria-label="展示密度">
          <button type="button" class="${current.density === 'presentation' ? 'on' : ''}" data-setting-density="presentation">答辩大屏<small>大字号高冲击</small></button>
          <button type="button" class="${current.density === 'standard' ? 'on' : ''}" data-setting-density="standard">标准指挥舱<small>均衡默认</small></button>
          <button type="button" class="${current.density === 'compact' ? 'on' : ''}" data-setting-density="compact">高密分析<small>同屏更多指标</small></button>
        </div>
      </section>

      <section class="set-group">
        <div class="set-group-title">可视化动效与粒子流光强度</div>
        <div class="set-seg" role="radiogroup" aria-label="动效强度">
          <button type="button" class="${current.motion === 'vivid' ? 'on' : ''}" data-setting-motion="vivid">满血极光<small>100% 粒子流</small></button>
          <button type="button" class="${current.motion === 'balanced' ? 'on' : ''}" data-setting-motion="balanced">柔和流畅<small>低耗能 60%</small></button>
          <button type="button" class="${current.motion === 'reduced' ? 'on' : ''}" data-setting-motion="reduced">静默护眼<small>零动画模式</small></button>
        </div>
      </section>

      <section class="set-group">
        <div class="set-group-title">数据口径与默认演示档位</div>
        <div class="set-row">
          <div>
            <b>货币展示口径</b>
            <small>实时切换瀑布流与决策沙盘金额单位</small>
          </div>
          <div class="set-mini-seg">
            <button type="button" class="${current.currencyUnit === 'wan' ? 'on' : ''}" data-setting-unit="wan">万元</button>
            <button type="button" class="${current.currencyUnit === 'yuan' ? 'on' : ''}" data-setting-unit="yuan">精确到元</button>
          </div>
        </div>
        <div class="set-row">
          <div>
            <b>默认锁定 ΔT 档位</b>
            <small>一页结论与前沿剧场初始聚焦时限档</small>
          </div>
          <div class="set-mini-seg">
            ${[40, 60, 80, 100]
              .map(
                dt => `<button type="button" class="${Number(current.defaultDt) === dt ? 'on' : ''}" data-setting-dt="${dt}">${dt}′</button>`,
              )
              .join('')}
          </div>
        </div>
      </section>

      <section class="set-group">
        <div class="set-group-title">交互体验与门户访问策略</div>
        <label class="set-toggle-row">
          <div>
            <b>卡片光标追踪聚光灯（Spotlight）</b>
            <small>鼠标掠过 Bento 面板时呈现液态光晕高光</small>
          </div>
          <input type="checkbox" data-setting-toggle="spotlight" ${current.spotlight ? 'checked' : ''} />
        </label>
        <label class="set-toggle-row">
          <div>
            <b>评委免拦直通模式</b>
            <small>开启后新开标签页自动跳过封面与登录页直达主控台</small>
          </div>
          <input type="checkbox" data-setting-toggle="skipPortal" ${current.skipPortal ? 'checked' : ''} />
        </label>
        <div class="set-quick-links">
          <button type="button" class="btn" data-setting-action="previewCover">✦ 预览动态封面</button>
          <button type="button" class="btn" data-setting-action="previewLogin">🔐 切换内部登录</button>
        </div>
      </section>
    </div>

    <div class="set-foot">
      <button type="button" class="btn" data-setting-action="exportConfig">${icon('download', true)}导出配置 JSON</button>
      <button type="button" class="btn" data-setting-action="resetAll">恢复默认设置</button>
    </div>`;
}

registerActions({
  toggleSettings,
  openSettings,
  closeSettings,
});

on('click', '#settingsBackdrop', () => closeSettings());
on('click', '[data-setting-density]', el => saveSettings({ density: el.dataset.settingDensity }));
on('click', '[data-setting-motion]', el => saveSettings({ motion: el.dataset.settingMotion }));
on('click', '[data-setting-unit]', el => saveSettings({ currencyUnit: el.dataset.settingUnit }));
on('click', '[data-setting-dt]', el => saveSettings({ defaultDt: Number(el.dataset.settingDt) || 60 }));
on('change', '[data-setting-toggle]', el => {
  const key = el.dataset.settingToggle;
  saveSettings({ [key]: Boolean(el.checked) });
});
on('click', '[data-setting-action]', el => {
  const act = el.dataset.settingAction;
  if (act === 'previewCover') {
    closeSettings();
    showPortal('cover');
  } else if (act === 'previewLogin') {
    closeSettings();
    showPortal('login');
  } else if (act === 'resetAll') {
    resetSettings();
  } else if (act === 'exportConfig') {
    const payload = { theme: getTheme(), ...current, exportedAt: new Date().toISOString() };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    a.download = 'freightwise_control_tower_settings.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
});
