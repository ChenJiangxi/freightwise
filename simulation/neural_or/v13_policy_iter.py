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
        v = self.w_tree * self.tree.predict_one(x) + self.w_mlp * self.mlp.predict_one(x)
        if v > self.clip_val:
            v = self.clip_val
        elif v < -self.clip_val:
            v = -self.clip_val
        return v, self.avg_std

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
        s = math.hypot(self.w_old * s1, self.w_new * s2)
        if m > self.clip_val:
            m = self.clip_val
        elif m < -self.clip_val:
            m = -self.clip_val
        return m, s

    def predict_one(self, x, meta=None):
        m, _ = self.predict_mean_std(x, meta)
        return m


def distill_tree_proxy_v13(critic, X, seed=0, max_iter=95):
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
    m = HistGradientBoostingRegressor(
        loss="squared_error", max_iter=max_iter, max_depth=4, max_leaf_nodes=21,
        learning_rate=0.065, min_samples_leaf=22, l2_regularization=10.0,
        early_stopping=True, validation_fraction=0.12, n_iter_no_change=8,
        random_state=seed + 77,
    )
    m.fit(X, y_t)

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
    mlp.fit(Xs, y_t)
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
    mlp1.fit(Xs, y_res)
    c_m1 = FastResMLP(mlp1.coefs_, mlp1.intercepts_, mu, inv_std, clip_val=clip_val)

    mlp2 = MLPRegressor(
        hidden_layer_sizes=(80, 40), activation="relu", alpha=10.0 if is_small else 7.0,
        batch_size=bs, learning_rate_init=0.0022, max_iter=70,
        early_stopping=True, validation_fraction=0.15, n_iter_no_change=7, random_state=seed + 83,
    )
    mlp2.fit(Xs, y_res)
    c_m2 = FastResMLP(mlp2.coefs_, mlp2.intercepts_, mu, inv_std, clip_val=clip_val)

    return BagEnsembleCriticV13(
        heads=(c_d4a, c_d4b, c_d4c, c_d5, c_d3, c_l1, c_m1, c_m2),
        weights=(0.19, 0.17, 0.14, 0.12, 0.09, 0.13, 0.09, 0.07),
        clip_val=clip_val,
        predicts_direct_y=False,
    )


def _eval_one_coupled_v13(dataset, dest, cargo, events, dt, stats, route_ctx, rollout_kw, snap, hard_stop, max_cap_m=540):
    t0 = snap["t"]
    stops = snap["stops"]
    take_a = snap["take_a"]
    init_st = snap["state"]
    t_cap = min(hard_stop, t0 + min(max_cap_m, max(360, 4 * dt)))

    rec_do = Recorder(dataset, dt, "cf_do")
    rec_sk = Recorder(dataset, dt, "cf_sk")

    c1 = min(t_cap, t0 + 180)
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
    if _states_coupled(st_do, st_sk):
        return float(rec_sk.totals["cost"] - rec_do.totals["cost"]), 1.0, True

    cur_end = c1
    while cur_end < t_cap:
        nxt_end = min(t_cap, cur_end + 180)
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
        if _states_coupled(st_do, st_sk):
            return float(rec_sk.totals["cost"] - rec_do.totals["cost"]), 1.0, True
        cur_end = nxt_end

    nc_model = rollout_kw.get("nowcaster_model", None)
    c_do = float(rec_do.totals["cost"]) + _terminal_renewal_cost(st_do, dataset, dest, cargo, dt, stats, nc_model, t_cap)
    c_sk = float(rec_sk.totals["cost"]) + _terminal_renewal_cost(st_sk, dataset, dest, cargo, dt, stats, nc_model, t_cap)
    return c_sk - c_do, 0.45, False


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
                expanded_rsv=(use_rsv and dt < 140),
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

    def _sub(lst, cap_n):
        if len(lst) <= cap_n:
            return lst
        idx = rng.choice(len(lst), size=cap_n, replace=False)
        idx.sort()
        return [lst[i] for i in idx]

    n_rsv = min(len(rsv_snaps), int(round(target_samples * rsv_frac)))
    n_sp = min(len(split_snaps), int(round(target_samples * split_frac)))
    n_core = max(0, target_samples - n_rsv - n_sp)
    selected = _sub(core_snaps, n_core) + _sub(rsv_snaps, n_rsv) + _sub(split_snaps, n_sp)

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
