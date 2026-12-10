# Freightwise 开发、API 与复算手册

本手册收录网站服务部署、HTTP API、赛题包全量重建、自定义地理坐标导入、仿真校验流程、时间与统计口径以及前端代码结构。

---

## 1. 服务启动与部署参数

```bash
python3 server.py --host 127.0.0.1 --port 8000
```

- 服务器平台可设置启动命令为 `python3 server.py --host 0.0.0.0`，端口取自环境变量 `PORT`（默认 `8000`）。
- 数据库默认读取 `data/center.sqlite3`，可用 `--db` 指定；直接双击 `web/index.html` 无法启动数据服务。
- 反向代理时需将站点和同目录下的 `api/` 一并转发；预览目录或子路径以斜杠结尾。
- 服务端自动对支持 gzip 的客户端压缩响应，并用 ETag 支持 `304` 缓存；仿真结果等大文件按修改时间缓存在内存中，数据更新后自动重载。

### 生产部署（Nginx + systemd）

部署配置位于 `deploy/`。生产服务运行在本地回环端口，由 Nginx 反向代理至 `freightwise.yuhexi.tech` 并通过 Certbot 管理 HTTPS 证书；systemd 服务启用 `DynamicUser` 与只读文件系统保护，按 Git commit 归档发布并在切换软链前校验 `GET /api/health`。

---

## 2. HTTP API 一览

`cargo` 支持 `all`、`repl`、`rbc`、`non`；`dt` 支持 `20` 至 `180` 每 20 分钟一档。

| 路径 | 内容 |
| --- | --- |
| `GET /api/network?dt=60&cargo=all` | 节点、布局与按货类/等待档位聚合的有向线路 |
| `GET /api/route/25/1?dt=60&cargo=non` | 线路参数、分类成本、逐日/分小时箱量与可溯源样本 |
| `GET /api/analysis` | 九档全网与分线路直发诊断、60 分钟档配对与局部回放 |
| `GET /api/diagnosis?dt=60&cargo=all&from=2026-08-01&to=2026-09-01` | 按发车日期的低载成本、时段、集中度、等待分布与完整四周对照 |
| `GET /api/evidence?from=2026-08-01&to=2026-08-31&o=24&d=5&cargo=non` | 60 分钟档不足半载车次（含精确时间与源 CSV 行号，支持 `hour` 和 `page`） |
| `GET /api/sources` | 数据规模、文件位置、SHA-256 指纹与坐标状态 |
| `GET /api/structure` | 货类单箱成本、容量反事实、上游预测验证与时间点样例 |
| `GET /api/replay/index` | 九档索引、回放日期、月度对照与逐车计划指纹 |
| `GET /api/replay?dt=60&day=2026-08-17` | 指定日的直发/滚动策略车次、月台库存变化与累计费用事件 |
| `GET /api/simulations` | 六种策略九档结果、分组盈亏、逐车案例、独立周回放与官方验证记录 |
| `GET /api/windows` | 按线路定时限：九档逐线路直发运费/等待、三种分档结果与分段检验 |
| `GET /api/heuristics` | 启发式业务结果、同批货验证、九档排车试验、官方校验记录与线路策略 |
| `GET /api/health` | 数据库连通状态与活跃园区数 |

---

## 3. 地图坐标与底图导入

原始附件仅含园区编号，不含经纬度或道路轨迹。默认图按有向标准耗时求最短路、双向平均后经二维 MDS 排布（线段表示运输关系，不代表真实地理距离）。

如有授权的实际园区坐标，准备 UTF-8 CSV（表头 `park_id,longitude,latitude`，WGS84 十进制度数）并运行：

```bash
python3 coordinates.py parks.csv
# 可选叠加道路或区域边界 GeoJSON（LineString / MultiLineString / Polygon / MultiPolygon）
python3 coordinates.py parks.csv --basemap region.geojson
```

导入在单事务中完成；刷新页面后可在直发货流图下的“坐标”切换为“经纬度布局”。

---

## 4. 从赛题包重建数据库与快照

仓库内 `data/source/f2-source.zip` 保存原始资料包，运行网站本身不需要重算；如需完整重建：

```bash
python3 -m pip install -r requirements-build.txt
python3 rebuild.py --work data/work --out data/center.sqlite3
```

- `rebuild.py` 重放两条线路并调用官方 `check_allocation.py`。
- `build_data.py` 调用官方 `simulate_line` 对九档总成本、总车次、尾车数与平均装载率逐项对账。
- `build_center.py` 逐线路与货类核对基准分配箱数与月台箱数、计算输入哈希并写入 SQLite。

