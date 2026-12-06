"""Self-contained Neural-OR V13 event-driven dispatch engine.

Core scientific mechanisms (100% strictly causal `<= t` and bit-for-bit truncation invariant):
1. Regime-adaptive busy-origin synergy (`busy_a_min_joint_fill = 0.66` for `dt <= 120`, `0.78` for `dt >= 140`)
   paired with smooth busy-B / Split-B marginal valuation and contention shadow pricing.
2. Asymmetric Newsvendor pickup valuation with exact truncated-normal expectation and exact max-weight disjoint packing.
3. Adaptive action space: safe local split-A on short tiers (`dt <= 60`) and value-gated active 3-stop chains +
   dynamic en-route extensions (up to 4 stops) on high tiers (`dt >= 140`).
4. 88-dim strictly-causal feature interface with lockstep counterfactual rollout hooks (`DO` vs `SKIP`).
"""
from collections import defaultdict, deque
import math
import numpy as np

from simulation.engine import Trip, take
from .primitives import (
    CLS_TO_ID,
    DAY,
    build_ext_table,
    build_route_table_v6,
    build_slack_reserve_map,
    exact_full_route_packing,
    expected_min_normal,
    must_qty_before,
    norm_cdf,
    queue_clock_reset,
    take_eligible_with_min_m,
)

N_FEATURES_V13 = 88
N_EXT_FEATURES_V13 = 28


def build_slack_reserve_map_v13(routes_2, ext_from, dt, max_rsv=28, top_k_per_ab=2):
    """Pruned Top-K 3rd-stop slack reserve table for `A -> B -> C -> D`."""
    by_a_rsv = defaultdict(list)
    for r in routes_2:
        a, b = r['stops']
        ex_a = max(0, r['extras'][0])
        l_ab = r['legs'][0]
        if l_ab >= 220:
            continue
        cands = []
        for ext in ext_from.get(b, ()):
            c = ext['c']
            if c == a or c == b:
                continue
            rsv = ext['extra_oc']
            if rsv <= 0 or rsv > max_rsv:
                continue
            if ex_a + rsv > dt or l_ab + ext['leg_oc'] > 235:
                continue
            if ext['gain'] < 55.0:
                continue
            cands.append((ext['gain'] - 1.5 * rsv, ext, rsv))
        if cands:
            cands.sort(key=lambda x: (-x[0], x[1]['c']))
            for _, ext, rsv in cands[:top_k_per_ab]:
                by_a_rsv[(a, ex_a + rsv)].append((r, ext, rsv))
    return by_a_rsv


def build_group_route_ctx_v13(
    dataset, dest, cargo, dt,
    dynamic_enroute_ext=True,
    slack_reserve=True,
    expanded_rsv=False,
    max_rsv_v13=None,
    top_k_rsv=3,
):
    """Precompute all immutable per-(dest, cargo, dt) route tables once."""
    if max_rsv_v13 is None:
        max_rsv_v13 = min(40, max(24, int(dt * 0.36)))
    origins, routes_2, _, _ = build_route_table_v6(dataset, dest, dt, max_stops=2, max_leg_sum=235)
    ext_from = build_ext_table(dataset, dest, dt, max_leg_sum=235) if dynamic_enroute_ext else {}
    if dynamic_enroute_ext and slack_reserve:
        if expanded_rsv:
            by_a_rsv = build_slack_reserve_map_v13(routes_2, ext_from, dt, max_rsv=max_rsv_v13, top_k_per_ab=top_k_rsv)
        else:
            by_a_rsv = build_slack_reserve_map(routes_2, ext_from, dt)
    else:
        by_a_rsv = {}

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

    r2_by_ab = {r['stops']: r for r in routes_2}
    ext_by_oc = {}
    for o_b, lst in ext_from.items():
        for ext in lst:
            ext_by_oc[(o_b, ext['c'])] = ext

    caps = {o: dataset.capacity(o, cargo) for o in origins}

    return dict(
        origins=origins, routes_2=routes_2, ext_from=ext_from, ext_by_oc=ext_by_oc,
        by_a_rsv=by_a_rsv, by_a_slack=by_a_slack, by_b_route=by_b_route, by_a_all=by_a_all,
        a_trigger_slacks=a_trigger_slacks, b_trigger_rems=b_trigger_rems,
        r2_by_ab=r2_by_ab, caps=caps,
    )


def _predict_critic_mean_std(critic, fv, meta=None):
    if hasattr(critic, "predict_mean_std"):
        return critic.predict_mean_std(fv, meta)
    val = critic.predict_one(fv, meta) if hasattr(critic, "route_te") else critic.predict_one(fv)
    return val, 0.0


