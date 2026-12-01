"""线路级到货预测：预测线路 (o, d, cls) 在 (t, t+h] 内进入月台的箱数。

设计要点
- 接口对齐 freightwise `simulation/engine.py` 里那一行速率预测：
  predict(o, d, cls, t, h) -> 箱数。t 为决策分钟（与官方 f2common.to_min 同一坐标），
  t 这一分钟的到货视为已观测。
- 严格因果：所有特征只读取分钟 <= t 的月台明细与上游明细。
  `LaneData.window()` 会断言读取范围不超过 t，越界直接报错。
- 只依赖 numpy / pandas / scikit-learn。
"""
from __future__ import annotations

import numpy as np
import pandas as pd

DAY = 1440
CLS_CODE = {"repl": 0, "rbc": 1, "non": 2}


class LaneData:
    """按分钟的前缀和。P[r, i] = 第 r 组在相对分钟 < i 的箱数之和。"""

    def __init__(self, transfer: pd.DataFrame, upstream: pd.DataFrame | None, day0: int | None = None,
                 end: int | None = None):
        self.day0 = int(transfer.m.min() // DAY * DAY) if day0 is None else int(day0)
        last = int(transfer.m.max())
        if upstream is not None and len(upstream):
            last = max(last, int(upstream.m.max()))
        self.end = last if end is None else int(end)          # 绝对分钟，数据最后一分钟
        self.N = self.end - self.day0 + 1
        lanes = transfer.groupby(["origin_park_id", "dest_park_id", "cls"]).size().index
        self.lanes = [(int(o), int(d), str(c)) for o, d, c in lanes]
        self.lane_idx = {k: i for i, k in enumerate(self.lanes)}
        self.ocs = sorted({(o, c) for o, _, c in self.lanes})
        self.oc_idx = {k: i for i, k in enumerate(self.ocs)}
        self.lane_oc = np.array([self.oc_idx[(o, c)] for o, _, c in self.lanes])
        self.P = self._prefix(transfer, lambda df: list(zip(df.origin_park_id.astype(int), df.dest_park_id.astype(int), df.cls)),
                              self.lane_idx)
        self.PO = self._prefix(transfer, lambda df: list(zip(df.origin_park_id.astype(int), df.cls)), self.oc_idx)
        if upstream is not None and len(upstream):
            self.PU = self._prefix(upstream, lambda df: list(zip(df.origin_park_id.astype(int), df.cls)), self.oc_idx)
        else:
            self.PU = np.zeros_like(self.PO)
        self.has_upstream = upstream is not None and len(upstream) > 0

    def _prefix(self, df, keyfn, index):
        arr = np.zeros((len(index), self.N + 1), dtype=np.int64)
        rows = np.array([index.get(k, -1) for k in keyfn(df)])
        minute = df.m.to_numpy(dtype=np.int64) - self.day0
        ok = (rows >= 0) & (minute >= 0) & (minute < self.N)
        np.add.at(arr, (rows[ok], minute[ok] + 1), df.box_qty.to_numpy(dtype=np.int64)[ok])
        np.cumsum(arr, axis=1, out=arr)
        return arr

    def window(self, P, rows, a, b, t):
        """(a, b] 内的箱数（绝对分钟）。要求 b <= t：只能读已观测数据。"""
        if np.any(b > t):
            raise AssertionError("forecast feature tried to read data after decision time t")
        i = np.clip(a - self.day0 + 1, 0, self.N)
        j = np.clip(b - self.day0 + 1, 0, self.N)
        return (P[rows, j] - P[rows, i]).astype(np.float64)

    def truth(self, rows, t, h):
        """评估专用：(t, t+h] 的真实到货。预测函数从不调用。"""
        i = t - self.day0 + 1
        j = t + h - self.day0 + 1
        return (self.P[rows, j] - self.P[rows, i]).astype(np.float64)


def _seasonal(data, P, rows, t, offset_a, offset_b, days):
    """过去 days 天同一时刻窗口 (t-1440k+offset_a, t-1440k+offset_b] 的均值（只计数据已覆盖的日子）。"""
    total = np.zeros(len(rows))
    count = np.zeros(len(rows))
    for k in range(1, days + 1):
        a = t - DAY * k + offset_a
        b = t - DAY * k + offset_b
        valid = (a >= data.day0).astype(np.float64)
        total += data.window(P, rows, a, b, t) * valid
        count += valid
    return np.divide(total, count, out=np.zeros_like(total), where=count > 0), count


FEATURES_BASE = ["h", "tod", "cls", "lane_r15", "lane_r60", "lane_r180", "lane_s7_h", "lane_s21_h",
                 "lane_s7_r60", "lane_ratio60", "oc_r15", "oc_r60", "share7", "rate60_pred", "seasonal_ratio_pred"]
FEATURES_UP = ["up_r15", "up_r30", "up_r60", "up_s7_r60", "backlog60", "backlog180", "up_lane15", "up_lane60"]


def features(data: LaneData, rows, t, h):
    """rows: 线路编号数组；t, h: 同长度数组（绝对分钟、预测时长）。返回 DataFrame。"""
    rows = np.asarray(rows); t = np.asarray(t, dtype=np.int64); h = np.asarray(h, dtype=np.int64)
    if np.any(h > DAY):
        raise ValueError("h must be <= 1440")
    oc = data.lane_oc[rows]
    P, PO, PU = data.P, data.PO, data.PU
    f = {}
    f["h"] = h.astype(float)
    f["tod"] = ((t - data.day0) % DAY).astype(float)
    f["cls"] = np.array([CLS_CODE[data.lanes[r][2]] for r in rows], dtype=float)
    for w in (15, 60, 180):
        f[f"lane_r{w}"] = data.window(P, rows, t - w, t, t)
    # 季节项：过去 7 / 21 天同一时刻之后 h 分钟的平均到货
    s7, _ = _seasonal(data, P, rows, t, 0, h, 7)
    s21, _ = _seasonal(data, P, rows, t, 0, h, 21)
    f["lane_s7_h"], f["lane_s21_h"] = s7, s21
    s7r, _ = _seasonal(data, P, rows, t, -60, 0, 7)
    f["lane_s7_r60"] = s7r
    f["lane_ratio60"] = (f["lane_r60"] + 5) / (s7r + 5)
    f["oc_r15"] = data.window(PO, oc, t - 15, t, t)
    f["oc_r60"] = data.window(PO, oc, t - 60, t, t)
    lane7 = data.window(P, rows, t - 7 * DAY, t, t)
    oc7 = data.window(PO, oc, t - 7 * DAY, t, t)
    f["share7"] = np.divide(lane7, oc7, out=np.zeros_like(lane7), where=oc7 > 0)
    f["rate60_pred"] = f["lane_r60"] / np.minimum(60, np.maximum(1, t - data.day0 + 1)) * h
    f["seasonal_ratio_pred"] = s7 * np.clip(f["lane_ratio60"], 0.25, 4.0) ** 0.5
    # 上游：起点×货类的完工量（没有目的地，用历史流向占比 share7 拆到线路）
    for w in (15, 30, 60):
        f[f"up_r{w}"] = data.window(PU, oc, t - w, t, t)
    f["up_s7_r60"], _ = _seasonal(data, PU, oc, t, -60, 0, 7)
    f["backlog60"] = f["up_r60"] - f["oc_r60"]
    f["backlog180"] = data.window(PU, oc, t - 180, t, t) - data.window(PO, oc, t - 180, t, t)
    f["up_lane15"] = f["up_r15"] * f["share7"]
    f["up_lane60"] = f["up_r60"] * f["share7"]
    return pd.DataFrame(f)


class LaneForecaster:
    """可插入排车引擎的预测器。model 为已训练的 sklearn 回归器（或 None 时退化为季节×比例规则）。"""

    def __init__(self, data: LaneData, model=None, feature_names=None):
        self.data = data
        self.model = model
        self.feature_names = feature_names or (FEATURES_BASE + FEATURES_UP)

    def predict_many(self, rows, t, h):
        X = features(self.data, rows, t, h)
        if self.model is None:
            return X["seasonal_ratio_pred"].to_numpy()
        return np.maximum(0.0, self.model.predict(X[self.feature_names]))

    def predict(self, o, d, cls, t, h):
        r = self.data.lane_idx.get((int(o), int(d), cls))
        if r is None or h <= 0:
            return 0.0
        return float(self.predict_many([r], [t], [h])[0])
