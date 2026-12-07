// Cover Landing Page & Internal Staff Login Portal (Monochrome 晨光皓白 / 星耀黑曜, concise copy).

import { loadHeuristics, loadSimulations, loadStructure, loadV13 } from './api.js';
import { app, describeTruncation, summarizeAudit } from './context.js';
import { closeCmd, closeCopilot } from './copilot.js';
import { on, registerActions } from './events.js';
import { esc, wan } from './format.js';
import { closeModal, showModal } from './modal.js';
import { closeSettings } from './settings.js';
import { setTheme } from './shell.js';
import { mountLogisticsCanvas } from './stage-canvas.js';
import { icon } from './ui.js';

const STORAGE_KEY = 'fw_staff_session_v2';

export const ROLES = {
  admin: {
    id: 'admin',
    user: 'admin',
    pass: 'shein2026',
    name: '陈总监',
    title: '履约调度总监',
    badge: '管理员',
    avatar: '总',
    perms: '全量分析模块、时限交互沙盘、策略导出与智能助手。',
  },
  algo: {
    id: 'algo',
    user: 'algo',
    pass: 'f2opt2026',
    name: '林工',
    title: '运筹算法专家',
    badge: '算法视角',
    avatar: '算',
    perms: '同档仿真、优化上界、上游预测与逐车回放。',
  },
  judge: {
    id: 'judge',
    user: 'judge',
    pass: 'review2026',
    name: '特邀评委',
    title: '赛事评审',
    badge: '评审视角',
    avatar: '评',
    perms: '评审快速导航、核心约束核验与一页结论速览。',
  },
};

const portalState = {
  view: 'cover',
  loginTab: 'password',
  selectedRole: 'admin',
  showPass: false,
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

export function currentUser() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return ROLES[parsed.id] || null;
  } catch {
    return null;
  }
}

function saveUser(roleId) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ id: roleId, ts: Date.now() }));
  } catch {
    // Ignore storage restriction.
  }
}

export function logoutUser(targetView = 'cover') {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore.
  }
  showPortal(targetView);
}

