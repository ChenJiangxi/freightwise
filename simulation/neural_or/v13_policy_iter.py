"""Self-contained Neural-OR V13 Policy Iteration Learner.

Components:
1. `BagEnsembleCriticV13` + `train_bag8_critic_v13`: 8-head multi-depth pure-NumPy residual value ensemble
   (3x depth-4 L2-HGBT + depth-5 L2-HGBT + depth-3 L2-HGBT + depth-4 L1-HGBT + 2x ResMLP).
2. `HybridProxyV13` + `distill_tree_proxy_v13`: ~9 us distilled rollout proxy (`0.65*CompiledHGBT + 0.35*FastResMLP`)
   preserving sharp tree thresholds and smooth continuous slopes during online policy iteration.
3. `PolyakBlendCriticV13`: zero-overhead Polyak damping between PI-2 trust-region anchor and PI-3 refinement.
4. `collect_coupled_v13`: stratified regeneration-coupled counterfactual advantage collector with renewal terminal value.
"""
import math
import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.neural_network import MLPRegressor

from simulation.engine import Recorder
from .primitives import CompiledHGBT, FastResMLP, _states_coupled, _terminal_renewal_cost
from .v13_engine import (
    N_EXT_FEATURES_V13,
    N_FEATURES_V13,
    build_group_route_ctx_v13,
    run_group_v13,
)


class BagEnsembleCriticV13:
    """Multi-head weighted pure-NumPy ensemble returning `(mean, weighted_std)`."""

    def __init__(self, heads, weights, clip_val=340.0, predicts_direct_y=False):
        self.heads = tuple(heads)
        self.weights = tuple(float(w) for w in weights)
        self.clip_val = float(clip_val)
        self.predicts_direct_y = bool(predicts_direct_y)

    def predict_mean_std(self, x, meta=None):
        preds = [h.predict_one(x) for h in self.heads]
        mean = 0.0
        for w, p in zip(self.weights, preds):
            mean += w * p
        var = 0.0
        for w, p in zip(self.weights, preds):
            d = p - mean
            var += w * d * d
        std = math.sqrt(var) if var > 0.0 else 0.0
        if mean > self.clip_val:
            mean = self.clip_val
        elif mean < -self.clip_val:
            mean = -self.clip_val
        return mean, std

    def predict_one(self, x, meta=None):
        m, _ = self.predict_mean_std(x, meta)
        return m


class HybridProxyV13:
    """Distilled ~9 us hybrid proxy (`0.65 * CompiledHGBT + 0.35 * FastResMLP`) for online rollouts."""

    def __init__(self, compiled_tree, fast_mlp, clip_val=340.0, avg_std=20.0, w_tree=0.65):
        self.tree = compiled_tree
        self.mlp = fast_mlp
        self.clip_val = float(clip_val)
        self.avg_std = float(avg_std)
        self.w_tree = float(w_tree)
        self.w_mlp = 1.0 - float(w_tree)

    def predict_mean_std(self, x, meta=None):
        t_v = self.tree.predict_one(x)
        m_v = self.mlp.predict_one(x)
        v = self.w_tree * t_v + self.w_mlp * m_v
        if v > self.clip_val:
            v = self.clip_val
        elif v < -self.clip_val:
            v = -self.clip_val
        s = math.hypot(0.65 * self.avg_std, 0.45 * abs(t_v - m_v))
        return v, s

    def predict_one(self, x, meta=None):
        v, _ = self.predict_mean_std(x, meta)
        return v


