# Freightwise

园区转运数据分析与路线展示。生产站点为 https://freightwise.yuhexi.tech ，仓库为 ChenJiangxi/freightwise。

前端通过同源 HTTP API 查询只读 SQLite 数据库。交付包自带 8 月分析快照、网站前端、服务端和复算脚本。运行网站使用 Python 3.10 或更新版本的标准库。统计重算另外需要 pandas、numpy 和 openpyxl。

## 启动与部署

解压后，在项目目录运行：

```sh
python3 server.py --host 127.0.0.1 --port 8000
```

浏览器打开 http://127.0.0.1:8000/ 。服务器平台可设置启动命令为 `python3 server.py --host 0.0.0.0`，端口取自环境变量 PORT，默认 8000。使用反向代理时，将站点和同目录下的 api/ 一起转发；预览目录或子路径以斜杠结尾。正式使用按资料包授权配置站点访问范围。

包含 Dockerfile 的部署方式：

```sh
docker build -t park-freight-center .
docker run --rm -p 127.0.0.1:8000:8000 park-freight-center
```

健康检查为 GET /api/health 。数据库默认读取 data/center.sqlite3，也可用 --db 指定。直接双击 web/index.html 无法启动数据服务。

## 可查的证据

- 货流结构。参考随机优化技术稿的数据诊断方法，复算货类单箱成本、空余容量分摊、共同线路统一权重比较、扩容和小车临界报价；上游信号按时间留出验证下一 15 分钟的园区×货类总到货预测。
- 仿真对照。完整月同输入比较全部直发、当前库存拼车、同规则关闭预测、固定门槛历史保护、滚动校准和事后配对。九档逐车可行性与截断检查状态均来自实际校验日志。
- 园区路网。月台有货的 21 个园区、158 条有向线路。可按货类、等待档位、园区筛选，可选择展示全部线路。线宽可切换月台箱量、直发运费、不足半载运费。点击园区聚焦其进出线路，点击连线或列表查看有向线路详情。
- 到货节奏。逐日、分小时的月台箱量来自 staging_time。图下可查看源文件、物理行号、箱数和货类样本。日、小时图统计的是月台到货，不能解读为车辆实际发运时刻。
- 痛点证据。按模拟发车日期、货类和等待档位查看成本，点日×小时热力格可追查 60 分钟档的低装载车，包含首末箱到货、发车、标准抵达和原 CSV 首末行号。页面展示输入时间范围与数据库实际构建时间。
- 成本诊断。九档直发运费、发车数、尾车数、平均装载率已对照资料包参考表。等待诊断使用随后 20 分钟真实到货，仅用于事后解释。
- 集货机会。60 分钟档事后按可行性和运费差额选出 4,952 对互不重复的原尾车。价差 842,982 元，不能作为上线可实现节省。
- 车次复盘。25、24 两园区到 1 号园区的局部模拟：60 分钟档，从 25 号出发顺路收取 24 号已知库存。该规则比两线全部直发多花 23,556 元，车次少 49 趟。子集明细通过官方车次检查。这一案例的园区与日期固定用于演示。
- 图表与案例保留指标定义、原始行号和验证记录。输入指纹存于分析元数据，供复算核对。

## 地图坐标

附件只有园区编号，没有地址、经纬度或道路轨迹。默认图按有向标准耗时求最短路、双向平均后经二维 MDS 排布，并略微避让重叠节点。图中线段表示运输关系，不能量取地理距离。箭头表示方向。

如有授权的实际园区坐标，准备覆盖全部活跃园区的 UTF-8 CSV，表头为 park_id,longitude,latitude，使用 WGS84 十进制度数。在项目目录执行：

```sh
python3 coordinates.py parks.csv
```

另有经授权的道路或区域边界 GeoJSON 时，可运行 `python3 coordinates.py parks.csv --basemap region.geojson`。支持 WGS84 的 LineString、MultiLineString、Polygon、MultiPolygon，底图由本站提供。

刷新网页，可在直发货流图下的“坐标”选择“经纬度布局”。导入在同一事务中完成，目录及数据库需可写。发布容器时可在构建镜像前导入。使用本地投影绘制园区位置；连线表示园区间关系，资料包未附行车轨迹。

