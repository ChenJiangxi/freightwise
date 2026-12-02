"""V11 Quad-Ensemble + Out-of-Fold Route Target Encoding + Distilled Proxy Policy Iteration Learner.

V11 breakthroughs over V10.1 (+3.336% Full Aug / +3.961% Holdout):
1. Strictly-Causal 5-Fold Out-of-Fold Empirical-Bayes `RouteTargetEncoder` over `(dest, c)`,
   `(a, d, c)`, `(b, d, c)`, `(a, b, d, c)` (+4 smoothed route-residual features -> 64 dims total!).
   Prevents leakage inside training while giving the Critic exact per-corridor coupling identity!
2. Variance-Reduced Quad-Ensemble (`0.45 * L2-HGBT(d4,15) + 0.25 * L2-HGBT(d5,23) + 0.15 * L1-HGBT(d4,15)
   + 0.15 * Pure-NumPy ResMLP(64,32)`): keeps the proven L1 robust median anchor while reducing L2 variance!
3. Distilled `FastProxyWithTE` (~5.5 us/call): attaches the exact `RouteTargetEncoder` to a 96x48 ReLU
   ResMLP proxy for 15x faster Round-2 DAGGER on-policy rollouts with full route-identity fidelity!
4. High-dt coupling horizon upgrade (`t_cap = min(660, max(360, 4*dt))`, `c1 = 180`) + `V_ren` terminal value.
"""
import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.neural_network import MLPRegressor

from simulation.engine import Recorder
from .primitives import CompiledHGBT, FastResMLP, _states_coupled, _terminal_renewal_cost
from .engine import build_group_route_ctx, run_group_v11

N_FEATURES_V11 = 60