### 完整仿真实验、官方校验与快照收集

```bash
# 运行多策略全量实验（建议预留约 10 GB 空间）
python3 -m simulation.experiment \
  --test /path/to/kit/data \
  --reference /path/to/kit/reference/baseline_8月.csv \
  --out /path/to/work/full

# 对 current / buffered / guarded / adaptive / offline 分别调用官方可行性校验
python3 -m simulation.validate \
  --test /path/to/kit/data \
  --tools /path/to/kit/tools \
  --out /path/to/work/full/guarded

# 汇总生成前端读取的 data/simulations.json
python3 -m simulation.collect \
  --work /path/to/work \
  --test /path/to/kit/data \
  --out data/simulations.json \
  --verify-files

# 生成逐日压缩回放文件（data/replay/*.json.gz）
python3 build_replay.py \
  --test /path/to/kit/data \
  --runs /path/to/work/full \
  --results data/simulations.json \
  --out data/replay

# 货流结构与上游 15 分钟桶预测分析
python3 flow_analysis.py --test /path/to/kit/data --out data/flow-analysis.json
```

`--policy` 支持 `neural_or_v13`（默认）、`neural_or_v11`、`current`、`buffered`、`guarded`、`adaptive`、`rollout`；`--margin` 仅用于 `guarded` / `buffered` / `rollout`（默认 `0.10`）；`--deltas` 可限制运行档位，`--workers` 控制多核并发。

### 截断一致性检查

使用官方 `split_data.py` 在 `2026-08-25 12:00` 截断输入并在 `cut-data` 上重跑九档，核对 `compare_truncated.py --margin 0`；九档共 `859,986` 趟首发车次完全一致。滚动策略截断日志存为 `adaptive-truncation.log`，固定规则截断日志存为 `truncation.log`。

---

## 5. 可查证据与统计口径

- **时间口径**：原始时间无时区信息，网页按分钟值展示；数据库构建时间记录为 UTC 并标注 UTC+8 展示。九档成本—等待比较始终基于完整输入及 9 月 1 日结清尾货。
- **低装载与等待**：低装载指单车少于半载；每箱平均等待按入月台至发车计算，P95 取实际箱数累计分布；随后 20 分钟等货诊断仅用于事后解释，月底观察窗不完整车次单列。
- **集货机会与局部案例**：60 分钟档事后选出 4,952 对互不重复原尾车（价差 842,982 元），仅作事后参考不作为可上线节省；25、24 号园区至 1 号园区的 60 分钟档顺路集货复盘（比直发多花 23,556 元、少发 49 趟）通过官方车次检查。
- **固定结构单位运费**：选取前四个完整 7 天区间均有货的线路×货类，以第一周箱量为固定权重，观察货流结构占比以外的单位成本变化。
- **回放守恒校验**：月台库存 = 累计到货 − 累计实际装车（含已预留待拼货物）；每个时点核对 `月台待装 + 在途已装 + 已送达 = 累计到货`。
- **上游预测与反事实**：上游 15 分钟桶采用前 21 天岭回归（L2=10）、后 10 天检验下一桶到货 WMAPE；非 RBC `600 → 720` 箱扩容（67 起点保留 600）与 300 箱盈亏平衡测算均属放宽假设反事实，不计入现行约束节约率。
- **按线路定时限**：详细方法、同批货验证与整数规划参考解见 [docs/heuristic-business.md](heuristic-business.md)（分析与整数规划核对需安装 `requirements-bounds.txt`）；新前瞻派车试验九档平均 `0.673%`，未超过现有 `adaptive` 的 `0.718%`，默认入口保持不变。

---

## 6. 前端代码结构

网站无需打包构建，浏览器直接加载 ES 模块：

```text
web/
├── index.html                          # 页面骨架与图标
├── css/
│   ├── tokens.css                      # 颜色、圆角、侧栏宽度变量
│   ├── base.css / layout.css / components.css
│   └── pages/*.css                     # 各页面专用样式
└── js/
    ├── main.js                         # 读取启动数据、注册页面与路由
    ├── core/                           # 路由、导航、页头、弹窗、接口与格式化
    └── pages/*.js                      # 每页导出 { id, render(), mount(), unmount() }
```

新增页面只需在 `js/core/nav.js` 的 `NAV` 中登记名称与图标，在 `js/pages/` 新增页面模块，并在 `js/main.js` 注册。所有展示数字均由接口数据计算，不在前端文案中手写。
