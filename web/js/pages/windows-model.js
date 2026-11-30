// Per-lane waiting limits, computed in the browser from api/windows.
// Lagrangian initialization followed by feasible one/two-group exchanges.
// The heuristic keeps a waiting budget; it does not force exact equality of means.

const resultCache = new WeakMap();
const curveCache = new WeakMap();

export function levelIndex(data, dt) {
  return data.meta.dts.indexOf(dt);
}

export function assign(data, levels, price) {
  const indices = levels.map(dt => levelIndex(data, dt));
  return data.groups.map(g => {
    let best = indices[0];
    for (const i of indices) {
      const value = g.cost[i] + price * g.wait[i];
      const current = g.cost[best] + price * g.wait[best];
      if (value < current || (value === current && data.meta.dts[i] < data.meta.dts[best])) best = i;
    }
    return data.meta.dts[best];
  });
}

export function evaluate(data, assignment) {
  let cost = 0;
  let wait = 0;
  let boxes = 0;
  data.groups.forEach((g, n) => {
    const i = levelIndex(data, assignment[n]);
    cost += g.cost[i];
    wait += g.wait[i];
    boxes += g.boxes;
  });
  return { cost, meanWait: wait / boxes, boxes };
}

export const uniform = (data, dt) => evaluate(data, data.groups.map(() => dt));

export function refine(data, levels, budget, initial) {
  const assignment = initial.slice();
  const allowed = levels.map(dt => levelIndex(data, dt));
  let currentWait = data.groups.reduce((sum, g, i) => sum + g.wait[levelIndex(data, assignment[i])], 0);
  let steps = 0;
  for (; steps < 2000; steps++) {
    const slack = budget - currentWait;
    const moves = [];
    for (let i = 0; i < data.groups.length; i++) {
      const g = data.groups[i], old = levelIndex(data, assignment[i]);
      for (const j of allowed) if (j !== old) moves.push({ i, dt: data.meta.dts[j], dc: g.cost[j] - g.cost[old], dw: g.wait[j] - g.wait[old] });
    }
    let best = null;
    const consider = (a, b = null) => {
      const dc = a.dc + (b?.dc || 0), dw = a.dw + (b?.dw || 0);
      if (dw > slack || dc > 0 || (dc === 0 && dw >= 0)) return;
      if (!best || dc < best.dc || (dc === best.dc && dw < best.dw)) best = { dc, dw, moves: b ? [a, b] : [a] };
    };
    for (let i = 0; i < moves.length; i++) {
      consider(moves[i]);
      for (let j = i + 1; j < moves.length; j++) if (moves[i].i !== moves[j].i) consider(moves[i], moves[j]);
    }
    if (!best) break;
    for (const m of best.moves) assignment[m.i] = m.dt;
    currentWait += best.dw;
  }
  if (currentWait > budget) throw new Error('等待预算校验失败');
  return { assignment, searchSteps: steps, locallyOptimal12: steps < 2000 };
}

/** A feasible heuristic assignment under the requested average-wait budget. */
export function forWait(data, levels, target) {
  const boxes = data.groups.reduce((sum, g) => sum + g.boxes, 0);
  const budget = Math.floor(target * boxes + 1e-6);
  if (!resultCache.has(data)) resultCache.set(data, new Map());
  const cache = resultCache.get(data), key = levels.join(',') + ':' + budget;
  if (cache.has(key)) return cache.get(key);
  let low = 0;
  let high = 10;
  for (let step = 0; step < 60; step++) {
    const mid = (low + high) / 2;
    if (evaluate(data, assign(data, levels, mid)).meanWait > target) low = mid;
    else high = mid;
  }
  const seed = assign(data, levels, high);
  const search = refine(data, levels, budget, seed);
  const result = { price: high, ...search, ...evaluate(data, search.assignment), seedCost: evaluate(data, seed).cost };
  cache.set(key, result);
  if (cache.size > 512) cache.delete(cache.keys().next().value);
  return result;
}

/** Sampled feasible plans; this is not a proof of a globally optimal curve. */
export function frontier(data, levels) {
  if (!curveCache.has(data)) curveCache.set(data, new Map());
  const cache = curveCache.get(data), key = levels.join(',');
  if (cache.has(key)) return cache.get(key);
  const points = [];
  const [low, high] = waitRange(data, levels);
  for (let i = 0; i <= 32; i++) points.push(forWait(data, levels, low + (high - low) * i / 32));
  points.push(forWait(data, levels, Math.max(low, Math.min(high, uniform(data, data.meta.baseDt).meanWait))));
  const frontier = [];
  for (const point of points.sort((a, b) => a.meanWait - b.meanWait || a.cost - b.cost)) {
    if (!frontier.length || point.cost < frontier.at(-1).cost) frontier.push(point);
  }
  cache.set(key, frontier);
  return frontier;
}

/** Wait range reachable with these levels (everything at the shortest / longest level). */
export function waitRange(data, levels) {
  return [uniform(data, Math.min(...levels)).meanWait, uniform(data, Math.max(...levels)).meanWait];
}

/** Per-group comparison against uniform ΔT = base. */
export function groupChanges(data, assignment, base = data.meta.baseDt) {
  const b = levelIndex(data, base);
  return data.groups.map((g, n) => {
    const i = levelIndex(data, assignment[n]);
    return {
      ...g,
      dt: assignment[n],
      costChange: g.cost[i] - g.cost[b],
      tripChange: g.trips[i] - g.trips[b],
      meanWait: g.boxes ? g.wait[i] / g.boxes : 0,
      waitChange: g.boxes ? (g.wait[i] - g.wait[b]) / g.boxes : 0,
    };
  });
}
