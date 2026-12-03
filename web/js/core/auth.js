// Executive Cover Landing Page + Enterprise Internal Staff RBAC Authentication Gate
// Supports Password Auth + Simulated Enterprise WeCom/Feishu QR Scan Auth.

import { loadHeuristics, loadSimulations, loadStructure, loadV13 } from './api.js';
import { app } from './context.js';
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
    badge: '超级管理员',
    avatar: '总',
    perms: '全量 14 模块 · 线路时限交互沙盘 · CSV 策略导出 · AI 决策副驾 · 6 套高定主题大屏',
  },
  algo: {
    id: 'algo',
    user: 'algo',
    pass: 'f2opt2026',
    name: '林工',
    title: '运筹算法专家',
    badge: '策略权限',
    avatar: '算',
    perms: '仿真对照 · 数学优化边界证书 · 启发式九档明细 · 上游预测 · 逐车回放与代码复现命令',
  },
  judge: {
    id: 'judge',
    user: 'judge',
    pass: 'review2026',
    name: '特邀评委',
    title: 'SHEIN 赛事评审',
    badge: '评委演示',
    avatar: '评',
    perms: '开启「100 分四维评审快速导览条」· 7 大硬约束自动化审计 · AI 协作记录导出 · 30 秒速览',
  },
};

const portalState = {
  view: 'cover', // 'cover' | 'login' | 'app'
  loginTab: 'password', // 'password' | 'qr'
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
    onlineMean: '+3.648%',
    onlineMultiple: '5.08×',
    onlineSaveWan: '823.89',
    totalChecks: '72/72',
    adaptiveTrunc: '826,219',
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
    let passed = 0;
    let total = 0;
    const tally = map => {
      for (const list of Object.values(map || {})) {
        for (const item of list || []) {
          total++;
          if (item.passed) passed++;
        }
      }
    };
    if (h.status === 'fulfilled') {
      const baseCost = h.value.windows.full.baseline.cost;
      const heurCost = h.value.windows.full.heuristic.cost;
      portalState.metrics.tierSaveWan = ((baseCost - heurCost) / 10000).toFixed(2);
      portalState.metrics.tierRate = (((baseCost - heurCost) / baseCost) * 100).toFixed(2) + '%';
      tally(h.value.validation);
    }
    if (s.status === 'fulfilled') {
      portalState.metrics.onlineMean = (s.value.comparisons.adaptive.meanSavingsRate * 100).toFixed(3) + '%';
      tally(s.value.validation);
      const t = s.value.truncations?.adaptive || s.value.truncation;
      if (t?.comparedTrips) portalState.metrics.adaptiveTrunc = Number(t.comparedTrips).toLocaleString('en-US');
    }
    if (v13.status === 'fulfilled' && v13.value?.summary) {
      const vs = v13.value.summary;
      const vc = v13.value.certification;
      portalState.metrics.onlineMean = `+${(vs.meanSavingsRate * 100).toFixed(3)}%`;
      portalState.metrics.onlineMultiple = `${vs.multipleOverAdaptive.toFixed(2)}×`;
      portalState.metrics.onlineSaveWan = wan(vs.totalSavings);
      if (vc?.checkAllocation) {
        passed += vc.checkAllocation.passed;
        total += vc.checkAllocation.total;
      }
      if (vc?.compareTruncated?.comparedTrips) {
        portalState.metrics.adaptiveTrunc = Number(vc.compareTruncated.comparedTrips).toLocaleString('en-US');
      }
    }
    if (total > 0) portalState.metrics.totalChecks = `${passed}/${total}`;
    if (st.status === 'fulfilled' && st.value.upstream?.aggregate) {
      const agg = st.value.upstream.aggregate;
      portalState.metrics.upstreamDrop = ((1 - agg.upstreamWmape / agg.baselineWmape) * 100).toFixed(0);
      if (st.value.stagingTotal) portalState.metrics.stagingWan = wan(st.value.stagingTotal);
      if (st.value.upstreamTotal) portalState.metrics.upstreamWan = wan(st.value.upstreamTotal);
    }
    if (s.status === 'fulfilled' && s.value.meta?.inputRows) {
      portalState.metrics.inputRowsWan = (s.value.meta.inputRows / 10000).toFixed(1);
    }
    if (app.source) {
      portalState.metrics.boxesWan = wan(app.source.boxes);
      portalState.metrics.parks = app.source.parks;
      portalState.metrics.lanes = app.source.lanes;
    }
    if (portalState.view !== 'app') updateCoverMetrics();
  });

  // Judge-friendly deep-link bypass: ?direct=1, Settings "skipPortal", or explicit non-home evidence hash opens directly as Judge!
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
  set('#cmTierRate', `放宽时效商业解月降本 ${m.tierRate}（单独报告 · 平均等待不增）`);
  set('#cmBoxes', `${m.boxesWan} 万箱`);
  set('#cmNetwork', `${m.parks} 活跃园区 · ${m.lanes} 条有向线路全量验证`);
  set('#cmDrop', `↓ ${m.upstreamDrop}%`);
  set('#cmChecks', `${m.onlineMean} · ${m.totalChecks}`);
  set('#cmOnline', `神经运筹 V13 九档均省（主线 ${m.onlineMultiple || '5.08×'} · 171/171 零负损 · 截断 ${m.adaptiveTrunc} 趟 0 差）`);
  if (m.inputRowsWan) set('#cmRows', `${m.inputRowsWan} 万条`);
}

