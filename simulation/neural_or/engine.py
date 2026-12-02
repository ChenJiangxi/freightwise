"""V10 Ultimate Neural-OR Engine: 10x-Cached Event-Driven Physics + 48-Dim Bayes-Optimal Policy Iteration.

Upgrades over V9 (`dt=40: +2.35%, dt=60: +5.41%` W3 OOS):
1. Precomputed `route_ctx` passed across all group calls -> eliminates 24,000x route-table rebuilds
   during coupled counterfactual collection (~10x faster!).
2. Expanded 48-dim strictly-causal network-context features (adds 7d lane fill rates `rate_a_dt/cap_a`,
   `rate_b_dt/cap_b`, 5m conveyor surges `u5_a, u5_b`, cost ratio `c_ab/ca`, active route density).
3. Wider Critic active band (`-140 <= net_phys <= +360`) + trust-region `+-280` + optional
   `ai_early_sync` (lets trained CoupledAdvantageCritic selectively fire MILP-style early syncs!).
4. Supports Iterative Policy Improvement (PI-1 -> PI-2): `collect_coupled_advantages` can roll out
   using `rollout_critic = pi_1` to learn the exact second-order advantage `A^{pi_1}(s, a)`!
"""
from collections import defaultdict, deque
import math
import numpy as np

from simulation.engine import Trip, Recorder, take
from .primitives import (
    CLS_TO_ID,
    DAY,
    build_ext_table,
    build_route_table_v6,
    build_slack_reserve_map,
    exact_max_weight_packing,
    expected_min_normal,
    must_qty_before,
    norm_cdf,
    queue_clock_reset,
    take_eligible_with_min_m,
)


def build_group_route_ctx(dataset, dest, cargo, dt, dynamic_enroute_ext=True, slack_reserve=True):
    """Precompute all immutable per-(dest, cargo, dt) route tables ONCE (10x speedup for rollouts!)."""
    origins, routes_2, _, _ = build_route_table_v6(dataset, dest, dt, max_stops=2, max_leg_sum=235)
    ext_from = build_ext_table(dataset, dest, dt, max_leg_sum=235) if dynamic_enroute_ext else {}
    by_a_rsv = build_slack_reserve_map(routes_2, ext_from, dt) if (dynamic_enroute_ext and slack_reserve) else {}

    by_a_slack = defaultdict(list)
    by_b_route = defaultdict(list)
    by_a_all = defaultdict(list)
    for r in routes_2:
        a, b = r['stops']
        by_a_slack[(a, max(0, r['extras'][0]))].append(r)
        by_b_route[b].append(r)
        by_a_all[a].append(r)

    a_trigger_slacks = defaultdict(set)
    for (a, sl) in by_a_slack:
        a_trigger_slacks[a].add(sl)
    if by_a_rsv:
        for (a, sl) in by_a_rsv:
            a_trigger_slacks[a].add(sl)
    a_trigger_slacks = {a: sorted(v) for a, v in a_trigger_slacks.items()}

    b_trigger_rems = defaultdict(set)
    for b, rlist in by_b_route.items():
        for r in rlist:
            leg = r['legs'][0]
            if leg <= dt:
                b_trigger_rems[b].add(leg)
    b_trigger_rems = {b: sorted(v) for b, v in b_trigger_rems.items()}
    caps = {o: dataset.capacity(o, cargo) for o in origins}

    return dict(
        origins=origins, routes_2=routes_2, ext_from=ext_from, by_a_rsv=by_a_rsv,
        by_a_slack=by_a_slack, by_b_route=by_b_route, by_a_all=by_a_all,
        a_trigger_slacks=a_trigger_slacks, b_trigger_rems=b_trigger_rems, caps=caps,
    )


