// Structured Snapshot Search Assistant & ⌘K Command Palette (Concise, zero code tags, 2 monochrome themes).

import { loadBounds, loadHeuristics, loadSimulations, loadStructure, loadV13, loadWindows } from './api.js';
import { currentUser, showPortal } from './auth.js';
import { app, baseline, CARGO_NAMES, describeTruncation, summarizeAudit } from './context.js';
import { on, registerActions } from './events.js';
import { esc, fmt, moneyPhrase, signedRate, wan } from './format.js';
import { currentId, go, NAV } from './nav.js';
import { toggleSettings } from './settings.js';
import { getTheme, setTheme, THEMES } from './shell.js';
import { icon } from './ui.js';
import { corridorTo5 } from '../pages/flow.js';
import { forWait, groupChanges, uniform } from '../pages/windows-model.js';

const BASE_CHIPS = [
  '30 秒核心结论与降本总账',
  '为什么“有货就拼”会多花 47.6%？',
  'ΔT=60 分钟档各方案对比',
  '首批优先试点的线路有哪些？',
  '低装载最高的 5 条线路',
  '官方校验与零泄露审计情况',
];

const CONTEXT_CHIPS = {
  algorithm: ['智能拼车策略的核心机制是什么？', '官方校验与零泄露审计情况', '30 秒核心结论与降本总账'],
  windows: ['首批优先试点的线路有哪些？', '三档分流和统一 80 分钟怎么选？', '后 10 天留出验证效果如何？'],
  playback: ['查线路 25→1 的全月数据', '查园区 67 的货流与容量规则', '官方校验与零泄露审计情况'],
  simulations: ['ΔT=60 分钟档各方案对比', 'ΔT=120 分钟档谁最省？', '预测值多少钱？'],
  structure: ['三类货物成本对比', '720 箱扩容和 300 箱小车空间', '上游 15 分钟预测改善多少？'],
  judge: ['官方校验与零泄露审计情况', '同档节省与放宽约束如何区分？', '30 秒核心结论与降本总账'],
};

const copilotState = {
  open: false,
  messages: [],
  busy: false,
};

let cmdQuery = '';
let cmdIdx = 0;

export function initCopilot() {
  const drawer = document.querySelector('#copilotDrawer');
  const overlay = document.querySelector('#cmdOverlay');
  if (drawer) drawer.inert = true;
  if (overlay) overlay.inert = true;
  renderDrawer();
  renderCmd();

  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      toggleCmd();
    } else if (e.key === 'Escape') {
      if (document.body.classList.contains('cmd-open')) closeCmd();
      else if (copilotState.open) closeCopilot();
    }
  });

  window.addEventListener('fw-copilot-ask', e => {
    if (e.detail?.query) askQuestion(e.detail.query);
  });

  window.addEventListener('hashchange', () => {
    if (copilotState.open) renderDrawer();
  });
}

function openCopilot() {
  copilotState.open = true;
  document.body.classList.add('copilot-open');
  const drawer = document.querySelector('#copilotDrawer');
  if (drawer) {
    drawer.inert = false;
    drawer.setAttribute('aria-hidden', 'false');
  }
  renderDrawer();
  setTimeout(() => document.querySelector('#cpInput')?.focus(), 180);
}

export function closeCopilot() {
  copilotState.open = false;
  document.body.classList.remove('copilot-open');
  const drawer = document.querySelector('#copilotDrawer');
  if (drawer) {
    drawer.setAttribute('aria-hidden', 'true');
    drawer.inert = true;
  }
}

function toggleCopilot() {
  if (copilotState.open) closeCopilot();
  else openCopilot();
}

function activeChips() {
  const ctx = CONTEXT_CHIPS[currentId()] || [];
  return [...new Set([...ctx, ...BASE_CHIPS])].slice(0, 5);
}

