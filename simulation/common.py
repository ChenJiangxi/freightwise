"""F2 公共函数：读数据、货物类型、满载、时间换算。只依赖 pandas（读 xlsx 需 openpyxl）。"""
import glob
import os

import pandas as pd

BASE = pd.Timestamp("2026-01-01 00:00")
CLASSES = ("repl", "rbc", "non")  # 补货 / 拣货 RBC / 拣货非 RBC


def to_min(s):
    """'YYYY-MM-DD HH:MM[:SS]' -> 自 2026-01-01 起的分钟数（向下取整）"""
    t = pd.to_datetime(s)
    return ((t - BASE).dt.total_seconds() // 60).astype("int64")


def to_str(m):
    return (BASE + pd.to_timedelta(pd.Series(m, dtype="int64"), unit="min")).dt.strftime("%Y-%m-%d %H:%M")


def goods_class(goods_tp, rbc_mode):
    return pd.Series(["repl" if g == 1 else ("rbc" if r == 1 else "non") for g, r in zip(goods_tp, rbc_mode)],
                     index=getattr(goods_tp, "index", None))


def load_transfer(data_dir):
    """读 transfer_detail/*.csv；line 为文件中的行号（表头为第 1 行，数据从第 2 行开始）"""
    parts = []
    for f in sorted(glob.glob(os.path.join(data_dir, "transfer_detail", "*.csv"))):
        d = pd.read_csv(f)
        d["file"] = os.path.basename(f)
        d["line"] = range(2, len(d) + 2)
        parts.append(d)
    if not parts:
        raise FileNotFoundError(f"{data_dir}/transfer_detail 下没有 csv")
    T = pd.concat(parts, ignore_index=True)
    T["m"] = to_min(T["staging_time"])
    T["cls"] = goods_class(T["goods_tp"], T["rbc_mode"]).values
    return T


def load_routes(data_dir):
    R = pd.read_excel(os.path.join(data_dir, "route.xlsx"))
    std = {(int(o), int(d)): int(v) for o, d, v in zip(R.origin_park_id, R.dest_park_id, R.std_minutes)}
    cost = {(int(o), int(d)): float(v) for o, d, v in zip(R.origin_park_id, R.dest_park_id, R.trip_cost)}
    return std, cost


def load_capacity(data_dir):
    """返回 cap(origin_park, cls)。出发园区为 67 时三类均为 600（见 full_load.xlsx 表头说明）。"""
    raw = pd.read_excel(os.path.join(data_dir, "full_load.xlsx"), header=None)
    hdr = next(i for i in range(len(raw)) if "full_box_qty" in [str(x).strip() for x in raw.iloc[i].tolist()])
    F = raw.iloc[hdr + 1:].copy()
    F.columns = [str(x).strip() for x in raw.iloc[hdr].tolist()]
    F = F.dropna(subset=["goods_tp", "full_box_qty"])
    by = {}
    for g, r, q in zip(F.goods_tp.astype(int), F.rbc_mode.astype(int), F.full_box_qty.astype(int)):
        by["repl" if g == 1 else ("rbc" if r == 1 else "non")] = q

    def cap(origin, cls):
        return 600 if int(origin) == 67 else by[cls]
    return cap


def load_upstream(data_dir):
    parts = [pd.read_csv(f) for f in sorted(glob.glob(os.path.join(data_dir, "upstream_detail", "*.csv")))]
    U = pd.concat(parts, ignore_index=True) if parts else pd.DataFrame()
    if len(U):
        U["m"] = to_min(U["complete_time"])
        U["cls"] = goods_class(U["goods_tp"], U["rbc_mode"]).values
    return U


ALLOC_COLS = ["delta_t", "scheme", "trip_id", "route", "depart_times", "file", "line", "boxes"]


def alloc_name(scheme, dt):
    return f"alloc_{scheme}_dt{dt:03d}.csv"