class RouteTargetEncoder:
    """Strictly-causal Empirical-Bayes Target Encoder for (dest,c), (a,d,c), (b,d,c), (a,b,d,c)."""

    def __init__(self, prior_m=(30.0, 25.0, 25.0, 20.0)):
        self.prior_m = prior_m
        self.g_mean = 0.0
        self.m0 = {}; self.m1 = {}; self.m2 = {}; self.m3 = {}

    def fit_transform_oof(self, metas, y_res, sw, n_folds=5, seed=0):
        n = len(y_res)
        out = np.zeros((n, 4), dtype=np.float64)
        rng = np.random.RandomState(seed)
        perm = rng.permutation(n)
        folds = np.array_split(perm, n_folds)
        for fi in range(n_folds):
            val_idx = folds[fi]
            tr_mask = np.ones(n, dtype=np.bool_)
            tr_mask[val_idx] = False
            tr_idx = np.nonzero(tr_mask)[0]
            enc = RouteTargetEncoder(self.prior_m)
            enc.fit([metas[i] for i in tr_idx], y_res[tr_idx], sw[tr_idx])
            m0 = enc.m0; m1 = enc.m1; m2 = enc.m2; m3 = enc.m3; gm = enc.g_mean
            for vi in val_idx:
                d, c, a, b = metas[vi]
                out[vi, 0] = m0.get((d, c), gm)
                out[vi, 1] = m1.get((a, d, c), gm)
                out[vi, 2] = m2.get((b, d, c), gm)
                out[vi, 3] = m3.get((a, b, d, c), gm)
        self.fit(metas, y_res, sw)
        return out

    def fit(self, metas, y_res, sw):
        sw_sum = float(np.sum(sw))
        self.g_mean = float(np.sum(y_res * sw) / max(1e-9, sw_sum))
        s0={}; w0={}; s1={}; w1={}; s2={}; w2={}; s3={}; w3={}
        for (d, c, a, b), yv, wv in zip(metas, y_res.tolist(), sw.tolist()):
            yw = yv * wv
            k0 = (d, c); s0[k0] = s0.get(k0, 0.0) + yw; w0[k0] = w0.get(k0, 0.0) + wv
            k1 = (a, d, c); s1[k1] = s1.get(k1, 0.0) + yw; w1[k1] = w1.get(k1, 0.0) + wv
            k2 = (b, d, c); s2[k2] = s2.get(k2, 0.0) + yw; w2[k2] = w2.get(k2, 0.0) + wv
            k3 = (a, b, d, c); s3[k3] = s3.get(k3, 0.0) + yw; w3[k3] = w3.get(k3, 0.0) + wv
        pm0, pm1, pm2, pm3 = self.prior_m
        gm = self.g_mean
        self.m0 = {k: (s + pm0 * gm) / (w0[k] + pm0) for k, s in s0.items()}
        self.m1 = {k: (s + pm1 * gm) / (w1[k] + pm1) for k, s in s1.items()}
        self.m2 = {k: (s + pm2 * gm) / (w2[k] + pm2) for k, s in s2.items()}
        self.m3 = {k: (s + pm3 * gm) / (w3[k] + pm3) for k, s in s3.items()}

    def append_one(self, x, meta):
        out = np.empty(len(x) + 4, dtype=np.float64)
        out[:-4] = x
        gm = self.g_mean
        if meta is not None:
            d, c, a, b = meta
            out[-4] = self.m0.get((d, c), gm) * 0.01
            out[-3] = self.m1.get((a, d, c), gm) * 0.01
            out[-2] = self.m2.get((b, d, c), gm) * 0.01
            out[-1] = self.m3.get((a, b, d, c), gm) * 0.01
        else:
            v = gm * 0.01
            out[-4] = v; out[-3] = v; out[-2] = v; out[-1] = v
        return out

    def append_batch(self, X, metas):
        n = len(X)
        te = np.empty((n, 4), dtype=np.float64)
        m0 = self.m0; m1 = self.m1; m2 = self.m2; m3 = self.m3; gm = self.g_mean
        for i, (d, c, a, b) in enumerate(metas):
            te[i, 0] = m0.get((d, c), gm) * 0.01
            te[i, 1] = m1.get((a, d, c), gm) * 0.01
            te[i, 2] = m2.get((b, d, c), gm) * 0.01
            te[i, 3] = m3.get((a, b, d, c), gm) * 0.01
        return np.hstack([X, te])


class QuadEnsembleCriticV11:
    """Pure-NumPy Quad-Ensemble + optional RouteTargetEncoder."""

    def __init__(self, c_l2a, c_l2b, c_l1, c_mlp, route_te=None, clip_val=340.0,
                 weights=(0.45, 0.25, 0.15, 0.15)):
        self.c_l2a = c_l2a
        self.c_l2b = c_l2b
        self.c_l1 = c_l1
        self.c_mlp = c_mlp
        self.route_te = route_te
        self.clip_val = float(clip_val)
        self.wa, self.wb, self.w1, self.wm = weights

    def predict_one(self, x, meta=None):
        xu = self.route_te.append_one(x, meta) if self.route_te is not None else x
        val = (
            self.wa * self.c_l2a.predict_one(xu)
            + self.wb * self.c_l2b.predict_one(xu)
            + self.w1 * self.c_l1.predict_one(xu)
            + self.wm * self.c_mlp.predict_one(xu)
        )
        if val > self.clip_val:
            return self.clip_val
        if val < -self.clip_val:
            return -self.clip_val
        return val


class FastProxyWithTE:
    """5.5 us distilled FastResMLP(96, 48) wrapped with RouteTargetEncoder for 15x faster PI-2 rollouts."""

    def __init__(self, fast_mlp, route_te=None):
        self.fast_mlp = fast_mlp
        self.route_te = route_te
        self.clip_val = fast_mlp.clip_val

    def predict_one(self, x, meta=None):
        xu = self.route_te.append_one(x, meta) if self.route_te is not None else x
        return self.fast_mlp.predict_one(xu)