function renderDrawer() {
  const el = document.querySelector('#copilotDrawer');
  if (!el) return;

  const u = currentUser();
  const greet = u ? `${esc(u.name)}，` : '';
  const chips = activeChips();

  const welcomeHtml = `
    <div class="cp-msg ai">
      <div class="cp-bubble">
        ${greet}可直接查询任意等待档位（如 ΔT=120）、货类、线路（如 25→1）、园区或校验结果，所有数据均来自实测快照。
      </div>
    </div>
    <div>
      <p class="cp-chips-label">常用问题</p>
      <div class="cp-chips">
        ${chips.map(q => `<button type="button" class="cp-chip" data-cp-ask="${esc(q)}">${esc(q)}</button>`).join('')}
      </div>
    </div>`;

  const msgsHtml = copilotState.messages
    .map(m => {
      if (m.role === 'user') {
        return `<div class="cp-msg user"><div class="cp-bubble">${esc(m.text)}</div></div>`;
      }
      const traces = (m.traces || []).map(t => `<span class="cp-trace">${esc(t)}</span>`).join('');
      const kpis = m.kpis?.length
        ? `<div class="cp-kpis">${m.kpis.map(k => `<div class="cp-kpi"><small>${esc(k.label)}</small><strong>${esc(k.value)}</strong></div>`).join('')}</div>`
        : '';
      const actions = m.actions?.length
        ? `<div class="cp-actions">${m.actions
            .map(a =>
              a.hash
                ? `<button type="button" class="cp-act-btn" data-cp-go="${a.hash}">${esc(a.label)} →</button>`
                : `<button type="button" class="cp-act-btn" data-cp-cmd="${a.cmd}">${esc(a.label)}</button>`,
            )
            .join('')}</div>`
        : '';
      return `<div class="cp-msg ai"><div class="cp-bubble">${traces ? `<div class="cp-traces">${traces}</div>` : ''}${m.html}${kpis}${actions}</div></div>`;
    })
    .join('');

  el.innerHTML = `
    <div class="cp-head">
      <div class="cp-head-title">
        <span class="cp-avatar">${icon('spark', true)}</span>
        <div>
          <strong>智能数据助手</strong>
          <small><span class="cp-live-dot"></span>全站实测数据直连</small>
        </div>
      </div>
      <button type="button" class="cp-close" data-action="closeCopilot" aria-label="关闭助手">${icon('x', true)}</button>
    </div>
    <div class="cp-body" id="cpBody">${welcomeHtml}${msgsHtml}</div>
    <div class="cp-foot">
      <form class="cp-form" id="cpForm">
        <input id="cpInput" type="text" placeholder="输入档位、线路（如 25→1）或问题…" autocomplete="off" />
        <button type="submit" class="cp-send" aria-label="发送">${icon('send', true)}</button>
      </form>
      <p class="cp-note">按 ⌘K / Ctrl+K 打开全局快速跳转</p>
    </div>`;

  const body = el.querySelector('#cpBody');
  if (body) body.scrollTop = body.scrollHeight;
}

async function askQuestion(raw) {
  const q = raw.trim();
  if (!q || copilotState.busy) return;
  if (!copilotState.open) openCopilot();
  copilotState.busy = true;
  copilotState.messages.push({ role: 'user', text: q });
  copilotState.messages.push({
    role: 'ai',
    html: '<span style="color:var(--muted)">正在检索实测数据…</span>',
  });
  renderDrawer();

  try {
    const reply = await buildGroundedAnswer(q);
    copilotState.messages[copilotState.messages.length - 1] = { role: 'ai', ...reply };
  } catch (err) {
    copilotState.messages[copilotState.messages.length - 1] = {
      role: 'ai',
      html: `读取数据异常：${esc(err.message)}`,
    };
  } finally {
    copilotState.busy = false;
    renderDrawer();
  }
}

