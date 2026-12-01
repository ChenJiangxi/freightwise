"""线路级预测基线评估：前 3 周训练，第 4 周（8/22–28）测试，8/29–31 作为补充留出。

用法（在仓库根目录）：
    python -I experiments/learning/evaluate_baseline.py --kit <资料包> --out experiments/learning/results/forecast_accuracy

比较的方法
  zero            不预测（对应 freightwise 的 buffered 策略）
  rate60          最近 60 分钟速率 × h（freightwise engine.py 当前用法）
  seasonal7       过去 7 天同一时刻之后 h 分钟的平均
  seasonal_ratio  seasonal7 × (今天最近 60 分钟 / 往日同时段)^0.5
  gbm_no_up       梯度提升（泊松损失），只用月台特征
  gbm_up          梯度提升，再加上游完工特征
"""
import argparse
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

sys.path.insert(0, str(Path(__file__).resolve().parents[2])); sys.path.insert(0, str(Path(__file__).resolve().parent))
from lane_forecast import DAY, FEATURES_BASE, FEATURES_UP, LaneData, features  # noqa: E402

HORIZONS = (20, 40, 60, 90, 120, 180)
STEP = 10  # 每 10 分钟取一个决策时点


def load(kit):
    from simulation.common import load_transfer, load_upstream  # 与官方 f2common 相同
    data_dir = Path(kit) / "data"
    T = load_transfer(str(data_dir))
    U = load_upstream(str(data_dir))
    return T, U


def build_samples(data, day_from, day_to, label_limit):
    """决策时点 t ∈ [day_from, day_to) 天，每 STEP 分钟；只保留 t+h <= label_limit 的样本。"""
    ts = np.arange(data.day0 + day_from * DAY, data.day0 + day_to * DAY, STEP)
    L = len(data.lanes)
    rows, t, h = [], [], []
    for hh in HORIZONS:
        tt = ts[ts + hh <= label_limit]
        rows.append(np.repeat(np.arange(L), len(tt)))
        t.append(np.tile(tt, L))
        h.append(np.full(L * len(tt), hh))
    return np.concatenate(rows), np.concatenate(t), np.concatenate(h)


def metrics(pred, y, h, cls, name, period):
    out = []
    groups = [("all", np.ones_like(y, dtype=bool))]
    groups += [(f"h={v}", h == v) for v in HORIZONS]
    groups += [(f"cls={c}", cls == k) for k, c in enumerate(("repl", "rbc", "non"))]
    for g, m in groups:
        truth = y[m].sum()
        out.append(dict(period=period, method=name, group=g, n=int(m.sum()),
                        wmape=float(np.abs(pred[m] - y[m]).sum() / truth) if truth else np.nan,
                        bias=float(pred[m].sum() / truth - 1) if truth else np.nan))
    return out


