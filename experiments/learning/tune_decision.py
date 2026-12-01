"""方案 ②：面向决策的调参（decision-focused tuning / predict-then-optimize 的简化版）。

不再以预测误差为目标，而是直接以仿真运费为目标选择：
  预测器 ∈ {rate60, seasonal7} × 放大系数 α ∈ {0.5, 0.75, 1, 1.5} × 拼车门槛 margin ∈ {0, 0.1, 0.2, 0.3}
每个 ΔT 在 8/8–21（两周）上选成本最低的组合，再在第 4 周 8/22–28 上实跑。
选参只用测试期之前的数据；预测器本身只读决策时刻 t 及之前。

在仓库根目录运行（--kit 指向官方资料包根目录，即含 data/ 的目录）：
    OMP_NUM_THREADS=1 python -I experiments/learning/tune_decision.py --kit <资料包> --out experiments/learning/results/tune
"""
import argparse
import itertools
import json
import sys
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1])); sys.path.insert(0, str(HERE))  # 仓库根目录 + 本目录
from simulation.common import load_transfer, load_upstream  # noqa: E402
from engine_ext import Dataset, Recorder, baseline_trips, run_online  # noqa: E402
from lane_forecast import DAY, LaneData  # noqa: E402
from learn_gate import lane_stats  # noqa: E402

PREDICTORS = ("rate60", "seasonal7")
ALPHAS = (0.5, 0.75, 1.0, 1.5)
MARGINS = (0.0, 0.1, 0.2, 0.3)


def make_predictor(lane, kind, alpha):
    def predictor(dest, cargo, t, items):
        rows, hs, pos = [], [], []
        out = [0.0] * len(items)
        for k, (o, h) in enumerate(items):
            r = lane.lane_idx.get((int(o), int(dest), cargo))
            if r is not None and h > 0:
                rows.append(r); hs.append(h); pos.append(k)
        if rows:
            s7, r60, _ = lane_stats(lane, rows, t, hs)
            vals = r60 / 60.0 * np.asarray(hs) if kind == "rate60" else s7
            for k, v in zip(pos, vals):
                out[k] = float(v) * alpha
        return out
    return predictor


def cost(ds, dt, lane, kind, alpha, margin):
    return run_online(ds, dt, "forecast", Recorder(ds, dt, "forecast"), margin,
                      predictor=make_predictor(lane, kind, alpha))["cost"]


def direct(ds, dt):
    rec = Recorder(ds, dt, "baseline")
    for trip in baseline_trips(ds, dt): rec.emit(trip)
    return rec.finish()["cost"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--deltas", type=int, nargs="+", default=list(range(20, 181, 20)))
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    data_dir = args.kit / "data"
    T = load_transfer(str(data_dir)); U = load_upstream(str(data_dir))
    lane = LaneData(T, U)
    d = lambda k: lane.day0 + k * DAY  # noqa: E731
    ds_sel = Dataset(data_dir, T[(T.m >= d(7)) & (T.m < d(21))])
    ds_te = Dataset(data_dir, T[(T.m >= d(21)) & (T.m < d(28))])
    results = []
    for dt in args.deltas:
        base_sel = direct(ds_sel, dt)
        grid = {}
        for kind, alpha, margin in itertools.product(PREDICTORS, ALPHAS, MARGINS):
            grid[f"{kind}|{alpha}|{margin}"] = cost(ds_sel, dt, lane, kind, alpha, margin)
        best = min(grid, key=grid.get)
        kind, alpha, margin = best.split("|"); alpha = float(alpha); margin = float(margin)
        sel_saving = 1 - grid[best] / base_sel
        # 选择期也允许"直发"：若最优组合在选择期不省钱，则测试期回退直发
        base_te = direct(ds_te, dt)
        tuned = cost(ds_te, dt, lane, kind, alpha, margin) if sel_saving > 0 else base_te
        default = cost(ds_te, dt, lane, "rate60", 1.0, 0.1)
        row = dict(dt=dt, choice=best if sel_saving > 0 else "direct", select_saving=sel_saving,
                   test_baseline=base_te, test_tuned=tuned, test_default_rate60_m10=default,
                   grid_select={k: 1 - v / base_sel for k, v in grid.items()})
        results.append(row)
        print(f"dt={dt:3d} 选中 {row['choice']:22s} 选择期 {sel_saving*100:+.2f}% | 第4周 调参后 {(1-tuned/base_te)*100:+.2f}% "
              f"默认(rate60,α=1,10%) {(1-default/base_te)*100:+.2f}% ({time.time()-t0:.0f}s)", flush=True)
        (args.out / "tune_week4.json").write_text(json.dumps(results, indent=2, ensure_ascii=False))
    print("\n第 4 周 9 档平均：调参后 {:+.3f}%  默认 {:+.3f}%".format(
        np.mean([(1 - r["test_tuned"] / r["test_baseline"]) * 100 for r in results]),
        np.mean([(1 - r["test_default_rate60_m10"] / r["test_baseline"]) * 100 for r in results])))
    print(f"done in {time.time()-t0:.0f}s")


if __name__ == "__main__":
    main()
