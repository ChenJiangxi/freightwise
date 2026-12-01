"""回归检查：engine_ext.py 在原有策略上必须与主线 simulation/engine.py 逐车一致。

在仓库根目录运行：
    python -I experiments/learning/regression_check.py --kit <资料包>
对第 4 周（8/22–28）的 current / buffered / guarded × ΔT 60 / 140，比较两份引擎的总成本与
逐车分配 CSV 的 SHA-256。全部一致才算通过（退出码 0）。
"""
import argparse
import hashlib
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1])); sys.path.insert(0, str(HERE))
import engine_ext  # noqa: E402
from simulation import engine as engine_main  # noqa: E402
from simulation.common import load_transfer  # noqa: E402


def run(mod, ds, pol, dt, out):
    r = mod.run_online(ds, dt, pol, mod.Recorder(ds, dt, pol, out), 0.10)
    return r["cost"], hashlib.sha256((out / f"alloc_pool_dt{dt:03d}.csv").read_bytes()).hexdigest()


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--kit", required=True, type=Path)
    args = ap.parse_args()
    T = load_transfer(str(args.kit / "data")); d0 = int(T.m.min() // 1440 * 1440)
    frame = T[(T.m >= d0 + 21 * 1440) & (T.m < d0 + 28 * 1440)]
    ok = True
    with tempfile.TemporaryDirectory() as tmp:
        for pol in ("current", "buffered", "guarded"):
            for dt in (60, 140):
                a = run(engine_main, engine_main.Dataset(args.kit / "data", frame), pol, dt, Path(tmp) / "main" / pol)
                b = run(engine_ext, engine_ext.Dataset(args.kit / "data", frame), pol, dt, Path(tmp) / "ext" / pol)
                same = a == b; ok &= same
                print(f"{pol:9s} dt={dt:3d} main={a[0]:>12,.0f} {a[1][:12]}  ext={b[0]:>12,.0f} {b[1][:12]}  {'OK' if same else 'MISMATCH'}")
    print("REGRESSION OK" if ok else "REGRESSION FAILED")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