def leak_check(T, U, data_full, cut_minute, rng):
    """用截断到 cut_minute 的数据重建特征，必须与全量数据下的特征完全一致。"""
    data_cut = LaneData(T[T.m <= cut_minute], U[U.m <= cut_minute], day0=data_full.day0, end=data_full.end)
    lanes = [k for k in data_cut.lanes if k in data_full.lane_idx]
    rows_full = np.array([data_full.lane_idx[k] for k in lanes])
    rows_cut = np.array([data_cut.lane_idx[k] for k in lanes])
    for hh in HORIZONS:
        t = np.full(len(lanes), cut_minute)
        a = features(data_full, rows_full, t, np.full(len(lanes), hh))
        b = features(data_cut, rows_cut, t, np.full(len(lanes), hh))
        # share7 等用到 oc 汇总；截断数据里线路集合可能更小，oc 汇总仍相同
        if not np.allclose(a.to_numpy(), b.to_numpy()):
            bad = (~np.isclose(a.to_numpy(), b.to_numpy())).any(axis=0)
            raise AssertionError(f"leak check failed at h={hh}: {list(a.columns[bad])}")
    return len(lanes)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True)
    ap.add_argument("--out", default="forecast/out")
    ap.add_argument("--train-days", type=int, default=21)
    args = ap.parse_args()
    out = Path(args.out); out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    T, U = load(args.kit)
    data = LaneData(T, U)
    ndays = data.N // DAY
    print(f"loaded {len(T):,} transfer / {len(U):,} upstream rows, {len(data.lanes)} lanes, {ndays} days "
          f"({time.time()-t0:.0f}s)", flush=True)

    tr_end = data.day0 + args.train_days * DAY - 1  # 训练标签不越过第 21 天末
    rng = np.random.default_rng(0)
    n = leak_check(T, U, data, data.day0 + args.train_days * DAY + 13 * 60 + 7, rng)
    print(f"leak check passed on {n} lanes (features identical with data truncated at decision time)", flush=True)

    splits = {
        "train": build_samples(data, 1, args.train_days, tr_end),
        "test_8/22-28": build_samples(data, args.train_days, args.train_days + 7, data.end),
        "extra_8/29-31": build_samples(data, args.train_days + 7, ndays, data.end),
    }
    frames = {}
    for k, (r, t, h) in splits.items():
        X = features(data, r, t, h)
        y = data.truth(r, t, h)
        frames[k] = (X, y, r, t, h)
        print(f"{k}: {len(y):,} samples ({time.time()-t0:.0f}s)", flush=True)

    Xtr, ytr = frames["train"][0], frames["train"][1]
    models = {}
    for name, cols in (("gbm_no_up", FEATURES_BASE), ("gbm_up", FEATURES_BASE + FEATURES_UP)):
        m = HistGradientBoostingRegressor(loss="poisson", max_iter=300, learning_rate=0.08, max_leaf_nodes=63,
                                          min_samples_leaf=200, l2_regularization=1.0, early_stopping=False,
                                          categorical_features=[cols.index("cls")], random_state=0)
        m.fit(Xtr[cols], ytr)
        models[name] = (m, cols)
        print(f"fit {name} ({time.time()-t0:.0f}s)", flush=True)

    rows = []
    for period in ("test_8/22-28", "extra_8/29-31"):
        X, y, r, t, h = frames[period]
        cls = X["cls"].to_numpy().astype(int)
        preds = {
            "zero": np.zeros_like(y),
            "rate60": X["rate60_pred"].to_numpy(),
            "seasonal7": X["lane_s7_h"].to_numpy(),
            "seasonal_ratio": X["seasonal_ratio_pred"].to_numpy(),
        }
        for name, (m, cols) in models.items():
            preds[name] = np.maximum(0, m.predict(X[cols]))
        for name, p in preds.items():
            rows += metrics(p, y, h, cls, name, period)
        if period.startswith("test"):
            sample = pd.DataFrame(dict(route=[f"{data.lanes[i][0]}>{data.lanes[i][1]}" for i in r],
                                       goods_class=[data.lanes[i][2] for i in r], t=t, h=h, truth=y,
                                       **{k: np.round(v, 2) for k, v in preds.items()}))
            sample.sample(n=min(50000, len(sample)), random_state=0).sort_values(["t", "route"]).to_csv(
                out / "test_predictions_sample.csv", index=False)

    res = pd.DataFrame(rows)
    res.to_csv(out / "metrics.csv", index=False)
    piv = res.pivot_table(index=["period", "group"], columns="method", values="wmape")
    order = ["zero", "rate60", "seasonal7", "seasonal_ratio", "gbm_no_up", "gbm_up"]
    piv = piv[order]
    group_order = ["all"] + [f"h={v}" for v in HORIZONS] + ["cls=repl", "cls=rbc", "cls=non"]
    piv = piv.reindex(pd.MultiIndex.from_product([piv.index.levels[0], group_order]))
    with pd.option_context("display.float_format", "{:.3f}".format, "display.width", 160):
        print("\nWMAPE（越低越好）")
        print(piv)
        bias = res[res.group == "all"].pivot_table(index="period", columns="method", values="bias")[order]
        print("\n总量偏差（预测总和/真实总和 − 1）")
        print(bias)
    imp = models["gbm_up"][0]
    print(f"\ndone in {time.time()-t0:.0f}s; outputs in {out}")


if __name__ == "__main__":
    main()