## 从赛题包重建

仓库 data/source/f2-source.zip 是用户上传的完整原始资料包。下述命令自动将它解压到新工作目录，也可传 --kit 指向已有 data/、tools/、reference/ 的资料包根目录。运行网站不需要执行此步骤。复算会生成一个新的独立工作目录，内含两条线路的测试子集、逐车分配结果和核对后的基准导出。

```sh
python3 -m pip install -r requirements-build.txt
python3 rebuild.py --work data/work --out data/center.sqlite3
```

rebuild.py 重放两条线路并调用资料包的 check_allocation.py。build_data.py 调用官方 simulate_line，对九档总成本、总车次、尾车数、装载率对账。build_center.py 逐线路与货类核对基准分配箱数和月台箱数，计算输入哈希，生成服务数据库。重建后可重新导入坐标。

## API

| 路径 | 内容 |
|---|---|
| GET /api/network?dt=60&cargo=all | 节点、布局和按货类/等待档位聚合的有向线路 |
| GET /api/route/25/1?dt=60&cargo=non | 参数、分类成本、逐日及分小时箱量、可溯源样本 |
| GET /api/analysis | 九档全网与分线路直发诊断、60 分钟档配对和局部回放 |
| GET /api/diagnosis?dt=60&cargo=all&from=2026-08-01&to=2026-09-01 | 按发车日期的低载成本、时段、集中度、等待分布和完整四周对照 |
| GET /api/evidence?from=2026-08-01&to=2026-08-31&o=24&d=5&cargo=non | 60 分钟档不足半载车次，含准确时间与源记录引用；支持 hour 和 page |
| GET /api/sources | 数据规模、文件位置和 SHA-256、坐标提供情况 |
| GET /api/structure | PDF 参考分析的原始数据复算、容量反事实、预测验证与时间点样例 |
| GET /api/replay/index | 九档、回放日期、月度对照与逐车计划指纹 |
| GET /api/replay?dt=60&day=2026-08-17 | 指定日的直发/滚动策略车次、月台库存变化和累计费用事件 |
| GET /api/simulations | 六种方案的九档结果、分组盈亏、逐车案例、消融与独立周回放、验证记录 |
| GET /api/health | 数据库连通状态与园区数 |

cargo 支持 all、repl、rbc、non。dt 支持 20 到 180 每 20 分钟一档。8000 端口可通过 --port 或 PORT 更换。


## yuhexi.tech 部署

服务在 127.0.0.1:8088 运行，由 Nginx 将 freightwise.yuhexi.tech 转发至该端口，HTTPS 证书由 Certbot 管理。部署文件在 deploy/，应用运行目录为 /opt/freightwise/current，指向 /opt/freightwise/releases/ 下的具体 Git 提交版本。systemd 服务名为 freightwise，使用 DynamicUser 和只读文件系统保护。

发布时将经验证的 Git 版本归档解到新的 releases/<commit>，先用临时本地端口检查健康接口，再更新 current 链接和 freightwise 服务。运行 nginx -t 通过后 reload nginx。回滚时将 current 链接切回前一版本并 restart freightwise。

仓库包括数据源、分析数据库、网站、复算与部署代码。资料包的比赛使用说明保留在原始 ZIP 内。运行站点只需数据库和 web/；输入 ZIP 由复算脚本读取。网页中的“原始记录”指源数据样本，模拟成本与事后分析的定义见“数据溯源”。

## 时间与诊断口径

资料包原始时间没有时区信息，网页按其分钟值展示。分析生成时间在数据库构建时记录为 UTC，并在网页标注 UTC+8 展示。日期筛选按模拟车次发车日，包含 9 月 1 日结清的完整基准与仅 8 月内发车可以分别选择。九档成本—等待比较始终使用同一批完整输入及最后结清，不随发车日期筛选截掉不同的车次。

低装载指单车少于一半容量。每箱平均等待按该箱进入月台至发车计算；P95 通过实际箱数分布累计取得。随后 20 分钟等货分析只对未来观察窗完整的车次计算比例，月底观察不完整的车次单列。当前逐车证据保存 60 分钟档；九档均有逐日、小时、线路和货类的汇总。原始分配程序可重跑其他档位。

