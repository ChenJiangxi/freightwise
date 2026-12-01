"""学习门控的"官方流程"验证：只用 --history 训练，在 --test 上排车并写出官方格式逐车明细。

与 learn_gate.py 的区别：learn_gate.py 是研究用（在一个大数据集里按日期切），本脚本按官方
split_data.py 的目录约定运行，输出可直接用官方 check_allocation.py 校验。

在仓库根目录运行：
    python <资料包>/tools/split_data.py --src <资料包>/data --cut "2026-08-22 00:00" --history work/hist --test work/test
    OMP_NUM_THREADS=1 python -I experiments/learning/run_gate_official.py --history work/hist --test work/test --out work/gate_official
    python <资料包>/tools/check_allocation.py --test work/test --dir work/gate_official   # 注意：官方工具不要加 -I，否则找不到 f2common

信息边界
  - 门控模型只用 --history 数据训练（事后标签在 history 内部离线生成）。
  - 在 --test 上排车时，特征只读决策时刻 t 及之前的月台/上游数据（history 与 test 拼接后按分钟累计，
    LaneData.window 断言不越过 t）。
"""
import argparse
import csv
import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1])); sys.path.insert(0, str(HERE))
from simulation.common import load_transfer, load_upstream  # noqa: E402
from engine_ext import Dataset, Recorder, baseline_trips, run_online  # noqa: E402
from lane_forecast import LaneData  # noqa: E402
from learn_gate import FEATS, Features, collect  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--history", required=True, type=Path)
    ap.add_argument("--test", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--deltas", type=int, nargs="+", default=list(range(20, 181, 20)))
    ap.add_argument("--tau", type=float, default=0.0)
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    Th, Uh = load_transfer(str(args.history)), load_upstream(str(args.history))
    Tt, Ut = load_transfer(str(args.test)), load_upstream(str(args.test))
    lane = LaneData(pd.concat([Th, Tt], ignore_index=True), pd.concat([Uh, Ut], ignore_index=True))
    ds_h, ds_t = Dataset(args.history), Dataset(args.test)
    Xs, ys = [], []
    for dt in args.deltas:
        X, y = collect(ds_h, lane, dt); Xs.append(X); ys.append(y)
    X, y = np.vstack(Xs), np.concatenate(ys)
    model = HistGradientBoostingRegressor(loss="squared_error", max_iter=400, learning_rate=0.05, max_leaf_nodes=31,
                                          min_samples_leaf=100, l2_regularization=1.0, early_stopping=False,
                                          categorical_features=[FEATS.index("cls")], random_state=0).fit(X, y)
    print(f"trained on {len(y):,} history candidates ({time.time()-t0:.0f}s)", flush=True)
    rows = []
    for dt in args.deltas:
        rec = Recorder(ds_t, dt, "baseline")
        for trip in baseline_trips(ds_t, dt): rec.emit(trip)
        base = rec.finish()
        guarded = run_online(ds_t, dt, "guarded", Recorder(ds_t, dt, "guarded"), 0.10)
        feats = Features(ds_t, lane, dt)

        def score(dest, cargo, t, cands, view):
            return list(model.predict(feats(dest, cargo, t, cands, view)) - args.tau)
        r = run_online(ds_t, dt, "gate", Recorder(ds_t, dt, "gate", args.out), gate=score)
        rows.append(dict(delta_t=dt, no_pool=base["cost"], guarded=guarded["cost"], learned_gate=r["cost"],
                         trips=r["trips"], pools=r["pools"], avg_load_rate=r["avgLoad"], tail_trips=r["tails"]))
        print(f"dt={dt:3d} direct={base['cost']:,.0f} guarded={(1-guarded['cost']/base['cost'])*100:+.3f}% "
              f"learned_gate={(1-r['cost']/base['cost'])*100:+.3f}% pools={r['pools']} ({time.time()-t0:.0f}s)", flush=True)
    with (args.out / "summary_gate.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
    g = np.mean([1 - r["guarded"] / r["no_pool"] for r in rows]) * 100
    l = np.mean([1 - r["learned_gate"] / r["no_pool"] for r in rows]) * 100
    print(f"9 档平均节约率: guarded {g:+.3f}%  learned_gate {l:+.3f}%  ({time.time()-t0:.0f}s)")
    (args.out / "summary_gate.json").write_text(json.dumps(dict(rows=rows, avg_guarded=g, avg_learned=l), indent=2))


if __name__ == "__main__":
    main()
