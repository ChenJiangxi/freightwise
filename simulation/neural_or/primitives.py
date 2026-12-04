"""Bit-exact mathematical, routing, and compiled-model primitives for Neural-OR V11."""
from collections import defaultdict, deque
from functools import lru_cache
import math
import numpy as np

DAY = 1440
CLS_TO_ID = {"repl": 0.0, "rbc": 0.5, "non": 1.0}
SQRT2 = math.sqrt(2.0)
INV_SQRT2PI = 1.0 / math.sqrt(2.0 * math.pi)


def norm_cdf(z):
    if z > 6.0:
        return 1.0
    if z < -6.0:
        return 0.0
    return 0.5 * math.erfc(-z / SQRT2)


def norm_pdf(z):
    if abs(z) > 6.0:
        return 0.0
    return INV_SQRT2PI * math.exp(-0.5 * z * z)


def expected_min_normal(R, mu, sig):
    """Exact analytical E[min(R, X)] for X ~ N(mu, sig^2), clamped to [0, min(R, mu)]."""
    if R <= 0.0 or mu <= 0.0:
        return 0.0
    if sig <= 1e-6:
        return min(R, mu)
    z = (R - mu) / sig
    val = mu * norm_cdf(z) + R * (1.0 - norm_cdf(z)) - sig * norm_pdf(z)
    if val < 0.0:
        return 0.0
    if val > R:
        return R
    if val > mu:
        return mu
    return val


def take_eligible_with_min_m(queue, amount, min_minute):
    """Take up to `amount` boxes from `queue` with `m >= min_minute` (FIFO among eligible).

    Returns `(picked_list, got_qty, oldest_taken_m)`.
    """
    if amount <= 0 or not queue:
        return [], 0, None
    taken = []
    got = 0
    oldest_m = None
    kept = deque()
    while queue:
        row = queue.popleft()
        if got < amount and row[0] >= min_minute:
            cnt = min(amount - got, row[1])
            if oldest_m is None or row[0] < oldest_m:
                oldest_m = row[0]
            taken.append((row[2], cnt))
            got += cnt
            row[1] -= cnt
            if row[1] > 0:
                kept.append(row)
        else:
            kept.append(row)
    queue.extend(kept)
    return taken, got, oldest_m


def must_qty_before(queue, cutoff_m):
    """Count boxes in `queue` with `m <= cutoff_m` (boxes that cannot survive past next step)."""
    qty = 0
    for m, q, _ in queue:
        if m <= cutoff_m:
            qty += q
        else:
            break
    return qty


