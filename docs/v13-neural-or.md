# 神经运筹 V13（Neural-OR）因果在线拼车算法说明与双认证复现指南

## 1. 修订版全月结果与官方核验

实验使用引擎提交 `d1b24ee11eb913013b301b15f22877a483a07744`，覆盖 2026-08-01 至 2026-08-31，共 1,493,671 条转运记录、48,664,118 箱。九个等待档各自以同档直发为基线，采样强度为 `0.80`。V11、V12 及原版 V13 的对照取自历史快照。

- 九档节约率的算术平均为 **+3.6310%**，九个独立场景净节省额合计 **¥8,197,500**。adaptive 同口径平均为 +0.7175%。
- 官方逐车检查 **9/9 档通过**，共 **1,044,755 趟**。复算成本和车次逐档与执行结果一致。
- 截断点为 **2026-08-25 12:00**，比较留白 **240 分钟**。九档共同前缀共 **826,239 趟**，差异 **0 趟**。
- **170/171** 个分组档位的净节省额非负，其中 **158** 个净节省额为正。
- 全月在线回放按首发时间归集，最后十天九档平均节约率为 **+4.0760%**。

| ΔT（分钟） | 直发运费（元） | V13 运费（元） | 净节省（元） | 节约率 | 逐车复算车次 | 截断对照车次 |
|---:|---:|---:|---:|---:|---:|---:|
| 20 | 64,726,495 | 64,676,411 | +50,084 | +0.0774% | 257,732 | 203,982 |
| 40 | 39,965,400 | 38,951,668 | +1,013,732 | +2.5365% | 155,320 | 122,814 |
| 60 | 30,681,063 | 29,034,929 | +1,646,134 | +5.3653% | 116,629 | 92,208 |
| 80 | 25,981,584 | 24,495,884 | +1,485,700 | +5.7183% | 99,375 | 78,625 |
| 100 | 23,239,950 | 22,053,011 | +1,186,939 | +5.1073% | 90,352 | 71,416 |
| 120 | 21,487,353 | 20,529,391 | +957,962 | +4.4583% | 85,376 | 67,553 |
| 140 | 20,350,240 | 19,578,749 | +771,491 | +3.7911% | 81,780 | 64,670 |
| 160 | 19,555,731 | 18,944,839 | +610,892 | +3.1239% | 79,854 | 63,087 |
| 180 | 18,977,608 | 18,503,042 | +474,566 | +2.5007% | 78,337 | 61,884 |

[V13 结果快照](../data/v13-neural-or.json)包含运行代码哈希、逐档分配文件 SHA-256、费用、车次、分组、预测误差和门控统计。复跑中断后按原始输入和引擎版本复用已完成档位及训练样本。两天真实样本上的原始运行与缓存恢复，其分配、预测和结果文件逐字节一致。

## 2. 冻结留出与第三周全知到货对照

- **冻结留出**。固定 8/22 00:00 的各档检查点，从空队列运行 8/22 至 8/31，期间冻结模型。九档平均节约率为 **+4.0148%**，第 4 周为 **+4.0288%**。全部九档通过逐车校验。
- **第三周全知到货对照**。固定 8/15 00:00 的各档检查点，分别用常规预测和样本内实际到货回放 8/15 至 8/21。两组九档平均节约率分别为 **+4.0986%** 和 **+4.5955%**，后者减前者为 **+0.4969 个百分点**。两组均通过逐车校验。差值衡量该样本和固定策略下替换预测输入的影响。

原始引擎 `77b44e7` 的 8 月全月数据保留于历史快照。

## 3. 核心科学机制

1. **冷启动因果平滑短临流预测（`CausalNowcasterV9Plus`）**：基于上游完工与月台交接的质量守恒机制，在稳态保持与前代完全一致的线性卷积脉冲与异方差残差校正，并在首日长视野与次日短视野引入严格因果时间窗平滑，平滑零历史冷启动初期的方差。线路从首次转运到货时起参与推理和训练特征采样。
2. **分机制繁忙起点协同与自适应动作空间（`v13_engine.py`）**：以非对称报童分位数估值配合当前时点候选全集的精确最大权点不相交打包；按时效物理特性在中短时效（`Δt ≤ 120`）释放低风险繁忙起点联合满载协同与短时效局部安全拆装，在高时效（`Δt ≥ 140`）启用价值网络门控的有指定第三站的预留与在途动态延伸（最多 4 个取货站）。预留的第三站参与同一时点的冲突检测，抵达第二站后复核余量、时效和预计收益。分别统计预留选中、实际加站和第三站装货。
3. **阻尼三阶在线策略迭代与八头异构集成（`v13_policy_iter.py` + `v13_runner.py`）**：通过树模型与残差网络融合蒸馏代理实现微秒级在策略反事实轨迹采样，在 88 维严格因果状态上训练八头多深度异构集成价值网络，并在三阶策略更新中引入信赖域锚点与阻尼融合，有效抑制在线策略迭代的定点过冲与样本稀疏退化。

## 4. 全月复跑与官方核验

以下 Bash 命令使用与引擎提交相同的算法代码，并使用官方资料包原始文件。

```bash
set -euo pipefail
F2_DIR='/path/to/F2'
WORKERS=5
DELTAS=(20 40 60 80 100 120 140 160 180)
python -m pip install -r requirements-neural-or.txt
mkdir -p work/v13-full work/v13-cut

python run.py --test "$F2_DIR/data" --out work/v13-full --policy neural_or_v13 --deltas "${DELTAS[@]}" --workers "$WORKERS" --sample-scale 0.80 | tee work/v13-full/run.log
python "$F2_DIR/tools/check_allocation.py" --test "$F2_DIR/data" --dir work/v13-full | tee work/v13-full/check.log

python "$F2_DIR/tools/split_data.py" --src "$F2_DIR/data" --cut '2026-08-25 12:00' --test work/cut-data --only-before
python run.py --test work/cut-data --out work/v13-cut --policy neural_or_v13 --deltas "${DELTAS[@]}" --workers "$WORKERS" --sample-scale 0.80
python "$F2_DIR/tools/check_allocation.py" --test work/cut-data --dir work/v13-cut | tee work/v13-cut/check.log
python "$F2_DIR/tools/compare_truncated.py" --full work/v13-full --cut-run work/v13-cut --cut-data work/cut-data --cut '2026-08-25 12:00' --margin 240 | tee work/v13-cut/compare.log

cat work/v13-full/run.log work/v13-full/check.log work/v13-cut/compare.log > work/v13-full/official_v13_certification_log.txt
```

根据第 2 节的方案生成 `work/holdout-verified.json` 和 `work/oracle-verified.json`。两份文件应绑定引擎提交、检查点、分配文件和官方校验日志。配合全月和截断日志生成网站快照。

```bash
ENGINE_COMMIT='d1b24ee11eb913013b301b15f22877a483a07744'
git show "$ENGINE_COMMIT:data/v13-neural-or.json" > work/original-v13-neural-or.json
python -m simulation.publish_v13 --full work/v13-full --log work/v13-full/official_v13_certification_log.txt --test "$F2_DIR/data" --engine-commit "$ENGINE_COMMIT" --holdout-json work/holdout-verified.json --ceiling-json work/oracle-verified.json --reference-snapshot work/original-v13-neural-or.json --out data/v13-neural-or.json
```