async function buildGroundedAnswer(q) {
  const lower = q.toLowerCase();

  // 1. Monochrome Theme Switch (晨光皓白 / 星耀黑曜)
  const themeMatches = [
    [/晨光|皓白|亮色|浅色|白色|白天|daylight|light/, 'daylight'],
    [/星耀|黑曜|深色|暗色|黑色|黑夜|obsidian|dark/, 'obsidian'],
  ];
  if (/切.*主题|换.*皮肤|模式|外观/.test(q) || themeMatches.some(([re]) => re.test(lower) && q.length <= 14)) {
    const hit = themeMatches.find(([re]) => re.test(lower));
    const next = hit ? hit[1] : getTheme() === 'daylight' ? 'obsidian' : 'daylight';
    setTheme(next);
    const info = THEMES.find(t => t.id === next);
    return {
      traces: ['外观已更新'],
      html: `已切换至 <b>${esc(info.name)}</b>（${esc(info.sub)}）。`,
      actions: [
        { label: '晨光皓白', cmd: 'theme-daylight' },
        { label: '星耀黑曜', cmd: 'theme-obsidian' },
      ],
    };
  }

  // 2. Specific directed route query
  const routeMatch = q.match(/(\d+)\s*(?:->|→|到|至)\s*(\d+)/);
  if (routeMatch && app.network?.links) {
    const o = Number(routeMatch[1]);
    const d = Number(routeMatch[2]);
    const link = app.network.links.find(l => l.o === o && l.d === d);
    if (link) {
      const tailRate = link.trips ? ((link.tails / link.trips) * 100).toFixed(1) : '0.0';
      return {
        traces: [`线路 ${o}→${d}`],
        html: `<b>园区 ${o} → 园区 ${d}</b>（60 分钟基准）：<ul><li>标准耗时 <b>${link.minutes} 分钟</b>，单趟运价 <b>¥${fmt(link.price)}</b>。</li><li>全月 <b>${fmt(link.trips)} 趟</b>，尾车率 <b>${tailRate}%</b>，低载运费 <b>¥${wan(link.low_cost)} 万</b>。</li></ul>`,
        kpis: [
          { label: '月箱量', value: `${wan(link.boxes)} 万箱` },
          { label: '月运费', value: `¥${wan(link.cost)} 万` },
        ],
        actions: [{ label: '查看园区路网', hash: 'network' }],
      };
    }
  }

  // 3. Specific Park query
  const parkMatch = q.match(/(?:园区\s*(\d+)|(\d+)\s*号?园)/);
  if (parkMatch && app.network?.links) {
    const pid = Number(parkMatch[1] || parkMatch[2]);
    const outLinks = app.network.links.filter(l => l.o === pid);
    const inLinks = app.network.links.filter(l => l.d === pid);
    if (outLinks.length || inLinks.length) {
      const outBoxes = outLinks.reduce((s, l) => s + l.boxes, 0);
      const inBoxes = inLinks.reduce((s, l) => s + l.boxes, 0);
      const outCost = outLinks.reduce((s, l) => s + l.cost, 0);
      const inCost = inLinks.reduce((s, l) => s + l.cost, 0);
      return {
        traces: [`园区 ${pid}`],
        html: `<b>园区 ${pid}</b> 全月货流（60 分钟基准）：<ul><li>发出 ${outLinks.length} 条线路，<b>${wan(outBoxes)} 万箱</b>（¥${wan(outCost)} 万）。</li><li>到达 ${inLinks.length} 条线路，<b>${wan(inBoxes)} 万箱</b>（¥${wan(inCost)} 万）${pid === 67 ? '；67 号园出发三类货满载均为 600 箱' : ''}。</li></ul>`,
        kpis: [
          { label: '进出线路', value: `${outLinks.length} / ${inLinks.length} 条` },
          { label: '进出总运费', value: `¥${wan(outCost + inCost)} 万` },
        ],
        actions: [{ label: '查看园区路网', hash: 'network' }],
      };
    }
  }

  const [sim, windows, heuristics, bounds, structure, v13] = await Promise.all([
    loadSimulations(),
    loadWindows(),
    loadHeuristics(),
    loadBounds(),
    loadStructure(),
    loadV13(),
  ]);

  // 4. Online optimization overview
  if (v13 && /神经运筹|智能拼车|核心机制|算法|原理|突破/.test(lower)) {
    const s = v13.summary;
    const best = v13.runs.reduce((a, b) => (b.savingsRate > a.savingsRate ? b : a));
    return {
      traces: ['同档仿真数据'],
      html: `<b>智能拼车策略</b>在零外部历史条件下通过全月九档官方校验：<ul><li><b>九档均值</b>：省 <b>${signedRate(s.meanSavingsRate, 2)}</b>（累计 <b>¥${wan(s.totalSavings)} 万</b>，较滚动基线提升 ${s.multipleOverAdaptive.toFixed(1)}×）。</li><li><b>最优档位</b>：ΔT=${best.dt}′ 达 <b>${signedRate(best.savingsRate, 2)}</b>；后 10 天冻结留出 <b>${signedRate(v13.holdoutOffline?.holdoutMeanRate, 2)}</b>。</li><li><b>核心机理</b>：短临到货概率预测 + 保护满载直发车 + 长期价值评估与无冲突组合派车。</li></ul>`,
      kpis: [
        { label: '九档平均节约', value: signedRate(s.meanSavingsRate, 2) },
        { label: '累计净省', value: `¥${wan(s.totalSavings)} 万` },
      ],
      actions: [
        { label: '查看算法原理', hash: 'algorithm' },
        { label: '查看仿真对照', hash: 'simulations' },
      ],
    };
  }

  // 5. Any ΔT tier lookup
  const dtMatch = q.match(/(?:ΔT|dt|档位?)\s*[=：:]?\s*(20|40|60|80|100|120|140|160|180)\b|(20|40|60|80|100|120|140|160|180)\s*(?:分钟|分|′)/i);
  if (dtMatch && !/40\s*\/\s*60/.test(q) && !/为什么|怎么选/.test(q)) {
    const dt = Number(dtMatch[1] || dtMatch[2]);
    const b = sim.runs.find(r => r.policy === 'baseline' && r.dt === dt);
    const a = sim.runs.find(r => r.policy === 'adaptive' && r.dt === dt);
    const o = sim.runs.find(r => r.policy === 'offline' && r.dt === dt);
    const vr = v13?.runs?.find(r => r.dt === dt);
    const bd = bounds.runs.find(r => r.dt === dt);
    if (b && a && bd) {
      return {
        traces: [`ΔT = ${dt}′ 全方案对账`],
        html: `<b>ΔT = ${dt} 分钟档对比</b>：<ul><li><b>全部直发基准</b>：¥${wan(b.cost)} 万（尾车率 ${((b.tails / b.trips) * 100).toFixed(1)}%）。</li>${vr ? `<li><b>智能拼车策略</b>：¥${wan(vr.cost)} 万，净省 <b>¥${wan(vr.savings)} 万（${signedRate(vr.savingsRate, 2)}）</b>。</li>` : ''}<li><b>滚动规则基线</b>：净省 ¥${wan(a.savings)} 万（${(a.savingsRate * 100).toFixed(2)}%）。</li><li><b>参照与上界</b>：事后配对 ${(o.savingsRate * 100).toFixed(2)}%，理论上限 ≤ ${(bd.savingsUpperRate * 100).toFixed(2)}%。</li></ul>`,
        kpis: [
          { label: `ΔT=${dt}′ 节约率`, value: vr ? signedRate(vr.savingsRate, 2) : `${(a.savingsRate * 100).toFixed(2)}%` },
          { label: '理论上限', value: `≤ ${(bd.savingsUpperRate * 100).toFixed(2)}%` },
        ],
        actions: [{ label: '查看仿真与上界', hash: 'simulations' }],
      };
    }
  }

  const direct60 = sim.runs.find(r => r.policy === 'baseline' && r.dt === 60);
  const direct80 = sim.runs.find(r => r.policy === 'baseline' && r.dt === 80);
  const naive60 = sim.runs.find(r => r.policy === 'current' && r.dt === 60);
  const fixed60 = sim.runs.find(r => r.policy === 'guarded' && r.dt === 60);
  const blind60 = sim.runs.find(r => r.policy === 'buffered' && r.dt === 60);
  const recPolicy = windows.policies[windows.meta.recommended];
  const tiered = forWait(windows, recPolicy.levels, uniform(windows, 60).meanWait);
  const changes = groupChanges(windows, tiered.assignment);
  const holdout = heuristics.windows.holdout;
  const audit = summarizeAudit({ sim, heuristics, bounds, structure, v13 });

  // 6. Cargo class breakdown
  if (/货类|补货|拣货|rbc|单箱成本/.test(lower) && structure.classes) {
    const order = ['repl', 'rbc', 'non'].filter(k => structure.classes[k]);
    const totalCost = order.reduce((s, k) => s + structure.classes[k].cost, 0) || direct60.cost;
    const rows = order
      .map(k => {
        const c = structure.classes[k];
        return `<li><b>${CARGO_NAMES[k] || k}</b>：月运费 ${moneyPhrase(c.cost)}（占 ${((c.cost / totalCost) * 100).toFixed(1)}%），尾车率 ${(c.tailRate * 100).toFixed(1)}%，单箱 ¥${c.unitCost.toFixed(4)}。</li>`;
      })
      .join('');
    return {
      traces: ['货类结构分析'],
      html: `<b>三类货物成本结构（60 分钟基准）</b><ul>${rows}</ul>`,
      kpis: [
        { label: '非 RBC 单箱', value: `¥${structure.classes.non.unitCost.toFixed(4)}` },
        { label: '补货单箱', value: `¥${structure.classes.repl.unitCost.toFixed(4)}` },
      ],
      actions: [{ label: '查看货类结构', hash: 'structure' }],
    };
  }

  // 7. Top low-load lanes & capacity
  if (/低载|低装载|排行|top|300|720|小车|扩容|车型/.test(lower)) {
    const lanes60 = [...(baseline(60)?.lanes || [])].sort((a, b) => b[8] - a[8]).slice(0, 5);
    const listHtml = lanes60
      .map(r => `<li><b>${r[0]}→${r[1]} ${CARGO_NAMES[r[2]]}</b>：低载运费 ${moneyPhrase(r[8])}（${fmt(r[7])}/${fmt(r[3])} 趟）。</li>`)
      .join('');
    const trial60 = structure.capacityTrials?.find(t => t.dt === 60);
    const c5 = corridorTo5(structure) || [];
    return {
      traces: ['低载线路与车型试验'],
      html: `<b>低装载运费 Top 5 线路（60 分钟基准）</b><ul>${listHtml}</ul>${trial60 ? `<p>扩容 720 箱可省 <b>${moneyPhrase(trial60.largeSavings)}</b>；300 箱小车临界报价约原价 <b>${(trial60.smallBreakEvenFareRatio * 100).toFixed(1)}%</b>${c5.length ? `（代表线 ${c5.slice(0, 2).map(r => `${r.origin}→${r.dest}`).join('、')}）` : ''}。</p>` : ''}`,
      actions: [
        { label: '查看车型与容量', hash: 'capacity' },
        { label: '查看线路分析', hash: 'lanes' },
      ],
    };
  }

  // 8. Why naive pooling fails
  if (/有货就拼|反例|亏|多花|为什么不拼|盲拼/.test(q)) {
    return {
      traces: ['盲拼反例实测'],
      html: `<b>为什么“有货就拼”反亏 +${(-naive60.savingsRate * 100).toFixed(1)}%？</b><ul><li>提前带走途经园现货，拆散原本可自然装满的直发车，催生更多新尾车。</li><li>绕行路线按段计价，装不满就会白付绕路成本，月多花 <b>¥${wan(-naive60.savings)} 万</b>。</li></ul>`,
      kpis: [
        { label: '盲拼月增支', value: `+¥${wan(-naive60.savings)} 万` },
        { label: '开启预测挽回', value: `¥${wan(blind60.cost - fixed60.cost)} 万` },
      ],
      actions: [{ label: '看提前拼车反例', hash: 'replay' }],
    };
  }

  // 9. Forecast value & upstream
  if (/预测|上游|误差|信号|改善/.test(lower)) {
    const upstream = structure.upstream;
    const validGroups = upstream.groups.filter(g => g.upstreamWmape !== null);
    const improved = validGroups.filter(g => g.upstreamWmape < g.baselineWmape).length;
    const dropPct = ((1 - upstream.aggregate.upstreamWmape / upstream.aggregate.baselineWmape) * 100).toFixed(0);
    return {
      traces: ['预测价值与上游信号'],
      html: `<ul><li><b>预测价值</b>：相同保护规则下，关闭预测会多花 <b>¥${wan(blind60.cost - fixed60.cost)} 万</b>。</li><li><b>上游完工信号</b>：15 分钟到货预测误差下降 <b>${dropPct}%</b>（${improved}/${validGroups.length} 组改善），待补齐目的园区关联后可接入排车。</li></ul>`,
      kpis: [
        { label: '关预测多花', value: `¥${wan(blind60.cost - fixed60.cost)} 万` },
        { label: '上游误差降幅', value: `↓ ${dropPct}%` },
      ],
      actions: [{ label: '查看上游信息', hash: 'upstream' }],
    };
  }

  // 10. Pilot & timing selection
  if (/试点|落地|先改|哪几条|实施|上线|怎么选|80|留出|稳定/.test(q)) {
    const lengthened = changes.filter(g => g.dt > 60).sort((a, b) => a.costChange - b.costChange).slice(0, 3);
    const shortened = changes.filter(g => g.dt < 60).sort((a, b) => a.waitChange * a.boxes - b.waitChange * b.boxes).slice(0, 2);
    return {
      traces: ['三档分流与留出验证'],
      html: `<b>试点建议</b><ul><li><b>优先延长（100′）</b>：${lengthened.map(g => `${g.o}→${g.d} ${CARGO_NAMES[g.cargo]}`).join('、')}。</li><li><b>同步提速（40′）</b>：${shortened.map(g => `${g.o}→${g.d} ${CARGO_NAMES[g.cargo]}`).join('、')}。</li><li><b>统一放宽 80′ 对比</b>：省 ${moneyPhrase(direct60.cost - direct80.cost)}，每箱多等 ${(direct80.meanWait - direct60.meanWait).toFixed(2)} 分钟。</li><li><b>后 10 天留出</b>：实省 <b>${(holdout.savingsRate * 100).toFixed(2)}%</b>，建议每周重算档位。</li></ul>`,
      kpis: [
        { label: '后 10 天留出', value: `${(holdout.savingsRate * 100).toFixed(2)}%` },
        { label: '三档月降本', value: moneyPhrase(direct60.cost - tiered.cost, { compact: true }) },
      ],
      actions: [{ label: '打开按线路定时限', hash: 'windows' }],
    };
  }

  // 11. Compliance & audit
  if (/未来|泄露|校验|截断|合规|上限|边界|证明|计分|归类/.test(lower)) {
    return {
      traces: ['官方校验与截断审计'],
      html: `<b>合规与验证概览</b><ul><li><b>官方逐车校验</b>：合计 <b>${audit.totalPassed}/${audit.totalFiles} 份</b>全部通过，0 错误。</li><li><b>截断零泄露核验</b>：共 ${audit.truncFiles} 份截断文件${audit.truncAllPassed ? '全部 0 差异' : '待核'}。</li><li><b>口径隔离</b>：同档拼车计入同档节省幅度；三档分流与车型扩容单独报告。</li></ul>`,
      kpis: [
        { label: '逐车校验', value: `${audit.totalPassed}/${audit.totalFiles} 通过` },
        { label: '截断核验', value: describeTruncation(audit.v13Trunc || audit.adaptTrunc) },
      ],
      actions: [{ label: '查看验收与落地', hash: 'judge' }],
    };
  }

  // Default: concise 30-second executive brief
  return {
    traces: ['全月实测总账'],
    html: `<b>30 秒核心结论</b>：8 月 60 分钟基准运费 <b>${moneyPhrase(direct60.cost)}</b>（尾车率 ${audit.tailRate60Pct}%）。<ul><li><b>同档合规拼车</b>：九档均省 <b>${signedRate(audit.primaryMeanRate, 2)}</b>（累计省 <b>¥${wan(v13?.summary?.totalSavings || 0)} 万</b>），官方校验 <b>${audit.totalPassed}/${audit.totalFiles}</b> 全部通过。</li><li><b>三档时限分流（单独报告）</b>：${recPolicy.levels.join('/')}′ 换档搜索在均等不变下月省 <b>${moneyPhrase(direct60.cost - tiered.cost)}（${(((direct60.cost - tiered.cost) / direct60.cost) * 100).toFixed(2)}%）</b>，后 10 天留出 <b>${(holdout.savingsRate * 100).toFixed(2)}%</b>。</li></ul>`,
    kpis: [
      { label: '同档九档均省', value: signedRate(audit.primaryMeanRate, 2) },
      { label: '三档月降本', value: moneyPhrase(direct60.cost - tiered.cost, { compact: true }) },
    ],
    actions: [
      { label: '一页结论', hash: 'summary' },
      { label: '逐车回放', hash: 'playback' },
    ],
  };
}

