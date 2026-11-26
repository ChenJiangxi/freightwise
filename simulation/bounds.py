"""Certified offline cost lower bounds, including arbitrary multi-stop walks.

This is a relaxation, NOT a dispatch policy. See docs/optimization-bound.md.
The LP's rounded dual certificate is checked with integer arithmetic.
"""
import argparse
from collections import defaultdict
from datetime import datetime, timezone
from fractions import Fraction
import hashlib
import heapq
import json
import math
from pathlib import Path
import time

import numpy as np
import scipy
from scipy.optimize import linprog
from scipy.sparse import coo_matrix

from .common import load_transfer, load_routes, load_capacity


SCALE = 1_000_000
GAP_CAPS = (1, 5, 10, 20, 40, 60, 120)


def shortest_times(std):
    parks = sorted({o for edge in std for o in edge})
    distance = {(a,b): (0 if a == b else std.get((a,b), math.inf))
                for a in parks for b in parks}
    for k in parks:
        for a in parks:
            for b in parks:
                distance[a,b] = min(distance[a,b], distance[a,k] + distance[k,b])
    return parks, distance


def minimum_visits(rows, capacity, window):
    """Minimum capacitated point services for equal-width release/deadline windows.

    Greedily fill a batch in release order, closing it at capacity or at its
    earliest deadline. Each batch is as large as possible; FIFO is WLOG when
    all windows have the same width. No assumptions about baseline manifests.
    """
    count = used = 0
    deadline = None
    for minute, amount in rows:
        amount = int(amount)
        if used and minute > deadline:
            count += 1
            used = 0
        if not used:
            deadline = minute + window
        take = min(capacity-used, amount)
        used += take
        amount -= take
        if used == capacity:
            count += 1
            used = 0
        if amount:
            full, used = divmod(amount, capacity)
            count += full
            if used:
                deadline = minute + window
    return count + bool(used)


def route_masks(std, cost, dest, origins, dt, shortest):
    """All relevant pickup masks and their cheapest walk costs.

    Reverse, time-ordered label enumeration; no stop limit, no baseline loads,
    no simple-path restriction. Empty transit nodes and repeated nodes allowed.
    A node can contribute pickups iff its suffix travel <= direct_time + dt.
    For the same (head, mask), earlier AND cheaper labels dominate later ones.
    Every discarded extension has a no-costlier extension with a superset mask.
    """
    assert all(t > 0 and int(t) == t for t in std.values())
    assert all(c >= 0 and int(c) == c for c in cost.values())
    incoming = defaultdict(list)
    for (a,b),t in sorted(std.items()):
        incoming[b].append((a,t,int(cost[a,b])))
    bits = {o: 1 << i for i,o in enumerate(origins)}
    limits = {o: std[o,dest] + dt for o in origins}
    # Before extending a suffix headed at b, some original pickup must still
    # be able to reach b and then the destination within its own travel budget.
    extension_limits = {b: max(limits[o]-shortest[o,b] for o in origins)
                        for b in incoming}
    queue = [(0,0,dest,0)]
    best = {}
    masks = {}
    processed = 0
    while queue:
        elapsed, price, node, mask = heapq.heappop(queue)
        key = node,mask
        if price >= best.get(key, math.inf):
            continue
        best[key] = price
        processed += 1
        if mask and price < masks.get(mask, math.inf):
            masks[mask] = price
        for a,t,c in incoming[node]:
            remaining = elapsed + t
            if remaining > extension_limits.get(a,-1):
                continue
            new_mask = mask | (bits[a] if a in bits and remaining <= limits[a] else 0)
            new_price = price+c
            if new_price < best.get((a,new_mask),math.inf):
                heapq.heappush(queue,(remaining,new_price,a,new_mask))
    assert all(any(mask & bits[o] for mask in masks) for o in origins)
    return masks, processed


