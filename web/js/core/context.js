// Data loaded at start-up and state shared between pages.

export const CARGO_NAMES = { repl: '补货', non: '非 RBC 拣货', rbc: 'RBC 拣货' };
export const METHOD_NAME = '短临预测与反事实价值协同驱动的在线智能优化算法';
export const METHOD_SHORT = '在线智能优化算法';

export const cargoOptions = () => [['all', '全部货类'], ...Object.entries(CARGO_NAMES)];

export const app = {
  /** GET api/analysis: nine-delta direct-shipping baseline, offline pairs, two-lane case. */
  analysis: null,
  /** GET api/network?dt=60&cargo=all: park nodes with layout coordinates and links. */
  network: null,
  /** GET api/sources: data range, build time and file fingerprints. */
  source: null,
  /** GET api/basemap: optional GeoJSON shapes for the coordinate view. */
  basemap: [],
  /** Waiting limits (minutes) available in every snapshot. */
  deltas: [],
  /** Waiting limit shared by 成本与装载, 线路分析 and 园区路网. */
  dt: 60,
  /** Live aggregated official validation & truncation audit counts (auto-synced from snapshots). */
  audit: null,
};

/** Direct-shipping baseline for the shared waiting limit. */
export const baseline = (dt = app.dt) => app.analysis.deltas[dt];

/** Standard route parameters (minutes, price) from the start-up network payload. */
export function routeInfo(o, d) {
  return app.network.links.find(link => link.o === o && link.d === d);
}

/** Count passed/total official check_allocation.py records in a validation map. */
export function tallyValidation(validationMap) {
  let passed = 0;
  let total = 0;
  for (const list of Object.values(validationMap || {})) {
    for (const item of list || []) {
      total++;
      if (item.passed) passed++;
    }
  }
  return { passed, total };
}

export function truncationStatus(record) {
  const logTotals = record?.log?.match(
    /比较文件数\s+(\d+)；比较车次数：完整运行\s+(\d+)、截断运行\s+(\d+)；差异车次数\s+(\d+)/
  );
  const declaredFiles = Array.isArray(record?.files)
    ? new Set(record.files).size
    : record?.files;
  const loggedFiles = logTotals ? Number(logTotals[1]) : null;
  const reportedFiles = declaredFiles ?? loggedFiles;
  const files = Number.isInteger(reportedFiles) && reportedFiles > 0 ? reportedFiles : 0;
  const comparedTrips = record?.comparedTrips ?? (logTotals ? Number(logTotals[2]) : null);
  const diffTrips = record?.diffTrips ?? (logTotals ? Number(logTotals[4]) : null);
  const matchingLog = !logTotals || (
    files === loggedFiles && comparedTrips === Number(logTotals[2])
    && comparedTrips === Number(logTotals[3]) && diffTrips === Number(logTotals[4])
  );
  const passed = record?.passed === true && files > 0
    && Number.isInteger(comparedTrips) && comparedTrips > 0 && diffTrips === 0
    && matchingLog && (!Array.isArray(record.files) || record.files.length === files);
  return { files, comparedTrips, diffTrips, passed };
}

export function describeTruncation(record) {
  const result = truncationStatus(record);
  if (result.passed) return `${result.comparedTrips.toLocaleString('zh-CN')} 趟 0 差异`;
  if (result.diffTrips > 0) return `${result.diffTrips.toLocaleString('zh-CN')} 趟有差异`;
  return '待核';
}

export function describeCertification(snapshot) {
  const allocation = snapshot?.certification?.checkAllocation;
  const checked = Number.isInteger(allocation?.passed) && Number.isInteger(allocation?.total)
    ? `${allocation.passed}/${allocation.total} 份`
    : '待核';
  const meta = snapshot?.meta;
  const label = meta?.resultScope === 'historical' ? '历史快照 · ' : meta?.resultEngineCommit ? `终版 ${meta.resultEngineCommit.slice(0, 7)} · ` : '';
  return `${label}官方逐车 ${checked} · 截断 ${describeTruncation(snapshot?.certification?.compareTruncated)}`;
}

export function describeGroupSavings(summary) {
  const group = summary?.groupPositivity;
  if (!Number.isInteger(group?.positive) || !Number.isInteger(group?.total)) return '分组待核';
  return `${group.positive}/${group.total} 个分组档位非负`;
}

/**
 * Unified dynamic snapshot audit summarizer — eliminates hardcoded numbers across
 * shell, summary, judge, simulations, and copilot so algorithm updates auto-propagate.
 */