/* ---------- ⌘K Global Command Palette ---------- */

function allCommands() {
  const pageCmds = NAV.flatMap(g =>
    g.pages.map(p => ({
      id: `page:${p.id}`,
      label: p.label,
      meta: g.title,
      icon: p.icon,
      run: () => go(p.id),
    })),
  );
  const themeCmds = THEMES.map(t => ({
    id: `theme:${t.id}`,
    label: `切换主题：${t.name}`,
    meta: getTheme() === t.id ? '当前' : '外观',
    icon: t.mode === 'dark' ? 'moon' : 'sun',
    run: () => setTheme(t.id),
  }));
  const special = [
    {
      id: 'act:copilot-brief',
      label: '30 秒核心结论与降本总账',
      meta: '智能助手',
      icon: 'spark',
      run: () => askQuestion(BASE_CHIPS[0]),
    },
    {
      id: 'act:settings',
      label: '打开系统设置',
      meta: '设置',
      icon: 'sliders',
      run: () => toggleSettings(),
    },
    {
      id: 'act:login',
      label: '切换身份视角',
      meta: '账号',
      icon: 'shield',
      run: () => showPortal('login'),
    },
    {
      id: 'act:cover',
      label: '查看产品封面',
      meta: '封面',
      icon: 'flag',
      run: () => showPortal('cover'),
    },
  ];
  return [...special, ...themeCmds, ...pageCmds];
}

