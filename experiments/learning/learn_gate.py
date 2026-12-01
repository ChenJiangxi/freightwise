"""方案 ①：事后最优标签 + 学习拼车门控（learning from hindsight）。

思路
  1. 在"全部直发"的状态轨迹上，枚举引擎每一个可行的两园区拼车候选 (t, a, b)。
  2. 离线用真实后续到货算事后标签：saving = 不拼（两条线继续按直发规则）的运费 − 现在拼的运费。
     这一步用到未来数据，但只用于生成训练标签，运行时的门控不会读未来。
  3. 用决策时刻可见的特征训练 GBM 回归 saving；运行时 saving_pred > τ 才拼。
  4. 前 3 周（8/1–21）收集训练，第 4 周（8/22–28）在引擎里实跑，对比 guarded 和事后最优门控。

在仓库根目录运行（--kit 指向官方资料包根目录，即含 data/ 的目录）：
    OMP_NUM_THREADS=1 python -I experiments/learning/learn_gate.py --kit <资料包> --out experiments/learning/results/gate
"""
import argparse
import bisect
import json
import pickle
import sys
import time
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1])); sys.path.insert(0, str(HERE))  # 仓库根目录 + 本目录
from simulation.common import load_transfer, load_upstream  # noqa: E402
from engine_ext import Dataset, Recorder, baseline_trips, run_online  # noqa: E402
from simulation.reference import simulate_line  # noqa: E402
from lane_forecast import DAY, LaneData  # noqa: E402

CLS = {"repl": 0, "rbc": 1, "non": 2}
FEATS = ["dt", "cls", "tod", "gain", "cost_a", "cost_b", "pooled", "pooled_ratio", "slack_a", "amt_a", "amt_b", "cap",
         "fill_ab", "fill_a", "fill_b", "age_a", "rem_b", "h_b", "s7_a", "s7_b", "r60_a", "r60_b", "up60_a", "up60_b",
         "pfill_a", "pfill_b"]


def lane_stats(lane, rows, t, h):
    """numpy 快速特征：过去 7 天同时刻 h 分钟均值、最近 60 分钟、上游 60 分钟×流向占比。只读 <= t。"""
    rows = np.asarray(rows); n = len(rows)
    t = np.full(n, t, dtype=np.int64); h = np.asarray(h, dtype=np.int64)
    tot = np.zeros(n); cnt = np.zeros(n)
    for k in range(1, 8):
        a = t - DAY * k
        v = (a >= lane.day0).astype(float)
        tot += lane.window(lane.P, rows, a, a + h, t) * v; cnt += v
    s7 = np.divide(tot, cnt, out=np.zeros(n), where=cnt > 0)
    r60 = lane.window(lane.P, rows, t - 60, t, t)
    oc = lane.lane_oc[rows]
    l7 = lane.window(lane.P, rows, t - 7 * DAY, t, t); o7 = lane.window(lane.PO, oc, t - 7 * DAY, t, t)
    share = np.divide(l7, o7, out=np.zeros(n), where=o7 > 0)
    up60 = lane.window(lane.PU, oc, t - 60, t, t) * share
    return s7, r60, up60


class Features:
    def __init__(self, ds, lane, dt):
        self.ds, self.lane, self.dt = ds, lane, dt

    def __call__(self, dest, cargo, t, cands, view):
        ds, lane, dt = self.ds, self.lane, self.dt
        out = []
        need = []
        for a, b, gain in cands:
            qa, qb = view.queues[a], view.queues[b]
            cap = view.caps[a]
            ca, cb = ds.cost[a, dest], ds.cost[b, dest]
            pooled = ds.cost[a, b] + cb
            slack = qa[0][0] + dt - t
            hb = qb[0][0] + dt - t
            out.append([dt, CLS[cargo], (t - lane.day0) % DAY, gain, ca, cb, pooled, pooled / (ca + cb), slack,
                        view.amounts[a], view.amounts[b], cap, (view.amounts[a] + view.amounts[b]) / cap,
                        view.amounts[a] / cap, view.amounts[b] / cap, t - qa[0][0], hb - ds.std[a, b], hb])
            need.append(((a, max(slack, 1)), (b, max(hb, 1))))
        rows, hs = [], []
        for (a, ha), (b, hb) in need:
            rows += [lane.lane_idx.get((a, dest, cargo), 0), lane.lane_idx.get((b, dest, cargo), 0)]; hs += [ha, hb]
        s7, r60, up = lane_stats(lane, rows, t, hs)
        X = []
        for i, base in enumerate(out):
            amt_a, amt_b, cap = base[9], base[10], base[11]
            X.append(base + [s7[2 * i], s7[2 * i + 1], r60[2 * i], r60[2 * i + 1], up[2 * i], up[2 * i + 1],
                             (amt_a + s7[2 * i]) / cap, (amt_b + s7[2 * i + 1]) / cap])
        return np.array(X, dtype=float)


class Hindsight:
    """事后标签：只在离线训练和 oracle 对照中使用。"""

    def __init__(self, ds, dt):
        self.ds, self.dt = ds, dt
        self.idx = {k: [r[0] for r in rows] for k, rows in ds.lanes.items()}
        self.W = 3 * dt + 60

    def _direct_cost(self, key, queue_rows, t, cap):
        rows_all = self.ds.lanes.get(key, [])
        ms = self.idx.get(key, [])
        i, j = bisect.bisect_right(ms, t), bisect.bisect_right(ms, t + self.W)
        rows = [(m, q, 0, 0) for m, q in queue_rows] + [(r[0], r[1], 0, 0) for r in rows_all[i:j]]
        if not rows:
            return 0.0
        return len(simulate_line(rows, cap, self.dt)) * self.ds.cost[key[0], key[1]]

    def __call__(self, dest, cargo, t, cands, view):
        ds = self.ds
        out = []
        for a, b, _ in cands:
            cap_a, cap_b = view.caps[a], view.caps[b]
            qa = [(r[0], r[1]) for r in view.queues[a]]; qb = [(r[0], r[1]) for r in view.queues[b]]
            ka, kb = (a, dest, cargo), (b, dest, cargo)
            nopool = self._direct_cost(ka, qa, t, cap_a) + self._direct_cost(kb, qb, t, cap_b)
            pool = ds.cost[a, b] + ds.cost[b, dest] + self._direct_cost(ka, [], t, cap_a) + self._direct_cost(kb, [], t, cap_b)
            out.append(nopool - pool)
        return out


