// Executive Cover Landing Page (Direct Single-Entry Portal, 浅色模式 / 深色模式).

import { loadHeuristics, loadSimulations, loadStructure, loadV13 } from './api.js';
import { app, describeTruncation, summarizeAudit } from './context.js';
import { closeCmd, closeCopilot } from './copilot.js';
import { on, registerActions } from './events.js';
import { wan } from './format.js';
import { closeModal } from './modal.js';
import { closeSettings } from './settings.js';
import { setTheme } from './shell.js';
import { mountLogisticsCanvas } from './stage-canvas.js';
import { icon } from './ui.js';

const STORAGE_KEY = 'fw_portal_entered_v1';

const portalState = {
  view: 'cover',
  destroyCanvas: null,
  metrics: {
    tierSaveWan: '221.11',
    tierRate: '7.21%',
    boxesWan: '4,866.4',
    parks: 21,
    lanes: 158,
    upstreamDrop: '28',
    onlineMean: '—',
    onlineSaveWan: '—',
    totalChecks: '—',
    auditTruncation: '—',
  },
  onUnlocked: null,
};

/** Compatibility stub (role distinction has been removed). */
export function currentUser() {
  return null;
}

function hasEntered() {
  try {
    return sessionStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function markEntered() {
  try {
    sessionStorage.setItem(STORAGE_KEY, '1');
  } catch {
    // Ignore storage restriction.
  }
}

export function logoutUser() {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore.
  }
  showPortal('cover');
}

export function showPortal() {
  closeCopilot();
  closeSettings();
  closeCmd();
  closeModal();
  portalState.view = 'cover';
  document.body.classList.add('portal-active');
  renderPortal();
}

function hidePortal() {
  portalState.view = 'app';
  document.body.classList.remove('portal-active');
  if (portalState.destroyCanvas) {
    portalState.destroyCanvas();
    portalState.destroyCanvas = null;
  }
  const root = document.querySelector('#portalRoot');
  if (root) root.innerHTML = '';
}

function enterWorkspace() {
  markEntered();
  hidePortal();
  portalState.onUnlocked?.();
}

export async function initPortal(onUnlocked) {
  portalState.onUnlocked = onUnlocked;

  Promise.allSettled([loadHeuristics(), loadSimulations(), loadStructure(), loadV13()]).then(([h, s, st, v13]) => {
    const audit = summarizeAudit({
      sim: s.status === 'fulfilled' ? s.value : null,
      heuristics: h.status === 'fulfilled' ? h.value : null,
      v13: v13.status === 'fulfilled' ? v13.value : null,
    });
    portalState.metrics.auditTruncation = describeTruncation(audit.hasChamp ? audit.v13Trunc : audit.adaptTrunc);
    if (audit.totalFiles > 0) {
      portalState.metrics.totalChecks = `${audit.totalPassed}/${audit.totalFiles} 通过`;
    }
    if (h.status === 'fulfilled') {
      const baseCost = h.value.windows.full.baseline.cost;
      const heurCost = h.value.windows.full.heuristic.cost;
      portalState.metrics.tierSaveWan = ((baseCost - heurCost) / 10000).toFixed(2);
      portalState.metrics.tierRate = (((baseCost - heurCost) / baseCost) * 100).toFixed(2) + '%';
    }
    if (s.status === 'fulfilled') {
      portalState.metrics.onlineMean = (s.value.comparisons.adaptive.meanSavingsRate * 100).toFixed(2) + '%';
    }
    if (v13.status === 'fulfilled' && v13.value?.summary) {
      const vs = v13.value.summary;
      portalState.metrics.onlineMean = `+${(vs.meanSavingsRate * 100).toFixed(2)}%`;
      portalState.metrics.onlineSaveWan = wan(vs.totalSavings);
    }
    if (st.status === 'fulfilled' && st.value.upstream?.aggregate) {
      const agg = st.value.upstream.aggregate;
      portalState.metrics.upstreamDrop = ((1 - agg.upstreamWmape / agg.baselineWmape) * 100).toFixed(0);
    }
    if (app.source) {
      portalState.metrics.boxesWan = wan(app.source.boxes);
      portalState.metrics.parks = app.source.parks;
      portalState.metrics.lanes = app.source.lanes;
    }
    if (portalState.view !== 'app') updateCoverMetrics();
  });

  const params = new URLSearchParams(location.search);
  const hashId = decodeURIComponent(location.hash.slice(1));
  const isDeepEvidenceLink = Boolean(hashId && hashId !== 'cover' && hashId !== 'summary');
  let prefSkip = false;
  try {
    prefSkip = Boolean(JSON.parse(localStorage.getItem('fw_settings_v1') || '{}').skipPortal);
  } catch {
    prefSkip = false;
  }
  const shouldDirectBypass =
    params.get('direct') === '1' ||
    (prefSkip && params.get('portal') !== '1' && hashId !== 'cover') ||
    (isDeepEvidenceLink && params.get('portal') !== '1');

  if (hasEntered()) {
    hidePortal();
    onUnlocked?.();
  } else if (shouldDirectBypass) {
    enterWorkspace();
  } else {
    showPortal('cover');
  }
}

function updateCoverMetrics() {
  const m = portalState.metrics;
  const set = (id, text) => {
    const el = document.querySelector(id);
    if (el) el.textContent = text;
  };
  set('#cmTierSave', `¥${m.tierSaveWan} 万`);
  set('#cmTierRate', `三档分流月降本 ${m.tierRate}，平均等待不增`);
  set('#cmBoxes', `${m.boxesWan} 万箱`);
  set('#cmNetwork', `${m.parks} 园区 · ${m.lanes} 条有向线路`);
  set('#cmDrop', `↓ ${m.upstreamDrop}%`);
  set('#cmChecks', m.onlineMean);
  set('#cmOnline', `同档合规九档均省 · 校验 ${m.totalChecks}`);
}

function renderPortal() {
  const root = document.querySelector('#portalRoot');
  if (!root) return;
  if (portalState.destroyCanvas) {
    portalState.destroyCanvas();
    portalState.destroyCanvas = null;
  }

  const m = portalState.metrics;
  const isLight = document.documentElement.dataset.mode === 'light';

  const innerHtml = `<div class="cover-shell">
    <header class="cover-nav">
      <div class="cover-brand">
        <span class="cover-logo"><svg aria-hidden="true"><use href="#i-brand"/></svg></span>
        <div>
          <strong>Freightwise</strong>
          <small>园区转运决策平台</small>
        </div>
      </div>
      <div class="cover-nav-right">
        <button type="button" class="cover-cta-ghost" style="padding:7px 12px;font-size:12px" data-portal="toggleDayNight">${isLight ? '深色模式' : '浅色模式'}</button>
        <button type="button" class="cover-nav-btn" data-portal="enterApp">进入工作台 →</button>
      </div>
    </header>

    <section class="cover-center">
      <div class="cover-eyebrow"><span class="cover-eyebrow-dot"></span>园区转运调度分析与仿真</div>
      <h1 class="cover-h1">
        拼一车，省一程？
        <span class="shimmer">基于真实数据的园区转运降本方案</span>
      </h1>
      <p class="cover-sub">
        基于 8 月 <b>${m.boxesWan} 万箱</b>月台转运明细：<br>固定时限下，九档平均省 <b>${m.onlineMean}（累计省 ¥${m.onlineSaveWan} 万）</b>；<br>调整时限后，按线路分档省 <b>${m.tierRate}（月省 ¥${m.tierSaveWan} 万）</b>。
      </p>
      <div class="cover-cta-row">
        <button type="button" class="cover-cta-primary" data-portal="enterApp">
          ${icon('spark', true)}进入工作台 →
        </button>
      </div>
    </section>

    <section class="cover-pillars" aria-label="核心指标">
      <article class="cover-pillar">
        <small>固定时限 · 优化方法</small>
        <strong class="amber" id="cmChecks">${m.onlineMean}</strong>
        <p id="cmOnline">同档合规九档均省 · 校验 ${m.totalChecks}</p>
      </article>
      <article class="cover-pillar">
        <small>调整时限 · 按线路分档（单独报告）</small>
        <strong class="emerald" id="cmTierSave">¥${m.tierSaveWan} 万</strong>
        <p id="cmTierRate">三档分流月降本 ${m.tierRate}，平均等待不增</p>
      </article>
      <article class="cover-pillar">
        <small>全月数据规模</small>
        <strong class="cyan" id="cmBoxes">${m.boxesWan} 万箱</strong>
        <p id="cmNetwork">${m.parks} 园区 · ${m.lanes} 条有向线路</p>
      </article>
      <article class="cover-pillar">
        <small>上游短临预测</small>
        <strong class="violet" id="cmDrop">↓ ${m.upstreamDrop}%</strong>
        <p>15 分钟到货预测误差降幅</p>
      </article>
    </section>
  </div>`;

  root.innerHTML = `<canvas class="portal-bg-canvas" id="portalCanvas"></canvas><div class="portal-aurora"></div>${innerHtml}`;
  portalState.destroyCanvas = mountLogisticsCanvas(root.querySelector('#portalCanvas'), {
    interactive: true,
    maxArcs: 36,
    showLabels: true,
    density: 1.0,
  });
}

registerActions({
  backToCover: () => {
    document.querySelector('#modal')?.close?.();
    showPortal('cover');
  },
});

on('click', '[data-portal="enterApp"]', () => enterWorkspace());
on('click', '[data-portal="gotoCover"]', () => showPortal('cover'));
on('click', '[data-portal="toggleDayNight"]', () => {
  const isLight = document.documentElement.dataset.mode === 'light';
  setTheme(isLight ? 'obsidian' : 'daylight');
  renderPortal();
});
