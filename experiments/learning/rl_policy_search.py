"""方案 ③：模仿初始化 + 直接策略搜索（CEM，交叉熵方法，一种无梯度强化学习）。

为什么这样做
  ① 学的是"单个候选事后赚不赚"，但真实运费还取决于拼车之后的连锁影响（被拼走的货不再参与后续装车）。
  ③ 直接以"整段仿真的总运费"作为奖励来调策略参数，能捕捉这种连锁影响。
  策略：线性门控 score = w·z + b（z 为标准化特征，与 ① 相同），score>0 才拼。
  初始化：用 ① 的事后标签做岭回归（模仿学习）；之后 CEM 在 8/8–21 两周上直接最小化仿真运费。
  测试：第 4 周 8/22–28 实跑，对比初始化策略、guarded、全部直发。

计算量大，默认只跑代表档位 60 / 120。
    OMP_NUM_THREADS=1 python -I experiments/learning/rl_policy_search.py --kit <资料包> --out experiments/learning/results/rl
"""
import argparse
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
from learn_gate import FEATS, Features, collect  # noqa: E402


def direct(ds, dt):
    rec = Recorder(ds, dt, "baseline")
    for trip in baseline_trips(ds, dt): rec.emit(trip)
    return rec.finish()["cost"]


def sim_cost(ds, lane, dt, theta, mu, sd):
    feats = Features(ds, lane, dt)
    w, b = theta[:-1], theta[-1]

    def score(dest, cargo, t, cands, view):
        z = (feats(dest, cargo, t, cands, view) - mu) / sd
        return list(z @ w + b)
    return run_online(ds, dt, "gate", Recorder(ds, dt, "gate"), gate=score)["cost"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--deltas", type=int, nargs="+", default=[60, 120])
    ap.add_argument("--pop", type=int, default=12)
    ap.add_argument("--iters", type=int, default=6)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    rng = np.random.default_rng(args.seed)
    data_dir = args.kit / "data"
    T = load_transfer(str(data_dir)); U = load_upstream(str(data_dir))
    lane = LaneData(T, U)
    d = lambda k: lane.day0 + k * DAY  # noqa: E731
    ds_imit = Dataset(data_dir, T[T.m < d(7)])                      # 8/1–7：生成模仿标签
    ds_rl = Dataset(data_dir, T[(T.m >= d(7)) & (T.m < d(21))])     # 8/8–21：策略搜索奖励
    ds_te = Dataset(data_dir, T[(T.m >= d(21)) & (T.m < d(28))])    # 8/22–28：测试
    results = []
    for dt in args.deltas:
        X, y = collect(ds_imit, lane, dt)
        mu = X.mean(axis=0); sd = X.std(axis=0); sd[sd < 1e-9] = 1
        Z = np.column_stack([(X - mu) / sd, np.ones(len(X))])
        lam = 10.0
        theta0 = np.linalg.solve(Z.T @ Z + lam * np.eye(Z.shape[1]), Z.T @ y)  # 模仿：岭回归拟合事后节省
        base_rl = direct(ds_rl, dt)
        c0 = sim_cost(ds_rl, lane, dt, theta0, mu, sd)
        print(f"dt={dt} imitation init: rl-period saving {(1-c0/base_rl)*100:+.3f}% ({time.time()-t0:.0f}s)", flush=True)
        mean, std = theta0.copy(), np.abs(theta0) * 0.5 + 0.2 * np.std(theta0)
        best_theta, best_cost = theta0.copy(), c0
        history = [dict(iter=0, best=1 - c0 / base_rl)]
        elite_n = max(2, args.pop // 4)
        for it in range(1, args.iters + 1):
            pop = mean + std * rng.standard_normal((args.pop, len(mean)))
            costs = np.array([sim_cost(ds_rl, lane, dt, th, mu, sd) for th in pop])
            elite = pop[np.argsort(costs)[:elite_n]]
            mean = 0.7 * elite.mean(axis=0) + 0.3 * mean
            std = 0.7 * elite.std(axis=0) + 0.3 * std
            if costs.min() < best_cost:
                best_cost, best_theta = costs.min(), pop[np.argmin(costs)].copy()
            history.append(dict(iter=it, best=1 - best_cost / base_rl, popMean=float(1 - costs.mean() / base_rl)))
            print(f"  iter {it}: best rl-period saving {(1-best_cost/base_rl)*100:+.3f}% "
                  f"(pop mean {(1-costs.mean()/base_rl)*100:+.3f}%) ({time.time()-t0:.0f}s)", flush=True)
        base_te = direct(ds_te, dt)
        te_init = sim_cost(ds_te, lane, dt, theta0, mu, sd)
        te_rl = sim_cost(ds_te, lane, dt, best_theta, mu, sd)
        te_guard = run_online(ds_te, dt, "guarded", Recorder(ds_te, dt, "guarded"), 0.10)["cost"]
        row = dict(dt=dt, test_baseline=base_te, imitation=1 - te_init / base_te, cem=1 - te_rl / base_te,
                   guarded=1 - te_guard / base_te, history=history,
                   weights=dict(zip(FEATS + ["bias"], map(float, best_theta))))
        results.append(row)
        print(f"dt={dt} 第4周: 模仿初始化 {row['imitation']*100:+.3f}%  CEM {row['cem']*100:+.3f}%  "
              f"guarded {row['guarded']*100:+.3f}% ({time.time()-t0:.0f}s)", flush=True)
        (args.out / "rl_week4.json").write_text(json.dumps(results, indent=2, ensure_ascii=False))
    print(f"done in {time.time()-t0:.0f}s")


if __name__ == "__main__":
    main()