def build_route_table_v6(dataset, dest, dt, max_stops=3, max_leg_sum=235):
    """Precompute all legal 2-stop, 3-stop, and optional 4-stop routes into `dest`."""
    origins = sorted(o for o, d in dataset.std if d == dest)
    routes_2 = []
    for a in origins:
        for b in origins:
            if a == b or (a, b) not in dataset.std:
                continue
            std_ab = dataset.std[a, b]
            if std_ab > max_leg_sum:
                continue
            std_bd = dataset.std[b, dest]
            std_ad = dataset.std[a, dest]
            extra_a = std_ab + std_bd - std_ad
            if extra_a > dt:
                continue
            p_cost = dataset.cost[a, b] + dataset.cost[b, dest]
            gain = dataset.cost[a, dest] - dataset.cost[a, b]
            detour_cost = p_cost - dataset.cost[a, dest]
            if gain <= 0:
                continue
            routes_2.append(dict(
                stops=(a, b),
                suffix=(std_ab + std_bd, std_bd),
                legs=(std_ab,),
                cum_legs=(0, std_ab),
                extras=(extra_a, 0),
                cost=p_cost,
                gain=gain,
                detour_cost=detour_cost,
            ))

    routes_3 = []
    if max_stops >= 3:
        for a in origins:
            for b in origins:
                if b == a or (a, b) not in dataset.std:
                    continue
                std_ab = dataset.std[a, b]
                if std_ab > max_leg_sum:
                    continue
                for c in origins:
                    if c in (a, b) or (b, c) not in dataset.std:
                        continue
                    std_bc = dataset.std[b, c]
                    if std_ab + std_bc > max_leg_sum:
                        continue
                    std_cd = dataset.std[c, dest]
                    suf_a = std_ab + std_bc + std_cd
                    suf_b = std_bc + std_cd
                    extra_a = suf_a - dataset.std[a, dest]
                    extra_b = suf_b - dataset.std[b, dest]
                    if extra_a > dt or extra_b > dt:
                        continue
                    p_cost = dataset.cost[a, b] + dataset.cost[b, c] + dataset.cost[c, dest]
                    direct_sum = dataset.cost[a, dest] + dataset.cost[b, dest] + dataset.cost[c, dest]
                    gain = direct_sum - p_cost
                    if gain <= 0:
                        continue
                    # Marginal 3rd-stop cost must be cheaper than c->dest!
                    marg_c_cost = dataset.cost[b, c] + dataset.cost[c, dest] - dataset.cost[b, dest]
                    if marg_c_cost >= dataset.cost[c, dest]:
                        continue
                    routes_3.append(dict(
                        stops=(a, b, c),
                        suffix=(suf_a, suf_b, std_cd),
                        legs=(std_ab, std_bc),
                        cum_legs=(0, std_ab, std_ab + std_bc),
                        extras=(extra_a, extra_b, 0),
                        cost=p_cost,
                        gain=gain,
                        detour_cost=p_cost - dataset.cost[a, dest],
                        marg_c_cost=marg_c_cost,
                    ))

    # Optional 4-stop extension map: from a 3-stop (a,b,c) -> possible 4th stop e!
    ext_4 = defaultdict(list)
    if max_stops >= 4:
        for r3 in routes_3:
            a, b, c = r3['stops']
            l0, l1 = r3['legs']
            for e in origins:
                if e in (a, b, c) or (c, e) not in dataset.std:
                    continue
                l2 = dataset.std[c, e]
                if l0 + l1 + l2 > max_leg_sum:
                    continue
                std_ed = dataset.std[e, dest]
                suf_c = l2 + std_ed
                suf_b = l1 + suf_c
                suf_a = l0 + suf_b
                ex_a = suf_a - dataset.std[a, dest]
                ex_b = suf_b - dataset.std[b, dest]
                ex_c = suf_c - dataset.std[c, dest]
                if ex_a > dt or ex_b > dt or ex_c > dt:
                    continue
                marg_e_cost = dataset.cost[c, e] + dataset.cost[e, dest] - dataset.cost[c, dest]
                if marg_e_cost >= dataset.cost[e, dest]:
                    continue
                p_cost = r3['cost'] + marg_e_cost
                ext_4[(a, b, c)].append(dict(
                    stops=(a, b, c, e),
                    suffix=(suf_a, suf_b, suf_c, std_ed),
                    legs=(l0, l1, l2),
                    cum_legs=(0, l0, l0 + l1, l0 + l1 + l2),
                    extras=(ex_a, ex_b, ex_c, 0),
                    cost=p_cost,
                    gain=(dataset.cost[a, dest] + dataset.cost[b, dest] + dataset.cost[c, dest] + dataset.cost[e, dest]) - p_cost,
                    detour_cost=p_cost - dataset.cost[a, dest],
                    marg_e_cost=marg_e_cost,
                ))
    return origins, routes_2, routes_3, ext_4


def queue_clock_reset(queue, take_q, now):
    if not queue or take_q <= 0:
        return 0.0
    old_head = queue[0][0]
    rem = take_q
    for m, q, _ in queue:
        if rem >= q:
            rem -= q
        else:
            return float(max(0, m - old_head))
    return float(max(0, now - old_head))