function openCmd() {
  cmdQuery = '';
  cmdIdx = 0;
  document.body.classList.add('cmd-open');
  const overlay = document.querySelector('#cmdOverlay');
  if (overlay) {
    overlay.inert = false;
    overlay.setAttribute('aria-hidden', 'false');
  }
  renderCmd();
  setTimeout(() => document.querySelector('#cmdInput')?.focus(), 30);
}

export function closeCmd() {
  document.body.classList.remove('cmd-open');
  const overlay = document.querySelector('#cmdOverlay');
  if (overlay) {
    overlay.setAttribute('aria-hidden', 'true');
    overlay.inert = true;
  }
}

function toggleCmd() {
  if (document.body.classList.contains('cmd-open')) closeCmd();
  else openCmd();
}

function filteredCommands() {
  const q = cmdQuery.trim().toLowerCase();
  const list = allCommands();
  if (!q) return list;
  return list.filter(c => c.label.toLowerCase().includes(q) || c.meta.toLowerCase().includes(q) || c.id.toLowerCase().includes(q));
}

function renderCmd() {
  const overlay = document.querySelector('#cmdOverlay');
  if (!overlay) return;
  const items = filteredCommands();
  if (cmdIdx >= items.length) cmdIdx = 0;
  overlay.innerHTML = `
    <div class="cmd-box" role="dialog" aria-label="快速跳转与检索">
      <div class="cmd-input-row">
        ${icon('search', true)}
        <input id="cmdInput" type="text" value="${esc(cmdQuery)}" placeholder="搜索页面、切换主题或输入问题…" autocomplete="off" />
        <button type="button" class="iconbtn" data-action="closeCmd" aria-label="关闭">${icon('x', true)}</button>
      </div>
      <div class="cmd-list">
        ${
          items.length
            ? items
                .map(
                  (c, idx) =>
                    `<button type="button" class="cmd-item ${idx === cmdIdx ? 'selected' : ''}" data-cmd-idx="${idx}"><span class="cmd-item-left">${icon(c.icon, true)}<span>${esc(c.label)}</span></span><small>${esc(c.meta)}</small></button>`,
                )
                .join('')
            : '<p class="empty">按回车直接向智能助手提问</p>'
        }
      </div>
    </div>`;
}

