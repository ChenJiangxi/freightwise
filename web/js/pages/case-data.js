// The fixed two-lane case (25 → 24 → 1, non-RBC, 60-minute limit) shown on
// 提前拼车反例 and on the 园区路网 “车次路径” layer. Every figure is derived from
// api/analysis → replay and the standard route table, never typed into the copy.

import { app, routeInfo } from '../core/context.js';
import { clock, toMinutes } from '../core/format.js';

export const CASE_DT = 60;
export const CASE_CARGO = 'non';
export const CASE_CAPACITY = 600; // non-RBC vehicle capacity on these lanes
export const START = 25;
export const VIA = 24;
export const DEST = 1;

export function caseFacts() {
  const r = app.analysis.replay;
  const departs = Object.fromEntries(
    r.depart.split('|').map(item => {
      const [park, stamp] = item.split('@');
      return [Number(park), stamp];
    }),
  );
  const direct = routeInfo(START, DEST);
  const second = routeInfo(VIA, DEST);
  const first = routeInfo(START, VIA);
  const [directPrice, secondPrice, firstPrice] = r.price || [direct.price, second.price, first.price];
  const leaveStart = toMinutes(departs[START].slice(11));
  const leaveVia = toMinutes(departs[VIA].slice(11));
  const detour = first.minutes + second.minutes - direct.minutes;
  const [startBoxes, startFirst] = r.first[START];
  const [viaBoxes, viaFirst] = r.first[VIA];
  return {
    date: departs[START].slice(0, 10),
    startBoxes,
    startFirst,
    viaBoxes,
    viaFirst,
    viaLatest: clock(toMinutes(viaFirst) + CASE_DT),
    leaveStart: clock(leaveStart),
    leaveVia: clock(leaveVia),
    arrive: clock(leaveVia + second.minutes),
    firstLegMinutes: first.minutes,
    secondLegMinutes: second.minutes,
    detour,
    waitAllowance: CASE_DT - detour,
    loaded: startBoxes + viaBoxes,
    pooledFare: firstPrice + secondPrice,
    separateFare: directPrice + secondPrice,
    trips: r.trips,
    cost: r.cost,
    pools: r.pools,
  };
}