固定结构单位运费选取前四个完整七天区间都有货的线路×货类，以第一周箱量作固定权重，比较各周同组的运费/箱数。它用来观察货物流向占比变化以外的单位成本变化，不能解读为实际支出或因果证明。完整四周指标与日期筛选独立，仍响应货类及等待档位。

“仿真对照”提供当前库存与历史速率规则的全网九档结果。后续研究包括上游预测、多站路线、新月份独立评估、业务等待代价和新车型/混装约束。

## 仿真与可优化空间

运行前安装 requirements-build.txt。解压 data/source/f2-source.zip 可使用 extract_data.py。提供仅含 transfer_detail/、route.xlsx、full_load.xlsx 的数据目录即可运行默认策略：

```sh
python run.py --test /path/to/kit/data --out /path/to/outputs
```

默认生成九档 alloc_pool_dt020.csv 至 alloc_pool_dt180.csv、实际调用预测档位的预测记录、20 行 summary.csv（含两种方案的 0 分钟统计）以及结果 JSON。--policy current / buffered / guarded / adaptive 切换规则，默认 adaptive；--margin 仅用于 guarded/buffered，默认 0.10；adaptive 通过过去一周校准选择缓冲。--deltas 可限制开发运行档位。0 分钟不产生分配文件。

guarded 在当前已到库存之间选一站集货，按最近 60 分钟已到箱数速率预测；预测窗口截止于当前队列最早一箱的发车上限。预计可自然装满的队列被保护，其余候选必须比当前货物预测直发分摊费用便宜超过 10%。仅预留首发时已经到达两园区的货，不读取未来实际到货。预测对真值的误差在排车结束后计算。buffered 执行同一规则，但将预测箱数设为零，用于隔离预测影响。current 只要求当前合装可行且单趟有价差。

整套实验与官方验证命令为：

```sh
python -m simulation.experiment --test /path/to/kit/data --reference /path/to/kit/reference/baseline_8月.csv --out /path/to/work/full
python -m simulation.validate --test /path/to/kit/data --tools /path/to/kit/tools --out /path/to/work/full/guarded
```

对 current、buffered、guarded、adaptive、offline 五个目录分别运行同一个 validate 命令。完整实验及截断运行建议预留约 10 GB。simulation/common.py 和 simulation/reference.py 复用资料包公共读取函数与直发参考实现，仅调整本地导入路径。

截断检查用官方 split_data.py 生成 cut-data（包括 _line_map.csv），再用 run.py 在 cut-data 重跑九档。当前网站结果使用截断时刻 2026-08-25 12:00，compare_truncated.py 的 --margin 为 0；九档共 859,986 趟首发车次一致。截断检查覆盖该时刻与被比较车次，不能替代代码的信息边界审阅。

网站快照由 simulation.collect 生成。将 full/、weeks.json（位于 full/）、experiment.json（位于 full/）和 truncation.log 放在实验目录中，再运行：

```sh
python -m simulation.collect --work /path/to/work --test /path/to/kit/data --out data/simulations.json --verify-files
```

完整实验包含 45 份分配文件，网站使用 validation.json 逐份核对官方可行性校验状态。九档直发基准与官方参考成本、车次、尾车数、平均装载率逐档核对。数据快照中的 allocation SHA-256 对应真实分配 CSV；源数据指纹、模型参数、预测调用量和验证工具指纹都保留在 JSON 中。分组盈亏按目的园区与货类计算，避免对跨园车辆重复计费。

10% 缓冲来自 60 分钟档的探索性试算，已使用 8 月资料。四个独立周回放每周清空初始月台并将尾货结清，展示时间稳定性。新月份的独立泛化仍待验证。方案只考察一站集货和已知库存预留，不代表全网最优。

成本下界现已加入必要时间窗、最少携货车次数、多站路径和绕行覆盖约束。60 分钟档成本下界为 21,719,172.28 元，将节省上限从 44.98% 收紧至 29.21%；已找到的事后配对节约率为 2.7476%，离线最优仍未求出。20 分钟档的节省上限为 1.86%。171 个分组、2,281,835 条路径的整数证书独立核验通过。完整推导、松弛条件、九档结果和复算命令见 [优化上限](docs/optimization-bound.md)。事后配对仍是一组可行构造，不是最优上限。


