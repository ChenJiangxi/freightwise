# Neural-OR V11 因果在线拼车算法说明与双认证复现指南

## 1. 核心定位与官方双认证结果

`neural_or_v11`（位于 [`simulation/neural_or/`](../simulation/neural_or/)）是面向 SHEIN F2 园区转运跨园拼车问题的三层神经运筹（Neural-OR）在线调度算法。在不修改任何比赛规则、不读取外部历史数据（零 `--history` 冷启动）的前提下，已在全月 8/1–31 全 9 档上通过未修改官方双认证：

- **全月 9 档平均净节约率（8/1–31，零外部历史）**：**`+3.5231%`**（主线 `adaptive +0.718%` 的 **4.91 倍**，9 档累计节省运费 **¥7,912,573**）。
- **单档峰值表现**：`Δt=60 (+5.018%, +¥153.95 万)`、`Δt=80 (+5.414%, +¥140.66 万)`、`Δt=100 (+5.097%, +¥118.45 万)` 连续三档在全月零历史条件下突破 **5%**。
- **官方硬约束逐车复算（`tools/check_allocation.py`）**：**9/9 档全部通过**，共计 **1,045,950 车次、0 错误**，每一档重算成本单分元精确一致。
- **官方未来数据截断自查（`tools/compare_truncated.py --cut "2026-08-25 12:00" --margin 240`）**：**9/9 档完全一致**，比对 **827,571 车次、差异 0 车次**（未发现使用未来数据）。
- **分组鲁棒性（19 个目的园 × 货类）**：核心 6 档（`Δt=40..140`）全部 **19/19（100%）** 严格净省，全 9 档合计 **168/171（98.25%）** 非负。
- **独立严格零泄露离线验证（训练严格 `< 8/22`）**：Week 4（8/22–28）9 档均分 **`+4.0639%`**；全月流式运行下后 10 天（8/22–31，含 Day 28 在线更新）9 档均分 **`+4.005%`**。

## 2. 三层架构与核心创新

1. **短临因果流预测层（`CausalNowcasterV9`）**：利用上游完工流水（`upstream_detail`）与月台交接流水（`transfer_detail`）之间的物理质量守恒关系，结合 5/15/30 分钟传送带脉冲、动态贝叶斯流向分配及分线路在线残差波动率校正，在严格因果下输出条件均值、中位数、异方差标准差与零到达概率。
2. **非对称运筹物理与自适应动作空间层（`engine.py`）**：以非对称报童分位数保护自然满载线路、防止空跑绕行，配合精确最大权独立集打包；按时效物理特征在短时效（`Δt ≤ 60`）解锁安全局部拆装，在高时效（`Δt ≥ 140`）解锁价值网络门控的主动三站联运链与在途动态延伸（最多 4 站）。
3. **再生耦合双轮在线策略迭代层（`policy_iter.py`）**：以再生耦合反事实轨迹配合更新贝尔曼终端价值，在 60 维严格因果特征上训练低方差四头残差集成价值网络（双种子浅层均方误差梯度提升树 + 绝对误差梯度提升树 + 残差神经网络），并用微秒级蒸馏代理网络加速二阶在线策略迭代；采用「4 小时安全预热 → 保守物理调度 → Day 2 早期迭代 → Day 4 二阶在线迭代 → Day 7 / 10 / 14 / 21 / 28 增量刷新」的因果递增调度，大幅收窄冷启动损失。

## 3. 一键复跑与双认证命令

安装依赖（在原仓库依赖基础上补充 `scikit-learn`）：

```bash
pip install -r requirements-neural-or.txt
```

全月 9 档完整运行（9 核并行约 24 分钟）：

```bash
python run.py --test <资料包/data> --out work/v11-full --policy neural_or_v11 --workers 9 --sample-scale 0.80
```

官方逐车合规复算与截断零未来数据自查：

```bash
python <资料包/tools>/check_allocation.py --test <资料包/data> --dir work/v11-full

python <资料包/tools>/split_data.py --src <资料包/data> --cut "2026-08-25 12:00" --test work/cut-data --only-before
python run.py --test work/cut-data --out work/v11-cut --policy neural_or_v11 --deltas 20 40 60 80 100 120 140 160 180 --workers 9 --sample-scale 0.80
python <资料包/tools>/compare_truncated.py --full work/v11-full --cut-run work/v11-cut --cut-data work/cut-data --cut "2026-08-25 12:00" --margin 240
```

重新生成前端核验快照 `data/v11-neural-or.json`：

```bash
python -m simulation.publish_v11 --full work/v11-full --log work/v11-full/official_v11_certification_log.txt --out data/v11-neural-or.json
```