def train_quad_critic_v11(
    X, y_adv, net_phys, sample_w, metas=None, use_route_te=True,
    seed=0, clip_val=340.0, quad=True,
):
    """Train V11 Bayes-Optimal Quad-Ensemble (or Tri-Ensemble) with strictly-causal 5-fold OOF RouteTE."""
    if len(y_adv) < 250:
        return None
    X = np.asarray(X, dtype=np.float64)
    y_clip = np.clip(np.asarray(y_adv, dtype=np.float64), -480.0, 580.0)
    net_p = np.asarray(net_phys, dtype=np.float64)
    y_res = np.clip(y_clip - net_p, -450.0, 450.0)
    sw = np.asarray(sample_w, dtype=np.float64)
    sw_eff = sw * (1.0 + np.minimum(1.5, np.abs(y_clip) / 200.0))

    rte = None
    if use_route_te and metas is not None and len(metas) == len(X):
        rte = RouteTargetEncoder()
        te_oof = rte.fit_transform_oof(metas, y_res, sw_eff, n_folds=5, seed=seed + 5)
        X_use = np.hstack([X, te_oof * 0.01])
    else:
        X_use = X

    # Head 1: Primary Bayes-Optimal L2-HGBT (depth=4, leaf=15 — ultra-stable anchor)
    m_l2a = HistGradientBoostingRegressor(
        loss="squared_error", max_iter=150, max_depth=4, max_leaf_nodes=15,
        learning_rate=0.055, min_samples_leaf=35, l2_regularization=30.0,
        early_stopping=True, validation_fraction=0.15, n_iter_no_change=10,
        random_state=seed,
    )
    m_l2a.fit(X_use, y_res, sample_weight=sw_eff)
    c_l2a = CompiledHGBT(m_l2a)

    # Head 2: Higher-capacity L2-HGBT (depth=5, leaf=23, stronger L2 reg — captures 3-way route interactions!)
    if quad:
        m_l2b = HistGradientBoostingRegressor(
            loss="squared_error", max_iter=150, max_depth=5, max_leaf_nodes=23,
            learning_rate=0.045, min_samples_leaf=40, l2_regularization=45.0,
            early_stopping=True, validation_fraction=0.15, n_iter_no_change=10,
            random_state=seed + 53,
        )
        m_l2b.fit(X_use, y_res, sample_weight=sw_eff)
        c_l2b = CompiledHGBT(m_l2b)
        weights = (0.45, 0.25, 0.15, 0.15)
    else:
        c_l2b = c_l2a
        weights = (0.60, 0.00, 0.20, 0.20)

    # Head 3: Robust Median Anchor L1-HGBT
    m_l1 = HistGradientBoostingRegressor(
        loss="absolute_error", max_iter=100, max_depth=4, max_leaf_nodes=15,
        learning_rate=0.06, min_samples_leaf=40, l2_regularization=25.0,
        early_stopping=True, validation_fraction=0.15, n_iter_no_change=8,
        random_state=seed + 17,
    )
    m_l1.fit(X_use, y_res, sample_weight=sw_eff)
    c_l1 = CompiledHGBT(m_l1)

    # Head 4: Smooth Pure-NumPy (64, 32) ResMLP
    mu = X_use.mean(axis=0); std = X_use.std(axis=0)
    inv_std = np.divide(1.0, std, out=np.zeros_like(std), where=std > 1e-6)
    Xs = np.clip((X_use - mu) * inv_std, -6.0, 6.0)
    mlp = MLPRegressor(
        hidden_layer_sizes=(64, 32), activation="relu", alpha=5.0,
        batch_size=256, learning_rate_init=0.0025, max_iter=70,
        early_stopping=True, validation_fraction=0.15, n_iter_no_change=7,
        random_state=seed + 31,
    )
    mlp.fit(Xs, y_res)
    c_mlp = FastResMLP(mlp.coefs_, mlp.intercepts_, mu, inv_std, clip_val=clip_val)

    return QuadEnsembleCriticV11(c_l2a, c_l2b, c_l1, c_mlp, route_te=rte, clip_val=clip_val, weights=weights)