默认 adaptive 首七天全部直发。每过七天，它仅取当时之前七天的输入，独立回放直发和 0%、10%、20% 三个保护门槛，选择这段历史成本最低的规则用于后续一周。校准记录含训练输入起止与生效时间，保存在每档结果 JSON 的 parameters.calibration 中。训练窗口内的尾货按期限结清；真实运行队列连续保留。规则选择、预测和实际装载均没有读取生效时点以后的实际货物。

固定 10% 的 guarded 保留为探索性对照。buffered 将该固定规则的预测置零，隔离预测贡献。adaptive 的主结果使用严格按时间推进的规则选择，仍需要新月份检验迁移效果。四个独立周从空台开始的表格展示固定门槛策略的稳定性；滚动策略的时序选择另列“滚动校准每次用了哪些历史”。

滚动策略截断日志保存为 adaptive-truncation.log；固定规则的原截断日志保存为 truncation.log。simulation.collect 同时读取两份记录，以滚动策略作为主截断结果。

## 参考技术稿的货流与上游分析

flow_analysis.py 复算货类成本、按空余容量比例分摊的费用、共同线路的统一权重对比，以及非 RBC 600→720 箱的容量反事实（67 起点保留 600）。300 箱车型只测算盈亏平衡报价，价格比例由页面假设输入。这些放宽参数的结果不计入现行约束仿真节约率。

```sh
python flow_analysis.py --test /path/to/kit/data --out data/flow-analysis.json
```

可选 --pdf /path/to/reference.pdf 只记录参考附件指纹，计算使用原始明细。网页注明参考报告正文第 4–10、17 页的方法。原稿中的随机场景、场景树和随机优化为拟开发方案。

上游实验按起点园区×货类、15 分钟桶聚合。以前 21 天拟合日内均值和带 L2=10 的岭回归，后 10 天检验下一桶到货。基础模型使用月台残差的当前、前一桶、最近 4/8 桶均值；上游模型追加对应完工量残差特征。训练标签在训练截止前完全揭晓，预测在已完成桶结束后生成。按验证期目标箱量计算全体 WMAPE，并保存最后一天逐时点样例。

相关性分析在训练期选正向 15–120 分钟的候选间隔，再在验证期复核去日内均值后的相关；相关间隔不对应逐批物理流转时间。两表没有共同货物 ID，上游缺目的园区。该预测实验尚未接入同一排车规则进行运费消融，当前仿真仍使用月台历史速率。

## 页面结构与可视化回放

首页为“仿真回放”，左侧五个入口为仿真回放、业务总览、问题诊断、改进方向、线路分析。方案结果在仿真回放的子页面；时段、货类和上游信息归入问题诊断；车型与容量试验归入改进方向。数据溯源独立页面已移除，旧 #sources 链接返回业务总览。

回放采用单张地图占据主工作区，默认展示全部直发，可切换到已校验的 adaptive 场景。支持全屏、时间轴、播放速度、逐分钟推进与下一事件；点选园区显示月台库存，点选车辆显示实载、运输过程和到达期限。“查看集货场景”会切换到 adaptive 并定位真实集货车次。场景仍覆盖九档、8 月输入及 9 月 1 日尾货结清。

月台库存 = 累计到货 − 累计实际装车，包含已预留等待集货车的货物。车辆位置按标准在途时间在拓扑线路上插值，园区不是实际地理坐标。发车依据仅使用车次记录能核对的装载、等待及路径信息，不补写未记录的预测判断。

顶部指标从月初累计至回放时刻，切换日期不会清零。费用是当前已承诺运费，包含在途车辆整条路径费用；最终节省按完整月同一批输入计算。每个回放时点可核对“月台待装 + 在途已装 + 已送达 = 累计到货”。车辆送达后不再计入在途，车辆详情显示已交付箱数。

```sh
python build_replay.py --test /path/to/kit/data --runs /path/to/work/full --results data/simulations.json --out data/replay
```

每天的两套计划与事件存为压缩 JSON，按日加载。构建时核对计划文件 SHA-256、逐档费用、箱数守恒及非负库存。站点运行仍只需 Python 标准库。
