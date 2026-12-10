<p align="center">
  <img src="docs/media/hero.jpg" alt="Freightwise 运筹有数 · 园区转运决策分析平台" width="900" />
</p>

<h1 align="center">Freightwise · 运筹有数</h1>

<p align="center">
  <strong>园区转运决策分析与逐车动态仿真平台</strong><br />
  <sub>Interactive operations-research workbench for multi-park freight consolidation: 21 parks, 158 directed lanes, 48.66M boxes, online neural-OR dispatching, and minute-by-minute vehicle replay.</sub>
</p>

<p align="center">
  <a href="https://freightwise.yuhexi.tech"><img src="https://img.shields.io/badge/Live%20Demo-freightwise.yuhexi.tech-0f766e?style=flat-square" alt="Live Demo" /></a>
  <img src="https://img.shields.io/badge/Runtime-Python%203.10%2B%20Stdlib-1f2937?style=flat-square" alt="Python 3.10+ Stdlib" />
  <img src="https://img.shields.io/badge/Frontend-Zero--Build%20ES%20Modules-d97706?style=flat-square" alt="Zero-Build ES Modules" />
  <img src="https://img.shields.io/badge/Scale-21%20Parks%20%C2%B7%20158%20Lanes-2563eb?style=flat-square" alt="21 Parks · 158 Lanes" />
</p>

<p align="center">
  <a href="#界面预览">界面预览</a> ·
  <a href="#核心能力与验证结论">核心能力</a> ·
  <a href="#页面结构">页面结构</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#仿真与策略复算">仿真复算</a> ·
  <a href="docs/DEVELOPMENT.md">完整技术文档</a>
</p>

---

## 界面预览

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/media/overview.jpg" alt="一页结论与 21 园区实时货流图" /></td>
    <td width="50%" align="center"><img src="docs/media/simulation.jpg" alt="逐车动态仿真与月台库存回放" /></td>
  </tr>
  <tr>
    <td align="center"><sub>一页结论 · 全月 4,866.41 万箱货流结构与核心节省汇总</sub></td>
    <td align="center"><sub>逐车动态仿真 · 21 园区拓扑路网、在途车辆实载与月台库存同步回放</sub></td>
  </tr>
</table>

在线访问：**[freightwise.yuhexi.tech](https://freightwise.yuhexi.tech)**

---

## 核心能力与验证结论

Freightwise 基于完整 8 月份园区月台到货明细（**21 个活跃园区**、**158 条有向线路**、**4,866.41 万箱**），构建了从数据溯源、直发诊断、在线拼车仿真、理论下界证明到按线路定时限优化的端到端可视化分析平台。所有图表与指标均直接由只读 SQLite 快照与官方校验日志驱动，可逐车追查原始 CSV 行号与输入 SHA-256 指纹。

| 维度 | 核心结果 | 口径与验证边界 |
| --- | --- | --- |
| **在线神经运筹拼车（默认策略）** | `neural_or_v13` 九档（20–180 min）平均节省 **+3.83%**（`+3.8275%`；60 分钟档 **+5.53%**、80 分钟档 **+5.91%**），九档累计净省 **¥8,613,522** | 严格零外部历史在线运行；官方逐车校验 **9/9 档 1,042,630 趟 0 错误**、**171/171** 分组零负损；详见 [docs/v13-neural-or.md](docs/v13-neural-or.md) |
| **滚动自适应校准** | `adaptive` 九档平均节省 **0.718%**，截断检查 **859,986** 趟首发车次完全一致 | 每 7 天仅用历史窗口独立回放择优，无未来信息泄露 |
| **按线路差异化定时限** | 40 / 60 / 100 三档全月测算节省 **221.11 万元（7.21%）**；前 21 天定档、后 10 天同批货验证节省 **6.46%** | 调整部分线路时效承诺（全月 P95 等待 60 → 63 min），与整数规划参考解一致，单独报告、不叠加拼车；详见 [docs/heuristic-business.md](docs/heuristic-business.md) |
| **理论优化下界** | 60 分钟档成本下界 **21,719,172.28 元**，节省上限收紧至 **29.21%** | 纳入必要时间窗、最少携货车次、多站路径与绕行约束，171 分组 / 2,281,835 条路径整数证书独立核验；详见 [docs/optimization-bound.md](docs/optimization-bound.md) |

---

## 页面结构

前端采用零构建原生 ES 模块，左侧导航分为五组 13 个分析页面：

| 分组 | 页面 | 核心内容 |
| --- | --- | --- |
| **结论** | 一页结论 (`#summary`) | 全月体量、核心痛点、在线拼车与定时限策略一页总览 |
| **仿真回放** | 逐车回放 (`#playback`) · 仿真对照 (`#simulations`) | 单图逐分钟车辆/月台库存回放（支持直发与集货切换）；六种策略九档对比、独立周回放与官方可行性校验 |
| **业务总览** | 成本与装载 (`#overview`) · 园区路网 (`#network`) · 线路分析 (`#lanes`) | 九档直发基准对账、MDS / 经纬度双布局路网筛选、单线路逐日/分小时到货与可溯源样本 |
| **问题诊断** | 时段与线路 (`#insights`) · 货类结构 (`#structure`) · 上游信息 (`#upstream`) | 日×小时低装载热力图、货类单箱成本与空载分摊、15 分钟桶上游完工信号预测验证 |
| **改进方向** | 方向概览 (`#directions`) · 按线路定时限 (`#windows`) · 车型与容量 (`#capacity`) · 提前拼车反例 (`#replay`) | 交互式档位与预算切换、600→720 箱扩容反事实与 300 箱临界报价、25→24→1 号园区局部车次复盘 |

---

## 快速开始

运行网站仅依赖 **Python 3.10+ 标准库**（无需 Node 构建、无需额外第三方包）：

```bash
git clone https://github.com/ChenJiangxi/freightwise.git
cd freightwise
python3 server.py --host 127.0.0.1 --port 8000
```

浏览器打开 `http://127.0.0.1:8000/`（健康检查：`GET /api/health`）。

### Docker 运行

```bash
docker build -t park-freight-center .
docker run --rm -p 127.0.0.1:8000:8000 park-freight-center
```

---

## 仿真与策略复算

重算分析数据或运行策略实验需安装计算依赖：

```bash
python3 -m pip install -r requirements-build.txt

# 运行默认在线神经运筹策略（neural_or_v13，覆盖 9 档）
python3 run.py --test /path/to/kit/data --out /path/to/outputs

# 切换对照策略（current / buffered / guarded / adaptive / rollout / neural_or_v11）
python3 run.py --test /path/to/kit/data --out /path/to/outputs --policy adaptive

# 按线路定时限精确求解与验证
python3 -m simulation.window_search --test /path/to/kit/data --out /path/to/work --exact
```

---

## 延伸文档

- **[完整开发、API 与复算手册](docs/DEVELOPMENT.md)** — 全量 HTTP API 列表、从赛题包重建数据库、自定义园区经纬度/GeoJSON 导入、官方校验与截断检查、前端代码结构与生产部署说明
- **[神经运筹 V13 因果在线拼车说明](docs/v13-neural-or.md)** — 九档逐档核验表、截断一致性与双认证复现指南
- **[业务启发式改进与按线路定时限](docs/heuristic-business.md)** — 三档换档局部搜索、同批货留出验证与整数规划核对
- **[理论优化上限推导](docs/optimization-bound.md)** — 成本下界松弛条件、九档理论极限与整数证书复算命令