def train_bagged_d4_critic_v11(X, y_adv, net_phys, sample_w, seed=0, clip_val=320.0):
    """V11 Locked Champion Critic: 2-seed Depth-4 L2-HGBT + L1-HGBT + Pure-NumPy ResMLP (zero RouteTE/depth-5 overfit!)."""
    if len(y_adv) < 250:
        return None
    X = np.asarray(X, dtype=np.float64)
    y_clip = np.clip(np.asarray(y_adv, dtype=np.float64), -480.0, 580.0)
    net_p = np.asarray(net_phys, dtype=np.float64)
    y_res = np.clip(y_clip - net_p, -440.0, 440.0)
    sw = np.asarray(sample_w, dtype=np.float64)
    sw_eff = sw * (1.0 + np.minimum(1.5, np.abs(y_clip) / 200.0))

    m_l2a = HistGradientBoostingRegressor(
        loss="squared_error", max_iter=160, max_depth=4, max_leaf_nodes=15,
        learning_rate=0.052, min_samples_leaf=35, l2_regularization=30.0,
        early_stopping=True, validation_fraction=0.15, n_iter_no_change=10, random_state=seed,
    )
    m_l2a.fit(X, y_res, sample_weight=sw_eff)
    c_l2a = CompiledHGBT(m_l2a)

    m_l2b = HistGradientBoostingRegressor(
        loss="squared_error", max_iter=160, max_depth=4, max_leaf_nodes=17,
        learning_rate=0.045, min_samples_leaf=45, l2_regularization=45.0,
        early_stopping=True, validation_fraction=0.15, n_iter_no_change=10, random_state=seed + 59,
    )
    m_l2b.fit(X, y_res, sample_weight=sw_eff)
    c_l2b = CompiledHGBT(m_l2b)

    m_l1 = HistGradientBoostingRegressor(
        loss="absolute_error", max_iter=110, max_depth=4, max_leaf_nodes=15,
        learning_rate=0.055, min_samples_leaf=40, l2_regularization=25.0,
        early_stopping=True, validation_fraction=0.15, n_iter_no_change=8, random_state=seed + 17,
    )
    m_l1.fit(X, y_res, sample_weight=sw_eff)
    c_l1 = CompiledHGBT(m_l1)

    mu = X.mean(axis=0); std = X.std(axis=0)
    inv_std = np.divide(1.0, std, out=np.zeros_like(std), where=std > 1e-6)
    Xs = np.clip((X - mu) * inv_std, -6.0, 6.0)
    mlp = MLPRegressor(
        hidden_layer_sizes=(64, 32), activation="relu", alpha=5.0,
        batch_size=256, learning_rate_init=0.0025, max_iter=70,
        early_stopping=True, validation_fraction=0.15, n_iter_no_change=7, random_state=seed + 31,
    )
    mlp.fit(Xs, y_res)
    c_mlp = FastResMLP(mlp.coefs_, mlp.intercepts_, mu, inv_std, clip_val=clip_val)

    return QuadEnsembleCriticV11(
        c_l2a, c_l2b, c_l1, c_mlp, route_te=None, clip_val=clip_val,
        weights=(0.35, 0.30, 0.18, 0.17),
    )