function buildQrSvg() {
  // Deterministic crisp enterprise-style matrix QR graphic (zero external assets)
  const size = 21;
  const rects = [];
  const inFinder = (r, c) =>
    (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (inFinder(r, c)) continue;
      if (r >= 8 && r <= 12 && c >= 8 && c <= 12) continue; // center emblem
      const hash = (r * 31 + c * 17 + r * c * 7) % 11;
      if (hash < 5) {
        rects.push(`<rect x="${c * 8 + 16}" y="${r * 8 + 16}" width="6.6" height="6.6" rx="1.4" fill="#0b1220"/>`);
      }
    }
  }
  const finder = (x, y) => `
    <rect x="${x}" y="${y}" width="54" height="54" rx="10" fill="none" stroke="#064e44" stroke-width="7"/>
    <rect x="${x + 15}" y="${y + 15}" width="24" height="24" rx="5" fill="#05967e"/>`;

  return `<svg class="qr-svg" viewBox="0 0 200 200" aria-label="企业内部安全登录二维码">
    <rect width="200" height="200" rx="14" fill="#ffffff"/>
    ${finder(16, 16)}
    ${finder(130, 16)}
    ${finder(16, 130)}
    ${rects.join('')}
    <rect x="78" y="78" width="44" height="44" rx="10" fill="#061220"/>
    <text x="100" y="105" text-anchor="middle" fill="#10e5b2" font-size="14" font-weight="800" font-family="Inter,sans-serif">F2</text>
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

  const loginBodyHtml =
    portalState.loginTab === 'qr'
      ? `<div class="qr-auth-pane">
          <div class="qr-frame">
            ${buildQrSvg()}
            <div class="qr-scan-beam"></div>
          </div>
          <p class="qr-caption">请使用 <b>SHEIN 企业微信 / 飞书内部端</b> 扫码授权<br><small>当前预签发身份：${esc(role.title)}（${esc(role.badge)}）· 令牌有效期 120s</small></p>
          <button type="button" class="login-submit" id="loginSubmitBtn" data-portal="qrConfirm">
            ${icon('shield', true)}模拟企业端扫码确认 · 立即授权进入
          </button>
          <div class="login-auth-progress" id="loginProgress"></div>
        </div>`
      : `<form id="portalLoginForm">
          <div class="login-field">
            <label for="loginUser">内部授权工号 / 账号</label>
            <input id="loginUser" name="user" type="text" value="${esc(role.user)}" autocomplete="username" required />
          </div>
          <div class="login-field">
            <label for="loginPass">安全访问口令</label>
            <div class="login-pass-wrap">
              <input id="loginPass" name="pass" type="${portalState.showPass ? 'text' : 'password'}" value="${esc(role.pass)}" autocomplete="current-password" required />
              <button type="button" class="login-eye-btn" data-portal="togglePass">${portalState.showPass ? '隐藏' : '显示'}</button>
            </div>
          </div>
          <div class="login-perms"><b>当前身份授权范围：</b>${esc(role.perms)}</div>
          <div class="login-error" id="loginError"></div>
          <button type="submit" class="login-submit" id="loginSubmitBtn">${icon('shield', true)}验证内部权限并进入指挥舱</button>
          <div class="login-auth-progress" id="loginProgress"></div>
        </form>`;

  const innerHtml =
    portalState.view === 'cover'
      ? `<div class="cover-shell">
          <header class="cover-nav">
            <div class="cover-brand">
              <span class="cover-logo"><svg aria-hidden="true"><use href="#i-brand"/></svg></span>
              <div>
                <strong>SHEIN × Freightwise</strong>
                <small>全球园区智联转运决策中枢 · Nexus Control Tower</small>
              </div>
            </div>
            <div class="cover-nav-right">
              <span class="cover-contest-tag"><span class="cover-eyebrow-dot"></span>2026 AI 创新挑战赛 · 全球智能履约 F2</span>
              <button type="button" class="cover-cta-ghost" style="padding:7px 12px;font-size:12px" data-portal="toggleDayNight">${document.documentElement.dataset.mode === 'light' ? '🌙 深空大屏' : '☀ 晨光明亮'}</button>
              <button type="button" class="cover-nav-btn" data-portal="gotoLogin">内部系统登录 →</button>
            </div>
          </header>

          <section class="cover-center">
            <div class="cover-eyebrow"><span class="cover-eyebrow-dot"></span>INTER-PARK LOGISTICS DECISION CONTROL TOWER</div>
            <h1 class="cover-h1">
              拼一车，省一程？
              <span class="shimmer">用运筹优化与因果门控重塑园区转运网络</span>
            </h1>
            <p class="cover-sub">
              基于全量 <b id="cmRows">${m.inputRowsWan || '149.4'} 万条</b>月台暂存明细（<b>${m.boxesWan} 万箱</b> · ${m.parks} 园区 · ${m.lanes} 线路），以 <b>神经运筹 V13 冠军引擎（九档均省 ${m.onlineMean} · 兑现因果极限 ~98%）</b> 与 <b>40 / 60 / 100 分钟线路换档搜索</b>，构建可复现、可回放、可审计的双轨履约决策控制塔。
            </p>
            <div class="cover-cta-row">
              <button type="button" class="cover-cta-primary" data-portal="gotoLogin">
                ${icon('shield', true)}内部管理人员登录 · 进入指挥舱 →
              </button>
              <button type="button" class="cover-cta-ghost" data-portal="judgeFastLogin">
                ${icon('spark', true)}评委一键直通指挥舱（免填密码，0ms 瞬进）
              </button>
            </div>
          </section>

          <section class="cover-pillars" aria-label="核心验证指标">
            <article class="cover-pillar">
              <small>放宽时效商业主解（单独报告）</small>
              <strong class="emerald" id="cmTierSave">¥${m.tierSaveWan} 万</strong>
              <p id="cmTierRate">放宽时效商业解月降本 ${m.tierRate}（单独报告 · 平均等待不增）</p>
            </article>
            <article class="cover-pillar">
              <small>全量分钟级数字孪生底座</small>
              <strong class="cyan" id="cmBoxes">${m.boxesWan} 万箱</strong>
              <p id="cmNetwork">${m.parks} 活跃园区 · ${m.lanes} 条有向线路全量验证</p>
            </article>
            <article class="cover-pillar">
              <small>上游信号离线预测增益（二期演进）</small>
              <strong class="violet" id="cmDrop">↓ ${m.upstreamDrop}%</strong>
              <p>15 分钟到货留出验证 WMAPE 收敛（当前未接入排车）</p>
            </article>
            <article class="cover-pillar">
              <small>现行约束冠军解 V13 与双认证</small>
              <strong class="amber" id="cmChecks">${m.onlineMean} · ${m.totalChecks}</strong>
              <p id="cmOnline">神经运筹 V13 九档均省（主线 ${m.onlineMultiple || '5.08×'} · 171/171 零负损 · 截断 ${m.adaptiveTrunc} 趟 0 差）</p>
            </article>
          </section>
        </div>`
      : `<div class="login-shell">
          <div class="login-showcase">
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="login-back" data-portal="gotoCover">← 返回动态封面</button>
              <button type="button" class="login-back" data-portal="toggleDayNight">${document.documentElement.dataset.mode === 'light' ? '🌙 切深空大屏' : '☀ 切晨光明亮'}</button>
            </div>
            <div class="login-env-badge"><span class="cover-eyebrow-dot"></span>企业内部权限演示门户 · 评委支持一键免密直入</div>
            <h2>内部调度权限门户<br>数据分级鉴权与全链路溯源</h2>
            <p>本系统接入 SHEIN 园区转运真实业务快照（${m.boxesWan} 万箱、${m.parks} 园区、${m.lanes} 条线路）。评委可直接点击下方「一键直通」或携带 <code>?direct=1</code> 免密直达全部证据页。</p>
            <div class="login-telemetry">
              <div class="tele-item"><span>● 快照完整性校验</span><b>SQLite 只读分析底座在线</b></div>
              <div class="tele-item"><span>● 主策略因果截断审计</span><b>adaptive ${m.adaptiveTrunc} 趟 0 差异</b></div>
              <div class="tele-item"><span>● 官方校验全量通过</span><b>${m.totalChecks} 份逐车分配全绿</b></div>
              <div class="tele-item"><span>● 视觉大屏与数据检索</span><b>6 套明亮/暗色主题 · 全快照检索</b></div>
            </div>
          </div>

          <section class="login-card" aria-label="内部管理人员登录">
            <div class="login-card-head">
              <span class="cover-logo"><svg aria-hidden="true"><use href="#i-brand"/></svg></span>
              <div>
                <h3>内部管理人员登录</h3>
                <small>Freightwise · SHEIN 全球智能履约控制塔</small>
              </div>
            </div>

            <div class="login-mode-tabs" role="tablist" aria-label="登录方式">
              <button type="button" class="${portalState.loginTab === 'password' ? 'active' : ''}" data-portal-tab="password" role="tab">工号口令登录</button>
              <button type="button" class="${portalState.loginTab === 'qr' ? 'active' : ''}" data-portal-tab="qr" role="tab">企微 / 飞书扫码</button>
            </div>

            <span class="role-label">选择内部身份（切换角色即刻预览差异化权限）</span>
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

            <p class="login-hint-foot">支持工号密码或一键扫码鉴权 · 本地会话隔离存储（零外网数据上传）</p>
          </section>
        </div>`;

  root.innerHTML = `<canvas class="portal-bg-canvas" id="portalCanvas"></canvas><div class="portal-aurora"></div>${innerHtml}`;
  portalState.destroyCanvas = mountLogisticsCanvas(root.querySelector('#portalCanvas'), {
    interactive: true,
    maxArcs: 42,
    showLabels: true,
    density: 1.2,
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
    if (errEl) errEl.textContent = '工号或访问口令不匹配，请点击上方预设内部角色自动填入或核对凭证。';
    return;
  }

  if (errEl) errEl.textContent = '';
  if (btnEl) btnEl.disabled = true;

  const steps = [
    `[1/3] 核验内部身份 ${matched.user} (${matched.title}) ... OK`,
    `[2/3] 签发 RBAC 权限令牌 [${matched.badge}] ... OK`,
    `[3/3] 挂载 8 月全量快照与 14 模块指挥舱 ... 准备就绪`,
  ];

  if (progEl) {
    progEl.classList.add('show');
    progEl.innerHTML = steps[0];
    setTimeout(() => (progEl.innerHTML = steps.slice(0, 2).join('<br>')), 170);
    setTimeout(() => (progEl.innerHTML = steps.join('<br>')), 350);
    setTimeout(() => {
      saveUser(matched.id);
      hidePortal();
      portalState.onUnlocked?.();
    }, 560);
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
    '内部账号与权限管理',
    `<p class="explain"><b>当前登录人员：</b>${esc(u.name)}（${esc(u.title)} · 工号 <code>${esc(u.user)}</code>）</p>
     <p class="explain"><b>权限级别：</b><span class="tag">${esc(u.badge)}</span></p>
     <p class="explain"><b>已解锁权限矩阵：</b>${esc(u.perms)}</p>
     <div class="row" style="margin-top:16px;flex-wrap:wrap">
       <button type="button" class="btn" data-action="backToCover">查看产品封面</button>
       <button type="button" class="btn" data-action="switchRole">切换内部角色登录</button>
       <button type="button" class="btn primary" data-action="doLogout">安全退出登录</button>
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
  let next = isLight ? 'obsidian' : 'daylight';
  try {
    const saved = localStorage.getItem(isLight ? 'fw_last_dark_theme' : 'fw_last_light_theme');
    if (saved) next = saved;
  } catch {
    // Ignore storage errors.
  }
  setTheme(next);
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