class PolyakBlendCriticV13:
    """Zero-overhead Polyak damping between PI-2 and PI-3 critics (`(1-w)*c_old + w*c_new`)."""

    def __init__(self, c_old, c_new, w_new=0.65, clip_val=340.0):
        self.c_old = c_old
        self.c_new = c_new
        self.w_new = float(w_new)
        self.w_old = 1.0 - float(w_new)
        self.clip_val = float(clip_val)

    def predict_mean_std(self, x, meta=None):
        m1, s1 = self.c_old.predict_mean_std(x, meta)
        m2, s2 = self.c_new.predict_mean_std(x, meta)
        m = self.w_old * m1 + self.w_new * m2
        dm = m1 - m2
        var = self.w_old * s1 * s1 + self.w_new * s2 * s2 + self.w_old * self.w_new * dm * dm
        s = math.sqrt(var) if var > 0.0 else 0.0
        if m > self.clip_val:
            m = self.clip_val
        elif m < -self.clip_val:
            m = -self.clip_val
        return m, s

    def predict_one(self, x, meta=None):
        m, _ = self.predict_mean_std(x, meta)
        return m


def distill_tree_proxy_v13(critic, X, seed=0, max_iter=95, net_phys=None):
    """Distill Bag8 teacher into a ~9 us `HybridProxyV13` (`0.65 * CompiledHGBT + 0.35 * FastResMLP`)."""
    if critic is None or len(X) < 300:
        return critic
    X = np.asarray(X, dtype=np.float64)
    n = len(X)
    y_t = np.empty(n, dtype=np.float64)
    stds = np.empty(n, dtype=np.float64)
    for i in range(n):
        m_i, s_i = critic.predict_mean_std(X[i])
        y_t[i] = m_i
        stds[i] = s_i
    avg_std = float(np.median(stds))
    w_dist = None
    if net_phys is not None and len(net_phys) == n:
        est_tot = np.asarray(net_phys, dtype=np.float64) + y_t
        w_dist = 1.0 + 1.0 * np.exp(-np.abs(est_tot) / 75.0)
    m = HistGradientBoostingRegressor(
        loss="squared_error", max_iter=max_iter, max_depth=4, max_leaf_nodes=21,
        learning_rate=0.065, min_samples_leaf=22, l2_regularization=10.0,
        early_stopping=True, validation_fraction=0.12, n_iter_no_change=8,
        random_state=seed + 77,
    )
    m.fit(X, y_t, sample_weight=w_dist)

    if w_dist is not None:
        wn = w_dist / np.sum(w_dist)
        mu = np.sum(X * wn[:, None], axis=0)
        std = np.sqrt(np.maximum(0.0, np.sum(((X - mu) ** 2) * wn[:, None], axis=0)))
    else:
        mu = X.mean(axis=0)
        std = X.std(axis=0)
    inv_std = np.divide(1.0, std, out=np.zeros_like(std), where=std > 1e-6)
    Xs = np.clip((X - mu) * inv_std, -6.0, 6.0)
    mlp = MLPRegressor(
        hidden_layer_sizes=(96, 48), activation="relu", alpha=2.0,
        batch_size=min(256, max(64, n // 6)), learning_rate_init=0.003, max_iter=60,
        early_stopping=True, validation_fraction=0.12, n_iter_no_change=6,
        random_state=seed + 91,
    )
    mlp.fit(Xs, y_t, sample_weight=w_dist)
    fmlp = FastResMLP(mlp.coefs_, mlp.intercepts_, mu, inv_std, clip_val=critic.clip_val)
    return HybridProxyV13(CompiledHGBT(m), fmlp, clip_val=critic.clip_val, avg_std=avg_std, w_tree=0.65)


def train_bag8_critic_v13(
    X, y_adv, net_phys, sample_w, seed=0, clip_val=340.0,
    min_samples=220, early_small=False,
):
    """Train 8-head multi-depth variance-reduced pure-NumPy ensemble."""
    n = len(y_adv)
    if n < min_samples:
        return None
    X = np.asarray(X, dtype=np.float64)
    y_clip = np.clip(np.asarray(y_adv, dtype=np.float64), -480.0, 580.0)
    net_p = np.asarray(net_phys, dtype=np.float64)
    y_res = np.clip(y_clip - net_p, -440.0, 440.0)
    sw = np.asarray(sample_w, dtype=np.float64)
    sw_eff = sw * (1.0 + np.minimum(1.5, np.abs(y_clip) / 200.0))

    is_small = early_small or (n < 1200)
    max_it = 115 if is_small else 170

    def _fit_hgbt(loss, depth, leaves, lr, msl, l2, sd):
        m = HistGradientBoostingRegressor(
            loss=loss, max_iter=max_it, max_depth=depth, max_leaf_nodes=leaves,
            learning_rate=lr, min_samples_leaf=msl, l2_regularization=l2,
            early_stopping=True, validation_fraction=0.15, n_iter_no_change=10,
            random_state=sd,
        )
        m.fit(X, y_res, sample_weight=sw_eff)
        return CompiledHGBT(m)

    c_d4a = _fit_hgbt("squared_error", 4, 15, 0.050, 25 if is_small else 35, 50.0 if is_small else 30.0, seed)
    c_d4b = _fit_hgbt("squared_error", 4, 17, 0.044, 30 if is_small else 45, 70.0 if is_small else 45.0, seed + 59)
    c_d4c = _fit_hgbt("squared_error", 4, 19, 0.040, 35 if is_small else 50, 80.0 if is_small else 55.0, seed + 113)
    c_d5 = _fit_hgbt("squared_error", 5, 23, 0.036, 45 if is_small else 60, 120.0 if is_small else 90.0, seed + 149)
    c_d3 = _fit_hgbt("squared_error", 3, 9, 0.055, 25 if is_small else 35, 45.0 if is_small else 30.0, seed + 181)
    c_l1 = _fit_hgbt("absolute_error", 4, 15, 0.055, 30 if is_small else 40, 50.0 if is_small else 25.0, seed + 17)

    sw_sum = float(np.sum(sw_eff))
    if sw_sum > 1e-9:
        wn = sw_eff / sw_sum
        mu = np.sum(X * wn[:, None], axis=0)
        std = np.sqrt(np.maximum(0.0, np.sum(((X - mu) ** 2) * wn[:, None], axis=0)))
    else:
        mu = X.mean(axis=0)
        std = X.std(axis=0)
    inv_std = np.divide(1.0, std, out=np.zeros_like(std), where=std > 1e-6)
    Xs = np.clip((X - mu) * inv_std, -6.0, 6.0)
    bs = min(256, max(64, n // 6))

    mlp1 = MLPRegressor(
        hidden_layer_sizes=(64, 32), activation="relu", alpha=8.0 if is_small else 5.0,
        batch_size=bs, learning_rate_init=0.0025, max_iter=70,
        early_stopping=True, validation_fraction=0.15, n_iter_no_change=7, random_state=seed + 31,
    )
    mlp1.fit(Xs, y_res, sample_weight=sw_eff)
    c_m1 = FastResMLP(mlp1.coefs_, mlp1.intercepts_, mu, inv_std, clip_val=clip_val)

    mlp2 = MLPRegressor(
        hidden_layer_sizes=(80, 40), activation="relu", alpha=10.0 if is_small else 7.0,
        batch_size=bs, learning_rate_init=0.0022, max_iter=70,
        early_stopping=True, validation_fraction=0.15, n_iter_no_change=7, random_state=seed + 83,
    )
    mlp2.fit(Xs, y_res, sample_weight=sw_eff)
    c_m2 = FastResMLP(mlp2.coefs_, mlp2.intercepts_, mu, inv_std, clip_val=clip_val)

    return BagEnsembleCriticV13(
        heads=(c_d4a, c_d4b, c_d4c, c_d5, c_d3, c_l1, c_m1, c_m2),
        weights=(0.19, 0.17, 0.14, 0.12, 0.09, 0.13, 0.09, 0.07),
        clip_val=clip_val,
        predicts_direct_y=False,
    )


def _states_coupled_v14(s1, s2, cur_end):
    """Exact state coupling including identical in-transit trucks and future incoming capacity locks."""
    if s1["index"] != s2["index"] or s1["amounts"] != s2["amounts"]:
        return False
    q1_map = s1["queues"]
    q2_map = s2["queues"]
    for o, q1 in q1_map.items():
        q2 = q2_map[o]
        if len(q1) != len(q2):
            return False
        for r1, r2 in zip(q1, q2):
            if r1[0] != r2[0] or r1[1] != r2[1]:
                return False
    a1 = s1["arriving"]
    a2 = s2["arriving"]
    k1 = [k for k, v in a1.items() if v]
    k2 = [k for k, v in a2.items() if v]
    if len(k1) != len(k2) or set(k1) != set(k2):
        return False
    for kt in k1:
        l1 = a1[kt]
        l2 = a2[kt]
        if len(l1) != len(l2):
            return False
        for tr1, tr2 in zip(l1, l2):
            if (
                tr1["stops"] != tr2["stops"]
                or tr1["legs"] != tr2["legs"]
                or tr1["depart"] != tr2["depart"]
                or tr1["arrival_dest"] != tr2["arrival_dest"]
                or tr1["min_deadline"] != tr2["min_deadline"]
                or tr1["rem_cap"] != tr2["rem_cap"]
                or tr1["stop_idx"] != tr2["stop_idx"]
                or tr1.get("no_ext", False) != tr2.get("no_ext", False)
                or tr1.get("reserve_stop") != tr2.get("reserve_stop")
                or tr1.get("rsv_inc") != tr2.get("rsv_inc")
            ):
                return False
    ic1 = s1["incoming_cap"]
    ic2 = s2["incoming_cap"]
    for o in q1_map:
        f1 = [(at, sc) for at, sc in ic1.get(o, ()) if at > cur_end]
        f2 = [(at, sc) for at, sc in ic2.get(o, ()) if at > cur_end]
        if f1 != f2:
            return False
    return True


def _eval_one_coupled_v13(dataset, dest, cargo, events, dt, stats, route_ctx, rollout_kw, snap, hard_stop, max_cap_m=540):
    t0 = snap["t"]
    stops = snap["stops"]
    take_a = snap["take_a"]
    init_st = snap["state"]
    t_cap = min(hard_stop, t0 + min(max_cap_m, max(360, 4 * dt)))

    rec_do = Recorder(dataset, dt, "cf_do")
    rec_sk = Recorder(dataset, dt, "cf_sk")

    step_m = 150
    c1 = min(t_cap, t0 + step_m)
    st_do = run_group_v13(
        dataset, dest, cargo, events, dt, stats, rec_do, route_ctx=route_ctx,
        init_state=init_st, start_minute=t0, stop_minute=c1,
        force_action_at_start=("DO", stops, take_a), **rollout_kw,
    )
    st_sk = run_group_v13(
        dataset, dest, cargo, events, dt, stats, rec_sk, route_ctx=route_ctx,
        init_state=init_st, start_minute=t0, stop_minute=c1,
        force_action_at_start=("SKIP", stops, 0), **rollout_kw,
    )
    if _states_coupled_v14(st_do, st_sk, c1):
        return float(rec_sk.totals["cost"] - rec_do.totals["cost"]), 1.0, True

    cur_end = c1
    while cur_end < t_cap:
        nxt_end = min(t_cap, cur_end + step_m)
        st_do = run_group_v13(
            dataset, dest, cargo, events, dt, stats, rec_do, route_ctx=route_ctx,
            init_state=st_do, start_minute=cur_end + 1, stop_minute=nxt_end,
            force_action_at_start=None, **rollout_kw,
        )
        st_sk = run_group_v13(
            dataset, dest, cargo, events, dt, stats, rec_sk, route_ctx=route_ctx,
            init_state=st_sk, start_minute=cur_end + 1, stop_minute=nxt_end,
            force_action_at_start=None, **rollout_kw,
        )
        if _states_coupled_v14(st_do, st_sk, nxt_end):
            return float(rec_sk.totals["cost"] - rec_do.totals["cost"]), 1.0, True
        cur_end = nxt_end

    nc_model = rollout_kw.get("nowcaster_model", None)
    c_do = float(rec_do.totals["cost"]) + _terminal_renewal_cost(st_do, dataset, dest, cargo, dt, stats, nc_model, t_cap)
    c_sk = float(rec_sk.totals["cost"]) + _terminal_renewal_cost(st_sk, dataset, dest, cargo, dt, stats, nc_model, t_cap)
    return c_sk - c_do, 0.55, False


def collect_coupled_v13(
    past_ds, dt, stats, rollout_kw, route_ctxs=None,
    target_samples=2400, seed=0, min_snap_m=None, max_cap_m=540,
    rsv_frac=0.14, split_frac=0.08,
):
    """Stratified regeneration-coupled advantage collector for Neural-OR V13."""
    rng = np.random.RandomState(seed)
    hard_stop = int(past_ds.end)
    snap_cutoff = hard_stop - 240

    if route_ctxs is None:
        use_rsv = rollout_kw.get("slack_reserve", False)
        route_ctxs = {
            (d, c): build_group_route_ctx_v13(
                past_ds, d, c, dt,
                dynamic_enroute_ext=rollout_kw.get("dynamic_enroute_ext", True),
                slack_reserve=use_rsv,
                expanded_rsv=bool(use_rsv and (rollout_kw.get("rsv_v14", False) or dt < 140)),
            )
            for (d, c) in past_ds.groups
        }

    p_hi = 0.85 if dt <= 20 else (0.55 if dt <= 60 else (0.30 if dt <= 100 else 0.16))
    p_lo = 0.50 if dt <= 20 else (0.28 if dt <= 60 else (0.14 if dt <= 100 else 0.08))

    core_snaps = []
    rsv_snaps = []
    split_snaps = []

    for (dest, cargo), events in sorted(past_ds.groups.items()):
        rctx = route_ctxs[(dest, cargo)]

        def _keep(t, net_phys, tag):
            if t > snap_cutoff:
                return False
            if min_snap_m is not None and t < min_snap_m:
                return False
            if tag == "split_a":
                return rng.rand() <= 0.35
            p_keep = p_hi if (-100.0 <= net_phys <= 130.0 or "rr_b" in tag or "rsv" in tag) else p_lo
            return rng.rand() <= p_keep

        def _hook(t, stops, take_a, net_phys, net_raw, fv, tag, queues, amounts, arriving, incoming_cap, index):
            st_copy = dict(
                queues={o: [row[:] for row in q] for o, q in queues.items()},
                amounts=dict(amounts),
                arriving={kt: [dict(tr, loads=list(tr["loads"])) for tr in lst] for kt, lst in arriving.items()},
                incoming_cap={o: list(v) for o, v in incoming_cap.items()},
                index=index,
            )
            sn = dict(
                dest=dest, cargo=cargo, t=t, stops=stops, take_a=take_a,
                net_phys=net_phys, net_raw=net_raw, fv=fv, tag=tag, state=st_copy,
            )
            if tag == "split_a":
                split_snaps.append(sn)
            elif "rsv" in tag:
                rsv_snaps.append(sn)
            else:
                core_snaps.append(sn)

        rec = Recorder(past_ds, dt, "cf_scan")
        run_group_v13(
            past_ds, dest, cargo, events, dt, stats, rec, route_ctx=rctx,
            cf_collector=_hook, cf_keep_fn=_keep, **rollout_kw,
        )

    adv_c_roll = rollout_kw.get("adv_critic", None)
    adv_al_roll = float(rollout_kw.get("adv_alpha", 0.0))

    def _sub_boundary(lst, cap_n):
        if cap_n <= 0:
            return []
        if len(lst) <= cap_n:
            return lst
        prios = np.empty(len(lst), dtype=np.float64)
        for i, sn in enumerate(lst):
            sc_i = sn["net_phys"]
            if adv_c_roll is not None and adv_al_roll > 0.0:
                sc_i += adv_al_roll * adv_c_roll.predict_one(sn["fv"])
            asc = abs(sc_i)
            prios[i] = 1.75 if asc <= 75.0 else (1.20 if asc <= 150.0 else 0.75)
        prios /= prios.sum()
        idx = rng.choice(len(lst), size=cap_n, replace=False, p=prios)
        idx.sort()
        return [lst[i] for i in idx]

    def _sub_stratified_core(snaps, cap_n):
        if cap_n <= 0 or not snaps:
            return []
        if len(snaps) <= cap_n:
            return snaps
        by_grp = {}
        for sn in snaps:
            k = (sn["dest"], sn["cargo"])
            by_grp.setdefault(k, []).append(sn)
        keys = sorted(by_grp.keys())
        caps_g = np.array([len(by_grp[k]) for k in keys], dtype=np.int64)
        weights_g = np.power(caps_g.astype(np.float64), 0.80)
        quotas = np.zeros(len(keys), dtype=np.int64)
        rem = int(cap_n)
        active = np.ones(len(keys), dtype=np.bool_)
        while rem > 0 and active.any():
            w_act = weights_g[active]
            w_sum = float(w_act.sum())
            if w_sum <= 0.0:
                break
            raw = np.floor(rem * (w_act / w_sum)).astype(np.int64)
            if raw.sum() == 0:
                order = np.argsort(-w_act)
                for oi in order[:rem]:
                    raw[oi] += 1
            act_idx = np.nonzero(active)[0]
            progressed = False
            for loc_i, gi in enumerate(act_idx):
                add_i = min(int(raw[loc_i]), int(caps_g[gi] - quotas[gi]))
                if add_i > 0:
                    quotas[gi] += add_i
                    rem -= add_i
                    progressed = True
                if quotas[gi] >= caps_g[gi]:
                    active[gi] = False
            if not progressed:
                for gi in act_idx[np.argsort(-weights_g[act_idx])]:
                    if rem <= 0:
                        break
                    if quotas[gi] < caps_g[gi]:
                        quotas[gi] += 1
                        rem -= 1
                        if quotas[gi] >= caps_g[gi]:
                            active[gi] = False
                break
        out = []
        for gi, k in enumerate(keys):
            if quotas[gi] > 0:
                out.extend(_sub_boundary(by_grp[k], int(quotas[gi])))
        return out

    n_rsv = min(len(rsv_snaps), int(round(target_samples * rsv_frac)))
    n_sp = min(len(split_snaps), int(round(target_samples * split_frac)))
    n_core = max(0, target_samples - n_rsv - n_sp)
    selected = _sub_stratified_core(core_snaps, n_core) + _sub_boundary(rsv_snaps, n_rsv) + _sub_boundary(split_snaps, n_sp)

    if not selected:
        return np.zeros((0, N_FEATURES_V13)), np.zeros((0,)), np.zeros((0,)), np.zeros((0,)), [], 0.0

    X_list = []
    y_list = []
    np_list = []
    w_list = []
    tags = []
    n_coupled = 0
    for snap in selected:
        dest = snap["dest"]
        cargo = snap["cargo"]
        events = past_ds.groups[(dest, cargo)]
        y_adv, w_s, is_c = _eval_one_coupled_v13(
            past_ds, dest, cargo, events, dt, stats, route_ctxs[(dest, cargo)],
            rollout_kw, snap, hard_stop, max_cap_m=max_cap_m,
        )
        X_list.append(snap["fv"])
        y_list.append(y_adv)
        np_list.append(snap["net_phys"])
        w_list.append(w_s)
        tags.append(snap["tag"])
        if is_c:
            n_coupled += 1

    return (
        np.vstack(X_list),
        np.asarray(y_list, dtype=np.float64),
        np.asarray(np_list, dtype=np.float64),
        np.asarray(w_list, dtype=np.float64),
        tags,
        n_coupled / max(1, len(selected)),
    )