def solve_certificate(origins, masks, counts, boxes, capacity):
    """Dual: maximize n*u + (q/C)*v, u,v >= 0.

    Each route R must pay sum(u[o], o in R) + max(v[o], o in R).
    A vehicle visits eligible sources and has at most one vehicle-load of cargo.
    Rounding down and scaling, then checking EVERY mask, certifies feasibility.
    """
    n = len(origins)
    rows, cols, values, rhs = [], [], [], []
    members = {}
    for mask, price in sorted(masks.items()):
        selected = [i for i in range(n) if mask & (1 << i)]
        members[mask] = selected
        for i in selected:
            r = len(rhs)
            for j in selected:
                rows.append(r); cols.append(j); values.append(1.)
            rows.append(r); cols.append(n+i); values.append(1.)
            rhs.append(price)
    matrix = coo_matrix((values,(rows,cols)),shape=(len(rhs),2*n)).tocsr()
    objective = np.array([counts[o] for o in origins] + [boxes[o]/capacity for o in origins])
    solved = linprog(-objective, A_ub=matrix, b_ub=rhs, bounds=(0,None), method='highs')
    if not solved.success:
        raise RuntimeError(solved.message)
    dual = np.maximum(0,solved.x)
    ratio = max(1., float(np.max(matrix @ dual / np.array(rhs))))
    integers = [max(0,math.floor(float(x)/ratio*SCALE)) for x in dual]
    for mask,price in masks.items():
        selected = members[mask]
        assert sum(integers[i] for i in selected) + max(integers[n+i] for i in selected) <= price*SCALE
    numerator = sum(counts[o]*integers[i]*capacity + boxes[o]*integers[n+i]
                    for i,o in enumerate(origins))
    certified = Fraction(numerator,capacity*SCALE)
    return dict(lowerBound=float(certified), numerator=numerator, denominator=capacity*SCALE,
                solverObjective=float(-solved.fun), certificateScale=SCALE,
                certificate=[dict(origin=o, visits=counts[o], boxes=boxes[o],
                                  visitWeight=integers[i], volumeWeight=integers[n+i])
                             for i,o in enumerate(origins)],
                allRouteInequalitiesPassed=True, inequalities=len(rhs))


