"""Self-contained official-format runner for Neural-OR V13 Champion (`--policy neural_or_v13`).

Strictly adheres to competition judging rules (`--test <data> --out <out>`, zero external history):
1. Causal Conveyor-WIP Unbiased Cold-Start & Early-Recency Nowcaster (`CausalNowcasterV9Plus`).
2. Warm-Dock Continuing Online Polyak-Damped Three-Order Policy Iteration (`PI-3`) with boundary-focused `HybridProxyV13`.
3. 8-Head Multi-Depth Variance-Reduced Pure-NumPy Ensemble (`BagEnsembleCriticV13`) + regime-safe speculative LCB (`dt <= 80`).
4. Action-Feasible Reserved 3-Stop En-Route Synergy (`rsv_v14`), Batch-Aligned Origin Splitting (`split_a_v14`), and Exact Hub Coupling.
"""
import os

os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
os.environ.setdefault("NUMEXPR_NUM_THREADS", "1")
os.environ.setdefault("VECLIB_MAXIMUM_THREADS", "1")

import argparse
import concurrent.futures
import csv
import hashlib
import json
import multiprocessing as mp
import pickle
import time
import warnings
from pathlib import Path
import numpy as np

from simulation.common import load_transfer, load_upstream
from simulation.engine import Dataset, Recorder, baseline_trips
from .primitives import DAY
from .nowcaster import CausalNowcasterV9Plus
from .v13_engine import build_group_route_ctx_v13, run_group_v13
from .v13_policy_iter import (
    PolyakBlendCriticV13,
    collect_coupled_v13,
    distill_tree_proxy_v13,
    train_bag8_critic_v13,
)

_GCTX_V13 = {}


def _atomic_pickle_dump(obj, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f".tmp.{os.getpid()}")
    with tmp.open("wb") as f:
        pickle.dump(obj, f, protocol=pickle.HIGHEST_PROTOCOL)
    os.replace(tmp, path)


def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def v13_regime_kw(dt):
    """Return regime-locked physical and action-space parameters for waiting tier `dt`."""
    m = 0.04 if dt <= 40 else (0.08 if dt == 60 else (0.10 if dt <= 100 else 0.14))
    ku = 0.25 if dt <= 40 else (0.50 if dt == 60 else (0.75 if dt <= 120 else 0.95))
    kd = 0.05 if dt <= 40 else (0.15 if dt == 60 else 0.25)
    use_rsv3 = (dt >= 80)
    return dict(
        margin=m, k_up=ku, k_dn=kd, sparse_scale=4.0,
        busy_a_min_joint_fill=(0.66 if dt <= 120 else 0.78),
        trunc_normal_pickup=True, dynamic_enroute_ext=True, max_dyn_stops=4, ext_margin_add=0.00,
        slack_reserve=use_rsv3, unlock_rsv_ext=False,
        rsv_v14=use_rsv3,
        dyn_ext_v14=False,
        long_leg_safe=(dt <= 60),
        split_a_safe=(dt <= 60),
        split_a_v14=(dt >= 80),
        split_a_ai_gate=False,
        anticipatory_lock=True, wide_band=True,
        smooth_busy_b=True, contention_shadow=True,
        use_v10_critic_feats=False, use_asym_sig=False,
    )


def _lcb_params(dt, dm, has_critic):
    """Regime-safe speculative LCB penalty: active only on tight-deadline regimes (`dt <= 80`), disabled on `dt >= 100`."""
    if not has_critic or dt >= 100:
        return 0.0, 0.0
    if dt <= 20:
        return 0.22, 13.0
    if dt <= 60:
        if dm == 0:
            return 0.14, 15.0
        if dm == 1:
            return 0.18, 15.0
        if dm == 2:
            return 0.22, 17.0
        return 0.28, 18.0
    # dt == 80
    if dm <= 1:
        return 0.14, 18.0
    if dm == 2:
        return 0.18, 20.0
    return 0.18, 22.0