def collect(ds, lane, dt):
    feats, hind = Features(ds, lane, dt), Hindsight(ds, dt)
    X, y = [], []

    def gate(dest, cargo, t, cands, view):
        X.append(feats(dest, cargo, t, cands, view)); y.extend(hind(dest, cargo, t, cands, view))
        return [-1.0] * len(cands)  # 收集时一律不拼：状态轨迹 = 全部直发
    run_online(ds, dt, "gate", Recorder(ds, dt, "gate"), gate=gate)
    return (np.vstack(X) if X else np.zeros((0, len(FEATS)))), np.array(y)


def run_gate(ds, dt, score_fn, out=None):
    return run_online(ds, dt, "gate", Recorder(ds, dt, "gate", out), gate=score_fn)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--deltas", type=int, nargs="+", default=list(range(20, 181, 20)))
    ap.add_argument("--taus", type=float, nargs="+", default=[0, 25, 50, 100])
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    data_dir = args.kit / "data"
    T = load_transfer(str(data_dir)); U = load_upstream(str(data_dir))
    lane = LaneData(T, U)
    d = lambda k: lane.day0 + k * DAY  # noqa: E731
    ds_tr = Dataset(data_dir, T[T.m < d(21)])           # 8/1–21 收集训练样本
    ds_te = Dataset(data_dir, T[(T.m >= d(21)) & (T.m < d(28))])  # 8/22–28 测试
    print(f"loaded ({time.time()-t0:.0f}s)", flush=True)

    # 1) 收集事后标签
    data = {}
    for dt in args.deltas:
        Xtr, ytr = collect(ds_tr, lane, dt)
        Xte, yte = collect(ds_te, lane, dt)
        data[dt] = (Xtr, ytr, Xte, yte)
        pos = (ytr > 0).mean() if len(ytr) else float("nan")
        print(f"dt={dt:3d} train candidates={len(ytr):7,d} 事后该拼的占比={pos:6.1%} 平均事后节省={ytr.mean() if len(ytr) else 0:8.1f} "
              f"| test candidates={len(yte):6,d} ({time.time()-t0:.0f}s)", flush=True)
    X = np.vstack([v[0] for v in data.values()]); y = np.concatenate([v[1] for v in data.values()])
    np.savez_compressed(args.out / "hindsight_train.npz", X=X, y=y, feats=FEATS)

    # 2) 训练一个跨档位的门控模型（dt 是特征之一）
    model = HistGradientBoostingRegressor(loss="squared_error", max_iter=400, learning_rate=0.05, max_leaf_nodes=31,
                                          min_samples_leaf=100, l2_regularization=1.0, early_stopping=False,
                                          categorical_features=[FEATS.index("cls")], random_state=0)
    model.fit(X, y)
    (args.out / "gate_model.pkl").write_bytes(pickle.dumps(model))
    print(f"gate model trained on {len(y):,} candidates ({time.time()-t0:.0f}s)", flush=True)

    # 离线诊断：测试周候选上，模型判断"该不该拼"的准确度
    for dt, (_, _, Xte, yte) in data.items():
        if len(yte):
            p = model.predict(Xte)
            acc = ((p > 0) == (yte > 0)).mean()
            print(f"  dt={dt:3d} test 方向准确率={acc:.3f} 事后可得节省(全拼正标签)={yte[yte>0].sum():,.0f} "
                  f"模型选中的事后节省={yte[p>0].sum():,.0f}", flush=True)

    # 3) 第 4 周在引擎里实跑
    results = []
    for dt in args.deltas:
        rec = Recorder(ds_te, dt, "baseline")
        for trip in baseline_trips(ds_te, dt): rec.emit(trip)
        base = rec.finish()["cost"]
        row = dict(dt=dt, baseline=base)
        row["guarded"] = run_online(ds_te, dt, "guarded", Recorder(ds_te, dt, "guarded"), 0.10)["cost"]
        feats = Features(ds_te, lane, dt)
        for tau in args.taus:
            def score(dest, cargo, t, cands, view, tau=tau):
                return list(model.predict(feats(dest, cargo, t, cands, view)) - tau)
            row[f"learned_tau{int(tau)}"] = run_gate(ds_te, dt, score)["cost"]
        hind = Hindsight(ds_te, dt)
        row["hindsight_gate"] = run_gate(ds_te, dt, hind)["cost"]
        results.append(row)
        msg = " ".join(f"{k}={(1-v/base)*100:+.2f}%" for k, v in row.items() if k not in ("dt", "baseline"))
        print(f"dt={dt:3d} {msg} ({time.time()-t0:.0f}s)", flush=True)
        (args.out / "gate_week4.json").write_text(json.dumps(results, indent=2))
    keys = [k for k in results[0] if k not in ("dt", "baseline")]
    print("\n平均节约率（第 4 周，9 档）:")
    for k in keys:
        print(f"  {k:18s} {np.mean([(1-r[k]/r['baseline'])*100 for r in results]):+.3f}%")
    print(f"done in {time.time()-t0:.0f}s")


if __name__ == "__main__":
    main()