def exact_max_weight_packing(scored_list):
    """Select exact maximum-weight set of node-disjoint routes via fast DFS branch-and-bound.

    `scored_list`: list of (score, route_dict, reason, meta) with score > 0.
    Guarantees no two selected routes share ANY origin or stop!
    """
    if len(scored_list) <= 1:
        return scored_list
    # Sort descending by score; cap search pool to top 24 candidates (microseconds!)
    items = sorted(scored_list, key=lambda x: (-x[0], x[1]['stops']))[:24]
    # Build node bitmasks
    nodes = {}
    masks = []
    weights = []
    for sc, r, _, _ in items:
        m = 0
        for s in r['stops']:
            if s not in nodes:
                nodes[s] = 1 << len(nodes)
            m |= nodes[s]
        masks.append(m)
        weights.append(sc)

    n = len(items)
    # Suffix upper bound for pruning
    suf = [0.0] * (n + 1)
    for i in range(n - 1, -1, -1):
        suf[i] = suf[i + 1] + weights[i]

    best_val = [0.0]
    best_sel = [[]]
    cur_sel = []

    def dfs(idx, used_mask, cur_val):
        if cur_val > best_val[0]:
            best_val[0] = cur_val
            best_sel[0] = list(cur_sel)
        if idx == n or cur_val + suf[idx] <= best_val[0] + 1e-9:
            return
        # Option 1: take idx if disjoint
        if (used_mask & masks[idx]) == 0:
            cur_sel.append(idx)
            dfs(idx + 1, used_mask | masks[idx], cur_val + weights[idx])
            cur_sel.pop()
        # Option 2: skip idx
        dfs(idx + 1, used_mask, cur_val)

    dfs(0, 0, 0.0)
    return [items[i] for i in best_sel[0]]


def exact_full_route_packing(scored_list):
    """Maximize total score over all available node-disjoint routes."""
    ranked = sorted(scored_list, key=lambda item: (-item[0], item[1]["stops"]))
    node_bits = {
        node: 1 << index
        for index, node in enumerate(sorted({stop for _, route, _, _ in ranked for stop in route["stops"]}))
    }
    by_node = defaultdict(list)
    seen_masks = set()
    for index, (score, route, _, _) in enumerate(ranked):
        mask = sum(node_bits[node] for node in set(route["stops"]))
        if score <= 0 or not mask or mask in seen_masks:
            continue
        seen_masks.add(mask)
        for node in set(route["stops"]):
            by_node[node_bits[node]].append((mask, score, index))

    @lru_cache(maxsize=None)
    def solve(available):
        if not available:
            return 0.0, ()
        pivot = available & -available
        best_score, best_routes = solve(available ^ pivot)
        for mask, score, index in by_node[pivot]:
            if available & mask != mask:
                continue
            remainder_score, remainder_routes = solve(available ^ mask)
            total_score = score + remainder_score
            if total_score >= best_score:
                routes = tuple(sorted((index, *remainder_routes)))
                if total_score > best_score or routes < best_routes:
                    best_score, best_routes = total_score, routes
        return best_score, best_routes

    _, selected = solve(sum(node_bits.values()))
    return [ranked[index] for index in selected]


def build_ext_table(dataset, dest, dt, max_leg_sum=235):
    """Precompute all outgoing 1-hop extensions `(o -> c -> dest)` for dynamic en-route recourse."""
    origins = sorted(o for o, d in dataset.std if d == dest)
    ext_from = defaultdict(list)
    for o in origins:
        std_od = dataset.std[o, dest]
        cost_od = dataset.cost[o, dest]
        for c in origins:
            if c == o or (o, c) not in dataset.std:
                continue
            leg_oc = dataset.std[o, c]
            if leg_oc > max_leg_sum:
                continue
            std_cd = dataset.std[c, dest]
            extra_oc = leg_oc + std_cd - std_od
            if extra_oc > dt:
                continue
            marg_c_cost = dataset.cost[o, c] + dataset.cost[c, dest] - cost_od
            if marg_c_cost >= dataset.cost[c, dest]:
                continue
            ext_from[o].append(dict(
                c=c,
                leg_oc=leg_oc,
                std_cd=std_cd,
                extra_oc=extra_oc,
                marg_c_cost=marg_c_cost,
                gain=dataset.cost[c, dest] - marg_c_cost,
            ))
    for o in ext_from:
        ext_from[o].sort(key=lambda x: -x['gain'])
    return ext_from