export function summarizeAudit({ sim, heuristics, bounds, structure, v13, v11 } = {}) {
  const champ = v13 || v11 || null;
  const champVersion = champ?.meta?.version || (v13 ? 'V13' : v11 ? 'V11' : null);
  const champPolicy = champ?.meta?.policy || (v13 ? 'neural_or_v13' : v11 ? 'neural_or_v11' : null);

  const mainVal = tallyValidation(sim?.validation);
  const heurVal = tallyValidation(heuristics?.validation);
  const champVal = champ?.certification?.checkAllocation
    ? { passed: champ.certification.checkAllocation.passed, total: champ.certification.checkAllocation.total }
    : { passed: 0, total: 0 };
  const totalPassed = mainVal.passed + heurVal.passed + champVal.passed;
  const totalFiles = mainVal.total + heurVal.total + champVal.total;

  const adaptTrunc = sim?.truncations?.adaptive || sim?.truncation || null;
  const guardTrunc = sim?.truncations?.guarded || null;
  const rollTrunc = heuristics?.truncation || null;
  const champTrunc = champ?.certification?.compareTruncated || null;
  const truncSets = [adaptTrunc, guardTrunc, rollTrunc, champTrunc].filter(Boolean);
  const truncChecks = truncSets.map(truncationStatus);
  const truncFiles = truncChecks.reduce((sum, check) => sum + check.files, 0);
  const truncAllPassed = truncChecks.length > 0 && truncChecks.every(check => check.passed);
  const deltasCount = app.deltas.length || 9;
  const champCheck = truncationStatus(champTrunc);
  const champCertified = champVal.passed === deltasCount && champVal.total === deltasCount
    && champCheck.passed && champCheck.files === deltasCount;

  const direct60 = sim?.runs?.find(r => r.policy === 'baseline' && r.dt === 60) || null;
  const direct80 = sim?.runs?.find(r => r.policy === 'baseline' && r.dt === 80) || null;
  const naive60 = sim?.runs?.find(r => r.policy === 'current' && r.dt === 60) || null;
  const adaptive60 = sim?.runs?.find(r => r.policy === 'adaptive' && r.dt === 60) || null;
  const rollout60 = heuristics?.runs?.find(r => r.policy === 'rollout' && r.dt === 60) || null;
  const champRun60 = champ?.runs?.find(r => r.dt === 60) || null;
  const bound60 = bounds?.runs?.find(r => r.dt === 60) || null;

  const hasV13 = Boolean(v13?.summary?.meanSavingsRate > 0);
  const hasChamp = champCertified && Boolean(champ?.summary?.meanSavingsRate > 0);
  const replaceDefault = Boolean(heuristics?.comparisons?.replaceDefault);
  const primaryPolicy = hasChamp ? champPolicy : replaceDefault ? 'rollout' : 'adaptive';
  const primaryLabel = hasChamp
    ? METHOD_NAME
    : replaceDefault
      ? '前瞻启发（rollout）'
      : '滚动校准（adaptive）';
  const primaryMeanRate = hasChamp
    ? champ.summary.meanSavingsRate
    : replaceDefault
      ? heuristics?.comparisons?.rolloutMeanSavingsRate ?? 0
      : sim?.comparisons?.adaptive?.meanSavingsRate ?? 0;

  const tailRate60Pct = direct60?.trips ? ((direct60.tails / direct60.trips) * 100).toFixed(1) : '—';
  const naiveLossPct = naive60 ? (-naive60.savingsRate * 100).toFixed(1) : '—';
  const relax80RatePct =
    direct60 && direct80 ? (((direct60.cost - direct80.cost) / direct60.cost) * 100).toFixed(2) : '—';

  const lanes60 = app.analysis?.deltas?.[60]?.lanes || [];
  const rbcLanes = lanes60.filter(r => r[2] === 'rbc');
  const rbcTotalBoxes = rbcLanes.reduce((s, r) => s + r[12], 0);
  const rbcTo67Boxes = rbcLanes.filter(r => r[1] === 67).reduce((s, r) => s + r[12], 0);
  const rbc67Pct = rbcTotalBoxes ? ((rbcTo67Boxes / rbcTotalBoxes) * 100).toFixed(0) : '—';

  const upGroups = structure?.upstream?.groups || [];
  const upValid = upGroups.filter(g => g.upstreamWmape !== null && g.baselineWmape !== null);
  const upImproved = upValid.filter(g => g.upstreamWmape < g.baselineWmape).length;
  const upAgg = structure?.upstream?.aggregate;
  const upDropPct =
    upAgg && upAgg.baselineWmape ? ((1 - upAgg.upstreamWmape / upAgg.baselineWmape) * 100).toFixed(0) : '—';

  const weekly = heuristics?.windows?.weekly || [];
  const weeklyBreaches = weekly.filter(w => w.heuristic.meanWait > w.baseline.meanWait);
  const maxWeeklyWaitDiff = weeklyBreaches.length
    ? Math.max(...weeklyBreaches.map(w => w.heuristic.meanWait - w.baseline.meanWait))
    : 0;

  return {
    mainVal,
    heurVal,
    champVal,
    champCertified,
    v13Val: champVal,
    v11Val: champVal,
    totalPassed,
    totalFiles,
    adaptTrunc,
    guardTrunc,
    rollTrunc,
    champTrunc,
    v13Trunc: champTrunc,
    v11Trunc: champTrunc,
    truncFiles,
    truncAllPassed,
    hasV13,
    hasV11: hasChamp,
    hasChamp,
    champVersion,
    replaceDefault,
    primaryPolicy,
    primaryLabel,
    primaryMeanRate,
    direct60,
    direct80,
    naive60,
    adaptive60,
    rollout60,
    champRun60,
    v13Run60: champRun60,
    v11Run60: champRun60,
    bound60,
    tailRate60Pct,
    naiveLossPct,
    relax80RatePct,
    rbc67Pct,
    upTotal: upGroups.length,
    upValidCount: upValid.length,
    upImproved,
    upDropPct,
    weeklyCount: weekly.length,
    weeklyBreachCount: weeklyBreaches.length,
    maxWeeklyWaitDiff,
  };
}
