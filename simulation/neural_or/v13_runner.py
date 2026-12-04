"""Self-contained official-format runner for Neural-OR V13 Champion (`--policy neural_or_v13`).

Strictly adheres to competition judging rules (`--test <data> --out <out>`, zero external history):
1. Causal Conveyor-WIP Cold-Start Smoothed Nowcaster (`CausalNowcasterV9Plus`).
2. Continuing Online Polyak-Damped Three-Order Policy Iteration (`PI-3`) with high-fidelity `HybridProxyV13`.
3. 8-Head Multi-Depth Variance-Reduced Pure-NumPy Ensemble (`BagEnsembleCriticV13`).
4. Regime-Adaptive Busy-Origin Synergy & Adaptive Multi-Stop Action Space.
"""
import argparse
import concurrent.futures
import csv
import hashlib
import json
import multiprocessing as mp
import os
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


def v13_regime_kw(dt):
    """Return regime-locked physical and action-space parameters for waiting tier `dt`."""
    m = 0.04 if dt <= 40 else (0.08 if dt == 60 else (0.10 if dt <= 100 else 0.14))
    ku = 0.25 if dt <= 40 else (0.50 if dt == 60 else (0.75 if dt <= 120 else 0.95))
    kd = 0.05 if dt <= 40 else (0.15 if dt == 60 else 0.25)
    use_rsv3 = (dt >= 140)
    return dict(
        margin=m, k_up=ku, k_dn=kd, sparse_scale=4.0,
        busy_a_min_joint_fill=(0.66 if dt <= 120 else 0.78),
        trunc_normal_pickup=True, dynamic_enroute_ext=True, max_dyn_stops=4, ext_margin_add=0.00,
        slack_reserve=use_rsv3, unlock_rsv_ext=use_rsv3,
        long_leg_safe=(dt <= 60), split_a_safe=(dt <= 60), split_a_ai_gate=False,
        anticipatory_lock=True, wide_band=True,
        smooth_busy_b=True, contention_shadow=True,
        use_v10_critic_feats=False, use_asym_sig=False,
    )


