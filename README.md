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

- 园区路网。月台有货的 21 个园区、158 条有向线路。可按货类、等待档位、园区筛选，可选择展示全部线路。线宽可切换月台箱量、直发运费、不足半载运费。点击园区聚焦其进出线路，点击连线或列表查看有向线路详情。
- 到货节奏。逐日、分小时的月台箱量来自 staging_time。图下可查看源文件、物理行号、箱数和货类样本。日、小时图统计的是月台到货，不能解读为车辆实际发运时刻。
- 成本诊断。九档直发运费、发车数、尾车数、平均装载率已对照资料包参考表。等待诊断使用随后 20 分钟真实到货，仅用于事后解释。
- 集货机会。60 分钟档事后按可行性和运费差额选出 4,952 对互不重复的原尾车。价差 842,982 元，不能作为上线可实现节省。
- 车次复盘。25、24 两园区到 1 号园区的局部模拟：60 分钟档，从 25 号出发顺路收取 24 号已知库存。该规则比两线全部直发多花 23,556 元，车次少 49 趟。子集明细通过官方车次检查。这一案例的园区与日期固定用于演示。
- 数据溯源。各输入文件保留 SHA-256。数据库仅包含分组统计和少量带行号的月台样本。附件无法证明记录与生产系统逐条一致。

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
| GET /api/sources | 数据规模、文件位置和 SHA-256、坐标提供情况 |
| GET /api/health | 数据库连通状态与园区数 |

cargo 支持 all、repl、rbc、non。dt 支持 20 到 180 每 20 分钟一档。8000 端口可通过 --port 或 PORT 更换。


## yuhexi.tech 部署

服务在 127.0.0.1:8088 运行，由 Nginx 将 freightwise.yuhexi.tech 转发至该端口，HTTPS 证书由 Certbot 管理。部署文件在 deploy/，应用运行目录为 /opt/freightwise/current，指向 /opt/freightwise/releases/ 下的具体 Git 提交版本。systemd 服务名为 freightwise，使用 DynamicUser 和只读文件系统保护。

发布时将经验证的 Git 版本归档解到新的 releases/<commit>，先用临时本地端口检查健康接口，再更新 current 链接和 freightwise 服务。运行 nginx -t 通过后 reload nginx。回滚时将 current 链接切回前一版本并 restart freightwise。

仓库包括数据源、分析数据库、网站、复算与部署代码。资料包的比赛使用说明保留在原始 ZIP 内。运行站点只需数据库和 web/；输入 ZIP 由复算脚本读取。网页中的“原始记录”指源数据样本，模拟成本与事后分析的定义见“数据溯源”。