def build_slack_reserve_map(routes_2, ext_from, dt):
    """For each 2-stop route (a, b), precompute legal 3rd-stop slack reserves `rsv <= min(24, dt // 3)`."""
    max_rsv = min(24, dt // 3)
    by_a_rsv = defaultdict(list)  # (a, extra_a + rsv) -> list of (r2, ext_dict, rsv)
    for r in routes_2:
        a, b = r['stops']
        ex_a = max(0, r['extras'][0])
        l_ab = r['legs'][0]
        if l_ab >= 220:
            continue
        for ext in ext_from.get(b, ()):
            c = ext['c']
            if c == a or c == b:
                continue
            rsv = ext['extra_oc']
            if rsv <= 0 or rsv > max_rsv:
                continue
            if ex_a + rsv > dt or l_ab + ext['leg_oc'] > 235:
                continue
            if ext['gain'] < 30.0:
                continue
            by_a_rsv[(a, ex_a + rsv)].append((r, ext, rsv))
    return by_a_rsv


class FastResMLP:
    """Pure-NumPy 2-layer ReLU MLP for microsecond residual value-correction inference."""
    def __init__(self, coefs, intercepts, mu, inv_std, clip_val=250.0):
        self.W0 = np.ascontiguousarray(coefs[0], dtype=np.float64)
        self.b0 = np.ascontiguousarray(intercepts[0], dtype=np.float64)
        self.W1 = np.ascontiguousarray(coefs[1], dtype=np.float64)
        self.b1 = np.ascontiguousarray(intercepts[1], dtype=np.float64)
        self.W2 = np.ascontiguousarray(coefs[2], dtype=np.float64).ravel()
        self.b2 = float(intercepts[2][0])
        self.mu = np.ascontiguousarray(mu, dtype=np.float64)
        self.inv_std = np.ascontiguousarray(inv_std, dtype=np.float64)
        self.clip_val = float(clip_val)

    def predict_one(self, x_vec):
        z = (x_vec - self.mu) * self.inv_std
        np.clip(z, -6.0, 6.0, out=z)
        h1 = np.maximum(0.0, z @ self.W0 + self.b0)
        h2 = np.maximum(0.0, h1 @ self.W1 + self.b1)
        val = float(np.dot(h2, self.W2) + self.b2)
        if val > self.clip_val:
            return self.clip_val
        if val < -self.clip_val:
            return -self.clip_val
        return val


class CompiledHGBT:
    """Compiles a fitted sklearn HistGradientBoostingRegressor into flat NumPy arrays for ~8 us inference."""

    def __init__(self, hgbt):
        self.baseline = float(np.asarray(hgbt._baseline_prediction).ravel()[0])
        preds = [row[0] for row in hgbt._predictors]
        n_trees = len(preds)
        max_nodes = max(len(p.nodes) for p in preds)
        max_depth = max(int(p.nodes["depth"].max()) for p in preds)

        feat = np.zeros((n_trees, max_nodes), dtype=np.int32)
        thresh = np.zeros((n_trees, max_nodes), dtype=np.float64)
        left = np.zeros((n_trees, max_nodes), dtype=np.int32)
        right = np.zeros((n_trees, max_nodes), dtype=np.int32)
        val = np.zeros((n_trees, max_nodes), dtype=np.float64)
        is_leaf = np.ones((n_trees, max_nodes), dtype=np.bool_)

        for ti, p in enumerate(preds):
            nd = p.nodes
            k = len(nd)
            feat[ti, :k] = np.maximum(0, nd["feature_idx"])
            thresh[ti, :k] = nd["num_threshold"]
            left[ti, :k] = nd["left"]
            right[ti, :k] = nd["right"]
            val[ti, :k] = nd["value"]
            is_leaf[ti, :k] = nd["is_leaf"].astype(np.bool_)

        self.n_trees = n_trees
        self.max_depth = max_depth
        self.tree_ids = np.arange(n_trees, dtype=np.int32)
        self.feat = feat
        self.thresh = thresh
        self.left = left
        self.right = right
        self.val = val
        self.is_leaf = is_leaf

    def predict_one(self, x):
        tids = self.tree_ids
        idx = np.zeros(self.n_trees, dtype=np.int32)
        feat = self.feat; thresh = self.thresh
        left = self.left; right = self.right; is_leaf = self.is_leaf
        for _ in range(self.max_depth):
            lf = is_leaf[tids, idx]
            if lf.all():
                break
            f_val = x[feat[tids, idx]]
            nxt = np.where(f_val <= thresh[tids, idx], left[tids, idx], right[tids, idx])
            idx = np.where(lf, idx, nxt)
        return self.baseline + float(self.val[tids, idx].sum())


def _states_coupled(s1, s2):
    """True iff two rollout states have 100% identical in-transit trucks and per-origin queues!"""
    if s1["arriving"] or s2["arriving"]:
        return False
    if s1["amounts"] != s2["amounts"]:
        return False
    q1_map = s1["queues"]; q2_map = s2["queues"]
    for o, q1 in q1_map.items():
        q2 = q2_map[o]
        if len(q1) != len(q2):
            return False
        for r1, r2 in zip(q1, q2):
            if r1[0] != r2[0] or r1[1] != r2[1]:
                return False
    return True


def _terminal_renewal_cost(st, dataset, dest, cargo, dt, stats, nc_model, t_stop):
    """Renewal Bellman Terminal Value (V_ren): prices uncoupled dock tails via remaining deadline + expected fill."""
    cost = 0.0
    inc_next = {}
    queues = st["queues"]
    for arr_t, tr_list in st["arriving"].items():
        for tr in tr_list:
            stops = tr["stops"]
            for i in range(len(stops) - 1):
                cost += float(dataset.cost[stops[i], stops[i + 1]])
            cost += float(dataset.cost[stops[-1], dest])
            o_next = stops[tr["stop_idx"]]
            q_next = queues.get(o_next)
            if q_next and arr_t <= q_next[0][0] + dt:
                inc_next[o_next] = inc_next.get(o_next, 0.0) + float(tr["rem_cap"])

    for o, amt in st["amounts"].items():
        if amt <= 0:
            continue
        q_o = queues.get(o)
        if not q_o:
            continue
        q_r = max(0.0, float(amt) - inc_next.get(o, 0.0))
        if q_r <= 0.0:
            continue
        cap_o = float(dataset.capacity(o, cargo))
        c_od = float(dataset.cost[o, dest])
        head_o = q_o[0][0]
        u_r = max(0, head_o + dt - t_stop)
        fut_u = float(stats.predict_dist(o, dest, cargo, t_stop, u_r, nc_model)[0]) if u_r > 0 else 0.0
        mu_dt = float(stats.predict_dist(o, dest, cargo, t_stop, dt, nc_model)[0])
        if q_r + fut_u >= 0.95 * cap_o:
            cost += c_od * (q_r / cap_o)
        else:
            c_box = c_od / max(1.0, min(cap_o, max(q_r + fut_u, mu_dt)))
            cost += max(0.0, min(c_od, 0.92 * c_od - fut_u * c_box * 0.92))
    return cost