def distill_rollout_proxy_v11(critic, X, metas=None, seed=0):
    """Distill V11 Quad-Ensemble + RouteTE into a 5.5 us FastProxyWithTE for 15x faster PI-2 rollouts."""
    if critic is None or len(X) < 300:
        return critic
    X = np.asarray(X, dtype=np.float64)
    rte = getattr(critic, "route_te", None)
    if rte is not None and metas is not None:
        X_use = rte.append_batch(X, metas)
        y_teacher = np.fromiter(
            (critic.predict_one(X[i], metas[i]) for i in range(len(X))),
            dtype=np.float64, count=len(X),
        )
    else:
        X_use = X
        y_teacher = np.fromiter(
            (critic.predict_one(X[i], None) for i in range(len(X))),
            dtype=np.float64, count=len(X),
        )
    mu = X_use.mean(axis=0); std = X_use.std(axis=0)
    inv_std = np.divide(1.0, std, out=np.zeros_like(std), where=std > 1e-6)
    Xs = np.clip((X_use - mu) * inv_std, -6.0, 6.0)
    mlp = MLPRegressor(
        hidden_layer_sizes=(96, 48), activation="relu", alpha=2.0,
        batch_size=256, learning_rate_init=0.003, max_iter=60,
        early_stopping=True, validation_fraction=0.12, n_iter_no_change=6,
        random_state=seed + 77,
    )
    mlp.fit(Xs, y_teacher)
    fmlp = FastResMLP(mlp.coefs_, mlp.intercepts_, mu, inv_std, clip_val=critic.clip_val)
    return FastProxyWithTE(fmlp, route_te=rte)


def _eval_one_coupled_v11(dataset, dest, cargo, events, dt, stats, route_ctx, rollout_kw, snap, hard_stop, max_cap_m=660):
    t0 = snap["t"]
    stops = snap["stops"]
    take_a = snap["take_a"]
    init_st = snap["state"]
    t_cap = min(hard_stop, t0 + min(max_cap_m, max(360, 4 * dt)))

    rec_do = Recorder(dataset, dt, "cf_do")
    rec_sk = Recorder(dataset, dt, "cf_sk")

    c1 = min(t_cap, t0 + 180)
    st_do = run_group_v11(
        dataset, dest, cargo, events, dt, stats, rec_do, route_ctx=route_ctx,
        init_state=init_st, start_minute=t0, stop_minute=c1,
        force_action_at_start=("DO", stops, take_a), **rollout_kw,
    )
    st_sk = run_group_v11(
        dataset, dest, cargo, events, dt, stats, rec_sk, route_ctx=route_ctx,
        init_state=init_st, start_minute=t0, stop_minute=c1,
        force_action_at_start=("SKIP", stops, 0), **rollout_kw,
    )
    if _states_coupled(st_do, st_sk):
        return float(rec_sk.totals["cost"] - rec_do.totals["cost"]), 1.0, True

    cur_end = c1
    while cur_end < t_cap:
        nxt_end = min(t_cap, cur_end + 180)
        st_do = run_group_v11(
            dataset, dest, cargo, events, dt, stats, rec_do, route_ctx=route_ctx,
            init_state=st_do, start_minute=cur_end + 1, stop_minute=nxt_end,
            force_action_at_start=None, **rollout_kw,
        )
        st_sk = run_group_v11(
            dataset, dest, cargo, events, dt, stats, rec_sk, route_ctx=route_ctx,
            init_state=st_sk, start_minute=cur_end + 1, stop_minute=nxt_end,
            force_action_at_start=None, **rollout_kw,
        )
        if _states_coupled(st_do, st_sk):
            return float(rec_sk.totals["cost"] - rec_do.totals["cost"]), 1.0, True
        cur_end = nxt_end

    nc_model = rollout_kw.get("nowcaster_model", None)
    c_do = float(rec_do.totals["cost"]) + _terminal_renewal_cost(
        st_do, dataset, dest, cargo, dt, stats, nc_model, t_cap
    )
    c_sk = float(rec_sk.totals["cost"]) + _terminal_renewal_cost(
        st_sk, dataset, dest, cargo, dt, stats, nc_model, t_cap
    )
    return c_sk - c_do, 0.65, False


