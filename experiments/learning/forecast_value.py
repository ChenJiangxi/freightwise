"""预测值多少钱：同一套 guarded 拼车规则，只换预测器，比较运费。

在 freightwise_sim/ 目录下运行：
    OMP_NUM_THREADS=1 python -I experiments/learning/forecast_value.py --kit <资料包> --out experiments/learning/results/value --deltas 60
    OMP_NUM_THREADS=1 python -I experiments/learning/forecast_value.py --kit <资料包> --out experiments/learning/results/value --period month

方案（拼车规则、10% 门槛完全相同，只有预测不同）
  baseline   全部直发（官方对照）
  buffered   预测置零
  guarded    最近 60 分钟速率（freightwise 现用）
  seasonal7  过去 7 天同一时刻均值
  gbm_up     梯度提升 + 上游（只用 8/1–21 训练）
  oracle     真实未来到货（事后参照，不能提交）

时间切分：period=week4 时只排 8/22–28 的货（与队友第 4 周回放同口径）；
预测器始终只读决策时刻 t 及之前的数据（LaneData.window 内有断言）。
"""
import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1])); sys.path.insert(0, str(HERE))  # 仓库根目录 + 本目录
from simulation.common import load_transfer, load_upstream  # noqa: E402
from engine_ext import Dataset, Recorder, baseline_trips, run_online  # noqa: E402
from lane_forecast import DAY, FEATURES_BASE, FEATURES_UP, LaneData, features  # noqa: E402
from evaluate_baseline import build_samples  # noqa: E402

COLS = FEATURES_BASE + FEATURES_UP


def train_gbm(data, train_days):
    r, t, h = build_samples(data, 1, train_days, data.day0 + train_days * DAY - 1)
    X = features(data, r, t, h)
    y = data.truth(r, t, h)
    m = HistGradientBoostingRegressor(loss="poisson", max_iter=300, learning_rate=0.08, max_leaf_nodes=63,
                                      min_samples_leaf=200, l2_regularization=1.0, early_stopping=False,
                                      categorical_features=[COLS.index("cls")], random_state=0)
    m.fit(X[COLS], y)
    return m


def make_predictor(data, kind, model=None):
    stats = dict(calls=0, rows=0, seconds=0.0)

    def predictor(dest, cargo, t, items):
        t0 = time.perf_counter()
        out = []
        rows, hs, pos = [], [], []
        for k, (o, h) in enumerate(items):
            r = data.lane_idx.get((int(o), int(dest), cargo))
            out.append(0.0)
            if r is not None and h > 0:
                rows.append(r); hs.append(h); pos.append(k)
        if rows:
            rows = np.array(rows); hs = np.array(hs); ts = np.full(len(rows), t)
            if kind == "oracle":
                vals = data.truth(rows, ts, hs)
            else:
                X = features(data, rows, ts, hs)
                vals = X["lane_s7_h"].to_numpy() if kind == "seasonal7" else np.maximum(0, model.predict(X[COLS]))
            for k, v in zip(pos, vals):
                out[k] = float(v)
        stats["calls"] += 1; stats["rows"] += len(items); stats["seconds"] += time.perf_counter() - t0
        return out
    predictor.stats = stats
    return predictor


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--period", choices=["week4", "month"], default="week4")
    ap.add_argument("--deltas", type=int, nargs="+", default=list(range(20, 181, 20)))
    ap.add_argument("--schemes", nargs="+", default=["buffered", "guarded", "seasonal7", "gbm_up", "oracle"])
    ap.add_argument("--margin", type=float, default=0.10)
    ap.add_argument("--write-alloc", action="store_true", help="写出逐车明细（供官方校验）")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    data_dir = args.kit / "data"
    T = load_transfer(str(data_dir)); U = load_upstream(str(data_dir))
    lane = LaneData(T, U)
    if args.period == "week4":
        lo, hi = lane.day0 + 21 * DAY, lane.day0 + 28 * DAY
        frame = T[(T.m >= lo) & (T.m < hi)]
    else:
        frame = T
    ds = Dataset(data_dir, frame)
    print(f"period={args.period}: {len(frame):,} rows ({time.time()-t0:.0f}s)", flush=True)
    model = train_gbm(lane, 21) if "gbm_up" in args.schemes else None
    if model is not None:
        print(f"gbm trained on 8/2–8/21 ({time.time()-t0:.0f}s)", flush=True)

    results = []
    for dt in args.deltas:
        rec = Recorder(ds, dt, "baseline")
        for trip in baseline_trips(ds, dt): rec.emit(trip)
        base = rec.finish()
        row = dict(dt=dt, baseline=base["cost"], baseline_trips=base["trips"])
        for s in args.schemes:
            t1 = time.time()
            out = (args.out / f"{args.period}_{s}") if args.write_alloc else None
            if s in ("buffered", "guarded"):
                r = run_online(ds, dt, s, Recorder(ds, dt, s, out), args.margin)
                pstats = None
            else:
                policy = "oracle" if s == "oracle" else "forecast"
                pred = make_predictor(lane, s, model)
                r = run_online(ds, dt, policy, Recorder(ds, dt, policy, out), args.margin, predictor=pred)
                pstats = pred.stats
            row[s] = r["cost"]; row[f"{s}_pools"] = r["pools"]
            row[f"{s}_wmape"] = r.get("forecast", {}).get("wmape")
            row[f"{s}_gates"] = r["gates"]
            msg = (f"dt={dt:3d} {s:9s} cost={r['cost']:>13,.0f} saving={(1-r['cost']/base['cost'])*100:+6.2f}% "
                   f"pools={r['pools']:6d} ({time.time()-t1:.0f}s")
            if pstats: msg += f", predictor {pstats['calls']:,} calls {pstats['seconds']:.0f}s"
            print(msg + ")", flush=True)
        print(f"dt={dt:3d} baseline  cost={base['cost']:>13,.0f}", flush=True)
        results.append(row)
        (args.out / f"value_{args.period}.json").write_text(json.dumps(results, ensure_ascii=False, indent=2, default=str))
    print(f"\n{'dt':>4} " + " ".join(f"{s:>10}" for s in args.schemes) + "   (节约率 vs 全部直发)")
    for row in results:
        print(f"{row['dt']:>4} " + " ".join(f"{(1-row[s]/row['baseline'])*100:>+9.2f}%" for s in args.schemes))
    avg = {s: np.mean([1 - r[s] / r["baseline"] for r in results]) * 100 for s in args.schemes}
    print(" avg " + " ".join(f"{avg[s]:>+9.2f}%" for s in args.schemes))
    print(f"done in {time.time()-t0:.0f}s")


if __name__ == "__main__":
    main()