def run_group_v13(
    dataset, dest, cargo, events, dt, stats, recorder,
    route_ctx=None,
    margin=0.08,
    k_up=0.50,
    k_dn=0.15,
    sparse_scale=4.0,
    incoming_origin_lock=True,
    lock_ratio=0.50,
    allow_busy_synergy=True,
    busy_a_min_joint_fill=0.66,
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
    split_a_ai_gate=False,
    anticipatory_lock=True,
    unlock_rsv_ext=False,
    wide_band=True,
    smooth_busy_b=True,
    contention_shadow=True,
    use_v10_critic_feats=True,
    use_asym_sig=False,
    eta_b_sig=0.80,
    adv_critic=None,
    adv_alpha=0.0,
    adv_min_score=0.0,
    adv_beta_std=0.0,
    adv_std_knee=0.0,
    ext_critic=None,
    ext_alpha=1.0,
    ext_min_score=0.0,
    ext_beta_std=0.25,
    ext_allow_empty=False,
    schedule=None,
    cf_collector=None,
    cf_keep_fn=None,
    ext_collector=None,
    ext_keep_fn=None,
    joint_full_fast_stride=True,
    init_state=None,
    start_minute=None,
    stop_minute=None,
    force_action_at_start=None,
    record_forecasts=False,
    rsv_v14=False,
    dyn_ext_v14=False,
    split_a_v14=False,
    busy_pair_v14=False,
):
    """Execute one independent `(dest, cargo)` group using Neural-OR V13 engine."""
    if route_ctx is None:
        route_ctx = build_group_route_ctx_v13(
            dataset, dest, cargo, dt,
            dynamic_enroute_ext=dynamic_enroute_ext,
            slack_reserve=slack_reserve,
            expanded_rsv=bool(slack_reserve and (rsv_v14 or dt < 140)),
        )

    origins = route_ctx["origins"]
    ext_from = route_ctx["ext_from"]
    ext_by_oc = route_ctx["ext_by_oc"]
    by_a_rsv = route_ctx["by_a_rsv"] if slack_reserve else {}
    by_a_slack = route_ctx["by_a_slack"]
    by_b_route = route_ctx["by_b_route"]
    by_a_all = route_ctx["by_a_all"]
    a_trigger_slacks = route_ctx["a_trigger_slacks"]
    b_trigger_rems = route_ctx["b_trigger_rems"]
    r2_by_ab = route_ctx["r2_by_ab"]
    caps = route_ctx["caps"]

    cls_id = CLS_TO_ID.get(cargo, 0.5)
    dt_f = max(1.0, float(dt))
    has_v10_sig = hasattr(stats, "lane_v10_signals")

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
    has_asym_pdist = hasattr(stats, "predict_dist_asym")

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
            if has_asym_pdist:
                v = stats.predict_dist_asym(o, dest, cargo, t, h, cur_nc_model[0])
            else:
                r5 = stats.predict_dist(o, dest, cargo, t, h, cur_nc_model[0])
                v = (r5[0], r5[1], r5[2], r5[3], r5[4], r5[2] * 0.90, r5[2])
            pred_cache[key] = v
        return v[0], v[1], v[2], v[3], v[4]

    def pdist_asym(o, t, h):
        if h <= 0:
            return 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0
        if cache_t[0] != t:
            pred_cache.clear()
            eval_a_cache.clear()
            cache_t[0] = t
        key = (o, h)
        v = pred_cache.get(key)
        if v is None:
            if has_asym_pdist:
                v = stats.predict_dist_asym(o, dest, cargo, t, h, cur_nc_model[0])
            else:
                r5 = stats.predict_dist(o, dest, cargo, t, h, cur_nc_model[0])
                v = (r5[0], r5[1], r5[2], r5[3], r5[4], r5[2] * 0.90, r5[2])
            pred_cache[key] = v
        return v

    def eval_a(a, t, extra_a, base_ku):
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
        fut_raw, _, fut_sig_sym, fut_pz, _, _, fut_sig_up = pdist_asym(a, t, int(u_af))
        fut_sig = fut_sig_up if use_asym_sig else fut_sig_sym
        ca = float(dataset.cost[a, dest])
        if u_af <= 0.0:
            res = (True, False, ca, q_tot, 0.0, 0.0, 0.0, w_a)
            eval_a_cache[a] = res
            return res

        fut_up = fut_raw + base_ku * fut_sig
        pz_u = min(fut_pz, math.exp(-fut_up / max(4.0, sparse_scale * 2.5))) if base_ku > 0.0 else fut_pz
        p_emp = 0.5 * pz_u + 0.5 * (math.exp(-fut_up / sparse_scale) if sparse_scale > 0 else 0.0)
        p_full = norm_cdf((q_tot + fut_up - 0.95 * cap_a) / max(15.0, fut_sig))
        tail_eff = min(1.0, (w_a + u_af * p_emp) / dt_f)
        vol_eff = min(1.0, q_tot / cap_a)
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

    def eval_b(o, t, arr_o, rem_cap, base_ku, base_kd, allow_busy=False, allow_empty=True, is_rr_a=False):
        if rem_cap < 1.0:
            return False, False, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0
        cap_o = float(caps[o])
        co = float(dataset.cost[o, dest])
        amt_o = float(amounts[o])
        travel = arr_o - t
        inc_o = incoming_before(o, t, arr_o)
        tr_raw, _, tr_sig_sym, _, _, tr_sig_dn, _ = pdist_asym(o, t, travel)
        tr_sig = (tr_sig_dn * eta_b_sig) if use_asym_sig else tr_sig_sym
        tr_dn = max(0.0, tr_raw - base_kd * tr_sig)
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
            fut_after_up = fut_after_raw + base_ku * sig_after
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
                return False, False, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0
            if long_leg_safe and is_rr_a:
                t_clear = queues[o][0][0] + dt if b_exp else t
                w_start = max(t_clear, arr_o - dt)
                w_post = float(arr_o - w_start)
                if w_post < 18.0:
                    return False, False, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0
                pre_h = max(0, int(w_start - t))
                pre_raw, _, pre_sig, _, _ = pdist(o, t, pre_h) if pre_h > 0 else (0.0, 0.0, 0.0, 1.0, 0.0)
                mu_post = max(0.0, tr_raw - pre_raw)
                sig_post = math.sqrt(max(25.0, tr_sig * tr_sig - pre_sig * pre_sig)) if tr_sig > pre_sig else 15.0
                kd_ll = max(0.45, base_kd + 0.30)
                exp_stock = max(0.0, mu_post - kd_ll * sig_post - inc_o)
                sig_stock = sig_post
                avg_r = max(0.05, stats.lane_avg_rate_per_min(o, dest, cargo, t, days=7))
                est_gap = min(w_post * 0.45, 20.0 / avg_r)
                w_eff = max(5.0, min(dt_f, w_post - est_gap))
                u_after = max(0.0, dt_f - w_eff)
                tot_raw, _, tot_sig, _, _ = pdist(o, t, int(travel + u_after))
                sig_after = math.sqrt(max(25.0, tot_sig * tot_sig - tr_sig * tr_sig)) if tot_sig > tr_sig else 15.0
                fut_after_raw = max(0.0, tot_raw - tr_raw)
                fut_after_up = fut_after_raw + base_ku * sig_after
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
                fut_after_up = fut_after_raw + base_ku * sig_after
                clock_shift = w_eff * min(1.0, rem_cap / max(1.0, exp_stock))

        if exp_stock < 1.0:
            return False, False, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0

        if trunc_normal_pickup and sig_stock > 1.0:
            take_o = expected_min_normal(rem_cap, exp_stock, sig_stock)
            p_clear_b = norm_cdf((rem_cap - exp_stock) / max(10.0, sig_stock))
        else:
            take_o = min(rem_cap, exp_stock)
            p_clear_b = 1.0 if exp_stock <= rem_cap + 0.5 else 0.0

        if take_o < 1.0:
            return False, False, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0

        p_full_b = norm_cdf((exp_stock + fut_after_up - 0.95 * cap_o) / max(15.0, math.hypot(sig_stock, sig_after)))
        if p_full_b >= 0.75:
            if not allow_busy:
                return False, True, 0.0, 0.0, exp_stock, tr_raw, w_eff, u_after, fut_after_raw, sig_stock, 0.0, 1.0 if (b_empty or b_exp) else 0.0, 0.0
            mu_dt_b, _, _, _, _ = pdist(o, t, dt)
            if not smooth_busy_b:
                if mu_dt_b < cap_o * 0.65:
                    return False, True, 0.0, 0.0, exp_stock, tr_raw, w_eff, u_after, fut_after_raw, sig_stock, 0.0, 1.0 if (b_empty or b_exp) else 0.0, 0.0
                avail = exp_stock if exp_stock < cap_o * 0.92 else min(exp_stock % cap_o, cap_o * 0.50)
                if avail < 20.0:
                    return False, True, 0.0, 0.0, avail, tr_raw, w_eff, u_after, fut_after_raw, sig_stock, 0.0, 1.0 if (b_empty or b_exp) else 0.0, 0.0
                t_busy = min(rem_cap, avail)
                return True, True, t_busy, 0.95 * co * (t_busy / cap_o), avail, tr_raw, w_eff, u_after, fut_after_raw, sig_stock, 1.0, 1.0 if (b_empty or b_exp) else 0.0, 0.0
            else:
                is_split_b = 1.0 if mu_dt_b < cap_o * 0.65 else 0.0
                avail = exp_stock if exp_stock < cap_o * 0.92 else min(exp_stock % cap_o, cap_o * 0.55)
                if avail < 15.0:
                    return False, True, 0.0, 0.0, avail, tr_raw, w_eff, u_after, fut_after_raw, sig_stock, 0.0, 1.0 if (b_empty or b_exp) else 0.0, is_split_b
                t_busy = min(rem_cap, avail)
                busy_fac = 0.95 if mu_dt_b >= cap_o * 0.65 else (0.78 + 0.17 * min(1.0, mu_dt_b / max(1.0, 0.65 * cap_o)))
                return True, True, t_busy, busy_fac * co * (t_busy / cap_o), avail, tr_raw, w_eff, u_after, fut_after_raw, sig_stock, 1.0, 1.0 if (b_empty or b_exp) else 0.0, is_split_b

        p_emp_after = math.exp(-fut_after_up / sparse_scale) if sparse_scale > 0 else 0.0
        clear_eff = min(1.0, (w_eff + u_after * p_emp_after) / dt_f)
        part_eff = min(0.90, clock_shift / dt_f) * 0.85
        vol_eff = min(1.0, take_o / cap_o)
        tail_val_eff = p_clear_b * clear_eff + (1.0 - p_clear_b) * part_eff
        eff = (1.0 - p_full_b) * tail_val_eff + p_full_b * (0.95 * vol_eff)

        if b_empty or b_exp:
            eff *= (0.82 if (long_leg_safe and is_rr_a) else 0.85) * (1.0 - math.exp(-exp_stock / 16.0))

        is_part = 1.0 if p_clear_b < 0.5 else 0.0
        return True, False, take_o, co * eff, exp_stock, tr_raw, w_eff, u_after, fut_after_raw, sig_stock, is_part, 1.0 if (b_empty or b_exp) else 0.0, 0.0

    def extract_88_features(
        a, b, r, t, net_raw, val_a, val_b, q_a, take_b, u_a, w_a, fut_a_raw, sig_a,
        exp_sb, tr_b_raw, w_b, u_b, fut_after_b, sig_b, is_pb, b_ee, busy_a, busy_b,
        trig_code, is_rsv_ext=0.0, is_split_a=0.0, is_split_b=0.0,
        rsv_bonus=0.0, c3_val=0.0, c3_take_ratio=0.0, c3_emp=0.0,
    ):
        """88-dim strictly-causal feature vector."""
        ca = float(dataset.cost[a, dest])
        cb = float(dataset.cost[b, dest])
        cab = float(dataset.cost[a, b])
        cap_a = float(caps[a])
        cap_b = float(caps[b])
        u5_a, u15_a, dwip_a = stats.lane_wip_and_u15(a, dest, cargo, t)
        u5_b, u15_b, dwip_b = stats.lane_wip_and_u15(b, dest, cargo, t)
        rate_a_dt = stats.lane_avg_rate_per_min(a, dest, cargo, t, days=7) * dt_f
        rate_b_dt = stats.lane_avg_rate_per_min(b, dest, cargo, t, days=7) * dt_f
        mu_dt_a, med_dt_a, sig_dt_a, _, _ = pdist(a, t, dt)
        mu_dt_b, med_dt_b, _, _, _ = pdist(b, t, dt)
        amt_b = float(amounts[b])
        leg_ab = r['legs'][0]
        inc_b = incoming_before(b, t, t + leg_ab)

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
        comp_g = 0.0
        urg_comp_cnt = 0
        due_b_cur = (queues[b][0][0] + dt) if amt_b > 0 else (t + leg_ab)
        for rb2 in by_b_route.get(b, ()):
            a2 = rb2['stops'][0]
            if a2 != a and amounts[a2] > 0:
                u_a2 = queues[a2][0][0] + dt - t
                sl_a2 = u_a2 - rb2['extras'][0]
                if contention_shadow and 0 <= sl_a2 <= 20:
                    urg_comp_cnt += 1
                    g_eff = rb2['gain'] * (1.0 if sl_a2 <= 6 else 0.80)
                    if g_eff > comp_g:
                        comp_g = g_eff
                if sl_a2 >= 0 and t + rb2['legs'][0] <= due_b_cur:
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

        rem_b_now = float(max(0, queues[b][0][0] + dt - t)) if amt_b > 0 else float(dt)
        b_urg = rem_b_now / dt_f
        a_head_conc = float(queues[a][0][1]) / max(1.0, q_a) if queues[a] else 1.0

        tod_rad = 2.0 * math.pi * ((t - stats.day0) % DAY) / DAY
        fut_a_z = (q_a + fut_a_raw - 0.95 * cap_a) / max(15.0, sig_a)
        fut_b_z = (exp_sb + fut_after_b - 0.95 * cap_b) / max(15.0, sig_b)

        slack_a_m = max(0.0, u_a - float(r['extras'][0]))
        slack_a_ratio = slack_a_m / dt_f
        u_b_arr_slack = (rem_b_now - float(leg_ab)) / dt_f if amt_b > 0 else 1.0
        if slack_a_m >= 1.0:
            mu_sl_a, _, sig_sl_a, _, _ = pdist(a, t, int(slack_a_m))
            p_a_full_wait = norm_cdf((q_a + mu_sl_a - 0.95 * cap_a) / max(15.0, sig_sl_a))
        else:
            p_a_full_wait = 0.0
        p_b_over_arr = norm_cdf((amt_b + tr_b_raw - 0.98 * cap_b) / max(15.0, sig_b))
        if contention_shadow:
            shadow_gap = (r['gain'] - comp_g) / 200.0
            urg_comp_b = min(5.0, float(urg_comp_cnt)) / 5.0
        else:
            comp_g = 0.0
            shadow_gap = r['gain'] / 200.0
            urg_comp_b = 0.0
        alt_a_gap = (r['gain'] - best_alt_a_gain) / 200.0
        nc_active_f = 1.0 if cur_nc_model[0] is not None else 0.0
        rem_cap_after_b = max(0.0, cap_a - q_a - take_b) / cap_a

        if use_v10_critic_feats and has_v10_sig:
            ez15_a, ez60_a, zhr_a, _, ub0_a, ub2_a, od15_a = stats.lane_v10_signals(a, dest, cargo, t)
            ez15_b, ez60_b, zhr_b, _, ub0_b, ub2_b, od15_b = stats.lane_v10_signals(b, dest, cargo, t)
            slot69 = 0.0
            v10_a = (ez15_a, ez60_a, zhr_a, ub0_a / cap_a, ub2_a / cap_a, max(-3.0, min(3.0, od15_a / (cap_a * 2.0))))
            v10_b = (ez15_b, ez60_b, zhr_b, ub0_b / cap_b, ub2_b / cap_b, max(-3.0, min(3.0, od15_b / (cap_b * 2.0))))
        else:
            pz_ua = pdist(a, t, int(u_a))[3] if u_a >= 1.0 else 1.0
            pz_trb = pdist(b, t, int(leg_ab))[3]
            nc_m = cur_nc_model[0]
            lsm = nc_m.get("lane_sig_mult") if isinstance(nc_m, dict) else None
            lm_a = lsm.get((a, dest, cargo), 1.0) if lsm else 1.0
            lm_b = lsm.get((b, dest, cargo), 1.0) if lsm else 1.0
            vol_surplus = (ca * (q_a / cap_a) + cb * (take_b / cap_b) - r['cost']) / 200.0
            n_orig_f = float(len(origins)) / 20.0
            hub_act_f = sum(1 for o_i in origins if amounts[o_i] > 0) / max(1.0, float(len(origins)))
            ext_b_pot = 0.0
            if (cap_a - q_a - take_b) >= 25.0 and is_rsv_ext < 0.5:
                est_sl_b = min(slack_a_m, max(0.0, rem_b_now - float(leg_ab)) if amt_b > 0 else dt_f)
                if est_sl_b > 0.0:
                    for ext_c in ext_from.get(b, ()):
                        c_nd = ext_c['c']
                        if c_nd != a and ext_c['extra_oc'] <= est_sl_b and leg_ab + ext_c['leg_oc'] <= 235:
                            ep = ext_c['gain'] * min(1.0, float(amounts[c_nd]) / 35.0)
                            if ep > ext_b_pot:
                                ext_b_pot = ep
            slot69 = cap_a / 400.0
            v10_a = (
                cap_b / 400.0,
                cb / max(1.0, cap_b),
                vol_surplus,
                pz_ua,
                (med_dt_a / max(1.0, mu_dt_a)) if mu_dt_a >= 1.0 else 1.0,
                lm_a - 1.0,
            )
            v10_b = (
                pz_trb,
                (med_dt_b / max(1.0, mu_dt_b)) if mu_dt_b >= 1.0 else 1.0,
                lm_b - 1.0,
                n_orig_f,
                hub_act_f,
                ext_b_pot / 200.0,
            )

        return np.array([
            net_raw / 200.0, val_a / max(1.0, ca), val_b / max(1.0, cb),
            r['cost'] / 400.0, r['gain'] / 200.0, r['detour_cost'] / max(1.0, cb),
            cab / max(1.0, ca), ca / max(1.0, cap_a), leg_ab / dt_f, r['extras'][0] / dt_f,
            1.0 if trig_code == 0 else 0.0, 1.0 if trig_code == 1 else 0.0,
            1.0 if trig_code == 2 else 0.0, 1.0 if trig_code == 4 else 0.0,
            1.0 if busy_a else 0.0, 1.0 if busy_b else 0.0,
            (q_a + take_b) / cap_a, w_a / dt_f, u_a / dt_f, q_a / cap_a,
            fut_a_raw / cap_a, sig_a / cap_a, max(-5.0, min(5.0, fut_a_z)),
            u5_a / cap_a, u15_a / cap_a, dwip_a / cap_a, min(3.0, rate_a_dt / cap_a),
            w_b / dt_f, u_b / dt_f, amt_b / cap_b, exp_sb / cap_b, sig_b / cap_b,
            fut_after_b / cap_b, max(-5.0, min(5.0, fut_b_z)),
            u5_b / cap_b, u15_b / cap_b, dwip_b / cap_b, min(3.0, rate_b_dt / cap_b),
            is_pb, b_ee, best_alt_a_gain / 200.0, n_alt_a / 5.0,
            best_alt_b_gain / 200.0, best_in_a_gain / 200.0, n_active_in_b / 5.0,
            inc_b / cap_b, math.sin(tod_rad), math.cos(tod_rad), cls_id,
            min(3.0, mu_dt_a / cap_a), sig_dt_a / cap_a, min(3.0, mu_dt_b / cap_b),
            best_alt_a_fill, best_alt_b_fill, b_urg, a_head_conc,
            best_in_a_fill, best_in_a_slack, is_rsv_ext, is_split_a,
            slack_a_ratio, max(-1.0, min(2.0, u_b_arr_slack)),
            p_a_full_wait, p_b_over_arr, comp_g / 200.0, shadow_gap, urg_comp_b,
            alt_a_gap, is_split_b, slot69, rsv_bonus / 200.0,
            c3_val / 400.0, c3_take_ratio, c3_emp, rem_cap_after_b, nc_active_f,
            v10_a[0], v10_a[1], v10_a[2], v10_a[3], v10_a[4], v10_a[5],
            v10_b[0], v10_b[1], v10_b[2], v10_b[3], v10_b[4], v10_b[5],
        ], dtype=np.float64)

    def extract_ext_features(
        o_cur, c, ext, t_cur, tr, rem_c, slack_onboard, cum_leg,
        take_c, val_c, exp_sc, tr_c_raw, w_c, u_c, fut_after_c, sig_c, is_pc, c_ee, busy_c, net_ext_phys,
    ):
        """28-dim strictly-causal feature vector for en-route extension."""
        cap_c = float(caps[c])
        cc = float(dataset.cost[c, dest])
        amt_c = float(amounts[c])
        arr_c = t_cur + ext['leg_oc']
        inc_c = incoming_before(c, t_cur, arr_c)
        rem_c_now = float(max(0, queues[c][0][0] + dt - t_cur)) if amt_c > 0 else float(dt)
        u5_c, u15_c, dwip_c = stats.lane_wip_and_u15(c, dest, cargo, t_cur)
        if has_v10_sig:
            ez15_c, ez60_c, zhr_c, _, _, _, _ = stats.lane_v10_signals(c, dest, cargo, t_cur)
        else:
            ez15_c, ez60_c, zhr_c = 0.0, 0.0, 0.0
        comp_c = 0.0
        for rc2 in by_b_route.get(c, ()):
            a2 = rc2['stops'][0]
            if a2 not in tr['stops'] and amounts[a2] > 0:
                sl2 = queues[a2][0][0] + dt - t_cur - rc2['extras'][0]
                if 0 <= sl2 <= 20 and rc2['gain'] > comp_c:
                    comp_c = rc2['gain']
        tod_rad = 2.0 * math.pi * ((t_cur - stats.day0) % DAY) / DAY
        return np.array([
            net_ext_phys / 200.0,
            (val_c - ext['marg_c_cost']) / 200.0,
            val_c / max(1.0, cc),
            ext['marg_c_cost'] / max(1.0, cc),
            ext['gain'] / 200.0,
            ext['leg_oc'] / dt_f,
            ext['extra_oc'] / dt_f,
            slack_onboard / dt_f,
            (slack_onboard - ext['extra_oc']) / dt_f,
            cum_leg / 235.0,
            rem_c / cap_c,
            take_c / cap_c,
            amt_c / cap_c,
            exp_sc / cap_c,
            tr_c_raw / cap_c,
            sig_c / cap_c,
            w_c / dt_f,
            u_c / dt_f,
            fut_after_c / cap_c,
            is_pc,
            c_ee,
            1.0 if busy_c else 0.0,
            rem_c_now / dt_f,
            inc_c / cap_c,
            comp_c / 200.0,
            ez15_c,
            u15_c / cap_c,
            math.sin(tod_rad) if len(tr['stops']) == 2 else -2.0,
        ], dtype=np.float64)

    def emit_or_extend(
        tr, t_cur, cur_margin, ku_use, kd_use,
        cur_ext_critic=None, cur_ext_alpha=1.0,
        in_flush=False, forced_ext_action=None, tr_pos=0,
    ):
        si = tr['stop_idx']
        stops = tr['stops']
        legs = tr['legs']
        o = stops[si]
        rsv_inc = tr.pop('rsv_inc', None)
        if rsv_inc is not None:
            rc_node, rc_at, rc_sc = rsv_inc
            lst_rc = incoming_cap.get(rc_node)
            if lst_rc:
                for idx_rc, item_rc in enumerate(lst_rc):
                    if item_rc[0] == rc_at and abs(item_rc[1] - rc_sc) <= 1e-9:
                        lst_rc.pop(idx_rc)
                        break
        if incoming_cap[o]:
            incoming_cap[o] = [(at, sc) for at, sc in incoming_cap[o] if at > t_cur]
        min_m = tr['arrival_dest'] - dt - dataset.std[o, dest]
        if tr['rem_cap'] > 0 and amounts[o] > 0:
            picked, got, oldest_m = take_eligible_with_min_m(queues[o], tr['rem_cap'], min_m)
            if got > 0:
                tr['loads'].extend(picked)
                tr['rem_cap'] -= got
                amounts[o] -= got
                if o == tr.get('reserved_extension'):
                    recorder.gates['rsv_ext_loaded'] += 1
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

        if forced_ext_action is not None:
            f_kind, f_c = forced_ext_action
            if f_kind == "EXT_SKIP":
                recorder.emit(Trip(tr['stops'], dest, cargo, tr['depart'], tr['loads'], tr['reason']))
                return
            elif f_kind == "EXT_DO":
                ext_f = ext_by_oc.get((o, f_c))
                if ext_f is not None:
                    arr_c = t_cur + ext_f['leg_oc']
                    tr['stops'] = stops + (f_c,)
                    tr['legs'] = legs + (ext_f['leg_oc'],)
                    tr['arrival_dest'] += ext_f['extra_oc']
                    tr['stop_idx'] = len(stops)
                    if not tr['reason'].endswith('+ext'):
                        tr['reason'] = tr['reason'] + '+ext'
                    arriving[arr_c].append(tr)
                    incoming_cap[f_c].append((arr_c, tr['rem_cap']))
                    recorder.gates['dyn_ext'] += 1
                    return

        reserve_stop = tr.pop('reserve_stop', None)
        min_rem_ext = 20 if dyn_ext_v14 else 25
        if dynamic_enroute_ext and tr['rem_cap'] >= min_rem_ext and len(stops) < max_dyn_stops and not tr.get('no_ext', False):
            slack_onboard = tr['min_deadline'] - tr['arrival_dest']
            cum_leg = t_cur - tr['depart']
            if slack_onboard > 0 and cum_leg < 235:
                best_ext = None
                rem_c = float(tr['rem_cap'])
                allow_emp_ext = bool(ext_allow_empty and (not in_flush) and (cur_ext_critic is not None or ext_collector is not None))
                for ext in ext_from.get(o, ()):
                    c = ext['c']
                    if reserve_stop is not None and c != reserve_stop:
                        continue
                    if c in stops or ext['extra_oc'] > slack_onboard or cum_leg + ext['leg_oc'] > 235:
                        continue
                    arr_c = t_cur + ext['leg_oc']
                    ok_c, busy_c, take_c, val_c, exp_sc, tr_c_raw, w_c, u_c, fut_ac, sig_c, is_pc, c_ee, _ = eval_b(
                        c, t_cur, arr_c, rem_c, ku_use, kd_use,
                        allow_busy=allow_busy_synergy,
                        allow_empty=allow_emp_ext,
                        is_rr_a=allow_emp_ext,
                    )
                    min_take_c = (12.0 if (dyn_ext_v14 and is_pc < 0.5 and amounts[c] >= 12) else 15.0)
                    if not ok_c or take_c < min_take_c:
                        continue
                    m_ext = cur_margin + ext_margin_add + (0.06 if c_ee > 0.5 else 0.0)
                    net_ext_phys = val_c * (1.0 - m_ext) - ext['marg_c_cost']
                    if dyn_ext_v14 and reserve_stop is None:
                        comp_pen = 0.0
                        for rc2 in by_b_route.get(c, ()):
                            a2 = rc2['stops'][0]
                            if a2 not in stops and amounts[a2] > 0:
                                sl2 = queues[a2][0][0] + dt - t_cur - rc2['extras'][0]
                                if 0 <= sl2 <= 15 and amounts[a2] + amounts[c] <= caps[a2] and rc2['gain'] > ext['gain'] + 45.0:
                                    p_c = 0.55 * (rc2['gain'] - ext['gain'] - 30.0)
                                    if p_c > comp_pen:
                                        comp_pen = p_c
                        net_ext_phys -= comp_pen
                        rem_after_c = rem_c - take_c
                        if len(stops) == 2 and len(stops) + 1 < max_dyn_stops and rem_after_c >= 20.0:
                            sl_c_own = float(queues[c][0][0] + dt - arr_c) if (amounts[c] > 0 and queues[c][0][0] + dt >= arr_c) else 0.0
                            sl_after_c = min(float(slack_onboard - ext['extra_oc']), sl_c_own)
                            if sl_after_c > 0.0 and cum_leg + ext['leg_oc'] < 220:
                                best_nc4 = 0.0
                                for ext4 in ext_from.get(c, ()):
                                    e4 = ext4['c']
                                    if e4 in stops or e4 == c or ext4['extra_oc'] > sl_after_c or cum_leg + ext['leg_oc'] + ext4['leg_oc'] > 235:
                                        continue
                                    arr_e4 = arr_c + ext4['leg_oc']
                                    if amounts[e4] < 15 or queues[e4][0][0] + dt < arr_e4:
                                        continue
                                    ok_e4, _, take_e4, val_e4, *_ = eval_b(
                                        e4, t_cur, arr_e4, rem_after_c, ku_use, kd_use,
                                        allow_busy=allow_busy_synergy, allow_empty=False, is_rr_a=False,
                                    )
                                    if ok_e4 and take_e4 >= 15.0:
                                        nc4 = val_e4 * (1.0 - (m_ext + 0.03)) - ext4['marg_c_cost']
                                        if nc4 > best_nc4:
                                            best_nc4 = nc4
                                if best_nc4 > 15.0:
                                    net_ext_phys += 0.55 * (best_nc4 - 10.0)
                    in_ext_band = (-160.0 <= net_ext_phys <= 420.0)

                    fv_ext = None
                    if ext_collector is not None and (not in_flush) and in_ext_band:
                        if ext_keep_fn is None or ext_keep_fn(t_cur, net_ext_phys, c_ee):
                            fv_ext = extract_ext_features(
                                o, c, ext, t_cur, tr, rem_c, slack_onboard, cum_leg,
                                take_c, val_c, exp_sc, tr_c_raw, w_c, u_c, fut_ac, sig_c, is_pc, c_ee, busy_c, net_ext_phys,
                            )
                            ext_collector(
                                t=t_cur, tr_pos=tr_pos, c_stop=c, net_phys=net_ext_phys,
                                fv=fv_ext, queues=queues, amounts=amounts, arriving=arriving,
                                incoming_cap=incoming_cap, index=index, cur_tr=tr,
                            )

                    sc_ext = net_ext_phys
                    used_ext_ai = False
                    if cur_ext_critic is not None and cur_ext_alpha > 0.0 and in_ext_band:
                        if fv_ext is None:
                            fv_ext = extract_ext_features(
                                o, c, ext, t_cur, tr, rem_c, slack_onboard, cum_leg,
                                take_c, val_c, exp_sc, tr_c_raw, w_c, u_c, fut_ac, sig_c, is_pc, c_ee, busy_c, net_ext_phys,
                            )
                        ec_m, ec_s = _predict_critic_mean_std(cur_ext_critic, fv_ext)
                        sc_ext = net_ext_phys + cur_ext_alpha * ec_m - (ext_beta_std * ec_s if c_ee > 0.5 else 0.0)
                        used_ext_ai = True

                    min_req_e = ext_min_score if used_ext_ai else (25.0 if c_ee > 0.5 else 0.0)
                    if sc_ext > min_req_e and (best_ext is None or sc_ext > best_ext[0]):
                        best_ext = (sc_ext, ext, arr_c, used_ext_ai)

                if best_ext is not None:
                    _, ext, arr_c, used_ext_ai = best_ext
                    c = ext['c']
                    tr['stops'] = stops + (c,)
                    tr['legs'] = legs + (ext['leg_oc'],)
                    tr['arrival_dest'] += ext['extra_oc']
                    tr['stop_idx'] = len(stops)
                    if not tr['reason'].endswith('+ext'):
                        tr['reason'] = tr['reason'] + '+ext'
                    arriving[arr_c].append(tr)
                    incoming_cap[c].append((arr_c, tr['rem_cap']))
                    recorder.gates['pi_dyn_ext' if used_ext_ai else 'dyn_ext'] += 1
                    if reserve_stop is not None:
                        tr['reserved_extension'] = c
                        recorder.gates['rsv_ext_realized'] += 1
                    return

        recorder.emit(Trip(tr['stops'], dest, cargo, tr['depart'], tr['loads'], tr['reason']))

    t = first
    did_force = False
    while t <= t_end:
        cur_mode = "v13_adv" if (adv_critic is not None and adv_alpha > 0.0) else "v13"
        cur_margin = margin
        cur_ku = k_up
        cur_kd = k_dn
        cur_critic = adv_critic
        cur_ext_c = ext_critic
        cur_alpha = adv_alpha
        cur_ext_al = ext_alpha
        cur_min_sc = adv_min_score
        cur_beta_std = adv_beta_std
        cur_std_knee = adv_std_knee
        if schedule is not None:
            while sched_idx + 1 < len(schedule) and schedule[sched_idx + 1]['minute'] <= t:
                sched_idx += 1
            st = schedule[sched_idx]
            cur_mode = st['mode']
            cur_margin = st.get('margin', margin)
            cur_ku = st.get('k_up', k_up)
            cur_kd = st.get('k_dn', k_dn)
            cur_critic = st.get('adv_critic', None)
            cur_ext_c = st.get('ext_critic', ext_critic)
            cur_alpha = st.get('adv_alpha', 0.0)
            cur_ext_al = st.get('ext_alpha', ext_alpha)
            cur_min_sc = st.get('adv_min_score', adv_min_score)
            cur_beta_std = st.get('adv_beta_std', adv_beta_std)
            cur_std_knee = st.get('adv_std_knee', adv_std_knee)
            if 'nc_model' in st:
                cur_nc_model[0] = st['nc_model']

        is_forced_ext_start = (
            force_action_at_start is not None
            and not did_force
            and t == start_minute
            and force_action_at_start[0] in ("EXT_DO", "EXT_SKIP")
        )
        is_forced_main_start = (
            force_action_at_start is not None
            and not did_force
            and t == start_minute
            and force_action_at_start[0] in ("DO", "SKIP")
        )

        changed_set = ()
        if not is_forced_main_start and not is_forced_ext_start:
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
                arr_list = arriving.pop(t)
                for idx_tr, tr in enumerate(arr_list):
                    if ext_collector is not None:
                        arriving[t] = arr_list[idx_tr + 1:]
                    emit_or_extend(
                        tr, t, cur_margin, cur_ku, cur_kd,
                        cur_ext_critic=cur_ext_c, cur_ext_alpha=cur_ext_al,
                        in_flush=False, tr_pos=idx_tr,
                    )
                if t in arriving and not arriving[t]:
                    arriving.pop(t, None)

            if changed_set:
                for o in sorted(changed_set):
                    while amounts[o] >= caps[o]:
                        loads = take(queues[o], caps[o])
                        amounts[o] -= caps[o]
                        recorder.emit(Trip((o,), dest, cargo, t, loads, 'full'))
        elif is_forced_ext_start:
            did_force = True
            f_kind, f_tr_dict, f_c = force_action_at_start
            tr_f = dict(f_tr_dict, loads=list(f_tr_dict["loads"]))
            if f_kind == "EXT_SKIP":
                recorder.emit(Trip(tr_f['stops'], dest, cargo, tr_f['depart'], tr_f['loads'], tr_f['reason']))
            else:
                o_b = tr_f['stops'][tr_f['stop_idx']]
                ext_f = ext_by_oc.get((o_b, f_c))
                if ext_f is not None:
                    arr_c = t + ext_f['leg_oc']
                    tr_f['stops'] = tr_f['stops'] + (f_c,)
                    tr_f['legs'] = tr_f['legs'] + (ext_f['leg_oc'],)
                    tr_f['arrival_dest'] += ext_f['extra_oc']
                    tr_f['stop_idx'] = len(tr_f['stops']) - 1
                    if not tr_f['reason'].endswith('+ext'):
                        tr_f['reason'] = tr_f['reason'] + '+ext'
                    arriving[arr_c].append(tr_f)
                    incoming_cap[f_c].append((arr_c, tr_f['rem_cap']))
                    recorder.gates['dyn_ext'] += 1
                else:
                    recorder.emit(Trip(tr_f['stops'], dest, cargo, tr_f['depart'], tr_f['loads'], tr_f['reason']))
            if t in arriving:
                for tr_rem in arriving.pop(t):
                    emit_or_extend(
                        tr_rem, t, cur_margin, cur_ku, cur_kd,
                        cur_ext_critic=cur_ext_c, cur_ext_alpha=cur_ext_al, in_flush=False,
                    )
            for o in origins:
                while amounts[o] >= caps[o]:
                    loads = take(queues[o], caps[o])
                    amounts[o] -= caps[o]
                    recorder.emit(Trip((o,), dest, cargo, t, loads, 'full'))

        forced_skip_key = None
        forced_used_nodes = set()
        if is_forced_main_start:
            did_force = True
            act_kind, act_stops, act_take = force_action_at_start
            if act_kind == "SKIP":
                forced_skip_key = act_stops
            elif act_kind == "DO":
                a = act_stops[0]
                r_match = r2_by_ab.get(act_stops[:2])
                reserve_stop = act_stops[2] if len(act_stops) == 3 else None
                if r_match is not None and amounts[a] > 0:
                    take_qty = min(amounts[a], act_take)
                    oldest_m = queues[a][0][0]
                    extension = ext_by_oc.get((act_stops[1], reserve_stop))
                    reserve_minutes = extension['extra_oc'] if extension is not None else 0
                    if (reserve_stop is None or extension is not None) and (
                        t + r_match['suffix'][0] + reserve_minutes <= oldest_m + dt + dataset.std[a, dest]
                    ):
                        loads = take(queues[a], take_qty)
                        amounts[a] -= take_qty
                        rem_cap = caps[a] - take_qty
                        arr_b = t + r_match['legs'][0]
                        tr = dict(
                            stops=r_match['stops'], legs=r_match['legs'], depart=t,
                            arrival_dest=t + r_match['suffix'][0],
                            min_deadline=oldest_m + dt + dataset.std[a, dest],
                            loads=loads, rem_cap=rem_cap, stop_idx=1,
                            reason='cf_do', no_ext=False, reserve_stop=reserve_stop,
                        )
                        if rsv_v14 and reserve_stop is not None and extension is not None:
                            est_rc = max(0.0, float(rem_cap) - float(amounts[r_match['stops'][1]]))
                            if est_rc >= 15.0:
                                arr_c_est = arr_b + extension['leg_oc']
                                tr['rsv_inc'] = (reserve_stop, arr_c_est, est_rc)
                                incoming_cap[reserve_stop].append((arr_c_est, est_rc))
                        arriving[arr_b].append(tr)
                        incoming_cap[r_match['stops'][1]].append((arr_b, rem_cap))
                        forced_used_nodes.update(act_stops)

        if cur_mode != "direct":
            eval_a_cache.clear()
            scored = []
            seen_cand = set()

            def try2(r, reason, trig_code=0, req_full=False, rsv_ext=None):
                a, b = r['stops']
                reserve_stop = rsv_ext[0]['c'] if rsv_ext is not None else None
                stops = (a, b) if reserve_stop is None else (a, b, reserve_stop)
                if stops == forced_skip_key or stops in seen_cand or any(o in forced_used_nodes for o in stops):
                    return
                seen_cand.add(stops)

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
                    allow_busy_b_flag = (allow_busy_synergy and (not busy_a or busy_pair_v14))
                    ok_b, busy_b, take_b, val_b, exp_sb, tr_b_raw, w_b, u_b, fut_after_b, sig_b, is_pb, b_ee, is_sb = eval_b(
                        b, t, arr_b, rem_all, cur_ku, cur_kd,
                        allow_busy=allow_busy_b_flag,
                        allow_empty=(not busy_a),
                        is_rr_a=is_rr_a,
                    )
                    busy_pair_ok = not (busy_a and busy_b)
                    if (not busy_pair_ok) and busy_pair_v14 and (q_a_all + take_b) >= cap_a * 0.90:
                        unbiased_not_full_a = (u_a <= 20.0 and (q_a_all + fut_a_raw) < cap_a * 0.92)
                        unbiased_not_full_b = (u_b <= 5.0 and (exp_sb + fut_after_b) < float(caps[b]) * 0.92)
                        if unbiased_not_full_a or unbiased_not_full_b:
                            busy_pair_ok = True
                    if ok_b and take_b >= 1.0 and busy_pair_ok:
                        if (not busy_a or (q_a_all + take_b) >= cap_a * busy_a_min_joint_fill) and (
                            not req_full or (q_a_all + take_b) >= cap_a * joint_full_thresh
                        ):
                            m_eff = cur_margin + (0.06 if (busy_a and busy_b) else (0.03 if (busy_a or busy_b) else 0.0))
                            if long_leg_safe and b_ee > 0.5 and r['legs'][0] > dt:
                                m_eff += 0.04
                            net_raw = (val_a_all + val_b) - r['cost']
                            net_phys = (val_a_all + val_b) * (1.0 - m_eff) - r['cost']

                            rsv_bonus = 0.0
                            c3_val = 0.0
                            c3_take_ratio = 0.0
                            c3_emp = 0.0
                            if rsv_ext is not None:
                                ext_d, rsv_m_cur = rsv_ext
                                c3 = ext_d['c']
                                arr_c3 = arr_b + ext_d['leg_oc']
                                if rsv_v14:
                                    if amounts[b] <= 0 or queues[b][0][0] + dt < arr_b + rsv_m_cur:
                                        return
                                    if amounts[c3] < 15 or queues[c3][0][0] + dt < arr_c3:
                                        return
                                    if incoming_before(c3, t, arr_c3) >= float(amounts[c3]) * 0.60:
                                        return
                                rem_after_b = rem_all - take_b
                                allow_emp_rsv = (unlock_rsv_ext and not rsv_v14)
                                if rem_after_b >= (20.0 if rsv_v14 else 25.0) and (allow_emp_rsv or amounts[c3] >= 15):
                                    ok_c, _, take_c, val_c, _, _, _, _, _, _, _, c3_e, _ = eval_b(
                                        c3, t, arr_c3, rem_after_b, cur_ku, cur_kd,
                                        allow_busy=allow_busy_synergy,
                                        allow_empty=allow_emp_rsv,
                                        is_rr_a=allow_emp_rsv,
                                    )
                                    if ok_c and take_c >= 15.0:
                                        nc3 = val_c * (1.0 - (m_eff + 0.03)) - ext_d['marg_c_cost']
                                        if nc3 > (15.0 if rsv_v14 else 12.0):
                                            rsv_bonus = (0.78 * nc3 - 12.0) if rsv_v14 else (0.80 * nc3 - 10.0)
                                            c3_val = val_c
                                            c3_take_ratio = take_c / max(1.0, float(caps[c3]))
                                            c3_emp = c3_e
                                if rsv_bonus <= 0.0:
                                    return
                                net_phys += rsv_bonus
                            elif dyn_ext_v14 and dynamic_enroute_ext and amounts[b] > 0 and queues[b][0][0] + dt >= arr_b:
                                rem_after_b = rem_all - take_b
                                sl_from_a = float(u_a - r['extras'][0])
                                sl_from_b = float(queues[b][0][0] + dt - arr_b)
                                sl_at_b = min(sl_from_a, sl_from_b)
                                if sl_at_b > 0.0 and rem_after_b >= 20.0 and r['legs'][0] < 220:
                                    best_nc3 = 0.0
                                    best_vc3 = 0.0
                                    best_tr3 = 0.0
                                    for ext_cand in ext_from.get(b, ()):
                                        c3_cand = ext_cand['c']
                                        if c3_cand == a or c3_cand == b or ext_cand['extra_oc'] > sl_at_b or r['legs'][0] + ext_cand['leg_oc'] > 235:
                                            continue
                                        arr_c_cand = arr_b + ext_cand['leg_oc']
                                        if amounts[c3_cand] < 15 or queues[c3_cand][0][0] + dt < arr_c_cand:
                                            continue
                                        if incoming_before(c3_cand, t, arr_c_cand) >= float(amounts[c3_cand]) * 0.60:
                                            continue
                                        ok_cc, _, take_cc, val_cc, *_ = eval_b(
                                            c3_cand, t, arr_c_cand, rem_after_b, cur_ku, cur_kd,
                                            allow_busy=allow_busy_synergy, allow_empty=False, is_rr_a=False,
                                        )
                                        if ok_cc and take_cc >= 15.0:
                                            nc_cand = val_cc * (1.0 - (m_eff + 0.03)) - ext_cand['marg_c_cost']
                                            if nc_cand > best_nc3:
                                                best_nc3 = nc_cand
                                                best_vc3 = val_cc
                                                best_tr3 = take_cc / max(1.0, float(caps[c3_cand]))
                                    if best_nc3 > 14.0:
                                        rsv_bonus = 0.65 * (best_nc3 - 10.0)
                                        c3_val = best_vc3
                                        c3_take_ratio = best_tr3
                                        c3_emp = 0.0
                                        net_phys += rsv_bonus

                            lo_b = -200.0 if wide_band else -140.0
                            hi_b = 420.0 if wide_band else 360.0
                            in_band = (lo_b <= net_phys <= hi_b)
                            rsv_ai_ok = (rsv_ext is None) or unlock_rsv_ext or rsv_v14
                            is_rsv_f = 1.0 if rsv_ext is not None else 0.0

                            fv_cache = None
                            if cf_collector is not None and rsv_ai_ok and in_band:
                                tag_cf = 'rsv_ext' if rsv_ext is not None else ('busyA_B' if busy_a else reason)
                                if cf_keep_fn is None or cf_keep_fn(t, net_phys, tag_cf):
                                    fv_cache = extract_88_features(
                                        a, b, r, t, net_raw, val_a_all, val_b, q_a_all, take_b, u_a, w_a,
                                        fut_a_raw, sig_a, exp_sb, tr_b_raw, w_b, u_b, fut_after_b, sig_b,
                                        is_pb, b_ee, busy_a, busy_b, trig_code,
                                        is_rsv_ext=is_rsv_f, is_split_a=0.0, is_split_b=is_sb,
                                        rsv_bonus=rsv_bonus, c3_val=c3_val,
                                        c3_take_ratio=c3_take_ratio, c3_emp=c3_emp,
                                    )
                                    cf_collector(
                                        t=t, stops=stops, take_a=int(q_a_all), net_phys=net_phys,
                                        net_raw=net_raw, fv=fv_cache, tag=tag_cf,
                                        queues=queues, amounts=amounts, arriving=arriving,
                                        incoming_cap=incoming_cap, index=index,
                                    )

                            score = net_phys
                            used_ai = False
                            if cur_mode in ("v13_adv", "v12_adv", "v10_adv") and cur_critic is not None and cur_alpha > 0.0 and rsv_ai_ok and in_band:
                                if fv_cache is None:
                                    fv_cache = extract_88_features(
                                        a, b, r, t, net_raw, val_a_all, val_b, q_a_all, take_b, u_a, w_a,
                                        fut_a_raw, sig_a, exp_sb, tr_b_raw, w_b, u_b, fut_after_b, sig_b,
                                        is_pb, b_ee, busy_a, busy_b, trig_code,
                                        is_rsv_ext=is_rsv_f, is_split_a=0.0, is_split_b=is_sb,
                                        rsv_bonus=rsv_bonus, c3_val=c3_val,
                                        c3_take_ratio=c3_take_ratio, c3_emp=c3_emp,
                                    )
                                res_corr, res_std = _predict_critic_mean_std(cur_critic, fv_cache, (dest, cargo, a, b))
                                score = net_phys + cur_alpha * res_corr
                                if cur_beta_std > 0.0 and res_std > cur_std_knee:
                                    np_gate = -5.0 if dt <= 20 else -15.0
                                    if net_phys < np_gate:
                                        score -= cur_beta_std * (res_std - cur_std_knee)
                                used_ai = True

                            min_req = max(25.0, cur_min_sc) if (long_leg_safe and b_ee > 0.5 and r['legs'][0] > dt) else cur_min_sc
                            if score > min_req:
                                tag = 'rsv_ext' if rsv_ext is not None else ('busyA_B' if busy_a else ('tailA_busyB' if busy_b else reason))
                                if used_ai:
                                    tag = f"pi_{tag}"
                                selected_route = r if reserve_stop is None else {
                                    **r, 'stops': stops, 'reserve_stop': reserve_stop,
                                    'reserve_minutes': rsv_ext[1],
                                }
                                best_opt = (score, int(q_a_all), tag, (a, b, u_a, fut_a_raw, r['legs'][0], tr_b_raw), selected_route)

                if split_a_v14 and rsv_ext is None and q_a_all >= cap_a * 0.30 and amounts[b] >= 15 and queues[b][0][0] + dt >= arr_b:
                    ca = float(dataset.cost[a, dest])
                    min_surv_a = max(12, r['extras'][0])
                    q_must = must_qty_before(queues[a], t + min_surv_a - dt)
                    min_take_a = max(int(q_must), int(math.ceil(cap_a * 0.22)))
                    max_rem_b = cap_a - float(min_take_a)
                    if max_rem_b > rem_all + 20.0 and min_take_a < int(q_a_all) - 10:
                        ok_b2, busy_b2, take_b2, val_b2, exp_sb2, tr_b2, w_b2, u_b2, fut_ab2, sig_b2, is_pb2, b_ee2, is_sb2 = eval_b(
                            b, t, arr_b, max_rem_b, cur_ku, cur_kd,
                            allow_busy=(allow_busy_synergy and not busy_a), allow_empty=False,
                        )
                        if ok_b2 and exp_sb2 > rem_all + 15.0:
                            sp_cands = []
                            if exp_sb2 <= max_rem_b:
                                need_b = min(max_rem_b, exp_sb2 + 0.30 * sig_b2)
                                t_sp1 = max(min_take_a, int(cap_a - need_b))
                                if 20 <= t_sp1 < int(q_a_all) - 10:
                                    sp_cands.append(t_sp1)
                            elif (dt >= 80 or busy_a) and queue_clock_reset(queues[b], max_rem_b, arr_b) >= dt_f * 0.30:
                                if 20 <= min_take_a < int(q_a_all) - 10:
                                    sp_cands.append(min_take_a)
                            if sp_cands:
                                base_sp = sp_cands[0]
                                cum_q = 0
                                for _, rq, _ in queues[a]:
                                    cum_q += rq
                                    if cum_q >= base_sp:
                                        if cum_q != base_sp and cum_q < int(q_a_all) - 10 and (cap_a - float(cum_q)) > rem_all + 20.0:
                                            sp_cands.append(int(cum_q))
                                        break
                            p_full_before = norm_cdf((q_a_all + fut_a_raw + cur_ku * sig_a - 0.95 * cap_a) / max(15.0, sig_a))
                            for take_a_sp in sp_cands:
                                rem_sp = cap_a - float(take_a_sp)
                                if abs(rem_sp - max_rem_b) <= 1e-6:
                                    ok_bs, busy_bs, take_bs, val_bs, exp_sbs, tr_bs, w_bs, u_bs, fut_abs, sig_bs, is_pbs, b_ees, is_sbs = (
                                        ok_b2, busy_b2, take_b2, val_b2, exp_sb2, tr_b2, w_b2, u_b2, fut_ab2, sig_b2, is_pb2, b_ee2, is_sb2
                                    )
                                else:
                                    ok_bs, busy_bs, take_bs, val_bs, exp_sbs, tr_bs, w_bs, u_bs, fut_abs, sig_bs, is_pbs, b_ees, is_sbs = eval_b(
                                        b, t, arr_b, rem_sp, cur_ku, cur_kd,
                                        allow_busy=(allow_busy_synergy and not busy_a), allow_empty=False,
                                    )
                                if not ok_bs or (float(take_a_sp) + take_bs) < cap_a * 0.76:
                                    continue
                                if req_full and (float(take_a_sp) + take_bs) < cap_a * joint_full_thresh:
                                    continue
                                q_rem = q_a_all - float(take_a_sp)
                                clk_a = queue_clock_reset(queues[a], take_a_sp, t)
                                u_rem = max(0, int(round(float(queues[a][0][0]) + clk_a + dt_f - float(t))))
                                if u_rem < 12:
                                    continue
                                fut_rem, _, sig_rem, _, _ = pdist(a, t, u_rem)
                                p_rem_full = norm_cdf((q_rem + fut_rem - 0.95 * cap_a) / max(15.0, sig_rem))
                                if dt >= 80:
                                    if p_rem_full < 0.62 and not (is_pbs < 0.5 and clk_a >= dt_f * 0.40 and (float(take_a_sp) + take_bs) >= cap_a * 0.90):
                                        continue
                                val_full_br = ca * (float(take_a_sp) / cap_a) + 0.35 * max(0.0, val_a_all - ca * (q_a_all / cap_a))
                                val_tail_pos = p_full_before * (ca * (float(take_a_sp) / cap_a)) + (1.0 - p_full_before) * (ca * min(0.90, clk_a / dt_f) * 0.85)
                                val_a_sp = p_rem_full * val_full_br + (1.0 - p_rem_full) * val_tail_pos
                                pen_w = max(p_full_before * 0.80, 0.55 if not busy_a else 0.35)
                                tail_pen = (1.0 - p_rem_full) * pen_w * ca * max(0.0, 1.0 - (q_rem + fut_rem) / cap_a)
                                net_sp_raw = (val_a_sp + val_bs) - r['cost'] - tail_pen
                                net2 = (val_a_sp + val_bs) * (1.0 - (cur_margin + 0.04)) - r['cost'] - tail_pen
                                sc_sp = net2
                                tag_sp = 'split_a'
                                if split_a_ai_gate and (-180.0 <= net2 <= 420.0):
                                    fv_sp = None
                                    if cf_collector is not None and (cf_keep_fn is None or cf_keep_fn(t, net2, 'split_a')):
                                        fv_sp = extract_88_features(
                                            a, b, r, t, net_sp_raw, val_a_sp, val_bs, float(take_a_sp), take_bs,
                                            u_a, w_a, fut_a_raw, sig_a, exp_sbs, tr_bs, w_bs, u_bs, fut_abs, sig_bs,
                                            is_pbs, b_ees, busy_a, busy_bs, trig_code,
                                            is_rsv_ext=0.0, is_split_a=1.0, is_split_b=is_sbs,
                                        )
                                        cf_collector(
                                            t=t, stops=(a, b), take_a=take_a_sp, net_phys=net2,
                                            net_raw=net_sp_raw, fv=fv_sp, tag='split_a',
                                            queues=queues, amounts=amounts, arriving=arriving,
                                            incoming_cap=incoming_cap, index=index,
                                        )
                                    if cur_mode in ("v13_adv", "v12_adv") and cur_critic is not None and cur_alpha > 0.0:
                                        if fv_sp is None:
                                            fv_sp = extract_88_features(
                                                a, b, r, t, net_sp_raw, val_a_sp, val_bs, float(take_a_sp), take_bs,
                                                u_a, w_a, fut_a_raw, sig_a, exp_sbs, tr_bs, w_bs, u_bs, fut_abs, sig_bs,
                                                is_pbs, b_ees, busy_a, busy_bs, trig_code,
                                                is_rsv_ext=0.0, is_split_a=1.0, is_split_b=is_sbs,
                                            )
                                        rc_sp, _ = _predict_critic_mean_std(cur_critic, fv_sp, (dest, cargo, a, b))
                                        sc_sp = net2 + cur_alpha * rc_sp
                                        tag_sp = 'pi_split_a'
                                base_best = best_opt[0] if best_opt is not None else 0.0
                                hurdle = (base_best + 12.0) if tag_sp == 'pi_split_a' else (base_best + 22.0)
                                if sc_sp > max(hurdle, 16.0 if tag_sp == 'pi_split_a' else 22.0):
                                    best_opt = (sc_sp, take_a_sp, tag_sp, (a, b, u_a, fut_a_raw, r['legs'][0], tr_bs), r)
                elif split_a_safe and rsv_ext is None and (busy_a or is_rr_a) and q_a_all >= cap_a * 0.35:
                    ca = float(dataset.cost[a, dest])
                    cb = float(dataset.cost[b, dest])
                    if busy_a or ca <= cb * 1.15:
                        q_must = must_qty_before(queues[a], t + r['extras'][0] - dt)
                        max_rem_b = cap_a - max(float(q_must), cap_a * 0.25)
                        if max_rem_b > rem_all + 20.0:
                            ok_b2, busy_b2, take_b2, val_b2, exp_sb2, tr_b2, w_b2, u_b2, fut_ab2, sig_b2, is_pb2, b_ee2, _ = eval_b(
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
                                    net_sp_raw = (val_a_sp + val_b2) - r['cost'] - tail_pen
                                    net2 = (val_a_sp + val_b2) * (1.0 - (cur_margin + 0.04)) - r['cost'] - tail_pen
                                    sc_sp = net2
                                    tag_sp = 'split_a'
                                    if split_a_ai_gate and (-180.0 <= net2 <= 420.0):
                                        fv_sp = None
                                        if cf_collector is not None and (cf_keep_fn is None or cf_keep_fn(t, net2, 'split_a')):
                                            fv_sp = extract_88_features(
                                                a, b, r, t, net_sp_raw, val_a_sp, val_b2, float(take_a_sp), take_b2,
                                                u_a, w_a, fut_a_raw, sig_a, exp_sb2, tr_b2, w_b2, u_b2, fut_ab2, sig_b2,
                                                is_pb2, b_ee2, busy_a, False, trig_code,
                                                is_rsv_ext=0.0, is_split_a=1.0, is_split_b=0.0,
                                            )
                                            cf_collector(
                                                t=t, stops=(a, b), take_a=take_a_sp, net_phys=net2,
                                                net_raw=net_sp_raw, fv=fv_sp, tag='split_a',
                                                queues=queues, amounts=amounts, arriving=arriving,
                                                incoming_cap=incoming_cap, index=index,
                                            )
                                        if cur_mode in ("v13_adv", "v12_adv") and cur_critic is not None and cur_alpha > 0.0:
                                            if fv_sp is None:
                                                fv_sp = extract_88_features(
                                                    a, b, r, t, net_sp_raw, val_a_sp, val_b2, float(take_a_sp), take_b2,
                                                    u_a, w_a, fut_a_raw, sig_a, exp_sb2, tr_b2, w_b2, u_b2, fut_ab2, sig_b2,
                                                    is_pb2, b_ee2, busy_a, False, trig_code,
                                                    is_rsv_ext=0.0, is_split_a=1.0, is_split_b=0.0,
                                                )
                                            rc_sp, _ = _predict_critic_mean_std(cur_critic, fv_sp, (dest, cargo, a, b))
                                            sc_sp = net2 + cur_alpha * rc_sp
                                            tag_sp = 'pi_split_a'
                                    base_best = best_opt[0] if best_opt is not None else 0.0
                                    hurdle = (base_best + 12.0) if tag_sp == 'pi_split_a' else (base_best + 25.0)
                                    if sc_sp > max(hurdle, 18.0 if tag_sp == 'pi_split_a' else 25.0):
                                        best_opt = (sc_sp, take_a_sp, tag_sp, (a, b, u_a, fut_a_raw, r['legs'][0], tr_b2), r)

                if best_opt is not None:
                    score, take_a, tag, meta, r_out = best_opt
                    scored.append((score, r_out, tag, (take_a, meta)))

            for a in origins:
                if not amounts[a]:
                    continue
                slack_a = queues[a][0][0] + dt - t
                for r in by_a_slack.get((a, slack_a), ()):
                    try2(r, 'rr_a', trig_code=0)
                if by_a_rsv:
                    for r, ext_d, rsv_m in by_a_rsv.get((a, slack_a), ()):
                        b_r = r['stops'][1]
                        c3_r = ext_d['c']
                        if rsv_v14:
                            arr_b_r = t + r['legs'][0]
                            arr_c_r = arr_b_r + ext_d['leg_oc']
                            if amounts[b_r] > 0 and amounts[c3_r] >= 15:
                                if queues[b_r][0][0] + dt >= arr_b_r + rsv_m and queues[c3_r][0][0] + dt >= arr_c_r:
                                    try2(r, 'rsv_ext', trig_code=0, rsv_ext=(ext_d, rsv_m))
                        else:
                            if amounts[b_r] > 0 and (unlock_rsv_ext or amounts[c3_r] >= 15):
                                try2(r, 'rsv_ext', trig_code=0, rsv_ext=(ext_d, rsv_m))

            for b in origins:
                if not amounts[b]:
                    continue
                rem_b = queues[b][0][0] + dt - t
                for r in by_b_route.get(b, ()):
                    if r['legs'][0] == rem_b:
                        try2(r, 'rr_b', trig_code=1)

            if changed_set and proactive_joint_full:
                jf_stride = 3 if dt <= 60 else 5
                if (not joint_full_fast_stride) or (t % jf_stride == 0):
                    for oc in sorted(changed_set):
                        for r in by_a_all.get(oc, ()):
                            a, b = r['stops']
                            aa = amounts[a]
                            ab = amounts[b]
                            if aa > 0 and ab > 0 and (queues[a][0][0] + dt - t) >= r['extras'][0]:
                                if (aa + ab) >= caps[a] * (joint_full_thresh - 0.15):
                                    try2(r, 'joint_full', trig_code=2, req_full=True)
                        for r in by_b_route.get(oc, ()):
                            a, b = r['stops']
                            aa = amounts[a]
                            ab = amounts[b]
                            if aa > 0 and ab > 0 and (queues[a][0][0] + dt - t) >= r['extras'][0]:
                                if (aa + ab) >= caps[a] * (joint_full_thresh - 0.15):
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
                chosen = exact_full_route_packing(scored) if (use_exact_packing and len(scored) > 1) else sorted(scored, key=lambda x: (-x[0], x[1]['stops']))
                used_nodes = set(forced_used_nodes)
                for _, r, reason, payload in chosen:
                    take_a_req, meta = payload
                    stops_r = r['stops']
                    a = stops_r[0]
                    if not amounts[a] or any(s_nd in used_nodes for s_nd in stops_r):
                        continue
                    oldest_m = queues[a][0][0]
                    if t + r['suffix'][0] + r.get('reserve_minutes', 0) > oldest_m + dt + dataset.std[a, dest]:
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
                        stops=stops_r[:2], legs=r['legs'], depart=t,
                        arrival_dest=t + r['suffix'][0],
                        min_deadline=oldest_m + dt + dataset.std[a, dest],
                        loads=loads, rem_cap=rem_cap, stop_idx=1,
                        reason=reason, no_ext=False, reserve_stop=r.get('reserve_stop'),
                    )
                    if rsv_v14 and r.get('reserve_stop') is not None:
                        ext_rc = ext_by_oc.get((stops_r[1], r['reserve_stop']))
                        if ext_rc is not None:
                            est_rc = max(0.0, float(rem_cap) - float(amounts[stops_r[1]]))
                            if est_rc >= 15.0:
                                arr_c_est = arr_b + ext_rc['leg_oc']
                                tr['rsv_inc'] = (r['reserve_stop'], arr_c_est, est_rc)
                                incoming_cap[r['reserve_stop']].append((arr_c_est, est_rc))
                    arriving[arr_b].append(tr)
                    incoming_cap[stops_r[1]].append((arr_b, rem_cap))
                    for s_nd in stops_r:
                        used_nodes.add(s_nd)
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
            fm = margin
            fku = k_up
            fkd = k_dn
            f_ext_c = ext_critic
            f_ext_al = ext_alpha
            if schedule is not None:
                while sched_idx + 1 < len(schedule) and schedule[sched_idx + 1]['minute'] <= t_cur:
                    sched_idx += 1
                st = schedule[sched_idx]
                fm = st.get('margin', margin)
                fku = st.get('k_up', k_up)
                fkd = st.get('k_dn', k_dn)
                f_ext_c = st.get('ext_critic', ext_critic)
                f_ext_al = st.get('ext_alpha', ext_alpha)
                if 'nc_model' in st:
                    cur_nc_model[0] = st['nc_model']
            for tr in arriving.pop(t_cur):
                emit_or_extend(
                    tr, t_cur, fm, fku, fkd,
                    cur_ext_critic=f_ext_c, cur_ext_alpha=f_ext_al, in_flush=True,
                )
        assert not any(amounts.values()), f"Leftover boxes in ({dest},{cargo}): {amounts}"
    else:
        return dict(queues=queues, amounts=amounts, arriving=arriving, incoming_cap=incoming_cap, index=index)
