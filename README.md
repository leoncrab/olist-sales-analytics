# Olist 销售漏斗效率分析与经营看板

巴西电商平台 Olist 在 2018 年 6 月的商品成交额比 5 月少了 **R$129,606**。是订单变少、客单价下降，还是履约变慢？这个项目从 99,441 笔真实匿名订单出发，把 SQL 取数、月度预警和州级下钻连成一次可复算的经营复盘。

**阅读项目**　[六月复盘](reports/2018-06.md) · [一页 PDF](reports/2018-06.pdf) · [分析 Notebook](notebooks/operations.ipynb) · [Power BI 项目说明](power-bi/README.md) · [12 项指标口径](docs/metrics.md)

![销售经营看板，按周查看商品成交额趋势、订单转化漏斗和客户州效率排名](dashboard/preview.png)

## 六月发生了什么

| 追问 | 观察 |
| --- | --- |
| 成交额为何下降？ | GMV 从 R$992,871.75 降至 R$863,265.53。按上月客单价衡量，少成交 688 单解释了降额的 77.1%，客单价变化解释其余 22.9%。 |
| 优先核查哪些地区？ | 按收货州拆分，圣保罗州减少 R$91,525.91，里约热内卢州减少 R$24,198.53，两州合计占全国净降额的 89.3%。 |
| 现有证据指向履约吗？ | 当月下单群体的准时签收率由 93.43% 升至 98.83%。下一步可按同一星期几，比较两州持续经营卖家的日均订单和品类结构。 |

## 查看交互看板

[下载完整项目 ZIP](https://github.com/leoncrab/olist-sales-analytics/archive/refs/heads/main.zip)，解压后双击根目录的 `index.html`。浏览器直接读取随仓库提供的聚合结果，无需启动服务。趋势图支持日、周、月切换，漏斗展示各环节转化与耗时，对标页可检索客户州和卖家，异动页可查看各州对月度 GMV 变化的贡献。

Windows 用户可从 `power-bi/Olist.pbip` 打开四页原生 Power BI 报表，将 `DataFolder` 指向解压后的 `data/processed` 再刷新。仓库提供项目源码和语义模型，项目文件已作结构与字段绑定检查，Windows Desktop 的实际渲染和刷新待验证。[打开与刷新说明](power-bi/README.md)

## 数据如何变成指标

1. **订单模型。** 分别汇总商品明细和支付记录，为每个订单选取最近一条评价，再连接客户与订单。全量 99,441 笔下单中，有效订单 98,199 笔，商品金额合计 R$13,494,400.74。原始明细与仓库汇总按分对账。[建模 SQL](sql/01_warehouse.sql) · [质量检查结果](data/processed/quality.csv)
2. **转化漏斗。** 按时间顺序识别下单、审批、交运、签收。90 天复购另取已经过完整观察窗的 75,536 笔签收订单，其中 966 笔在签收后 90 天内出现同一客户的后续有效订单。[漏斗结果](data/processed/funnel.csv)
3. **效率与预警。** 按客户州和卖家拆解成交额与运费，用每活跃卖家 GMV、每雷亚尔运费对应的 GMV 衡量销售规模和运费效率。历史数据缺少员工数和完整经营成本，真实人均产出与财务 ROI 无法估算。相邻完整月的有效订单、客单价和 GMV 环比绝对变化达到 10% 时触发预警。[分析 SQL](sql/02_analysis.sql)
4. **关联分析。** 对齐同一州相邻月份，比较履约天数、运费占比、评分和次月 GMV、复购率的关系。260 个州月样本中，运费占比与次月 GMV 的 Pearson 相关系数为 −0.44。地区规模和季节可能共同影响两者，分位分组用来寻找值得核查的样本。[关联矩阵](data/processed/correlations.csv) · [分位分组](data/processed/quantiles.csv)

## 从原始 CSV 复现

使用 Python 3.9 或更高版本及其自带的 SQLite（3.25 或更高版本）。从 Olist 的 Kaggle 页面下载数据，将 9 个 CSV 解压到仓库中的 `data/raw/`。在仓库根目录执行以下命令。第一条重建 8 张聚合表，第二条把聚合结果写入离线看板。

```sh
python3 pipeline/build.py --data data/raw --out data/processed
python3 dashboard/embed.py data/processed
```

如需查询逐单明细，可在第一条命令末尾加入 `--database work/olist.sqlite`，再通过 SQLite 打开本地数据库。聚合、关联分析和看板打包仅依赖 Python 标准库。

## 数据来源与署名

原始数据由 Olist 发布。本项目对订单、商品、支付、评价等表进行了清洗、聚合和可视化。仓库中的衍生数据与对应图表沿用 CC BY-NC-SA 4.0 许可。原始数据和逐单仓库由读者在本地取得或构建。[Brazilian E-Commerce Public Dataset by Olist](https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce) · [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)

本次复现使用的原始 ZIP 的 SHA-256 为 `967e41e04fc306fe604e2a693f488995a8b41e5047418f8a5c8e4abd6deca784`。