export function showPortal(view = 'cover') {
  closeCopilot();
  closeSettings();
  closeCmd();
  closeModal();
  portalState.view = view;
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
  const isDeepEvidenceLink = Boolean(hashId && hashId !== 'login' && hashId !== 'cover' && hashId !== 'summary');
  let prefSkip = false;
  try {
    prefSkip = Boolean(JSON.parse(localStorage.getItem('fw_settings_v1') || '{}').skipPortal);
  } catch {
    prefSkip = false;
  }
  const shouldDirectBypass =
    params.get('direct') === '1' ||
    (prefSkip && params.get('portal') !== '1' && hashId !== 'login' && hashId !== 'cover') ||
    (isDeepEvidenceLink && params.get('portal') !== '1');

  if (currentUser()) {
    hidePortal();
    onUnlocked?.();
  } else if (shouldDirectBypass) {
    saveUser('judge');
    hidePortal();
    onUnlocked?.();
  } else {
    const initialView = hashId === 'login' ? 'login' : 'cover';
    showPortal(initialView);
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

function buildQrSvg() {
  const size = 21;
  const rects = [];
  const inFinder = (r, c) =>
    (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (inFinder(r, c)) continue;
      if (r >= 8 && r <= 12 && c >= 8 && c <= 12) continue;
      const hash = (r * 31 + c * 17 + r * c * 7) % 11;
      if (hash < 5) {
        rects.push(`<rect x="${c * 8 + 16}" y="${r * 8 + 16}" width="6.6" height="6.6" rx="1.4" fill="#111113"/>`);
      }
    }
  }
  const finder = (x, y) => `
    <rect x="${x}" y="${y}" width="54" height="54" rx="10" fill="none" stroke="#111113" stroke-width="7"/>
    <rect x="${x + 15}" y="${y + 15}" width="24" height="24" rx="5" fill="#111113"/>`;

  return `<svg class="qr-svg" viewBox="0 0 200 200" aria-label="安全登录二维码">
    <rect width="200" height="200" rx="14" fill="#ffffff"/>
    ${finder(16, 16)}
    ${finder(130, 16)}
    ${finder(16, 130)}
    ${rects.join('')}
    <rect x="78" y="78" width="44" height="44" rx="10" fill="#111113"/>
    <text x="100" y="105" text-anchor="middle" fill="#ffffff" font-size="14" font-weight="800" font-family="Inter,sans-serif">FW</text>
  </svg>`;
}

function renderPortal() {
  const root = document.querySelector('#portalRoot');
  if (!root) return;
  if (portalState.destroyCanvas) {
    portalState.destroyCanvas();
    portalState.destroyCanvas = null;
  }

  const m = portalState.metrics;
  const role = ROLES[portalState.selectedRole] || ROLES.admin;
  const isLight = document.documentElement.dataset.mode === 'light';

  const loginBodyHtml =
    portalState.loginTab === 'qr'
      ? `<div class="qr-auth-pane">
          <div class="qr-frame">
            ${buildQrSvg()}
            <div class="qr-scan-beam"></div>
          </div>
          <p class="qr-caption">使用企业端扫码确认<br><small>当前角色：${esc(role.title)}（${esc(role.badge)}）</small></p>
          <button type="button" class="login-submit" id="loginSubmitBtn" data-portal="qrConfirm">
            ${icon('shield', true)}确认授权进入
          </button>
          <div class="login-auth-progress" id="loginProgress"></div>
        </div>`
      : `<form id="portalLoginForm">
          <div class="login-field">
            <label for="loginUser">账号</label>
            <input id="loginUser" name="user" type="text" value="${esc(role.user)}" autocomplete="username" required />
          </div>
          <div class="login-field">
            <label for="loginPass">访问口令</label>
            <div class="login-pass-wrap">
              <input id="loginPass" name="pass" type="${portalState.showPass ? 'text' : 'password'}" value="${esc(role.pass)}" autocomplete="current-password" required />
              <button type="button" class="login-eye-btn" data-portal="togglePass">${portalState.showPass ? '隐藏' : '显示'}</button>
            </div>
          </div>
          <div class="login-perms">${esc(role.perms)}</div>
          <div class="login-error" id="loginError"></div>
          <button type="submit" class="login-submit" id="loginSubmitBtn">${icon('shield', true)}进入工作台</button>
          <div class="login-auth-progress" id="loginProgress"></div>
        </form>`;

  const innerHtml =
    portalState.view === 'cover'
      ? `<div class="cover-shell">
          <header class="cover-nav">
            <div class="cover-brand">
              <span class="cover-logo"><svg aria-hidden="true"><use href="#i-brand"/></svg></span>
              <div>
                <strong>Freightwise</strong>
                <small>园区转运决策平台</small>
              </div>
            </div>
            <div class="cover-nav-right">
              <button type="button" class="cover-cta-ghost" style="padding:7px 12px;font-size:12px" data-portal="toggleDayNight">${isLight ? '星耀黑曜' : '晨光皓白'}</button>
              <button type="button" class="cover-nav-btn" data-portal="gotoLogin">登录 →</button>
            </div>
          </header>

          <section class="cover-center">
            <div class="cover-eyebrow"><span class="cover-eyebrow-dot"></span>园区转运优化与数字孪生</div>
            <h1 class="cover-h1">
              拼一车，省一程？
              <span class="shimmer">用数据与运筹重塑园区转运网络</span>
            </h1>
            <p class="cover-sub">
              基于全月 <b>${m.boxesWan} 万箱</b>真实转运记录，融合同档在线拼车优化与三档差异化等待策略，提供可回放、可校验的降本决策支持。
            </p>
            <div class="cover-cta-row">
              <button type="button" class="cover-cta-primary" data-portal="judgeFastLogin">
                ${icon('spark', true)}直接进入工作台 →
              </button>
              <button type="button" class="cover-cta-ghost" data-portal="gotoLogin">
                ${icon('shield', true)}切换身份登录
              </button>
            </div>
          </section>

          <section class="cover-pillars" aria-label="核心指标">
            <article class="cover-pillar">
              <small>同档在线拼车</small>
              <strong id="cmChecks">${m.onlineMean}</strong>
              <p id="cmOnline">同档合规九档均省 · 校验 ${m.totalChecks}</p>
            </article>
            <article class="cover-pillar">
              <small>三档时限分流（单独报告）</small>
              <strong id="cmTierSave">¥${m.tierSaveWan} 万</strong>
              <p id="cmTierRate">三档分流月降本 ${m.tierRate}，平均等待不增</p>
            </article>
            <article class="cover-pillar">
              <small>全月数据底座</small>
              <strong id="cmBoxes">${m.boxesWan} 万箱</strong>
              <p id="cmNetwork">${m.parks} 园区 · ${m.lanes} 条有向线路</p>
            </article>
            <article class="cover-pillar">
              <small>上游预测降误</small>
              <strong id="cmDrop">↓ ${m.upstreamDrop}%</strong>
              <p>15 分钟短时到货预测误差降幅</p>
            </article>
          </section>
        </div>`
      : `<div class="login-shell">
          <div class="login-showcase">
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="login-back" data-portal="gotoCover">← 返回封面</button>
              <button type="button" class="login-back" data-portal="toggleDayNight">${isLight ? '星耀黑曜' : '晨光皓白'}</button>
            </div>
            <h2>选择工作台视角</h2>
            <p>支持以管理、算法或评审视角进入，查看 ${m.boxesWan} 万箱全月仿真与校验结果。</p>
            <div class="login-telemetry">
              <div class="tele-item"><span>数据规模</span><b>${m.parks} 园区 · ${m.lanes} 条线路</b></div>
              <div class="tele-item"><span>官方校验</span><b>${m.totalChecks}</b></div>
              <div class="tele-item"><span>截断审计</span><b>${m.auditTruncation}</b></div>
              <div class="tele-item"><span>视觉模式</span><b>晨光皓白 / 星耀黑曜</b></div>
            </div>
          </div>

          <section class="login-card" aria-label="身份登录">
            <div class="login-card-head">
              <span class="cover-logo"><svg aria-hidden="true"><use href="#i-brand"/></svg></span>
              <div>
                <h3>身份登录</h3>
                <small>Freightwise · 园区转运决策平台</small>
              </div>
            </div>

            <div class="login-mode-tabs" role="tablist" aria-label="登录方式">
              <button type="button" class="${portalState.loginTab === 'password' ? 'active' : ''}" data-portal-tab="password" role="tab">账号口令</button>
              <button type="button" class="${portalState.loginTab === 'qr' ? 'active' : ''}" data-portal-tab="qr" role="tab">扫码登录</button>
            </div>

            <span class="role-label">选择预设角色</span>
            <div class="role-grid">
              ${Object.values(ROLES)
                .map(
                  r => `<button type="button" class="role-pill ${r.id === role.id ? 'active' : ''}" data-portal-role="${r.id}">
                    <b>${esc(r.title)}</b>
                    <small>${esc(r.badge)}</small>
                  </button>`,
                )
                .join('')}
            </div>

            ${loginBodyHtml}

            <p class="login-hint-foot">本地会话存储，无外部数据上传</p>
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

function handleLoginSubmit(userInput, passInput, forceRoleId = null) {
  const errEl = document.querySelector('#loginError');
  const progEl = document.querySelector('#loginProgress');
  const btnEl = document.querySelector('#loginSubmitBtn');

  const matched =
    (forceRoleId && ROLES[forceRoleId]) ||
    Object.values(ROLES).find(r => r.user === userInput.trim() && r.pass === passInput.trim());

  if (!matched) {
    if (errEl) errEl.textContent = '账号或口令不匹配，请选择预设角色后重试。';
    return;
  }

  if (errEl) errEl.textContent = '';
  if (btnEl) btnEl.disabled = true;

  if (progEl) {
    progEl.classList.add('show');
    progEl.textContent = `正在以「${matched.title}」视角进入工作台…`;
    setTimeout(() => {
      saveUser(matched.id);
      hidePortal();
      portalState.onUnlocked?.();
    }, 280);
  } else {
    saveUser(matched.id);
    hidePortal();
    portalState.onUnlocked?.();
  }
}

function openAccountModal() {
  const u = currentUser();
  if (!u) return;
  showModal(
    '当前账号与视角',
    `<p class="explain"><b>当前身份</b>：${esc(u.name)}（${esc(u.title)} · ${esc(u.badge)}）</p>
     <p class="explain"><b>视角说明</b>：${esc(u.perms)}</p>
     <div class="row" style="margin-top:16px;flex-wrap:wrap">
       <button type="button" class="btn" data-action="backToCover">产品封面</button>
       <button type="button" class="btn" data-action="switchRole">切换视角</button>
       <button type="button" class="btn primary" data-action="doLogout">退出登录</button>
     </div>`,
  );
}

registerActions({
  openAccountModal,
  backToCover: () => {
    document.querySelector('#modal')?.close?.();
    showPortal('cover');
  },
  switchRole: () => {
    document.querySelector('#modal')?.close?.();
    logoutUser('login');
  },
  doLogout: () => {
    document.querySelector('#modal')?.close?.();
    logoutUser('cover');
  },
});

on('click', '[data-portal="gotoLogin"]', () => showPortal('login'));
on('click', '[data-portal="gotoCover"]', () => showPortal('cover'));
on('click', '[data-portal="togglePass"]', () => {
  portalState.showPass = !portalState.showPass;
  renderPortal();
});
on('click', '[data-portal="qrConfirm"]', () => {
  const role = ROLES[portalState.selectedRole] || ROLES.admin;
  handleLoginSubmit(role.user, role.pass, role.id);
});
on('click', '[data-portal="toggleDayNight"]', () => {
  const isLight = document.documentElement.dataset.mode === 'light';
  setTheme(isLight ? 'obsidian' : 'daylight');
  renderPortal();
});
on('click', '[data-portal="judgeFastLogin"]', () => {
  saveUser('judge');
  hidePortal();
  portalState.onUnlocked?.();
});
on('click', '[data-portal-tab]', el => {
  portalState.loginTab = el.dataset.portalTab === 'qr' ? 'qr' : 'password';
  renderPortal();
});
on('click', '[data-portal-role]', el => {
  const id = el.dataset.portalRole;
  if (!ROLES[id]) return;
  portalState.selectedRole = id;
  renderPortal();
});
on('submit', '#portalLoginForm', (form, e) => {
  e.preventDefault();
  const u = form.querySelector('#loginUser')?.value || '';
  const p = form.querySelector('#loginPass')?.value || '';
  handleLoginSubmit(u, p);
});