def build_v13_schedule(dataset, dt, nc, nc_models_by_dm, base_kw, rctx_all, sample_scale=0.80):
    """Build strictly-causal V13 Continuing Online Polyak-PI3 expanding schedule (bit-for-bit truncation invariant)."""
    d0 = nc.day0
    end_m = int(dataset.end)
    m, ku, kd = base_kw["margin"], base_kw["k_up"], base_kw["k_dn"]
    use_rsv3 = base_kw["slack_reserve"]
    max_cap = 480 if dt <= 100 else (540 if dt <= 120 else 660)

    if dt <= 20:
        schedule = [dict(
            minute=d0, mode="direct", margin=m, k_up=ku, k_dn=kd,
            nc_model=None, adv_critic=None, adv_alpha=0.0, adv_min_score=0.0,
        )]
        if d0 + 60 <= end_m:
            schedule.append(dict(
                minute=d0 + 60, mode="v13",
                margin=m + 0.03, k_up=ku + 0.15, k_dn=kd + 0.08,
                nc_model=None, adv_critic=None, adv_alpha=0.0, adv_min_score=0.0,
            ))
        if d0 + 1 * DAY <= end_m:
            schedule.append(dict(
                minute=d0 + 1 * DAY, mode="v13",
                margin=m, k_up=ku, k_dn=kd,
                nc_model=None, adv_critic=None, adv_alpha=0.0, adv_min_score=0.0,
            ))
        prev_cut_m = d0 + 60
    elif dt <= 120:
        schedule = [dict(
            minute=d0, mode="v13",
            margin=max(0.0, m - 0.01), k_up=ku * 0.80, k_dn=kd * 0.75,
            nc_model=None, adv_critic=None, adv_alpha=0.0, adv_min_score=0.0,
        )]
        prev_cut_m = d0 + 60
    else:
        schedule = [dict(
            minute=d0, mode="v13",
            margin=m + 0.03, k_up=ku + 0.15, k_dn=kd + 0.08,
            nc_model=None, adv_critic=None, adv_alpha=0.0, adv_min_score=0.0,
        )]
        prev_cut_m = d0 + 60

    pi1_chunks = []
    pi2_chunks = []
    pi3_chunks = []
    prev_nc = None
    prev_deploy = None
    prev_X = None

    max_day = int((end_m - d0) // DAY) + 2
    day_marks = ([1] if dt >= 40 else []) + [2, 4, 7, 10] + list(range(14, max_day, 7))

    n_table = {
        1:  (1000, 700),
        2:  (1500, 800),
        4:  (1800, 900),
        7:  (2000, 1000),
        10: (1800, 900),
        14: (2200, 1000),
        21: (2600, 1100),
        28: (2600, 1100),
    }

    for dm in day_marks:
        cut_m = d0 + dm * DAY
        if cut_m > end_m:
            break
        win_start = prev_cut_m
        win_df = dataset.frame[(dataset.frame.m >= win_start) & (dataset.frame.m < cut_m)].copy()
        if win_df.empty:
            prev_cut_m = cut_m
            continue
        win_ds = Dataset(dataset.directory, win_df)

        for (d, c) in sorted(win_ds.groups):
            if (d, c) not in rctx_all:
                rctx_all[(d, c)] = build_group_route_ctx_v13(
                    win_ds, d, c, dt,
                    dynamic_enroute_ext=True, slack_reserve=use_rsv3, expanded_rsv=False,
                )

        if dm < 2 or (dt <= 20 and dm < 4):
            cur_nc = None
        else:
            cur_nc = nc_models_by_dm.get(dm)

        nc_for_rollout = cur_nc if (dt >= 40 and prev_nc is None and cur_nc is not None) else prev_nc
        n_hi, n_lo = n_table.get(dm, (2400, 1000))
        n_samp = int(round((n_hi if dt >= 40 else n_lo) * sample_scale))

        if dm >= 4 and prev_deploy is not None and dt >= 40:
            p_prev = distill_tree_proxy_v13(prev_deploy, prev_X, seed=dt * 10000 + dm * 10 + 1)
            X2, y2, np2, w2, _, _ = collect_coupled_v13(
                win_ds, dt, nc,
                {**base_kw, "nowcaster_model": nc_for_rollout, "adv_critic": p_prev, "adv_alpha": 1.0},
                route_ctxs=rctx_all, target_samples=n_samp,
                seed=dt * 10000 + dm * 10 + 2, max_cap_m=max_cap,
            )
            if len(y2) >= 200:
                pi2_chunks.append((X2, y2, np2, w2))
                if len(pi2_chunks) > 4:
                    pi2_chunks = pi2_chunks[-4:]

            p1_use = pi1_chunks[-2:]
            dag_X = [c[0] for c in p1_use] + [c[0] for c in pi2_chunks]
            dag_y = [c[1] for c in p1_use] + [c[1] for c in pi2_chunks]
            dag_np = [c[2] for c in p1_use] + [c[2] for c in pi2_chunks]
            n_p2 = len(pi2_chunks)
            p2_ws = [0.55 + 0.45 * (i + 1) / n_p2 for i in range(n_p2)]
            dag_w = [c[3] * 0.25 for c in p1_use] + [c[3] * ww for c, ww in zip(pi2_chunks, p2_ws)]
            X_mid = np.vstack(dag_X)
            c_mid = train_bag8_critic_v13(
                X_mid, np.concatenate(dag_y), np.concatenate(dag_np), np.concatenate(dag_w),
                seed=dt * 10000 + dm * 10 + 3,
            )

            p_mid = distill_tree_proxy_v13(c_mid, X_mid, seed=dt * 10000 + dm * 10 + 4)
            X3, y3, np3, w3_s, _, _ = collect_coupled_v13(
                win_ds, dt, nc,
                {**base_kw, "nowcaster_model": nc_for_rollout, "adv_critic": p_mid, "adv_alpha": 1.0},
                route_ctxs=rctx_all, target_samples=n_samp,
                seed=dt * 10000 + dm * 10 + 5, max_cap_m=max_cap,
            )
            if len(y3) >= 200:
                pi3_chunks.append((X3, y3, np3, w3_s))
                if len(pi3_chunks) > 4:
                    pi3_chunks = pi3_chunks[-4:]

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
            c3 = train_bag8_critic_v13(
                X_all, np.concatenate(d3_y), np.concatenate(d3_np), np.concatenate(d3_w),
                seed=dt * 10000 + dm * 10 + 6,
            )
            deploy_critic = PolyakBlendCriticV13(c_mid, c3, w_new=0.65) if (c_mid is not None and c3 is not None) else (c3 or c_mid)
            prev_X = X_all
        else:
            X1, y1, np1, w1, _, _ = collect_coupled_v13(
                win_ds, dt, nc, {**base_kw, "nowcaster_model": nc_for_rollout},
                route_ctxs=rctx_all, target_samples=n_samp,
                seed=dt * 10000 + dm * 10 + 1, max_cap_m=max_cap,
            )
            if len(y1) > 0:
                pi1_chunks.append((X1, y1, np1, w1))

            critic_pi1 = None
            X_p1_all = None
            if pi1_chunks:
                X_p1_all = np.vstack([c[0] for c in pi1_chunks])
                y_p1_all = np.concatenate([c[1] for c in pi1_chunks])
                np_p1_all = np.concatenate([c[2] for c in pi1_chunks])
                w_p1_all = np.concatenate([c[3] for c in pi1_chunks])
                critic_pi1 = train_bag8_critic_v13(
                    X_p1_all, y_p1_all, np_p1_all, w_p1_all,
                    seed=dt * 10000 + dm * 10 + 2, early_small=(dm <= 2),
                )

            deploy_critic = critic_pi1
            prev_X = X_p1_all
            do_pi2 = dm >= (2 if dt >= 40 else 4)
            if do_pi2 and critic_pi1 is not None:
                proxy_pi1 = distill_tree_proxy_v13(critic_pi1, X_p1_all, seed=dt * 10000 + dm * 10 + 3)
                X2, y2, np2, w2, _, _ = collect_coupled_v13(
                    win_ds, dt, nc,
                    {**base_kw, "nowcaster_model": nc_for_rollout, "adv_critic": proxy_pi1, "adv_alpha": 0.90 if dm == 2 else 1.00},
                    route_ctxs=rctx_all, target_samples=n_samp,
                    seed=dt * 10000 + dm * 10 + 4, max_cap_m=max_cap,
                )
                if len(y2) >= 200:
                    pi2_chunks.append((X2, y2, np2, w2))
                    if len(pi2_chunks) > 4:
                        pi2_chunks = pi2_chunks[-4:]
                    dag_X = [X_p1_all] + [c[0] for c in pi2_chunks]
                    dag_y = [y_p1_all] + [c[1] for c in pi2_chunks]
                    dag_np = [np_p1_all] + [c[2] for c in pi2_chunks]
                    dag_w = [w_p1_all * 0.45] + [c[3] * (0.75 if i < len(pi2_chunks) - 1 else 1.0) for i, c in enumerate(pi2_chunks)]
                    X_d = np.vstack(dag_X)
                    c2 = train_bag8_critic_v13(
                        X_d, np.concatenate(dag_y), np.concatenate(dag_np), np.concatenate(dag_w),
                        seed=dt * 10000 + dm * 10 + 5, early_small=(dm <= 2),
                    )
                    if c2 is not None:
                        deploy_critic = c2
                        prev_X = X_d

        if deploy_critic is None:
            alpha_use = 0.0
        elif dm == 1:
            alpha_use = 0.65 if dt <= 100 else 0.58
        elif dm == 2:
            alpha_use = 0.90 if dt <= 100 else 0.80
        else:
            alpha_use = 1.00

        schedule.append(dict(
            minute=cut_m,
            mode="v13_adv" if deploy_critic is not None else "v13",
            margin=m, k_up=ku, k_dn=kd,
            nc_model=cur_nc,
            adv_critic=deploy_critic,
            adv_alpha=alpha_use,
            adv_min_score=0.0,
        ))
        prev_deploy = deploy_critic
        prev_nc = cur_nc
        prev_cut_m = cut_m

    return schedule


def _run_one_dt_v13(dataset, nc, nc_models_by_dm, dt, out_dir, policy_name, sample_scale):
    t0 = time.time()
    rec_b = Recorder(dataset, dt, "baseline")
    for tr in baseline_trips(dataset, dt):
        rec_b.emit(tr)
    direct = rec_b.finish()

    if dt == 0:
        cand = {**direct, "policy": policy_name}
        return dt, direct, cand, {}, time.time() - t0

    base_kw = v13_regime_kw(dt)
    use_rsv3 = base_kw["slack_reserve"]
    rctx_all = {
        (d, c): build_group_route_ctx_v13(
            dataset, d, c, dt, dynamic_enroute_ext=True, slack_reserve=use_rsv3, expanded_rsv=False,
        )
        for (d, c) in sorted(dataset.groups)
    }

    schedule = build_v13_schedule(
        dataset, dt, nc, nc_models_by_dm, base_kw, rctx_all, sample_scale=sample_scale,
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
        split_a=cand["gates"].get("split_a", 0),
        busy_b=cand["gates"].get("pi_tailA_busyB", 0) + cand["gates"].get("tailA_busyB", 0),
        gates=cand["gates"],
    )
    return dt, direct, cand, grp_info, time.time() - t0


def _worker_full_dt_v13(args_tuple):
    dt, out_dir, policy_name, sample_scale = args_tuple
    return _run_one_dt_v13(
        _GCTX_V13["dataset"], _GCTX_V13["nc"], _GCTX_V13["nc_models_by_dm"],
        dt, out_dir, policy_name, sample_scale,
    )


def run_v13_policy(test, out, deltas=None, workers=9, sample_scale=0.80, policy_name="neural_or_v13"):
    """Run Neural-OR V13 Champion across `deltas` and write official `alloc_pool_dt*.csv`, `summary.csv`, `run_results.json`."""
    os.environ.setdefault("OMP_NUM_THREADS", "1")
    os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
    os.environ.setdefault("MKL_NUM_THREADS", "1")
    os.environ.setdefault("NUMEXPR_NUM_THREADS", "1")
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

    # Pre-fit strictly-causal NowcasterV9Plus checkpoints ONLY for cut_m <= end_m (100% truncation invariant!)
    d0 = nc.day0
    end_m = int(dataset.end)
    max_day = int((end_m - d0) // DAY) + 2
    all_dms = sorted(set([2, 4, 7, 10] + list(range(14, max_day, 7))))
    nc_models_by_dm = {}
    for dm in all_dms:
        cut_m = d0 + dm * DAY
        if cut_m > end_m:
            continue
        if dm == 2:
            nc_models_by_dm[dm] = nc.fit_online(d0 + 1 * DAY, cut_m, stride_m=15, l2=1400.0)
        elif dm == 4:
            nc_models_by_dm[dm] = nc.fit_online(d0 + 1 * DAY, cut_m, stride_m=20, l2=800.0)
        else:
            nc_models_by_dm[dm] = nc.fit_online(d0 + 1 * DAY, cut_m, stride_m=30, l2=600.0)

    print(
        f"[{time.time()-t0:5.1f}s] Loaded {len(dataset.records):,} rows, pre-fitted {len(nc_models_by_dm)} causal NC checkpoints. "
        f"Running {policy_name} (scale={sample_scale:.2f}, workers={workers}) across {len(deltas)} tiers...",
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
        tasks = [(dt, str(out), policy_name, float(sample_scale)) for dt in deltas]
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
            dt, direct, cand, ginfo, el = _run_one_dt_v13(dataset, nc, nc_models_by_dm, dt, str(out), policy_name, float(sample_scale))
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
    ap.add_argument("--workers", type=int, default=9)
    ap.add_argument("--sample-scale", type=float, default=0.80)
    args = ap.parse_args()
    run_v13_policy(args.test, args.out, deltas=args.deltas, workers=args.workers, sample_scale=args.sample_scale)
