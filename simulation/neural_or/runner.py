"""Self-contained official-format runner for Neural-OR V11 (`--policy neural_or_v11`).

Strictly adheres to competition judging rules (`--test <data> --out <out>`, zero external history):
1. Layer 1 — Causal Conveyor-WIP Probabilistic Nowcaster (`CausalNowcasterV9`):
   Exploits 1:1 mass conservation between upstream_detail and transfer_detail, 5m/15m/30m pulses,
   dynamic Bayesian OD routing, and per-lane empirical residual volatility multipliers.
2. Layer 2 — Asymmetric Newsvendor Event-Driven Physics + Adaptive Action Space:
   Truncated-normal pickup, exact max-weight disjoint packing, heuristic `split_a_safe` on dt <= 60,
   and unlocked AI-gated active 3-stop chains (`slack_reserve` + `unlock_rsv_ext`) on dt >= 140.
3. Layer 3 — Regeneration-Coupled Two-Round Approximate Policy Iteration (`PI-1 -> PI-2 DAGGER`):
   2-seed Depth-4 Bagged L2-HGBT + L1-HGBT + Pure-NumPy ResMLP over 60 causal features, wide band
   `[-200, +420]`, unbiased break-even gate `min_sc = 0.0`, distilled 5.5 us rollout proxy, and
   progressive Early-Bootstrap + Mid-W2 Refresh expanding checkpoints (Day 0+4h, 1, 2, 4, 7, 10, 14, 21, 28).
"""
import argparse
import concurrent.futures
import csv
import json
import multiprocessing as mp
import os
import time
from pathlib import Path
import numpy as np

from simulation.common import load_transfer, load_upstream
from simulation.engine import Dataset, Recorder, baseline_trips
from .primitives import DAY
from .nowcaster import CausalNowcasterV9
from .engine import build_group_route_ctx, run_group_v11
from .policy_iter import (
    collect_coupled_v11,
    distill_rollout_proxy_v11,
    train_bagged_d4_critic_v11,
)

_GCTX = {}


def v11_regime_kw(dt):
    """Return regime-locked physical and action-space parameters for waiting tier `dt`."""
    m = 0.04 if dt <= 40 else (0.08 if dt == 60 else (0.10 if dt <= 100 else 0.14))
    ku = 0.25 if dt <= 40 else (0.50 if dt == 60 else (0.75 if dt <= 120 else 0.95))
    kd = 0.05 if dt <= 40 else (0.15 if dt == 60 else 0.25)
    use_rsv3 = (dt >= 140)
    return dict(
        margin=m, k_up=ku, k_dn=kd,
        trunc_normal_pickup=True, dynamic_enroute_ext=True, max_dyn_stops=4, ext_margin_add=0.00,
        slack_reserve=use_rsv3, unlock_rsv_ext=use_rsv3,
        long_leg_safe=(dt <= 60), split_a_safe=(dt <= 60), ai_split_a=False,
        anticipatory_lock=True, relax_long_leg=False, wide_band=True, floor_fix=False,
    )