class WalkPricing:
    """Exact pricing on a duration DAG, permitting all stops and repeated nodes.

    Each source time-stamp carries min(previous gap, k) presence units. A truck
    with suffix h can cover at most (dt + direct - h + k) such units. This
    follows by telescoping gaps in its feasible staging interval. No train/test
    distinction: these are offline proof weights, not forecasts or decisions.
    """
    def __init__(self, std, cost, dest, origins, dt, parks):
        self.origins = origins
        self.n = len(origins)
        self.width = 2+len(GAP_CAPS)
        self.size = self.n*self.width
        self.parks = parks
        self.index = {o:i for i,o in enumerate(parks)}
        self.dest = self.index[dest]
        self.limits = np.array([std[o,dest]+dt for o in origins],dtype=int)
        self.horizon = int(self.limits.max())
        self.source_index = np.array([self.index[o] for o in origins])
        self.edges = [(self.index[a],self.index[b],t,int(cost[a,b])) for (a,b),t in sorted(std.items())]
        self.by_time = []
        for h in range(self.horizon+1):
            self.by_time.append(np.array([e for e in self.edges if e[2]<=h],dtype=int).reshape(-1,4))

    def price(self, dual, certificate=False, max_rows=80):
        # Integer mode verifies EVERY finite walk constraint, without relying
        # on the LP solver's feasibility tolerance or on the generated rows.
        weights = np.asarray(dual,dtype=np.int64 if certificate else float).reshape(self.width,self.n)
        multiplier = SCALE if certificate else 1
        inf = 10**17 if certificate else math.inf
        dp = np.full((2,self.horizon+1,len(self.parks)),inf,dtype=weights.dtype)
        dp[0,0,self.dest] = 0
        reward = np.zeros((self.horizon+1,len(self.parks)),dtype=weights.dtype)
        bonus = np.zeros_like(reward)
        eligible = np.zeros_like(reward,dtype=bool)
        for h in range(self.horizon+1):
            valid = self.limits>=h
            ids = self.source_index[valid]
            windows = self.limits[valid]-h
            reward[h,ids] = weights[0,valid] + np.sum(weights[2:,valid]*(windows[None,:]+np.array(GAP_CAPS)[:,None]),axis=0)
            bonus[h,ids] = weights[1,valid]
            eligible[h,ids] = True
        for h in range(1,self.horizon+1):
            edges = self.by_time[h]
            if not len(edges):continue
            a,b,t,c = edges.T
            for flag in (0,1):
                candidate = dp[flag,h-t,b] + c*multiplier - reward[h,a]
                if certificate:
                    candidate = np.where(dp[flag,h-t,b]>=inf//2,inf,candidate)
                np.minimum.at(dp[flag,h],a,candidate)
            tagged = dp[0,h] - bonus[h]
            dp[1,h] = np.minimum(dp[1,h], np.where(eligible[h],tagged,inf))
        minimum = dp[1].min()
        if certificate:
            return int(minimum)
        if minimum >= -1e-7:
            return float(minimum), []
        candidates = np.flatnonzero(dp[1].ravel() < -1e-7)
        candidates = candidates[np.argsort(dp[1].ravel()[candidates])[:max_rows]]
        constraints = {}
        for flat in candidates:
            h,node = np.unravel_index(flat,dp[1].shape)
            flag = 1
            coefficients = np.zeros((self.width,self.n),dtype=int)
            total_cost = 0
            source_lookup = {v:i for i,v in enumerate(self.source_index)}
            while h:
                edges = self.by_time[h]
                options = edges[edges[:,0]==node]
                _,b,t,c = options.T
                tag_here = flag == 1 and eligible[h,node] and abs(dp[1,h,node]-(dp[0,h,node]-bonus[h,node]))<1e-6
                if tag_here:
                    coefficients[1,source_lookup[node]] += 1
                    flag = 0
                values = dp[flag,h-t,b] + c - reward[h,node]
                chosen = int(np.argmin(values))
                if eligible[h,node]:
                    i = source_lookup[node]
                    coefficients[0,i] += 1
                    coefficients[2:,i] += self.limits[i]-h+np.array(GAP_CAPS)
                total_cost += int(c[chosen])
                h -= int(t[chosen]); node = int(b[chosen])
            assert node == self.dest and flag == 0
            row = tuple(map(int,coefficients.ravel()))
            assert np.dot(coefficients.ravel(),dual)>total_cost+1e-8
            constraints[row] = min(total_cost,constraints.get(row,math.inf))
        return float(minimum), list(constraints.items())


def solve_temporal_certificate(std,cost,dest,origins,dt,parks,counts,boxes,capacity,rows):
    pricing = WalkPricing(std,cost,dest,origins,dt,parks)
    gap_totals = {}
    for o in origins:
        times = np.array([t for t,q in rows[o]],dtype=int)
        gaps = np.r_[10**9,np.diff(times)]
        gap_totals[o] = [int(np.minimum(gaps,k).sum()) for k in GAP_CAPS]
    objective = np.array([counts[o] for o in origins] + [boxes[o]/capacity for o in origins] +
                         [gap_totals[o][j] for j in range(len(GAP_CAPS)) for o in origins])
    constraints = {}
    n = len(origins)
    for i,o in enumerate(origins):
        row = np.zeros((pricing.width,n),dtype=int)
        row[0,i] = row[1,i] = 1
        row[2:,i] = dt+np.array(GAP_CAPS)
        constraints[tuple(map(int,row.ravel()))] = int(cost[o,dest])
    for iteration in range(500):
        matrix = np.array(list(constraints))
        rhs = np.array(list(constraints.values()))
        solved = linprog(-objective,A_ub=matrix,b_ub=rhs,bounds=(0,None),method='highs')
        if not solved.success:raise RuntimeError(solved.message)
        dual = np.maximum(solved.x,0)
        violation, new = pricing.price(dual)
        if not new:break
        before = len(constraints)
        for row,price in new:constraints[row] = min(price,constraints.get(row,math.inf))
        if len(constraints)==before:raise RuntimeError('Pricing stalled')
    else:
        raise RuntimeError('Pricing iteration budget reached')
    integers = [max(0,math.floor(float(x)*SCALE)) for x in dual]
    # A small numerical solver violation is removed by uniformly shrinking the
    # candidate, then the exact integer-duration DP certifies all walk columns.
    minimum = pricing.price(integers,certificate=True)
    if minimum < 0:
        integers = [max(0,math.floor(x*(1-1e-7))) for x in integers]
        minimum = pricing.price(integers,certificate=True)
    assert minimum >= 0, ('Integer certificate is not feasible',minimum)
    integer_objective = [counts[o]*capacity for o in origins]+[boxes[o] for o in origins]+[
        gap_totals[o][j]*capacity for j in range(len(GAP_CAPS)) for o in origins]
    numerator = sum(a*b for a,b in zip(integer_objective,integers))
    return dict(lowerBound=numerator/(capacity*SCALE),numerator=numerator,denominator=capacity*SCALE,
                solverObjective=float(-solved.fun),certificateScale=SCALE,iterations=iteration+1,
                constraints=len(constraints),allWalkInequalitiesPassed=True,minimumReducedCostScaled=minimum,
                gapCaps=list(GAP_CAPS),certificate=[dict(origin=o,visits=counts[o],boxes=boxes[o],
                    gapTotals=gap_totals[o],visitWeight=integers[i],volumeWeight=integers[n+i],
                    gapWeights=[integers[(j+2)*n+i] for j in range(len(GAP_CAPS))]) for i,o in enumerate(origins)])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--test', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--deltas', type=int, nargs='+', default=list(range(20,181,20)))
    parser.add_argument('--temporal', action='store_true')
    args = parser.parse_args()
    args.out.mkdir(parents=True,exist_ok=True)
    frame = load_transfer(args.test)
    std,cost = load_routes(args.test)
    cap = load_capacity(args.test)
    parks, shortest = shortest_times(std)
    sources = sorted(p for p in args.test.glob('transfer_detail/*.csv') if not p.name.startswith('.')) + [args.test/'route.xlsx',args.test/'full_load.xlsx']
    source_hashes = {str(p.relative_to(args.test)):hashlib.sha256(p.read_bytes()).hexdigest() for p in sources}
    groups = []
    for (dest,cargo),part in frame.groupby(['dest_park_id','cls']):
        rows = {int(o):list(p.groupby('m').box_qty.sum().items()) for o,p in part.groupby('origin_park_id')}
        groups.append((int(dest),cargo,rows))
    output = dict(method='time_window_visit_route_dual_with_gap_coverage_v1' if args.temporal else 'time_window_visit_route_dual_v1',
                  generatedAt=datetime.now(timezone.utc).isoformat(),software=dict(numpy=np.__version__,scipy=scipy.__version__),
                  inputRows=len(frame), boxes=int(frame.box_qty.sum()), sourceHashes=source_hashes,
                  codeSha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), runs=[])
    for dt in args.deltas:
        started = time.monotonic()
        results = []
        for dest,cargo,rows in groups:
            origins = sorted(rows)
            capacity = max(cap(o,cargo) for o in parks)
            counts = {o:minimum_visits(rows[o],capacity,dt+std[o,dest]-shortest[o,dest]) for o in origins}
            boxes = {o:int(sum(q for _,q in rows[o])) for o in origins}
            masks,labels = route_masks(std,cost,dest,origins,dt,shortest)
            result = solve_certificate(origins,masks,counts,boxes,capacity)
            result.update(dest=dest,cargo=cargo,capacity=capacity,masks=len(masks),labels=labels)
            result['routes'] = [[mask,price] for mask,price in sorted(masks.items())]
            if args.temporal:
                temporal = solve_temporal_certificate(std,cost,dest,origins,dt,parks,counts,boxes,capacity,rows)
                temporal.update(dest=dest,cargo=cargo,capacity=capacity,staticLowerBound=result['lowerBound'])
                result = temporal if temporal['lowerBound']>result['lowerBound'] else result
            results.append(result)
            print(f'dt={dt} dest={dest} {cargo} masks={len(masks)} labels={labels} LB={result["lowerBound"]:,.2f} iterations={result.get("iterations",0)}',flush=True)
        total = sum((Fraction(r['numerator'],r['denominator']) for r in results), Fraction())
        run = dict(dt=dt, lowerBound=float(total), groups=results, seconds=time.monotonic()-started)
        output['runs'].append(run)
        (args.out/'bounds.json').write_text(json.dumps(output,ensure_ascii=False,indent=2))
        print(f'COMPLETE dt={dt} cost LB={float(total):,.2f} seconds={run["seconds"]:.1f}',flush=True)


if __name__ == '__main__':
    main()
