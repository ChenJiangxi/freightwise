// Global Settings Slide-Over Drawer (2 monochrome themes, display density, motion, currency & default ΔT).

import { showPortal } from './auth.js';
import { on, registerActions } from './events.js';
import { esc } from './format.js';
import { getTheme, setTheme, THEMES } from './shell.js';
import { icon } from './ui.js';

const SETTINGS_KEY = 'fw_settings_v1';

export const DEFAULT_SETTINGS = {
  density: 'standard',
  motion: 'balanced',
  spotlight: true,
  skipPortal: false,
  currencyUnit: 'wan',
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
    // Ignore storage errors.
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
  root.dataset.motion = current.motion || 'balanced';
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
  window.addEventListener('fw-open-settings', () => openSettings());
}

export function openSettings() {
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

export function toggleSettings() {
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
          <strong>系统设置</strong>
          <small>实时生效 · 本地保存</small>
        </div>
      </div>
      <button type="button" class="cp-close" data-action="closeSettings" aria-label="关闭设置">${icon('x', true)}</button>
    </div>

    <div class="set-body">
      <section class="set-group">
        <div class="set-group-title">外观主题（黑白双色）</div>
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
        <div class="set-group-title">排版密度</div>
        <div class="set-seg" role="radiogroup" aria-label="排版密度">
          <button type="button" class="${current.density === 'presentation' ? 'on' : ''}" data-setting-density="presentation">演示大屏<small>大字号</small></button>
          <button type="button" class="${current.density === 'standard' ? 'on' : ''}" data-setting-density="standard">标准<small>默认</small></button>
          <button type="button" class="${current.density === 'compact' ? 'on' : ''}" data-setting-density="compact">紧凑<small>高密度</small></button>
        </div>
      </section>

      <section class="set-group">
        <div class="set-group-title">动效强度</div>
        <div class="set-seg" role="radiogroup" aria-label="动效强度">
          <button type="button" class="${current.motion === 'vivid' ? 'on' : ''}" data-setting-motion="vivid">完整<small>动态效果</small></button>
          <button type="button" class="${current.motion === 'balanced' ? 'on' : ''}" data-setting-motion="balanced">柔和<small>默认</small></button>
          <button type="button" class="${current.motion === 'reduced' ? 'on' : ''}" data-setting-motion="reduced">精简<small>无动画</small></button>
        </div>
      </section>

      <section class="set-group">
        <div class="set-group-title">指标口径</div>
        <div class="set-row">
          <div>
            <b>金额单位</b>
            <small>切换图表与沙盘金额显示</small>
          </div>
          <div class="set-mini-seg">
            <button type="button" class="${current.currencyUnit === 'wan' ? 'on' : ''}" data-setting-unit="wan">万元</button>
            <button type="button" class="${current.currencyUnit === 'yuan' ? 'on' : ''}" data-setting-unit="yuan">元</button>
          </div>
        </div>
        <div class="set-row">
          <div>
            <b>默认等待档位</b>
            <small>初始展示的 ΔT 档位</small>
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
        <div class="set-group-title">访问偏好</div>
        <label class="set-toggle-row">
          <div>
            <b>跳过封面直达主界面</b>
            <small>下次打开直接进入一页结论</small>
          </div>
          <input type="checkbox" data-setting-toggle="skipPortal" ${current.skipPortal ? 'checked' : ''} />
        </label>
        <div class="set-quick-links">
          <button type="button" class="btn" data-setting-action="previewCover">产品封面</button>
          <button type="button" class="btn" data-setting-action="previewLogin">切换登录</button>
        </div>
      </section>
    </div>

    <div class="set-foot">
      <button type="button" class="btn" data-setting-action="resetAll">恢复默认</button>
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
  }
});