def build_v11_schedule(dataset, dt, nc, base_kw, rctx_all, sample_scale=0.80):
    """Build strictly-causal Early-Bootstrap + Mid-W2 Refresh expanding schedule (bit-for-bit truncation invariant)."""
    d0 = nc.day0
    end_m = int(dataset.end)
    m, ku, kd = base_kw["margin"], base_kw["k_up"], base_kw["k_dn"]
    use_rsv3 = base_kw["slack_reserve"]
    max_cap = 480 if dt <= 100 else 540

    # Day 0 00:00..04:00 direct warmup -> Day 0 04:00 conservative physics -> Day 1 full physics
    schedule = [
        dict(minute=d0, mode="direct", margin=m, k_up=ku, k_dn=kd, nc_model=None, adv_critic=None, adv_alpha=0.0, adv_min_score=0.0)
    ]
    if d0 + 240 <= end_m:
        schedule.append(dict(
            minute=d0 + 240, mode="v10",
            margin=m + 0.04, k_up=ku + 0.20, k_dn=kd + 0.10,
            nc_model=None, adv_critic=None, adv_alpha=0.0, adv_min_score=0.0,
        ))
    if d0 + 1 * DAY <= end_m:
        schedule.append(dict(
            minute=d0 + 1 * DAY, mode="v10",
            margin=m, k_up=ku, k_dn=kd,
            nc_model=None, adv_critic=None, adv_alpha=0.0, adv_min_score=0.0,
        ))

    pi1_chunks = []
    pi2_chunks = []
    prev_nc = None
    prev_cut_m = d0 + 240

    # Strictly-causal expanding checkpoints: Day 2, 4, 7, 10 (Mid-W2), 14, 21, 28, ...
    max_day = int((end_m - d0) // DAY) + 2
    day_marks = [2, 4, 7, 10] + list(range(14, max_day, 7))
    n_table = {
        2:  (1600, 700),
        4:  (1800, 800),
        7:  (2000, 900),
        10: (1800, 800),
        14: (2000, 900),
        21: (2600, 1000),
        28: (2600, 1000),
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
                rctx_all[(d, c)] = build_group_route_ctx(win_ds, d, c, dt, dynamic_enroute_ext=True, slack_reserve=use_rsv3)

        cur_nc = None if dm < 4 else nc.fit_online(d0 + 1 * DAY, cut_m, stride_m=30)

        n_hi, n_lo = n_table.get(dm, (2400, 1000))
        n_samp = int(round((n_hi if dt >= 40 else n_lo) * sample_scale))

        X1, y1, np1, w1, _, _ = collect_coupled_v11(
            win_ds, dt, nc, {**base_kw, "nowcaster_model": prev_nc},
            route_ctxs=rctx_all, target_samples=n_samp,
            seed=dt * 10000 + dm * 10 + 1, max_cap_m=max_cap,
        )
        if len(y1) > 0:
            pi1_chunks.append((X1, y1, np1, w1))

        critic_pi1 = None
        X_p1_all = y_p1_all = np_p1_all = w_p1_all = None
        if pi1_chunks:
            X_p1_all = np.vstack([c[0] for c in pi1_chunks])
            y_p1_all = np.concatenate([c[1] for c in pi1_chunks])
            np_p1_all = np.concatenate([c[2] for c in pi1_chunks])
            w_p1_all = np.concatenate([c[3] for c in pi1_chunks])
            critic_pi1 = train_bagged_d4_critic_v11(
                X_p1_all, y_p1_all, np_p1_all, w_p1_all, seed=dt * 10000 + dm * 10 + 2
            )

        deploy_critic = critic_pi1

        if dm >= 4 and critic_pi1 is not None:
            proxy_pi1 = distill_rollout_proxy_v11(critic_pi1, X_p1_all, metas=None, seed=dt * 10000 + dm * 10 + 3)
            pi1_kw = {
                **base_kw, "nowcaster_model": prev_nc,
                "adv_critic": proxy_pi1, "adv_alpha": 1.00, "adv_min_score": 0.0,
            }
            X2, y2, np2, w2, _, _ = collect_coupled_v11(
                win_ds, dt, nc, pi1_kw,
                route_ctxs=rctx_all, target_samples=n_samp,
                seed=dt * 10000 + dm * 10 + 4, max_cap_m=max_cap,
            )
            if len(y2) >= 200:
                pi2_chunks.append((X2, y2, np2, w2))
                if len(pi2_chunks) > 3:
                    pi2_chunks = pi2_chunks[-3:]
                dag_X = [X_p1_all]; dag_y = [y_p1_all]; dag_np = [np_p1_all]; dag_w = [w_p1_all * 0.55]
                if len(pi2_chunks) == 1:
                    p0 = pi2_chunks[0]
                    dag_X.append(p0[0]); dag_y.append(p0[1]); dag_np.append(p0[2]); dag_w.append(p0[3])
                elif len(pi2_chunks) == 2:
                    p0, p1 = pi2_chunks
                    dag_X.extend([p0[0], p1[0]]); dag_y.extend([p0[1], p1[1]])
                    dag_np.extend([p0[2], p1[2]]); dag_w.extend([p0[3] * 0.70, p1[3]])
                else:
                    p0, p1, p2 = pi2_chunks
                    dag_X.extend([p0[0], p1[0], p2[0]]); dag_y.extend([p0[1], p1[1], p2[1]])
                    dag_np.extend([p0[2], p1[2], p2[2]]); dag_w.extend([p0[3] * 0.50, p1[3] * 0.75, p2[3]])
                c2 = train_bagged_d4_critic_v11(
                    np.vstack(dag_X), np.concatenate(dag_y), np.concatenate(dag_np), np.concatenate(dag_w),
                    seed=dt * 10000 + dm * 10 + 5,
                )
                if c2 is not None:
                    deploy_critic = c2

        alpha_use = 0.0 if deploy_critic is None else ((0.85 if dt <= 100 else 0.70) if dm == 2 else 1.00)
        schedule.append(dict(
            minute=cut_m,
            mode="v10_adv" if deploy_critic is not None else "v10",
            margin=m, k_up=ku, k_dn=kd,
            nc_model=cur_nc,
            adv_critic=deploy_critic,
            adv_alpha=alpha_use,
            adv_min_score=0.0,
        ))
        prev_nc = cur_nc
        prev_cut_m = cut_m

    return schedule


def _run_one_dt(dataset, nc, dt, out_dir, policy_name, sample_scale):
    t0 = time.time()
    rec_b = Recorder(dataset, dt, "baseline")
    for tr in baseline_trips(dataset, dt):
        rec_b.emit(tr)
    direct = rec_b.finish()

    if dt == 0:
        cand = {**direct, "policy": policy_name}
        return dt, direct, cand, {}, time.time() - t0

    base_kw = v11_regime_kw(dt)
    use_rsv3 = base_kw["slack_reserve"]
    rctx_all = {
        (d, c): build_group_route_ctx(dataset, d, c, dt, dynamic_enroute_ext=True, slack_reserve=use_rsv3)
        for (d, c) in sorted(dataset.groups)
    }

    schedule = build_v11_schedule(dataset, dt, nc, base_kw, rctx_all, sample_scale=sample_scale)

    rec = Recorder(dataset, dt, policy_name, out=out_dir)
    for (dest, cargo), events in sorted(dataset.groups.items()):
        run_group_v11(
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
        rsv_ext=cand["gates"].get("pi_rsv_ext", 0) + cand["gates"].get("rsv_ext", 0),
        split_a=cand["gates"].get("split_a", 0),
        gates=cand["gates"],
    )
    return dt, direct, cand, grp_info, time.time() - t0


def _worker_full_dt(args_tuple):
    dt, out_dir, policy_name, sample_scale = args_tuple
    return _run_one_dt(_GCTX["dataset"], _GCTX["nc"], dt, out_dir, policy_name, sample_scale)


def run_v11_policy(test, out, deltas=None, workers=9, sample_scale=0.80, policy_name="neural_or_v11"):
    """Run Neural-OR V11 across `deltas` and write official `alloc_pool_dt*.csv`, `summary.csv`, `run_results.json`."""
    os.environ.setdefault("OMP_NUM_THREADS", "1")
    os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
    os.environ.setdefault("MKL_NUM_THREADS", "1")
    os.environ.setdefault("NUMEXPR_NUM_THREADS", "1")

    if deltas is None:
        deltas = list(range(0, 181, 20))
    test = Path(test)
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)

    t0 = time.time()
    transfer = load_transfer(str(test))
    try:
        upstream = load_upstream(str(test))
    except Exception:
        upstream = None
    nc = CausalNowcasterV9(transfer, upstream)
    dataset = Dataset(test, transfer)

    print(
        f"[{time.time()-t0:5.1f}s] Loaded {len(dataset.records):,} rows. "
        f"Running {policy_name} (scale={sample_scale:.2f}, workers={workers}) across {len(deltas)} tiers...",
        flush=True,
    )

    by_dt = {}
    meta_by_dt = {}
    ncpu = min(max(1, int(workers)), len(deltas), os.cpu_count() or 4)
    can_fork = hasattr(os, "fork") and ncpu > 1

    if can_fork:
        _GCTX["dataset"] = dataset
        _GCTX["nc"] = nc
        tasks = [(dt, str(out), policy_name, float(sample_scale)) for dt in deltas]
        ctx = mp.get_context("fork")
        with concurrent.futures.ProcessPoolExecutor(max_workers=ncpu, mp_context=ctx) as ex:
            futs = [ex.submit(_worker_full_dt, tk) for tk in tasks]
            for fut in concurrent.futures.as_completed(futs):
                dt, direct, cand, ginfo, el = fut.result()
                by_dt[dt] = (direct, cand)
                meta_by_dt[dt] = ginfo
                sav = (direct["cost"] - cand["cost"]) / direct["cost"] * 100.0 if direct["cost"] > 0 else 0.0
                wm = ginfo.get("wmape")
                wm_s = f", wmape={wm:.3f}" if wm is not None else ""
                ext_s = f", rsv={ginfo.get('rsv_ext',0)}, ext={ginfo.get('dyn_ext',0)}, sp={ginfo.get('split_a',0)}" if dt > 0 else ""
                print(
                    f"  dt={dt:3d} ({el:5.1f}s): base={direct['cost']:11,.0f} | {policy_name}={cand['cost']:11,.0f} "
                    f"| saving={sav:+6.3f}% ({direct['cost']-cand['cost']:+10,.0f} yuan, pools={cand['pools']:6,d}{wm_s}{ext_s})",
                    flush=True,
                )
    else:
        for dt in deltas:
            dt, direct, cand, ginfo, el = _run_one_dt(dataset, nc, dt, str(out), policy_name, float(sample_scale))
            by_dt[dt] = (direct, cand)
            meta_by_dt[dt] = ginfo
            sav = (direct["cost"] - cand["cost"]) / direct["cost"] * 100.0 if direct["cost"] > 0 else 0.0
            print(f"  dt={dt:3d} ({el:5.1f}s): base={direct['cost']:11,.0f} | {policy_name}={cand['cost']:11,.0f} | saving={sav:+6.3f}%", flush=True)

    results = []
    savs_pos = []
    for dt in sorted(by_dt):
        direct, cand = by_dt[dt]
        results.extend((direct, cand))
        if dt > 0:
            savs_pos.append((direct["cost"] - cand["cost"]) / direct["cost"] * 100.0)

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
    (out / "v11_meta.json").write_text(json.dumps(meta_by_dt, ensure_ascii=False, indent=2), encoding="utf-8")
    if savs_pos:
        print(
            f"\n=== {policy_name} FULL {len(savs_pos)}-TIER AVG SAVING = {np.mean(savs_pos):+.4f}% "
            f"(total time {time.time()-t0:.1f}s) ===",
            flush=True,
        )
    return results


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Run Neural-OR V11 causal online dispatch across waiting tiers.")
    ap.add_argument("--test", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--deltas", type=int, nargs="+", default=list(range(0, 181, 20)))
    ap.add_argument("--workers", type=int, default=9)
    ap.add_argument("--sample-scale", type=float, default=0.80)
    args = ap.parse_args()
    run_v11_policy(args.test, args.out, deltas=args.deltas, workers=args.workers, sample_scale=args.sample_scale)
