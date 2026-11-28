// Per-lane waiting limits, computed in the browser from api/windows.
// Same rule as lane_windows.py: for a price λ (yuan per box-minute of waiting) every
// lane × cargo group takes the allowed ΔT minimising cost + λ × waiting (ties → shorter).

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

/** Assignment whose network mean wait is at or just below the target. */
export function forWait(data, levels, target) {
  let low = 0;
  let high = 10;
  for (let step = 0; step < 60; step++) {
    const mid = (low + high) / 2;
    if (evaluate(data, assign(data, levels, mid)).meanWait > target) low = mid;
    else high = mid;
  }
  const assignment = assign(data, levels, high);
  return { price: high, assignment, ...evaluate(data, assignment) };
}

/** Lowest-cost policy for each mean wait, traced by sweeping the price. */
export function frontier(data, levels) {
  const points = [];
  for (let k = -5; k <= 1; k += 0.1) {
    const result = evaluate(data, assign(data, levels, 10 ** k));
    const last = points.at(-1);
    if (!last || Math.abs(last.meanWait - result.meanWait) > 1e-6) points.push(result);
  }
  return points.sort((a, b) => a.meanWait - b.meanWait);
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