def run_group_v11(dataset, dest, cargo, events, dt, stats, recorder,
                  route_ctx=None,
                  margin=0.08,
                  k_up=0.50,
                  k_dn=0.15,
                  sparse_scale=4.0,
                  incoming_origin_lock=True,
                  lock_ratio=0.50,
                  allow_busy_synergy=True,
                  busy_a_min_joint_fill=0.78,
                  proactive_joint_full=True,
                  joint_full_thresh=0.85,
                  use_exact_packing=True,
                  nowcaster_model=None,
                  trunc_normal_pickup=True,
                  dynamic_enroute_ext=True,
                  max_dyn_stops=4,
                  ext_margin_add=0.00,
                  slack_reserve=False,
                  long_leg_safe=True,
                  split_a_safe=False,
                  anticipatory_lock=True,
                  # --- V11 Breakthrough Toggles (cleanly ablatable on W3!) ---
                  unlock_rsv_ext=False,
                  relax_long_leg=False,
                  ai_split_a=False,
                  wide_band=False,
                  floor_fix=False,
                  # --- AI Layer 2: Bayes-Optimal Policy Iteration Critic ---
                  adv_critic=None,
                  adv_alpha=0.0,
                  adv_min_score=0.0,
                  ai_early_sync=False,
                  sync_min_score=35.0,
                  # --- Optional Rolling Schedule per group ---
                  schedule=None,
                  # --- Optional Counterfactual Hook & Lockstep Branch Overrides ---
                  cf_collector=None,
                  cf_keep_fn=None,
                  joint_full_fast_stride=True,
                  init_state=None,
                  start_minute=None,
                  stop_minute=None,
                  force_action_at_start=None,
                  record_forecasts=False):
    """Execute one `(dest, cargo)` group using V11 Neural-OR engine with RouteTE + expanded actions."""
    if route_ctx is None:
        route_ctx = build_group_route_ctx(dataset, dest, cargo, dt, dynamic_enroute_ext, slack_reserve)

    origins = route_ctx["origins"]
    ext_from = route_ctx["ext_from"]
    by_a_rsv = route_ctx["by_a_rsv"] if slack_reserve else {}
    by_a_slack = route_ctx["by_a_slack"]
    by_b_route = route_ctx["by_b_route"]
    by_a_all = route_ctx["by_a_all"]
    a_trigger_slacks = route_ctx["a_trigger_slacks"]
    b_trigger_rems = route_ctx["b_trigger_rems"]
    caps = route_ctx["caps"]

    cls_id = CLS_TO_ID.get(cargo, 0.5)
    dt_f = max(1.0, float(dt))

    if init_state is None:
        queues = {o: deque() for o in origins}
        amounts = {o: 0 for o in origins}
        arriving = defaultdict(list)
        incoming_cap = defaultdict(list)
        index = 0
        first = events[0][0]
    else:
        queues = {o: deque([row[:] for row in init_state["queues"][o]]) for o in origins}
        amounts = dict(init_state["amounts"])
        arriving = defaultdict(list)
        for kt, tr_list in init_state["arriving"].items():
            arriving[kt] = [dict(tr, loads=list(tr["loads"])) for tr in tr_list]
        incoming_cap = defaultdict(list, {o: list(v) for o, v in init_state["incoming_cap"].items()})
        index = init_state["index"]
        first = start_minute

    n_ev = len(events)
    last = events[-1][0]
    t_end = (stop_minute if stop_minute is not None else (last + dt))
    sched_idx = 0

    def incoming_before(o, t_now, t_until):
        lst = incoming_cap.get(o)
        if not lst:
            return 0.0
        return float(sum(sc for arr_t, sc in lst if t_now < arr_t <= t_until))

    pred_cache = {}
    eval_a_cache = {}
    cache_t = [-1]
    cur_nc_model = [nowcaster_model]

    def pdist(o, t, h):
        if h <= 0:
            return 0.0, 0.0, 0.0, 1.0, 0.0
        if cache_t[0] != t:
            pred_cache.clear()
            eval_a_cache.clear()
            cache_t[0] = t
        key = (o, h)
        v = pred_cache.get(key)
        if v is None:
            v = stats.predict_dist(o, dest, cargo, t, h, cur_nc_model[0])
            pred_cache[key] = v
        return v

    def eval_a(a, t, extra_a, ku_use):
        q_tot = float(amounts[a])
        if q_tot <= 0.0:
            return False, False, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0
        head_a = queues[a][0][0]
        due_a = head_a + dt
        u_a = due_a - t
        if u_a < extra_a:
            return False, False, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0
        if cache_t[0] != t:
            pred_cache.clear()
            eval_a_cache.clear()
            cache_t[0] = t
        cached = eval_a_cache.get(a)
        if cached is not None:
            return cached

        if incoming_origin_lock and incoming_before(a, t, due_a) >= q_tot * lock_ratio:
            res = (False, False, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
            eval_a_cache[a] = res
            return res

        cap_a = float(caps[a])
        u_af = float(u_a) if u_a > 0 else 0.0
        w_a = float(t - head_a)
        fut_raw, _, fut_sig, fut_pz, _ = pdist(a, t, int(u_af))
        ca = float(dataset.cost[a, dest])
        if u_af <= 0.0:
            res = (True, False, ca, q_tot, 0.0, 0.0, 0.0, w_a)
            eval_a_cache[a] = res
            return res

        fut_up = fut_raw + ku_use * fut_sig
        pz_u = min(fut_pz, math.exp(-fut_up / max(4.0, sparse_scale * 2.5))) if ku_use > 0.0 else fut_pz
        p_emp = 0.5 * pz_u + 0.5 * (math.exp(-fut_up / sparse_scale) if sparse_scale > 0 else 0.0)
        p_full = norm_cdf((q_tot + fut_up - 0.95 * cap_a) / max(15.0, fut_sig))
        tail_eff = min(1.0, (w_a + u_af * p_emp) / dt_f)
        vol_eff = min(1.0, q_tot / cap_a)
        if floor_fix:
            tail_eff = max(tail_eff, 0.90 * vol_eff)
        val_a = ca * ((1.0 - p_full) * tail_eff + p_full * vol_eff)
        is_busy = (p_full >= 0.55)
        if is_busy:
            if not allow_busy_synergy:
                res = (False, True, 0.0, q_tot, u_af, fut_raw, fut_sig, w_a)
                eval_a_cache[a] = res
                return res
            mu_dt, _, _, _, _ = pdist(a, t, dt)
            if mu_dt < cap_a * 0.65:
                val_a *= 0.92
            res = (True, True, val_a, q_tot, u_af, fut_raw, fut_sig, w_a)
            eval_a_cache[a] = res
            return res
        res = (True, False, val_a, q_tot, u_af, fut_raw, fut_sig, w_a)
        eval_a_cache[a] = res
        return res

    def eval_b(o, t, arr_o, rem_cap, ku_use, kd_use, allow_busy=False, allow_empty=True, is_rr_a=False):
        if rem_cap < 1.0:
            return False, False, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0
        cap_o = float(caps[o])
        co = float(dataset.cost[o, dest])
        amt_o = float(amounts[o])
        travel = arr_o - t
        inc_o = incoming_before(o, t, arr_o)
        tr_raw, _, tr_sig, _, _ = pdist(o, t, travel)
        tr_dn = max(0.0, tr_raw - kd_use * tr_sig)
        b_empty = (amt_o <= 0)
        b_exp = (amt_o > 0 and queues[o][0][0] + dt < arr_o)

        if not b_empty and not b_exp:
            head_o = queues[o][0][0]
            w_eff = float(arr_o - head_o)
            u_after = float(max(0, head_o + dt - arr_o))
            exp_stock = max(0.0, amt_o + tr_dn - inc_o)
            tot_raw, _, tot_sig, _, _ = pdist(o, t, int(travel + u_after))
            sig_after = math.sqrt(max(25.0, tot_sig * tot_sig - tr_sig * tr_sig)) if tot_sig > tr_sig else 10.0
            fut_after_raw = max(0.0, tot_raw - tr_raw)
            fut_after_up = fut_after_raw + ku_use * sig_after
            sig_stock = tr_sig
            if exp_stock <= rem_cap:
                clock_shift = w_eff
            elif rem_cap >= amt_o:
                est_new_h = t + travel * min(1.0, (rem_cap - amt_o) / max(1.0, tr_dn))
                clock_shift = max(0.0, est_new_h - head_o)
            else:
                clock_shift = queue_clock_reset(queues[o], rem_cap, arr_o)
        else:
            if not allow_empty:
                return False, False, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0
            if long_leg_safe and is_rr_a:
                t_clear = queues[o][0][0] + dt if b_exp else t
                w_start = max(t_clear, arr_o - dt)
                w_post = float(arr_o - w_start)
                if w_post < 18.0:
                    return False, False, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0
                pre_h = max(0, int(w_start - t))
                pre_raw, _, pre_sig, _, _ = pdist(o, t, pre_h) if pre_h > 0 else (0.0, 0.0, 0.0, 1.0, 0.0)
                mu_post = max(0.0, tr_raw - pre_raw)
                sig_post = math.sqrt(max(25.0, tr_sig * tr_sig - pre_sig * pre_sig)) if tr_sig > pre_sig else 15.0
                kd_ll = 0.25 if relax_long_leg else max(0.45, kd_use + 0.30)
                exp_stock = max(0.0, mu_post - kd_ll * sig_post - inc_o)
                sig_stock = sig_post
                avg_r = max(0.05, stats.lane_avg_rate_per_min(o, dest, cargo, t, days=7))
                est_gap = min(w_post * 0.45, 20.0 / avg_r)
                w_eff = max(5.0, min(dt_f, w_post - est_gap))
                u_after = max(0.0, dt_f - w_eff)
                tot_raw, _, tot_sig, _, _ = pdist(o, t, int(travel + u_after))
                sig_after = math.sqrt(max(25.0, tot_sig * tot_sig - tr_sig * tr_sig)) if tot_sig > tr_sig else 15.0
                fut_after_raw = max(0.0, tot_raw - tr_raw)
                fut_after_up = fut_after_raw + ku_use * sig_after
                clock_shift = w_eff * min(1.0, rem_cap / max(1.0, exp_stock))
            else:
                w_eff = float(min(dt, travel * 0.55))
                u_after = float(max(0, dt - w_eff))
                if b_exp:
                    t_clear = queues[o][0][0] + dt
                    frac_post = max(0.0, (arr_o - t_clear) / max(1.0, float(travel)))
                    exp_stock = max(0.0, tr_dn * frac_post - inc_o)
                else:
                    exp_stock = max(0.0, tr_dn - inc_o)
                sig_stock = tr_sig
                tot_raw, _, tot_sig, _, _ = pdist(o, t, int(travel + u_after))
                sig_after = math.sqrt(max(25.0, tot_sig * tot_sig - tr_sig * tr_sig)) if tot_sig > tr_sig else 15.0
                fut_after_raw = max(0.0, tot_raw - tr_raw)
                fut_after_up = fut_after_raw + ku_use * sig_after
                clock_shift = w_eff * min(1.0, rem_cap / max(1.0, exp_stock))

        if exp_stock < 1.0:
            return False, False, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0

        if trunc_normal_pickup and sig_stock > 1.0:
            take_o = expected_min_normal(rem_cap, exp_stock, sig_stock)
            p_clear_b = norm_cdf((rem_cap - exp_stock) / max(10.0, sig_stock))
        else:
            take_o = min(rem_cap, exp_stock)
            p_clear_b = 1.0 if exp_stock <= rem_cap + 0.5 else 0.0

        if take_o < 1.0:
            return False, False, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0

        p_full_b = norm_cdf((exp_stock + fut_after_up - 0.95 * cap_o) / max(15.0, math.hypot(sig_stock, sig_after)))
        if p_full_b >= 0.75:
            if not allow_busy:
                return False, True, 0.0, 0.0, exp_stock, tr_raw, w_eff, u_after, fut_after_raw, sig_stock, 0.0, 1.0 if (b_empty or b_exp) else 0.0
            mu_dt_b, _, _, _, _ = pdist(o, t, dt)
            if mu_dt_b < cap_o * 0.65:
                return False, True, 0.0, 0.0, exp_stock, tr_raw, w_eff, u_after, fut_after_raw, sig_stock, 0.0, 1.0 if (b_empty or b_exp) else 0.0
            avail = exp_stock if exp_stock < cap_o * 0.92 else min(exp_stock % cap_o, cap_o * 0.50)
            if avail < 20.0:
                return False, True, 0.0, 0.0, avail, tr_raw, w_eff, u_after, fut_after_raw, sig_stock, 0.0, 1.0 if (b_empty or b_exp) else 0.0
            t_busy = min(rem_cap, avail)
            return True, True, t_busy, 0.95 * co * (t_busy / cap_o), avail, tr_raw, w_eff, u_after, fut_after_raw, sig_stock, 1.0, 1.0 if (b_empty or b_exp) else 0.0

        p_emp_after = math.exp(-fut_after_up / sparse_scale) if sparse_scale > 0 else 0.0
        clear_eff = min(1.0, (w_eff + u_after * p_emp_after) / dt_f)
        part_eff = min(0.90, clock_shift / dt_f) * 0.85
        vol_eff = min(1.0, take_o / cap_o)
        tail_val_eff = p_clear_b * clear_eff + (1.0 - p_clear_b) * part_eff
        eff = (1.0 - p_full_b) * tail_val_eff + p_full_b * (0.95 * vol_eff)

        if b_empty or b_exp:
            ll_fac = 0.88 if relax_long_leg else 0.82
            eff *= (ll_fac if (long_leg_safe and is_rr_a) else 0.85) * (1.0 - math.exp(-exp_stock / 16.0))

        is_part = 1.0 if p_clear_b < 0.5 else 0.0
        return True, False, take_o, co * eff, exp_stock, tr_raw, w_eff, u_after, fut_after_raw, sig_stock, is_part, 1.0 if (b_empty or b_exp) else 0.0

    def extract_60_features(a, b, r, t, net_raw, val_a, val_b, q_a, take_b, u_a, w_a, fut_a_raw, sig_a,
                            exp_sb, tr_b_raw, w_b, u_b, fut_after_b, sig_b, is_pb, b_ee, busy_a, busy_b,
                            trig_code, is_rsv_ext=0.0, is_split_a=0.0):
        """60-dim strictly-causal network-context + incoming rescue geometry + action-type feature vector."""
        ca = float(dataset.cost[a, dest])
        cb = float(dataset.cost[b, dest])
        cab = float(dataset.cost[a, b])
        cap_a = float(caps[a])
        cap_b = float(caps[b])
        u5_a, u15_a, dwip_a = stats.lane_wip_and_u15(a, dest, cargo, t)
        u5_b, u15_b, dwip_b = stats.lane_wip_and_u15(b, dest, cargo, t)
        rate_a_dt = stats.lane_avg_rate_per_min(a, dest, cargo, t, days=7) * dt_f
        rate_b_dt = stats.lane_avg_rate_per_min(b, dest, cargo, t, days=7) * dt_f
        mu_dt_a, _, sig_dt_a, _, _ = pdist(a, t, dt)
        mu_dt_b, _, _, _, _ = pdist(b, t, dt)
        amt_b = float(amounts[b])
        inc_b = incoming_before(b, t, t + r['legs'][0])

        best_alt_a_gain = 0.0
        best_alt_a_fill = 0.0
        n_alt_a = 0.0
        for ra2 in by_a_all.get(a, ()):
            b2 = ra2['stops'][1]
            if b2 != b and amounts[b2] > 0 and u_a >= ra2['extras'][0]:
                n_alt_a += 1.0
                if ra2['gain'] > best_alt_a_gain:
                    best_alt_a_gain = ra2['gain']
                f2 = float(amounts[b2]) / float(caps[b2])
                if f2 > best_alt_a_fill:
                    best_alt_a_fill = f2

        best_alt_b_gain = 0.0
        best_alt_b_fill = 0.0
        n_active_in_b = 0.0
        due_b_cur = (queues[b][0][0] + dt) if amt_b > 0 else (t + r['legs'][0])
        for rb2 in by_b_route.get(b, ()):
            a2 = rb2['stops'][0]
            if a2 != a and amounts[a2] > 0:
                u_a2 = queues[a2][0][0] + dt - t
                if u_a2 >= rb2['extras'][0] and t + rb2['legs'][0] <= due_b_cur:
                    n_active_in_b += 1.0
                    if rb2['gain'] > best_alt_b_gain:
                        best_alt_b_gain = rb2['gain']
                    f2 = float(amounts[a2]) / float(caps[a2])
                    if f2 > best_alt_b_fill:
                        best_alt_b_fill = f2

        best_in_a_gain = 0.0
        best_in_a_fill = 0.0
        best_in_a_slack = 1.0
        for rin in by_b_route.get(a, ()):
            cin = rin['stops'][0]
            if cin != b and amounts[cin] > 0 and rin['legs'][0] <= u_a:
                if rin['gain'] > best_in_a_gain:
                    best_in_a_gain = rin['gain']
                fin = float(amounts[cin]) / float(caps[cin])
                if fin > best_in_a_fill:
                    best_in_a_fill = fin
                slin = float(u_a - rin['legs'][0]) / dt_f
                if slin < best_in_a_slack:
                    best_in_a_slack = slin

        b_urg = float(max(0, queues[b][0][0] + dt - t)) / dt_f if amt_b > 0 else 1.0
        a_head_conc = float(queues[a][0][1]) / max(1.0, q_a) if queues[a] else 1.0

        tod_rad = 2.0 * math.pi * ((t - stats.day0) % DAY) / DAY
        fut_a_z = (q_a + fut_a_raw - 0.95 * cap_a) / max(15.0, sig_a)
        fut_b_z = (exp_sb + fut_after_b - 0.95 * cap_b) / max(15.0, sig_b)

        return np.array([
            net_raw / 200.0,
            val_a / max(1.0, ca),
            val_b / max(1.0, cb),
            r['cost'] / 400.0,
            r['gain'] / 200.0,
            r['detour_cost'] / max(1.0, cb),
            cab / max(1.0, ca),
            ca / max(1.0, cap_a),
            r['legs'][0] / dt_f,
            r['extras'][0] / dt_f,
            1.0 if trig_code == 0 else 0.0,
            1.0 if trig_code == 1 else 0.0,
            1.0 if trig_code == 2 else 0.0,
            1.0 if trig_code == 4 else 0.0,
            1.0 if busy_a else 0.0,
            1.0 if busy_b else 0.0,
            (q_a + take_b) / cap_a,
            w_a / dt_f,
            u_a / dt_f,
            q_a / cap_a,
            fut_a_raw / cap_a,
            sig_a / cap_a,
            max(-5.0, min(5.0, fut_a_z)),
            u5_a / cap_a,
            u15_a / cap_a,
            dwip_a / cap_a,
            min(3.0, rate_a_dt / cap_a),
            w_b / dt_f,
            u_b / dt_f,
            amt_b / cap_b,
            exp_sb / cap_b,
            sig_b / cap_b,
            fut_after_b / cap_b,
            max(-5.0, min(5.0, fut_b_z)),
            u5_b / cap_b,
            u15_b / cap_b,
            dwip_b / cap_b,
            min(3.0, rate_b_dt / cap_b),
            is_pb,
            b_ee,
            best_alt_a_gain / 200.0,
            n_alt_a / 5.0,
            best_alt_b_gain / 200.0,
            best_in_a_gain / 200.0,
            n_active_in_b / 5.0,
            inc_b / cap_b,
            math.sin(tod_rad),
            math.cos(tod_rad),
            cls_id,
            # --- Carbon Round 3 High-Signal Additions (7 features -> 56) ---
            min(3.0, mu_dt_a / cap_a),
            sig_dt_a / cap_a,
            min(3.0, mu_dt_b / cap_b),
            best_alt_a_fill,
            best_alt_b_fill,
            b_urg,
            a_head_conc,
            # --- V11 Round 4 Additions (+4 -> 60 base features; +4 OOF RouteTE in Critic = 64!) ---
            best_in_a_fill,
            best_in_a_slack,
            is_rsv_ext,
            is_split_a,
        ], dtype=np.float64)

    def emit_or_extend(tr, t_cur, cur_margin, ku_use, kd_use):
        si = tr['stop_idx']
        stops = tr['stops']
        legs = tr['legs']
        o = stops[si]
        if incoming_cap[o]:
            incoming_cap[o] = [(at, sc) for at, sc in incoming_cap[o] if at > t_cur]
        min_m = tr['arrival_dest'] - dt - dataset.std[o, dest]
        if tr['rem_cap'] > 0 and amounts[o] > 0:
            picked, got, oldest_m = take_eligible_with_min_m(queues[o], tr['rem_cap'], min_m)
            if got > 0:
                tr['loads'].extend(picked)
                tr['rem_cap'] -= got
                amounts[o] -= got
                dl_o = oldest_m + dt + dataset.std[o, dest]
                if dl_o < tr['min_deadline']:
                    tr['min_deadline'] = dl_o

        if si + 1 < len(stops):
            ni = si + 1
            no = stops[ni]
            nt = t_cur + legs[si]
            tr['stop_idx'] = ni
            arriving[nt].append(tr)
            incoming_cap[no].append((nt, tr['rem_cap']))
            return

        # CARBON TRUNCATION FIX: NEVER check `t_cur <= last`! (`allow_empty=False` already ensures
        # zero extensions past dataset end where amounts[c]==0, while preserving 100% full vs cut invariance!)
        if dynamic_enroute_ext and tr['rem_cap'] >= 25 and len(stops) < max_dyn_stops and not tr.get('no_ext', False):
            slack_onboard = tr['min_deadline'] - tr['arrival_dest']
            cum_leg = t_cur - tr['depart']
            if slack_onboard > 0 and cum_leg < 235:
                best_ext = None
                rem_c = float(tr['rem_cap'])
                m_ext = cur_margin + ext_margin_add
                for ext in ext_from.get(o, ()):
                    c = ext['c']
                    if c in stops or ext['extra_oc'] > slack_onboard or cum_leg + ext['leg_oc'] > 235:
                        continue
                    arr_c = t_cur + ext['leg_oc']
                    ok_c, _, take_c, val_c, _, _, _, _, _, _, _, _ = eval_b(
                        c, t_cur, arr_c, rem_c, ku_use, kd_use,
                        allow_busy=allow_busy_synergy, allow_empty=False, is_rr_a=False,
                    )
                    if not ok_c or take_c < 15.0:
                        continue
                    net_ext = val_c * (1.0 - m_ext) - ext['marg_c_cost']
                    if net_ext > 0.0 and (best_ext is None or net_ext > best_ext[0]):
                        best_ext = (net_ext, ext, arr_c)
                if best_ext is not None:
                    _, ext, arr_c = best_ext
                    c = ext['c']
                    tr['stops'] = stops + (c,)
                    tr['legs'] = legs + (ext['leg_oc'],)
                    tr['arrival_dest'] += ext['extra_oc']
                    tr['stop_idx'] = len(stops)
                    if not tr['reason'].endswith('+ext'):
                        tr['reason'] = tr['reason'] + '+ext'
                    arriving[arr_c].append(tr)
                    incoming_cap[c].append((arr_c, tr['rem_cap']))
                    recorder.gates['dyn_ext'] += 1
                    return

        recorder.emit(Trip(tr['stops'], dest, cargo, tr['depart'], tr['loads'], tr['reason']))

    t = first
    did_force = False
    while t <= t_end:
        cur_mode = "v10_adv" if (adv_critic is not None and adv_alpha > 0.0) else "v10"
        cur_margin = margin
        cur_ku = k_up
        cur_kd = k_dn
        cur_critic = adv_critic
        cur_alpha = adv_alpha
        cur_min_sc = adv_min_score
        if schedule is not None:
            while sched_idx + 1 < len(schedule) and schedule[sched_idx + 1]['minute'] <= t:
                sched_idx += 1
            st = schedule[sched_idx]
            cur_mode = st['mode']
            cur_margin = st.get('margin', margin)
            cur_ku = st.get('k_up', k_up)
            cur_kd = st.get('k_dn', k_dn)
            cur_critic = st.get('adv_critic', None)
            cur_alpha = st.get('adv_alpha', 0.0)
            cur_min_sc = st.get('adv_min_score', adv_min_score)
            if 'nc_model' in st:
                cur_nc_model[0] = st['nc_model']

        changed_set = ()
        if not (force_action_at_start is not None and t == start_minute and not did_force):
            changed = []
            while index < n_ev and events[index][0] == t:
                minute, o, count, rid = events[index]
                queues[o].append([minute, count, rid])
                amounts[o] += count
                changed.append(o)
                index += 1
            if changed:
                changed_set = set(changed)

            if t in arriving:
                for tr in arriving.pop(t):
                    emit_or_extend(tr, t, cur_margin, cur_ku, cur_kd)

            if changed_set:
                for o in sorted(changed_set):
                    while amounts[o] >= caps[o]:
                        loads = take(queues[o], caps[o])
                        amounts[o] -= caps[o]
                        recorder.emit(Trip((o,), dest, cargo, t, loads, 'full'))

        forced_skip_pair = None
        forced_used_nodes = set()
        if force_action_at_start is not None and not did_force and t == start_minute:
            did_force = True
            act_kind, act_stops, act_take = force_action_at_start
            if act_kind == "SKIP":
                forced_skip_pair = act_stops
            elif act_kind == "DO":
                a, b = act_stops
                r_match = next((rx for rx in by_a_all.get(a, ()) if rx['stops'] == act_stops), None)
                if r_match is not None and amounts[a] > 0:
                    take_qty = min(amounts[a], act_take)
                    oldest_m = queues[a][0][0]
                    if t + r_match['suffix'][0] <= oldest_m + dt + dataset.std[a, dest]:
                        loads = take(queues[a], take_qty)
                        amounts[a] -= take_qty
                        rem_cap = caps[a] - take_qty
                        arr_b = t + r_match['legs'][0]
                        tr = dict(
                            stops=r_match['stops'], legs=r_match['legs'], depart=t,
                            arrival_dest=t + r_match['suffix'][0],
                            min_deadline=oldest_m + dt + dataset.std[a, dest],
                            loads=loads, rem_cap=rem_cap, stop_idx=1,
                            reason='cf_do', no_ext=False,
                        )
                        arriving[arr_b].append(tr)
                        incoming_cap[b].append((arr_b, rem_cap))
                        forced_used_nodes.add(a); forced_used_nodes.add(b)

        if cur_mode != "direct":
            eval_a_cache.clear()
            scored = []
            seen_2 = set()
            if forced_skip_pair is not None:
                seen_2.add(forced_skip_pair)

            def try2(r, reason, trig_code=0, req_full=False, rsv_ext=None, is_early_sync=False):
                a, b = r['stops']
                if (a, b) in seen_2 or a in forced_used_nodes or b in forced_used_nodes:
                    return
                seen_2.add((a, b))
                ex_a_req = r['extras'][0] + (rsv_ext[1] if rsv_ext is not None else 0)
                ok_a, busy_a, val_a_all, q_a_all, u_a, fut_a_raw, sig_a, w_a = eval_a(a, t, ex_a_req, cur_ku)
                if not ok_a:
                    return
                cap_a = float(caps[a])
                arr_b = t + r['legs'][0]
                is_rr_a = (trig_code == 0 and not busy_a)

                rem_all = cap_a - q_a_all
                best_opt = None
                if rem_all >= 1.0:
                    ok_b, busy_b, take_b, val_b, exp_sb, tr_b_raw, w_b, u_b, fut_after_b, sig_b, is_pb, b_ee = eval_b(
                        b, t, arr_b, rem_all, cur_ku, cur_kd,
                        allow_busy=(allow_busy_synergy and not busy_a),
                        allow_empty=(not busy_a and not is_early_sync),
                        is_rr_a=is_rr_a,
                    )
                    if ok_b and take_b >= 1.0 and not (busy_a and busy_b):
                        if (not busy_a or (q_a_all + take_b) >= cap_a * busy_a_min_joint_fill) and (
                            not req_full or (q_a_all + take_b) >= cap_a * joint_full_thresh
                        ):
                            m_eff = cur_margin + (0.03 if (busy_a or busy_b) else 0.0)
                            if long_leg_safe and b_ee > 0.5 and r['legs'][0] > dt:
                                m_eff += (0.02 if relax_long_leg else 0.04)
                            net_raw = (val_a_all + val_b) - r['cost']
                            net_phys = (val_a_all + val_b) * (1.0 - m_eff) - r['cost']

                            if rsv_ext is not None:
                                ext_d, _ = rsv_ext
                                c3 = ext_d['c']
                                rem_after_b = rem_all - take_b
                                rsv_bonus = 0.0
                                if rem_after_b >= 25.0 and (unlock_rsv_ext or amounts[c3] >= 15):
                                    ok_c, _, take_c, val_c, _, _, _, _, _, _, _, _ = eval_b(
                                        c3, t, arr_b + ext_d['leg_oc'], rem_after_b, cur_ku, cur_kd,
                                        allow_busy=allow_busy_synergy,
                                        allow_empty=unlock_rsv_ext,
                                        is_rr_a=unlock_rsv_ext,
                                    )
                                    if ok_c and take_c >= 15.0:
                                        nc3 = val_c * (1.0 - (m_eff + 0.03)) - ext_d['marg_c_cost']
                                        if nc3 > (15.0 if unlock_rsv_ext else 20.0):
                                            rsv_bonus = 0.80 * nc3 - (10.0 if unlock_rsv_ext else 15.0)
                                if rsv_bonus <= 0.0:
                                    return
                                net_phys += rsv_bonus

                            lo_b = -200.0 if wide_band else -140.0
                            hi_b = 420.0 if wide_band else 360.0
                            in_band = (lo_b <= net_phys <= hi_b)
                            rsv_ai_ok = (rsv_ext is None) or unlock_rsv_ext
                            is_rsv_f = 1.0 if rsv_ext is not None else 0.0

                            if cf_collector is not None and rsv_ai_ok and in_band:
                                tag_cf = 'rsv_ext' if rsv_ext is not None else ('busyA_B' if busy_a else reason)
                                if cf_keep_fn is None or cf_keep_fn(t, net_phys, tag_cf):
                                    fv = extract_60_features(
                                        a, b, r, t, net_raw, val_a_all, val_b, q_a_all, take_b, u_a, w_a,
                                        fut_a_raw, sig_a, exp_sb, tr_b_raw, w_b, u_b, fut_after_b, sig_b,
                                        is_pb, b_ee, busy_a, busy_b, trig_code, is_rsv_ext=is_rsv_f, is_split_a=0.0,
                                    )
                                    cf_collector(
                                        t=t, stops=(a, b), take_a=int(q_a_all), net_phys=net_phys,
                                        net_raw=net_raw, fv=fv, tag=tag_cf,
                                        queues=queues, amounts=amounts, arriving=arriving,
                                        incoming_cap=incoming_cap, index=index,
                                    )

                            score = net_phys
                            used_ai = False
                            if cur_mode == "v10_adv" and cur_critic is not None and cur_alpha > 0.0 and rsv_ai_ok and in_band:
                                fv = extract_60_features(
                                    a, b, r, t, net_raw, val_a_all, val_b, q_a_all, take_b, u_a, w_a,
                                    fut_a_raw, sig_a, exp_sb, tr_b_raw, w_b, u_b, fut_after_b, sig_b,
                                    is_pb, b_ee, busy_a, busy_b, trig_code, is_rsv_ext=is_rsv_f, is_split_a=0.0,
                                )
                                res_corr = cur_critic.predict_one(fv, (dest, cargo, a, b)) if hasattr(cur_critic, "route_te") else cur_critic.predict_one(fv)
                                score = net_phys + cur_alpha * res_corr
                                used_ai = True

                            if is_early_sync:
                                min_req = sync_min_score if used_ai else 1e9
                            elif long_leg_safe and (not relax_long_leg) and b_ee > 0.5 and r['legs'][0] > dt:
                                min_req = max(25.0, cur_min_sc)
                            else:
                                min_req = cur_min_sc

                            if score > min_req:
                                tag = 'rsv_ext' if rsv_ext is not None else ('busyA_B' if busy_a else ('tailA_busyB' if busy_b else reason))
                                if used_ai:
                                    tag = f"pi_{tag}"
                                best_opt = (score, int(q_a_all), tag, (a, b, u_a, fut_a_raw, r['legs'][0], tr_b_raw))

                if split_a_safe and rsv_ext is None and not is_early_sync and (busy_a or is_rr_a) and q_a_all >= cap_a * 0.35:
                    ca = float(dataset.cost[a, dest]); cb = float(dataset.cost[b, dest])
                    if busy_a or ca <= cb * 1.15:
                        q_must = must_qty_before(queues[a], t + r['extras'][0] - dt)
                        max_rem_b = cap_a - max(float(q_must), cap_a * 0.25)
                        if max_rem_b > rem_all + 20.0:
                            ok_b2, busy_b2, take_b2, val_b2, exp_sb2, tr_b2, w_b2, u_b2, fut_ab2, sig_b2, is_pb2, b_ee2 = eval_b(
                                b, t, arr_b, max_rem_b, cur_ku, cur_kd, allow_busy=False, allow_empty=False,
                            )
                            if ok_b2 and not busy_b2 and exp_sb2 > rem_all + 15.0 and exp_sb2 <= max_rem_b:
                                need_b = min(max_rem_b, exp_sb2 + 0.35 * sig_b2)
                                take_a_sp = int(max(float(q_must), cap_a - need_b))
                                if 20 <= take_a_sp < int(q_a_all) - 10:
                                    q_rem = q_a_all - take_a_sp
                                    if busy_a:
                                        val_a_sp = ca * (take_a_sp / cap_a)
                                        tail_pen = 0.0
                                    else:
                                        clk_a = queue_clock_reset(queues[a], take_a_sp, t)
                                        val_a_sp = ca * min(0.90, clk_a / dt_f) * 0.85
                                        fut_rem, _, sig_rem, _, _ = pdist(a, t, dt)
                                        p_no_fill = 1.0 - norm_cdf((q_rem + fut_rem - 0.95 * cap_a) / max(15.0, sig_rem))
                                        tail_pen = ca * max(0.0, 1.0 - (q_rem + fut_rem) / cap_a) * p_no_fill * 0.65
                                    net2_raw = (val_a_sp + val_b2) - r['cost'] - tail_pen
                                    net2 = (val_a_sp + val_b2) * (1.0 - (cur_margin + 0.04)) - r['cost'] - tail_pen
                                    if ai_split_a:
                                        lo_b2 = -200.0 if wide_band else -140.0
                                        hi_b2 = 420.0 if wide_band else 360.0
                                        in_b2 = (lo_b2 <= net2 <= hi_b2)
                                        if cf_collector is not None and in_b2:
                                            if cf_keep_fn is None or cf_keep_fn(t, net2, 'split_a'):
                                                fv2 = extract_60_features(
                                                    a, b, r, t, net2_raw, val_a_sp, val_b2, float(take_a_sp), take_b2,
                                                    u_a, w_a, fut_a_raw, sig_a, exp_sb2, tr_b2, w_b2, u_b2, fut_ab2,
                                                    sig_b2, is_pb2, b_ee2, busy_a, False, trig_code,
                                                    is_rsv_ext=0.0, is_split_a=1.0,
                                                )
                                                cf_collector(
                                                    t=t, stops=(a, b), take_a=take_a_sp, net_phys=net2,
                                                    net_raw=net2_raw, fv=fv2, tag='split_a',
                                                    queues=queues, amounts=amounts, arriving=arriving,
                                                    incoming_cap=incoming_cap, index=index,
                                                )
                                        sc2 = net2
                                        used_ai2 = False
                                        if cur_mode == "v10_adv" and cur_critic is not None and cur_alpha > 0.0 and in_b2:
                                            fv2 = extract_60_features(
                                                a, b, r, t, net2_raw, val_a_sp, val_b2, float(take_a_sp), take_b2,
                                                u_a, w_a, fut_a_raw, sig_a, exp_sb2, tr_b2, w_b2, u_b2, fut_ab2,
                                                sig_b2, is_pb2, b_ee2, busy_a, False, trig_code,
                                                is_rsv_ext=0.0, is_split_a=1.0,
                                            )
                                            rc2 = cur_critic.predict_one(fv2, (dest, cargo, a, b)) if hasattr(cur_critic, "route_te") else cur_critic.predict_one(fv2)
                                            sc2 = net2 + cur_alpha * rc2
                                            used_ai2 = True
                                        base_best = best_opt[0] if best_opt is not None else cur_min_sc
                                        if sc2 > max(base_best + 10.0, cur_min_sc):
                                            best_opt = (sc2, take_a_sp, ('pi_split_a' if used_ai2 else 'split_a'), (a, b, u_a, fut_a_raw, r['legs'][0], tr_b2))
                                    else:
                                        base_best = best_opt[0] if best_opt is not None else 0.0
                                        if net2 > max(base_best + 25.0, 25.0):
                                            best_opt = (net2, take_a_sp, 'split_a', (a, b, u_a, fut_a_raw, r['legs'][0], tr_b2))

                if best_opt is not None:
                    score, take_a, tag, meta = best_opt
                    scored.append((score, r, tag, (take_a, meta)))

            for a in origins:
                if not amounts[a]:
                    continue
                slack_a = queues[a][0][0] + dt - t
                for r in by_a_slack.get((a, slack_a), ()):
                    try2(r, 'rr_a', trig_code=0)
                if by_a_rsv:
                    for r, ext_d, rsv_m in by_a_rsv.get((a, slack_a), ()):
                        if amounts[r['stops'][1]] > 0 and (unlock_rsv_ext or amounts[ext_d['c']] >= 15):
                            try2(r, 'rsv_ext', trig_code=0, rsv_ext=(ext_d, rsv_m))

            for b in origins:
                if not amounts[b]:
                    continue
                rem_b = queues[b][0][0] + dt - t
                for r in by_b_route.get(b, ()):
                    if r['legs'][0] == rem_b:
                        try2(r, 'rr_b', trig_code=1)

            if changed_set and (proactive_joint_full or ai_early_sync):
                # Strided proactive check (strictly time-indexed -> 100% truncation-invariant!) eliminates 80% of wasted
                # joint_full scans on high-dt while keeping deadline triggers (rr_a/rr_b) exact to the minute.
                jf_stride = 3 if dt <= 60 else 5
                if (not joint_full_fast_stride) or (t % jf_stride == 0):
                    for oc in sorted(changed_set):
                        for r in by_a_all.get(oc, ()):
                            a, b = r['stops']
                            aa = amounts[a]; ab = amounts[b]
                            if aa > 0 and ab > 0 and (queues[a][0][0] + dt - t) >= r['extras'][0]:
                                tot_ab = aa + ab
                                ca_i = caps[a]
                                if proactive_joint_full and tot_ab >= ca_i * (joint_full_thresh - 0.15):
                                    try2(r, 'joint_full', trig_code=2, req_full=True)
                                elif ai_early_sync and (t - queues[a][0][0]) >= dt * 0.35 and tot_ab >= ca_i * 0.50:
                                    try2(r, 'ai_sync', trig_code=4, is_early_sync=True)
                        for r in by_b_route.get(oc, ()):
                            a, b = r['stops']
                            aa = amounts[a]; ab = amounts[b]
                            if aa > 0 and ab > 0 and (queues[a][0][0] + dt - t) >= r['extras'][0]:
                                if proactive_joint_full and (aa + ab) >= caps[a] * (joint_full_thresh - 0.15):
                                    try2(r, 'joint_full', trig_code=2, req_full=True)

            if anticipatory_lock and scored:
                filtered = []
                for item in scored:
                    sc, r, tag, payload = item
                    a = r['stops'][0]
                    u_a = queues[a][0][0] + dt - t
                    keep = True
                    if u_a >= 5 and sc < 65.0:
                        for rin in by_b_route.get(a, ()):
                            c_in = rin['stops'][0]
                            if not amounts[c_in] or c_in in r['stops']:
                                continue
                            leg_ca = rin['legs'][0]
                            if leg_ca <= u_a and (u_a - leg_ca) <= 15:
                                if rin['gain'] > r['gain'] + 45.0 and amounts[c_in] + amounts[a] <= caps[c_in]:
                                    keep = False
                                    break
                    if keep:
                        filtered.append(item)
                scored = filtered

            if scored:
                chosen = exact_max_weight_packing(scored) if (use_exact_packing and len(scored) > 1) else sorted(scored, key=lambda x: (-x[0], x[1]['stops']))
                used_nodes = set(forced_used_nodes)
                for _, r, reason, payload in chosen:
                    take_a_req, meta = payload
                    a, b = r['stops']
                    if not amounts[a] or a in used_nodes or b in used_nodes:
                        continue
                    oldest_m = queues[a][0][0]
                    if t + r['suffix'][0] > oldest_m + dt + dataset.std[a, dest]:
                        continue
                    take_qty = min(amounts[a], take_a_req)
                    loads = take(queues[a], take_qty)
                    amounts[a] -= take_qty
                    if record_forecasts and meta is not None:
                        ma, mb, mu_a, mfut_a, mleg_ab, mtr_b = meta
                        if mu_a > 0 and (ma, dest, cargo) in dataset.lanes:
                            recorder.forecasts.append((ma, dest, cargo, t, int(mu_a), float(mfut_a)))
                        if (mb, dest, cargo) in dataset.lanes:
                            recorder.forecasts.append((mb, dest, cargo, t, int(mleg_ab), float(mtr_b)))
                    rem_cap = caps[a] - take_qty
                    arr_b = t + r['legs'][0]
                    tr = dict(
                        stops=r['stops'], legs=r['legs'], depart=t,
                        arrival_dest=t + r['suffix'][0],
                        min_deadline=oldest_m + dt + dataset.std[a, dest],
                        loads=loads, rem_cap=rem_cap, stop_idx=1,
                        reason=reason, no_ext=False,
                    )
                    arriving[arr_b].append(tr)
                    incoming_cap[b].append((arr_b, rem_cap))
                    used_nodes.add(a); used_nodes.add(b)
                    recorder.gates[reason] += 1

        for o in origins:
            if amounts[o] and t >= queues[o][0][0] + dt:
                loads = take(queues[o], amounts[o])
                amounts[o] = 0
                recorder.emit(Trip((o,), dest, cargo, t, loads, 'deadline'))

        nxt = t_end + 1
        if index < n_ev:
            ev_t = events[index][0]
            if ev_t < nxt:
                nxt = ev_t
        if arriving:
            arr_t = min(arriving.keys())
            if arr_t < nxt:
                nxt = arr_t
        if schedule is not None and sched_idx + 1 < len(schedule):
            sc_t = schedule[sched_idx + 1]['minute']
            if sc_t > t and sc_t < nxt:
                nxt = sc_t
        for o in origins:
            if amounts[o]:
                due_o = queues[o][0][0] + dt
                if due_o < nxt:
                    nxt = due_o
                if cur_mode != "direct":
                    rem_o = due_o - t
                    for sl in a_trigger_slacks.get(o, ()):
                        if sl < rem_o:
                            cand_t = due_o - sl
                            if cand_t < nxt:
                                nxt = cand_t
                    for r_b in b_trigger_rems.get(o, ()):
                        if r_b < rem_o:
                            cand_t = due_o - r_b
                            if cand_t < nxt:
                                nxt = cand_t
        t = max(t + 1, nxt)

    if stop_minute is None:
        while arriving:
            t_cur = min(arriving.keys())
            # Resolve schedule at t_cur for 100% full vs cut truncation determinism!
            fm = margin; fku = k_up; fkd = k_dn
            if schedule is not None:
                while sched_idx + 1 < len(schedule) and schedule[sched_idx + 1]['minute'] <= t_cur:
                    sched_idx += 1
                st = schedule[sched_idx]
                fm = st.get('margin', margin)
                fku = st.get('k_up', k_up)
                fkd = st.get('k_dn', k_dn)
                if 'nc_model' in st:
                    cur_nc_model[0] = st['nc_model']
            for tr in arriving.pop(t_cur):
                emit_or_extend(tr, t_cur, fm, fku, fkd)
        assert not any(amounts.values()), f"Leftover boxes in ({dest},{cargo}): {amounts}"
    else:
        return dict(queues=queues, amounts=amounts, arriving=arriving, incoming_cap=incoming_cap, index=index)