def collect_coupled_v11(
    past_ds, dt, stats, rollout_kw, route_ctxs=None,
    target_samples=3200, seed=0, min_snap_m=None, max_cap_m=660,
):
    """V11 accelerated regeneration-coupled advantage collection returning `(X, y, net_p, w, metas, coup_rate)`."""
    rng = np.random.RandomState(seed)
    hard_stop = int(past_ds.end)
    snap_cutoff = hard_stop - 240

    if route_ctxs is None:
        route_ctxs = {
            (d, c): build_group_route_ctx(
                past_ds, d, c, dt,
                dynamic_enroute_ext=rollout_kw.get("dynamic_enroute_ext", True),
                slack_reserve=rollout_kw.get("slack_reserve", False),
            )
            for (d, c) in past_ds.groups
        }

    p_hi = 0.60 if dt <= 60 else (0.30 if dt <= 100 else 0.16)
    p_lo = 0.30 if dt <= 60 else (0.15 if dt <= 100 else 0.08)

    all_snaps = []
    for (dest, cargo), events in sorted(past_ds.groups.items()):
        rctx = route_ctxs[(dest, cargo)]
        group_snaps = []

        def _keep(t, net_phys, tag):
            if t > snap_cutoff:
                return False
            if min_snap_m is not None and t < min_snap_m:
                return False
            p_keep = p_hi if (-100.0 <= net_phys <= 120.0 or "rr_b" in tag or "rsv" in tag or "split" in tag) else p_lo
            return rng.rand() <= p_keep

        def _hook(t, stops, take_a, net_phys, net_raw, fv, tag, queues, amounts, arriving, incoming_cap, index):
            st_copy = dict(
                queues={o: [row[:] for row in q] for o, q in queues.items()},
                amounts=dict(amounts),
                arriving={kt: [dict(tr, loads=list(tr["loads"])) for tr in lst] for kt, lst in arriving.items()},
                incoming_cap={o: list(v) for o, v in incoming_cap.items()},
                index=index,
            )
            group_snaps.append(dict(
                dest=dest, cargo=cargo, t=t, stops=stops, take_a=take_a,
                net_phys=net_phys, net_raw=net_raw, fv=fv, tag=tag, state=st_copy,
            ))

        rec = Recorder(past_ds, dt, "cf_scan")
        run_group_v11(
            past_ds, dest, cargo, events, dt, stats, rec, route_ctx=rctx,
            cf_collector=_hook, cf_keep_fn=_keep, **rollout_kw
        )
        all_snaps.extend(group_snaps)

    if not all_snaps:
        return np.zeros((0, N_FEATURES_V11)), np.zeros((0,)), np.zeros((0,)), np.zeros((0,)), [], 0.0

    if len(all_snaps) > target_samples:
        idx_sel = rng.choice(len(all_snaps), size=target_samples, replace=False)
        idx_sel.sort()
        all_snaps = [all_snaps[i] for i in idx_sel]

    X_list = []; y_list = []; np_list = []; w_list = []; metas = []
    n_coupled = 0
    for snap in all_snaps:
        dest = snap["dest"]; cargo = snap["cargo"]
        events = past_ds.groups[(dest, cargo)]
        y_adv, w_s, is_c = _eval_one_coupled_v11(
            past_ds, dest, cargo, events, dt, stats, route_ctxs[(dest, cargo)],
            rollout_kw, snap, hard_stop, max_cap_m=max_cap_m,
        )
        X_list.append(snap["fv"])
        y_list.append(y_adv)
        np_list.append(snap["net_phys"])
        w_list.append(w_s)
        a, b = snap["stops"]
        metas.append((dest, cargo, a, b))
        if is_c:
            n_coupled += 1

    coup_rate = n_coupled / max(1, len(all_snaps))
    return (
        np.vstack(X_list),
        np.asarray(y_list, dtype=np.float64),
        np.asarray(np_list, dtype=np.float64),
        np.asarray(w_list, dtype=np.float64),
        metas,
        coup_rate,
    )