def build_v13_schedule(
    dataset, dt, nc, nc_models_by_dm, base_kw, rctx_all, sample_scale=0.80, cache_dir=None,
):
    """Build strictly-causal V13 Continuing Online Polyak-PI3 expanding schedule (bit-for-bit truncation invariant)."""
    d0 = nc.day0
    end_m = int(dataset.end)
    m, ku, kd = base_kw["margin"], base_kw["k_up"], base_kw["k_dn"]
    use_rsv3 = base_kw["slack_reserve"]
    exp_rsv3 = bool(use_rsv3 and base_kw.get("rsv_v14", False))
    max_cap = 480 if dt <= 100 else (540 if dt <= 120 else 660)

    if dt <= 20:
        schedule = [dict(
            minute=d0, mode="direct", margin=m, k_up=ku, k_dn=kd,
            nc_model=None, adv_critic=None, adv_alpha=0.0, adv_min_score=0.0,
            adv_beta_std=0.0, adv_std_knee=0.0,
        )]
        if d0 + 60 <= end_m:
            schedule.append(dict(
                minute=d0 + 60, mode="v13",
                margin=m + 0.03, k_up=ku + 0.15, k_dn=kd + 0.08,
                nc_model=None, adv_critic=None, adv_alpha=0.0, adv_min_score=0.0,
                adv_beta_std=0.0, adv_std_knee=0.0,
            ))
        if d0 + 1 * DAY <= end_m:
            schedule.append(dict(
                minute=d0 + 1 * DAY, mode="v13",
                margin=m, k_up=ku, k_dn=kd,
                nc_model=None, adv_critic=None, adv_alpha=0.0, adv_min_score=0.0,
                adv_beta_std=0.0, adv_std_knee=0.0,
            ))
        prev_snap_end = d0 + 60
    elif dt <= 120:
        d0_margin = m if dt <= 40 else max(0.0, m - 0.01)
        schedule = [dict(
            minute=d0, mode="v13",
            margin=d0_margin, k_up=ku * (0.90 if dt <= 40 else 0.80), k_dn=kd * (0.85 if dt <= 40 else 0.75),
            nc_model=None, adv_critic=None, adv_alpha=0.0, adv_min_score=0.0,
            adv_beta_std=0.0, adv_std_knee=0.0,
        )]
        prev_snap_end = d0 + 60
    else:
        schedule = [dict(
            minute=d0, mode="v13",
            margin=m + 0.03, k_up=ku + 0.15, k_dn=kd + 0.08,
            nc_model=None, adv_critic=None, adv_alpha=0.0, adv_min_score=0.0,
            adv_beta_std=0.0, adv_std_knee=0.0,
        )]
        prev_snap_end = d0 + 60

    pi1_chunks = []
    pi2_chunks = []
    pi3_chunks = []
    prev_nc = None
    prev_deploy = None
    prev_X = None
    prev_np = None

    max_day = int((end_m - d0) // DAY) + 2
    cp_marks = []
    if 40 <= dt <= 60:
        cp_marks.append((720, 0))   # 12h Day-0 afternoon early bootstrap (high 70% coupling on dt<=60!)
    if dt >= 40:
        cp_marks.append((1 * DAY, 1))
    for dm in [2, 3, 5, 7, 10] + list(range(14, max_day, 7)):
        cp_marks.append((dm * DAY, dm))

    n_table = {
        0:  (700, 500),
        1:  (1100, 700),
        2:  (1500, 800),
        3:  (1500, 800),
        5:  (1900, 950),
        7:  (2000, 1000),
        10: (1900, 950),
        14: (2200, 1000),
        21: (2600, 1100),
        28: (2600, 1100),
    }

    last_sched_m = d0 + 60
    resume_idx = 0
    if cache_dir is not None:
        cdir = Path(cache_dir)
        for idx in range(len(cp_marks) - 1, -1, -1):
            off_m_i, dm_i = cp_marks[idx]
            cut_m_i = d0 + off_m_i
            if cut_m_i > end_m:
                continue
            cp_file = cdir / f"cp_dt{dt:03d}_dm{dm_i:02d}_{cut_m_i}.pkl"
            if cp_file.is_file():
                try:
                    with cp_file.open("rb") as f:
                        st_saved = pickle.load(f)
                    if st_saved.get("cut_m") == cut_m_i and st_saved.get("d0") == d0:
                        schedule = st_saved["schedule"]
                        pi1_chunks = st_saved["pi1_chunks"]
                        pi2_chunks = st_saved["pi2_chunks"]
                        pi3_chunks = st_saved["pi3_chunks"]
                        prev_nc = st_saved["prev_nc"]
                        prev_deploy = st_saved["prev_deploy"]
                        prev_X = st_saved["prev_X"]
                        prev_np = st_saved["prev_np"]
                        prev_snap_end = st_saved["prev_snap_end"]
                        last_sched_m = st_saved["last_sched_m"]
                        resume_idx = idx + 1
                        break
                except Exception:
                    pass

    for off_m, dm in cp_marks[resume_idx:]:
        cut_m = d0 + off_m
        if cut_m > end_m:
            break
        for nc_dm in sorted(nc_models_by_dm):
            if dt <= 20 and nc_dm < 4:
                continue
            nc_cut = d0 + nc_dm * DAY
            if last_sched_m < nc_cut < cut_m and nc_cut <= end_m and schedule:
                last_s = dict(schedule[-1])
                last_s["minute"] = nc_cut
                last_s["nc_model"] = nc_models_by_dm[nc_dm]
                schedule.append(last_s)
                prev_nc = nc_models_by_dm[nc_dm]

        # Warm-dock zero-black-hole window: warm up queues for 180m before prev_snap_end,
        # and sample strictly t >= prev_snap_end so 20:00-24:00 evening peaks are never lost!
        win_start = max(d0 + 60, prev_snap_end - 180)
        win_df = dataset.frame[(dataset.frame.m >= win_start) & (dataset.frame.m < cut_m)].copy()
        if win_df.empty or int(win_df.m.max()) - 240 < prev_snap_end:
            last_sched_m = cut_m
            continue
        win_ds = Dataset(dataset.directory, win_df)

        for (d, c) in sorted(win_ds.groups):
            if (d, c) not in rctx_all:
                rctx_all[(d, c)] = build_group_route_ctx_v13(
                    win_ds, d, c, dt,
                    dynamic_enroute_ext=True, slack_reserve=use_rsv3, expanded_rsv=exp_rsv3,
                )

        if dm < 2 or (dt <= 20 and dm < 4):
            cur_nc = None
        else:
            cur_nc = nc_models_by_dm.get(dm, prev_nc)

        nc_for_rollout = cur_nc if cur_nc is not None else prev_nc
        n_hi, n_lo = n_table.get(dm, (2400, 1000))
        n_samp = int(round((n_hi if dt >= 40 else n_lo) * sample_scale))
        seed_id = dm if dm > 0 else 99
        min_sc_dt = 0.0
        r_beta, r_knee = _lcb_params(dt, dm, has_critic=True)

        if ((dm >= 3 and dt >= 40) or (dm >= 5 and dt <= 20)) and prev_deploy is not None:
            p_prev = distill_tree_proxy_v13(
                prev_deploy, prev_X, seed=dt * 10000 + seed_id * 10 + 1, net_phys=prev_np,
            )
            X2, y2, np2, w2, _, _ = collect_coupled_v13(
                win_ds, dt, nc,
                {
                    **base_kw, "nowcaster_model": nc_for_rollout, "adv_critic": p_prev, "adv_alpha": 1.0,
                    "adv_beta_std": r_beta, "adv_std_knee": r_knee, "adv_min_score": min_sc_dt,
                },
                route_ctxs=rctx_all, target_samples=n_samp, min_snap_m=prev_snap_end,
                seed=dt * 10000 + seed_id * 10 + 2, max_cap_m=max_cap,
            )
            if len(y2) >= 200:
                pi2_chunks.append((X2, y2, np2, w2))
                if len(pi2_chunks) > 5:
                    pi2_chunks = pi2_chunks[-5:]

            p1_use = pi1_chunks[-3:]
            dag_X = [c[0] for c in p1_use] + [c[0] for c in pi2_chunks]
            dag_y = [c[1] for c in p1_use] + [c[1] for c in pi2_chunks]
            dag_np = [c[2] for c in p1_use] + [c[2] for c in pi2_chunks]
            n_p2 = len(pi2_chunks)
            p2_ws = [0.55 + 0.45 * (i + 1) / max(1, n_p2) for i in range(n_p2)]
            dag_w = [c[3] * 0.25 for c in p1_use] + [c[3] * ww for c, ww in zip(pi2_chunks, p2_ws)]
            X_mid = np.vstack(dag_X)
            np_mid = np.concatenate(dag_np)
            c_mid = train_bag8_critic_v13(
                X_mid, np.concatenate(dag_y), np_mid, np.concatenate(dag_w),
                seed=dt * 10000 + seed_id * 10 + 3,
            )

            if dm >= (3 if dt <= 100 else 5) and c_mid is not None:
                p_mid = distill_tree_proxy_v13(
                    c_mid, X_mid, seed=dt * 10000 + seed_id * 10 + 4, net_phys=np_mid,
                )
                X3, y3, np3, w3_s, _, _ = collect_coupled_v13(
                    win_ds, dt, nc,
                    {
                        **base_kw, "nowcaster_model": nc_for_rollout, "adv_critic": p_mid, "adv_alpha": 1.0,
                        "adv_beta_std": r_beta, "adv_std_knee": r_knee, "adv_min_score": min_sc_dt,
                    },
                    route_ctxs=rctx_all, target_samples=n_samp, min_snap_m=prev_snap_end,
                    seed=dt * 10000 + seed_id * 10 + 5, max_cap_m=max_cap,
                )
                if len(y3) >= 200:
                    pi3_chunks.append((X3, y3, np3, w3_s))
                    if len(pi3_chunks) > 5:
                        pi3_chunks = pi3_chunks[-5:]

                d3_X = [c[0] for c in p1_use] + [c[0] for c in pi2_chunks] + [c[0] for c in pi3_chunks]
                d3_y = [c[1] for c in p1_use] + [c[1] for c in pi2_chunks] + [c[1] for c in pi3_chunks]
                d3_np = [c[2] for c in p1_use] + [c[2] for c in pi2_chunks] + [c[2] for c in pi3_chunks]
                n_p3 = len(pi3_chunks)
                p3_ws = [0.65 + 0.35 * (i + 1) / max(1, n_p3) for i in range(n_p3)]
                d3_w = (
                    [c[3] * 0.10 for c in p1_use]
                    + [c[3] * (0.55 * ww) for c, ww in zip(pi2_chunks, p2_ws)]
                    + [c[3] * (0.90 * ww) for c, ww in zip(pi3_chunks, p3_ws)]
                )
                X_all = np.vstack(d3_X)
                np_all = np.concatenate(d3_np)
                c3 = train_bag8_critic_v13(
                    X_all, np.concatenate(d3_y), np_all, np.concatenate(d3_w),
                    seed=dt * 10000 + seed_id * 10 + 6,
                )
                deploy_critic = PolyakBlendCriticV13(c_mid, c3, w_new=0.65) if (c_mid is not None and c3 is not None) else (c3 or c_mid)
                prev_X = X_all
                prev_np = np_all
            else:
                deploy_critic = c_mid
                prev_X = X_mid
                prev_np = np_mid
        else:
            X1, y1, np1, w1, _, _ = collect_coupled_v13(
                win_ds, dt, nc, {**base_kw, "nowcaster_model": nc_for_rollout, "adv_min_score": min_sc_dt},
                route_ctxs=rctx_all, target_samples=n_samp, min_snap_m=prev_snap_end,
                seed=dt * 10000 + seed_id * 10 + 1, max_cap_m=(360 if dm == 0 else max_cap),
            )
            if len(y1) > 0:
                pi1_chunks.append((X1, y1, np1, w1))

            critic_pi1 = None
            X_p1_all = None
            np_p1_all = None
            if pi1_chunks:
                X_p1_all = np.vstack([c[0] for c in pi1_chunks])
                y_p1_all = np.concatenate([c[1] for c in pi1_chunks])
                np_p1_all = np.concatenate([c[2] for c in pi1_chunks])
                w_p1_all = np.concatenate([c[3] for c in pi1_chunks])
                critic_pi1 = train_bag8_critic_v13(
                    X_p1_all, y_p1_all, np_p1_all, w_p1_all,
                    seed=dt * 10000 + seed_id * 10 + 2, early_small=(dm <= 2),
                )

            deploy_critic = critic_pi1
            prev_X = X_p1_all
            prev_np = np_p1_all
            do_pi2 = (dm >= 1 and 40 <= dt <= 100) or (dm >= 2 and dt >= 120) or (dm >= 3 and dt <= 20)
            if do_pi2 and critic_pi1 is not None:
                proxy_pi1 = distill_tree_proxy_v13(
                    critic_pi1, X_p1_all, seed=dt * 10000 + seed_id * 10 + 3, net_phys=np_p1_all,
                )
                X2, y2, np2, w2, _, _ = collect_coupled_v13(
                    win_ds, dt, nc,
                    {
                        **base_kw, "nowcaster_model": nc_for_rollout, "adv_critic": proxy_pi1,
                        "adv_alpha": 0.75 if dm == 1 else (0.90 if dm == 2 else 1.00),
                        "adv_min_score": min_sc_dt,
                    },
                    route_ctxs=rctx_all, target_samples=n_samp, min_snap_m=prev_snap_end,
                    seed=dt * 10000 + seed_id * 10 + 4, max_cap_m=max_cap,
                )
                if len(y2) >= 200:
                    pi2_chunks.append((X2, y2, np2, w2))
                    if len(pi2_chunks) > 5:
                        pi2_chunks = pi2_chunks[-5:]
                    dag_X = [X_p1_all] + [c[0] for c in pi2_chunks]
                    dag_y = [y_p1_all] + [c[1] for c in pi2_chunks]
                    dag_np = [np_p1_all] + [c[2] for c in pi2_chunks]
                    dag_w = [w_p1_all * 0.45] + [c[3] * (0.75 if i < len(pi2_chunks) - 1 else 1.0) for i, c in enumerate(pi2_chunks)]
                    X_d = np.vstack(dag_X)
                    np_d = np.concatenate(dag_np)
                    c2 = train_bag8_critic_v13(
                        X_d, np.concatenate(dag_y), np_d, np.concatenate(dag_w),
                        seed=dt * 10000 + seed_id * 10 + 5, early_small=(dm <= 2),
                    )
                    if c2 is not None:
                        deploy_critic = PolyakBlendCriticV13(critic_pi1, c2, w_new=0.60) if dm == 1 else c2
                        prev_X = X_d
                        prev_np = np_d

        if deploy_critic is None:
            alpha_use = 0.0
        elif dt <= 20:
            alpha_use = 0.90 if dm == 2 else 1.00
        elif dm == 0:
            alpha_use = 0.48
        elif dm == 1:
            alpha_use = 0.80 if dt <= 100 else 0.65
        elif dm == 2:
            alpha_use = 0.92 if dt <= 100 else 0.84
        else:
            alpha_use = 1.00

        beta_use, knee_use = _lcb_params(dt, dm, has_critic=(deploy_critic is not None))

        schedule.append(dict(
            minute=cut_m,
            mode="v13_adv" if deploy_critic is not None else "v13",
            margin=m, k_up=ku, k_dn=kd,
            nc_model=cur_nc,
            adv_critic=deploy_critic,
            adv_alpha=alpha_use,
            adv_min_score=min_sc_dt,
            adv_beta_std=beta_use,
            adv_std_knee=knee_use,
        ))
        prev_deploy = deploy_critic
        prev_nc = cur_nc
        prev_snap_end = int(win_ds.end) - 240 + 1
        last_sched_m = cut_m

        if cache_dir is not None:
            cp_file = Path(cache_dir) / f"cp_dt{dt:03d}_dm{dm:02d}_{cut_m}.pkl"
            _atomic_pickle_dump(
                dict(
                    d0=d0,
                    cut_m=cut_m,
                    dm=dm,
                    schedule=schedule,
                    pi1_chunks=pi1_chunks,
                    pi2_chunks=pi2_chunks,
                    pi3_chunks=pi3_chunks,
                    prev_nc=prev_nc,
                    prev_deploy=prev_deploy,
                    prev_X=prev_X,
                    prev_np=prev_np,
                    prev_snap_end=prev_snap_end,
                    last_sched_m=last_sched_m,
                ),
                cp_file,
            )

    return schedule


def _run_one_dt_v13(dataset, nc, nc_models_by_dm, dt, out_dir, policy_name, sample_scale, cache_dir=None):
    t0 = time.time()
    out_p = Path(out_dir)
    done_file = Path(cache_dir) / f"done_dt{dt:03d}.pkl" if cache_dir is not None else None
    if done_file is not None and done_file.is_file():
        try:
            with done_file.open("rb") as f:
                saved = pickle.load(f)
            alloc_p = out_p / f"alloc_pool_dt{dt:03d}.csv"
            expected_sha = saved["cand"].get("allocation", {}).get("sha256")
            if dt == 0 or (alloc_p.is_file() and expected_sha and _file_sha256(alloc_p) == expected_sha):
                return dt, saved["direct"], saved["cand"], saved["grp_info"], 0.0
        except Exception:
            pass

    rec_b = Recorder(dataset, dt, "baseline")
    for tr in baseline_trips(dataset, dt):
        rec_b.emit(tr)
    direct = rec_b.finish()

    if dt == 0:
        cand = {**direct, "policy": policy_name}
        if done_file is not None:
            _atomic_pickle_dump(dict(direct=direct, cand=cand, grp_info={}), done_file)
        return dt, direct, cand, {}, time.time() - t0

    base_kw = v13_regime_kw(dt)
    use_rsv3 = base_kw["slack_reserve"]
    exp_rsv3 = bool(use_rsv3 and base_kw.get("rsv_v14", False))
    rctx_all = {
        (d, c): build_group_route_ctx_v13(
            dataset, d, c, dt, dynamic_enroute_ext=True, slack_reserve=use_rsv3, expanded_rsv=exp_rsv3,
        )
        for (d, c) in sorted(dataset.groups)
    }

    schedule = build_v13_schedule(
        dataset, dt, nc, nc_models_by_dm, base_kw, rctx_all,
        sample_scale=sample_scale, cache_dir=cache_dir,
    )

    rec = Recorder(dataset, dt, policy_name, out=out_dir)
    for (dest, cargo), events in sorted(dataset.groups.items()):
        run_group_v13(
            dataset, dest, cargo, events, dt, nc, rec,
            route_ctx=rctx_all[(dest, cargo)],
            schedule=schedule,
            record_forecasts=True,
            **base_kw,
        )
    cand = rec.finish()

    grp_info = dict(
        n_checkpoints=len(schedule),
        wmape=cand.get("forecast", {}).get("wmape"),
        dyn_ext=cand["gates"].get("dyn_ext", 0),
        rsv_selected=cand["gates"].get("pi_rsv_ext", 0) + cand["gates"].get("rsv_ext", 0),
        rsv_realized=cand["gates"].get("rsv_ext_realized", 0),
        rsv_loaded=cand["gates"].get("rsv_ext_loaded", 0),
        split_a=cand["gates"].get("pi_split_a", 0) + cand["gates"].get("split_a", 0),
        busy_b=cand["gates"].get("pi_tailA_busyB", 0) + cand["gates"].get("tailA_busyB", 0),
        gates=cand["gates"],
    )
    if done_file is not None:
        _atomic_pickle_dump(dict(direct=direct, cand=cand, grp_info=grp_info), done_file)
    return dt, direct, cand, grp_info, time.time() - t0


def _worker_full_dt_v13(args_tuple):
    dt, out_dir, policy_name, sample_scale, cache_dir = args_tuple
    return _run_one_dt_v13(
        _GCTX_V13["dataset"], _GCTX_V13["nc"], _GCTX_V13["nc_models_by_dm"],
        dt, out_dir, policy_name, sample_scale, cache_dir=cache_dir,
    )


def run_v13_policy(test, out, deltas=None, workers=6, sample_scale=0.80, policy_name="neural_or_v13"):
    """Run Neural-OR V13 Champion across `deltas` and write official `alloc_pool_dt*.csv`, `summary.csv`, `run_results.json`."""
    warnings.filterwarnings("ignore")

    if deltas is None:
        deltas = list(range(0, 181, 20))
    test = Path(test)
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)

    t0 = time.time()
    package = Path(__file__).resolve().parent
    project = package.parent.parent
    code_files = sorted(package.glob("*.py")) + [
        project / "run.py", package.parent / "common.py", package.parent / "engine.py",
    ]
    run_provenance = {
        "sampleScale": float(sample_scale),
        "codeHashes": {
            source.relative_to(project).as_posix(): hashlib.sha256(
                source.read_bytes().replace(b"\r\n", b"\n")
            ).hexdigest()
            for source in code_files
        },
    }
    transfer = load_transfer(str(test))
    try:
        upstream = load_upstream(str(test))
    except Exception:
        upstream = None
    nc = CausalNowcasterV9Plus(transfer, upstream)
    dataset = Dataset(test, transfer)

    key_payload = json.dumps(
        dict(
            codeHashes=run_provenance["codeHashes"],
            sampleScale=float(sample_scale),
            policy=policy_name,
            d0=int(nc.day0),
            rows=int(len(dataset.records)),
            end=int(dataset.end),
        ),
        sort_keys=True,
    ).encode("utf-8")
    resume_key = hashlib.sha256(key_payload).hexdigest()[:16]
    cache_dir = out / ".v13_resume" / resume_key

    # Pre-fit strictly-causal NowcasterV9Plus checkpoints ONLY for cut_m <= end_m (100% truncation invariant!)
    d0 = nc.day0
    end_m = int(dataset.end)
    max_day = int((end_m - d0) // DAY) + 2
    all_dms = sorted(set([2, 3, 4, 5, 7, 10] + list(range(14, max_day, 7))))
    nc_models_by_dm = {}
    for dm in all_dms:
        cut_m = d0 + dm * DAY
        if cut_m > end_m:
            continue
        if dm == 2:
            nc_models_by_dm[dm] = nc.fit_online(d0 + 1 * DAY, cut_m, stride_m=15, l2=1400.0)
        elif dm == 3:
            nc_models_by_dm[dm] = nc.fit_online(d0 + 1 * DAY, cut_m, stride_m=15, l2=1000.0)
        elif dm <= 5:
            nc_models_by_dm[dm] = nc.fit_online(d0 + 1 * DAY, cut_m, stride_m=20, l2=800.0)
        else:
            nc_models_by_dm[dm] = nc.fit_online(d0 + 1 * DAY, cut_m, stride_m=30, l2=600.0)

    print(
        f"[{time.time()-t0:5.1f}s] Loaded {len(dataset.records):,} rows, pre-fitted {len(nc_models_by_dm)} causal NC checkpoints. "
        f"Running {policy_name} (scale={sample_scale:.2f}, workers={workers}, cache={resume_key}) across {len(deltas)} tiers...",
        flush=True,
    )

    by_dt = {}
    meta_by_dt = {}
    ncpu = min(max(1, int(workers)), len(deltas), os.cpu_count() or 4)
    can_fork = hasattr(os, "fork") and ncpu > 1

    if can_fork:
        _GCTX_V13["dataset"] = dataset
        _GCTX_V13["nc"] = nc
        _GCTX_V13["nc_models_by_dm"] = nc_models_by_dm
        tasks = [(dt, str(out), policy_name, float(sample_scale), str(cache_dir)) for dt in deltas]
        ctx = mp.get_context("fork")
        with concurrent.futures.ProcessPoolExecutor(max_workers=ncpu, mp_context=ctx) as ex:
            futs = [ex.submit(_worker_full_dt_v13, tk) for tk in tasks]
            for fut in concurrent.futures.as_completed(futs):
                dt, direct, cand, ginfo, el = fut.result()
                by_dt[dt] = (direct, cand)
                meta_by_dt[dt] = ginfo
                sav = (direct["cost"] - cand["cost"]) / direct["cost"] * 100.0 if direct["cost"] > 0 else 0.0
                wm = ginfo.get("wmape")
                wm_s = f", wmape={wm:.3f}" if wm is not None else ""
                ext_s = f", rsv={ginfo.get('rsv_realized',0)}, ext={ginfo.get('dyn_ext',0)}, sp={ginfo.get('split_a',0)}, bb={ginfo.get('busy_b',0)}" if dt > 0 else ""
                print(
                    f"  dt={dt:3d} ({el:5.1f}s): base={direct['cost']:11,.0f} | {policy_name}={cand['cost']:11,.0f} "
                    f"| saving={sav:+6.3f}% ({direct['cost']-cand['cost']:+10,.0f} yuan, pools={cand['pools']:6,d}{wm_s}{ext_s})",
                    flush=True,
                )
    else:
        for dt in deltas:
            dt, direct, cand, ginfo, el = _run_one_dt_v13(
                dataset, nc, nc_models_by_dm, dt, str(out), policy_name, float(sample_scale), cache_dir=str(cache_dir),
            )
            by_dt[dt] = (direct, cand)
            meta_by_dt[dt] = ginfo
            sav = (direct["cost"] - cand["cost"]) / direct["cost"] * 100.0 if direct["cost"] > 0 else 0.0
            print(f"  dt={dt:3d} ({el:5.1f}s): base={direct['cost']:11,.0f} | {policy_name}={cand['cost']:11,.0f} | saving={sav:+6.3f}%", flush=True)

    results = []
    savs_pos = []
    tot_saved_yuan = 0.0
    for dt in sorted(by_dt):
        direct, cand = by_dt[dt]
        results.extend((direct, cand))
        if dt > 0:
            savs_pos.append((direct["cost"] - cand["cost"]) / direct["cost"] * 100.0)
            tot_saved_yuan += (direct["cost"] - cand["cost"])

    with (out / "summary.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["delta_t", "scheme", "total_cost", "trips", "avg_load_rate", "tail_trips", "wmape"])
        w.writeheader()
        for r in results:
            w.writerow(dict(
                delta_t=r["dt"],
                scheme="no_pool" if r["policy"] == "baseline" else "pool",
                total_cost=r["cost"],
                trips=r["trips"],
                avg_load_rate=r["avgLoad"],
                tail_trips=r["tails"],
                wmape=r.get("forecast", {}).get("wmape", ""),
            ))
    (out / "run_results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    (out / "v13_meta.json").write_text(json.dumps({**meta_by_dt, "_run": run_provenance}, ensure_ascii=False, indent=2), encoding="utf-8")
    if savs_pos:
        print(
            f"\n=== {policy_name} FULL {len(savs_pos)}-TIER AVG SAVING = {np.mean(savs_pos):+.4f}% "
            f"(cum saved = {tot_saved_yuan:+,.0f} yuan, total time {time.time()-t0:.1f}s) ===",
            flush=True,
        )
    return results


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Run Neural-OR V13 Champion causal online dispatch across waiting tiers.")
    ap.add_argument("--test", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--deltas", type=int, nargs="+", default=list(range(0, 181, 20)))
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--sample-scale", type=float, default=0.80)
    args = ap.parse_args()
    run_v13_policy(args.test, args.out, deltas=args.deltas, workers=args.workers, sample_scale=args.sample_scale)