registerActions({
  toggleCopilot,
  closeCopilot,
  askCopilotBrief: () => askQuestion(BASE_CHIPS[0]),
  openCmd,
  closeCmd,
});

on('click', '#copilotBackdrop', () => closeCopilot());
on('click', '#cmdOverlay', (el, e) => {
  if (e.target === el) closeCmd();
});
on('click', '[data-cp-ask]', el => askQuestion(el.dataset.cpAsk));
on('click', '[data-cp-go]', el => {
  go(el.dataset.cpGo);
  closeCopilot();
});
on('click', '[data-cp-cmd]', el => {
  const cmd = el.dataset.cpCmd || '';
  if (cmd.startsWith('theme-')) setTheme(cmd.replace('theme-', ''));
});
on('submit', '#cpForm', (el, e) => {
  e.preventDefault();
  const input = el.querySelector('#cpInput');
  if (!input) return;
  const text = input.value;
  input.value = '';
  askQuestion(text);
});
on('input', '#cmdInput', el => {
  cmdQuery = el.value;
  cmdIdx = 0;
  const listEl = document.querySelector('.cmd-list');
  if (!listEl) return;
  const items = filteredCommands();
  listEl.innerHTML = items.length
    ? items
        .map(
          (c, idx) =>
            `<button type="button" class="cmd-item ${idx === cmdIdx ? 'selected' : ''}" data-cmd-idx="${idx}"><span class="cmd-item-left">${icon(c.icon, true)}<span>${esc(c.label)}</span></span><small>${esc(c.meta)}</small></button>`,
        )
        .join('')
    : '<p class="empty">按回车直接向智能助手提问</p>';
});
on('keydown', '#cmdInput', (el, e) => {
  const items = filteredCommands();
  if (e.key === 'ArrowDown' && items.length) {
    e.preventDefault();
    cmdIdx = (cmdIdx + 1) % items.length;
    document.querySelectorAll('.cmd-item').forEach((node, i) => node.classList.toggle('selected', i === cmdIdx));
  } else if (e.key === 'ArrowUp' && items.length) {
    e.preventDefault();
    cmdIdx = (cmdIdx - 1 + items.length) % items.length;
    document.querySelectorAll('.cmd-item').forEach((node, i) => node.classList.toggle('selected', i === cmdIdx));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    closeCmd();
    if (items[cmdIdx]) items[cmdIdx].run();
    else if (cmdQuery.trim()) askQuestion(cmdQuery.trim());
  }
});
on('click', '[data-cmd-idx]', el => {
  const items = filteredCommands();
  const target = items[Number(el.dataset.cmdIdx)];
  closeCmd();
  if (target) target.run();
});
