# 工作台 CRM 数据、接口与字段说明

## 2026-10-21 发布状态

应用#225 / `ee4b18d`（含#223/#224）已于北京时间17:13上线，API/网页/网关三项健康；新按路径节奏启用，direct/OPEN_PLATFORM_SEARCH、无镜像worker及原业务口径不变。原生nginx配置和发布文件核对通过。依用户要求未做业务流量验收或CRM请求，不据健康检查宣称核心3秒/周月项目5秒达标；保留回滚且未push。最新镜像覆盖及保护核验见[发布记录](release-225-20261021.md)；下方本地记录保留实施时事实。

## 2026-10-21 本地#225：等待调度、在途等价范围与统一交付

direct已知读取路径明确开启按path保守节奏（至少0.3秒或更慢配置），共用最多200次/滚动60秒应用总额；等待不持有全局锁，未知path保守串行，配置间隔超过60秒则所有path保留原全局间隔；429全站与统计专用冷却唤醒既有waiters。默认legacy未开启此模式；它改变短时发起分布，不增加持续配额、不减少原业务调用数，不协调多副本或外部共用App。原4路经营/2路统计/40秒与200页预算不变。

API只将实际wire窗口相同的单日/显式区间、整月/完整月区间在**尚未完成时**共享；不夹到今天，不让空date误跟合法month，各消费者保留自己的period标签。品牌、员工集合、绑定要求和优先级隔离，成功/失败即释放，不存CRM完成结果。direct请求不自动重复三次网关扫描，失败提示手动刷新当前模块；legacy原重试保留。

最终对外清单统一为[接口交付与共同验收需求](open-platform-final-contract-20261021.md)。所有新scope/basis/指标/项目分布仍是待平台正式确认的能力，不向现有平台猜参数、不改现有计算值。511项本地回归及构建通过；未部署/未push/未用新代码调用真实接口，核心3秒/周月项目5秒尚未联合验收。静态结构检查不等于原生nginx -t；实施、收益及边界见[本轮记录](core-read-performance-20261021.md)。

> 版本：2026-10-19（API/网关 #221 已部署，网页维持 #217）
>
> 适用范围：帧野工作台（帧颜、野美）
> 本文只描述业务口径、接口契约和字段；不记录任何 CRM 地址、令牌、数据库连接或密码。

### #224 四模块读取衔接（仅本地，尚未部署）

工作台 `GET /api/metrics/weekly-report` 新增可选 `section=week|month|all`，默认 all 保持原周/月合批；week 不查询月度，month 不查询周数据，仅返回对应累计/目标与授权范围。新网页分段发布，避免等待整批；项目及其他卡片各自重试，单项重试不重查全部，明细可独立于汇总显示。日期/会话/筛选变化废弃旧响应，首页快速品牌筛选防抖；浏览器取消不等于源端事务已取消。

API direct 普通摘要只对同优先级、同品牌、同成员集合、相同日期表示和 bindingRequired 的**在途范围**在单查与批次间共享，未绑定仍待确认、不扩大范围；完成/失败即清除，不保存结果，新增 `summary-scope` 数值计时。历史路径、统计/去重/金额公式不变。旧 all 的请求内日期缺口复用不能自动跨新分段请求继承，后续须比较实际源调用数，不能把 HTTP 拆开视作一定提速。442 项本地回归及构建通过；详见 [四模块优化](four-section-loading-20261019.md) 与 [v17 接口反馈](open-platform-feedback-20261019.md)。

项目卡片改为内部 `POST /v1/dispatch-projects`，请求范围与 `/v1/deep-dive` 相同，先鉴权/校验；实际 `/search` 路径仅计算原派单项目行及同口径成交单数/GMV，不加载无关机构分类、成交项目或历史关联派单周期。客户及派单项目关联权限仍严格检查，未知不补 0，API 拒绝不完整轻量响应。完整深度分析及显式旧 /query 契约的已支持 operation 不变，不发送拟议的新外部参数。只读签名来源、限速、预算、品牌隔离与无镜像边界不变。

### #223 月度读取流水线（仅本地，尚未部署）

普通品牌级广域摘要（不带员工范围，日期跨度至少 7 天）先解析授权渠道，再尝试从**原有 4 个经营查询名额**中多借 1 个空位，分别读取客户，以及派单→成交；同对象仍逐页串行，没有额外并发配额。有排队同级/更高优先级读取或无空位时直接维持串行，参考/后台限制不变；共享原有页数、截止时间、客户端节流和冷却，源读取也传递外层剩余预算。单日、成员、项目与历史统计路径不启用新流水线。

两路请求内索引全部读取完整、版本冲突校验通过才发布到本次汇总；失败不暴露半份结果，之前成功的较短日期范围仍保留。完成后不保存字典/明细/汇总；没有镜像或完成结果缓存。新增安全事件 `crm_gateway_summary_pipeline`，记录模式、时长、页数和结果，源阶段数字计时支持跨线程合并。业务公式与授权范围不变；本地 407 项回归及构建通过，不等于已测得线上加速，详情和平台剩余需求见 [月度汇总优化](monthly-summary-optimization-20261019.md)。

### #221 / v17 增量（2026-10-19 13:58 已部署）

历史摘要在明确员工范围、全部负责渠道与品牌授权交集完全一致且均启用时，使用官方 `/aggregates/performance` 或 `/aggregates/performance/batch` 的 `dispatch_customer_count`，而非扫描全部历史派单计数。查询前后均复核员工、品牌渠道关联，改变或无法复核则待确认；平台未承诺跨接口原子快照。团队取并集，不加个人人数；成交金额仍按原客户当前渠道与有效主单规则，派单成交交集只按成交客户 ID 窄查。历史结果可带 `dispatch_count_source=OPEN_PLATFORM_STATISTICS`，未计算的派单机构数不返回、不填 0；现有前端历史价值不消费该字段。

新统计请求采用北京时间左闭右开时间、最多 20 项/256KiB、最多 2 在途与 10 秒单次预算，并受原总查询预算及共享配额约束。统计繁忙 429 有独立冷却；真实配额限流仍共享冷却。指标 unavailable/冲突/超时/不完整不补 0、不额外启动全量回退；范围无法证明等价或缺新统计权限/路由时才走原授权明细兼容。水位 unknown/null 不冒充真实截止时间。

普通摘要、周报、派单项目和排名尚未替换为新统计；保存业绩归属 GMV、建档批次漏斗不等于现行口径。无镜像、完成结果缓存或实时推送；下面部署及旧版说明保留其原日期。完整实施、389 项本地验证及剩余口径差异见 [v17 接入说明](open-platform-v17-statistics-20261019.md)。

两个品牌 22 项真实读取/权限抽查通过，独立/批量新统计均实际 HTTP 200；历史 12 人样本 5.90 秒、另一团队 7 人返回/5 项查询 4.43 秒，不代表所有页面或高峰 SLA。应用代码仍是 #221，后续 #222 只补发布记录；详见 [发布及验收](release-221-20261019.md)。

2026-10-14 用户确定：开放平台是唯一 CRM 数据源，工作台按需查询，不维护明细镜像。v10 已提供无时间窗 ID 查询、客户当前渠道筛选和内嵌客户/项目；`#213` 已在用户知悉品牌月度限制后按其明确指令上线。成员、团队与项目样本验收通过，品牌月度仍可能预算不足。原始字段基本覆盖需求，不能把缺少预聚合结果说成缺少原始数据。详见 [真实验收结果](open-platform-search-validation-20261014.md)。本文旧镜像说明只供显式回滚，线上已停止其同步和读取，但不删除旧文件。

#219 已部署为 v14：摘要、项目、员工/渠道和其他实际取数均用顶层业务字段，不向开放平台发送 `filters` / `properties`，所有业务 ID 用字符串。内部工作台→网关接口不改；内部 predicates/本地白名单不是外部旧协议。派单与成交均取内嵌客户，项目只从内嵌 items 取，不调用已撤独立项目入口；未知权限缺键与真正空数组区分提示。响应全字段在进入请求内索引前按白名单剔除个人资料。历史用调用方原始起止闭区间，不再发送 lte，也不擅自缩短历史。两个品牌 20 项上线检查通过，品牌月度仍约 40 秒预算耗尽；详见 [发布记录](release-219-20261016.md)、[迁移记录](open-platform-v14-migration-20261016.md) 和 [当前运维需求单](open-platform-ops-requirements-20261016.md)，不能以小范围成功代替 OA 对账或高峰验收。

摘要/项目仍按客户当前 `channel_id` 筛，不改变为 `deal_channel_id` 或操作人。内嵌项目可能晚于主记录时间，按主记录范围保留；标题总额取成交主记录，项目金额仅用于项目分布。成交周期仍按关联派单至成交业务日期 deal_date，不因新版附录的参考算法而改变。金额、归因、时间口径均保持原规则。

直查模式默认 `OPEN_PLATFORM_READ_MODE=direct`，未配置 `OPEN_PLATFORM_DIRECT_QUERY_PATH` 时使用当前 `/search` 和 `/tree`，不是报缺少拟议接口。只有明确配置了平台已交付的汇总查询路径才使用 `#211` 的 operation 契约。直查不实例化 SQLite、不启动同步、不使用旧镜像兜底；请求完成后不保留明细、字典或指标作为独立数据源。工作台 API 与网关读模式一致，工作台自身账号、日报、排班、目标与管理记录继续维护。

内部 `POST /v1/query-batch` 和 `POST /v1/historical-summary-batch` 每批最多 100 项，结果逐项关联与隔离。12 位成员四日只发一次工作台到网关请求，但使用现有明细接口时仍要多个分页请求，不能宣称一次开放平台调用。请求内复用同范围数据，仅合并在途的同条件页面；最多四个不同经营查询并行，全进程共享限速，额度不按用户翻倍。结果必须完整；缺字段、游标回退、冲突版本、范围外记录或预算耗尽均明确不可用，不补 0。

### #215 接口加载调整（2026-10-15 已部署）

- `GET /api/metrics/personal-dashboard?date=YYYY-MM-DD` 只取本人 CRM 摘要，不再隐式读取本组与整个品牌。旧网页兼容字段 `teamBenchmark` / `brandBenchmark` 保留，但平均值为 `null`、`benchmarksPending=true`，不能冒充已计算数据。
- 新增 `GET /api/metrics/personal-benchmarks?date=YYYY-MM-DD&scope=TEAM|BRAND`：仅业务专员，范围由服务端按当前账号的团队/品牌决定，不接受任意成员或品牌参数。页面点击后读取，参考失败不影响本人指标；CRM 不完整时客户均值/转化率为 `null`。
- `GET /api/metrics/historical-dispatch-value?month=YYYY-MM&teamId=...` 默认只算授权本人/当前团队。`reference=TEAM|BRAND` 显式读取授权参考；不再默认额外读取整个品牌。`historical-dispatch-values` 同样支持授权 `teamId` 与 `memberIds`，保持原历史价值公式和截止日。
- 参考与后台读取使用内部优先级，四路总上限与开放平台共享限速不变。队满或排队超时明确不可用、不进行相同失败的三次重试；排队占用原查询预算，详见 [耗时统计](performance-timing.md)。
- 浏览器只合并同会话、同 URL、同选项的在途普通 GET；完成/失败立即移除，不保存 CRM 结果。写入、上传和自定义取消/请求头不合并。前端旧用户/旧日期/旧页面响应不得覆盖当前范围。

### #217 调整（2026-10-15 已部署）

应用 f70fab1 三项服务健康，20 项跨两品牌接口抽查通过；真实范围、耗时、未验收项和回滚见 [发布记录](release-217-20261015.md)，不据此宣称高峰或品牌月度已根治。

- 周报周/月、今日本人/团队、品牌区间/今日通过同一批授权范围读取；返回结构和公式不变，模拟模式保留原种子。普通摘要按时间跨度分组、较小范围先完成；同长度成员/日期批次仍共用联合范围。请求内共享安全字典和完整覆盖日期，只补查未覆盖区间；总页数和原查询预算不扩大。单项失败保留之前完整成功的项，下一次请求仍重新取数。
- `GET /api/metrics/manager-dashboard/records?date=...&teamId=...` 仅返回授权组员的工作台账号/日报/休假事实，不调用 CRM、不计算或保存预警；CRM 数值为 `null`、判断为 `PENDING`。名单/日报先可核验，不能当作数据已达标。
- 默认管理看板根据团队→品牌→全局的既有规则优先级取有效规则；仅实际启用“品牌平均话术效果”时才依赖品牌 CRM 汇总，阈值和趋势算法未改。品牌参考缺失时不计算比率或解除旧异常。其他整体参考通过 `GET /api/metrics/manager-dashboard/benchmark` 点击后读取；同样校验角色、团队、日期，且不接受任意品牌参数。
- 开放平台 429 按其 `Retry-After` 进入共享客户端冷却，期间不重复联网或阻塞线程等待数分钟；缺失/异常秒数按指南惩罚窗口 300 秒兜底，不延长任一业务查询预算。这里只保存限流计时元数据，不保存 CRM 完成结果。
- 新源调用阶段计时不包含请求参数、业务正文、姓名、联系方式或凭证；细节见 [耗时统计](performance-timing.md)。对方所有已知优化空间与验收统一见 [完整需求单](open-platform-complete-performance-requirements-20261015.md)，不把原有 `/search` 宣称为已提供汇总。

## 1. 数据流与边界

当前 direct 读取链路为“浏览器 → 工作台 API → 只读网关 → 开放平台 → 请求内统计 → 返回页面”，完成后不另存 CRM 数据。以下包含“私有缓存/账本”的旧图和说明只适用于显式 `legacy-mirror` 回滚，不能作为当前线上架构。

```text
浏览器 / 移动端
        │  仅调用 /api/*
        ▼
工作台 API（权限、组织范围、缓存、可信度状态）
        │  服务端内部调用
        ▼
CRM 数据网关（只读、限流、字段白名单）
        │
        ▼
讨喜开放平台（签名只读接口）
        │
        ▼
网关私有读取缓存（客户归属索引、近期经营数据、历史价值账本）
```

- 浏览器、移动端和工作台业务代码**不直连** CRM MySQL、ClickHouse 或 CRM OA。
- 网关只读 CRM 数据；工作台不会向 CRM 写入客户、派单、成交或员工资料。网关不再直连 CRM MySQL、ClickHouse 或 CRM OA。
- 开放平台仅提供明细记录，因此网关以客户归属索引、近期经营缓存和历史价值账本按本文口径聚合；工作台前端及 API 的内部接口保持不变。
- 如 CRM 后续提供 OA 渠道经营概览的权威汇总接口，网关可通过私有配置启用该接口作为总客户、有效客户、派单客户和成交金额四项首页指标的唯一来源；项目、机构、历史价值等下钻仍使用明细账本。启用后响应会标记 `OA_CHANNEL_SUMMARY` 并携带 OA 数据截至时间；接口异常时不会以工作台推导值冒充 OA 数值。
- 访问范围由工作台账户角色、品牌、团队及成员绑定的 CRM 员工 ID 共同限制。
- 帧颜与野美数据按渠道严格隔离。系统的野美范围兼容历史关联渠道“智美星翰”，但前端品牌名称统一显示为“野美”。
- 全局超管选择“全部”时，范围严格等于帧颜渠道与野美渠道的**并集**；不会混入 CRM 中的其他业务渠道。品牌超管只能读取自己的品牌范围。
- CRM 员工 ID 未绑定，或 ID 没有关联到 CRM 渠道时，页面显示“待绑定 CRM 员工 ID”或具体异常，不把异常伪装成真实 `0`。

## 2. 时间与去重总规则

所有日期均按 `Asia/Shanghai`（北京时间）自然日处理；日期范围的开始日从 `00:00:00` 起，结束日截至 `23:59:59`。

| 指标/对象 | CRM 事件时间 | 去重方式 | 说明 |
| --- | --- | --- | --- |
| 总客户、有效客户 | 客户建档时间 | 客户 ID | 本期新建客户。 |
| 本期实际派单客户 | 派单记录创建时间 | 客户 ID | 本期发生过派单的客户，允许客户早于本期建档；与 CRM OA 派单页面使用同一时间口径。 |
| 本期新建客户派单 | 客户建档时间 **且** 派单记录创建时间 | 客户 ID | 两个时间都落在所选区间，衡量本期新建客户的派单承接。 |
| 成交客户、成交金额、成交单量 | 成交记录创建时间 | 客户 ID / 成交单 ID | 仅统计有效的非取消、非零交易类型成交。 |
| 派单成交客户 | 派单记录与成交记录均在所选区间 | 客户 ID | 用于“派单成交率”。 |
| 派单项目归因 | 派单记录创建时间 | 客户 ID | 每个客户只归入所选区间内最早派单记录的首个项目；同一时间按派单 ID、项目明细 ID 稳定排序。 |

全局超管查看“全部”时，客户、派单客户、成交客户、成交单量和成交金额等品牌归属指标，等于两个品牌范围的相加结果：每个客户的渠道归属唯一，不会跨品牌重复计入。派单机构数、成交机构数则是两个品牌合并后的**唯一机构数**；同一机构同时服务两个品牌时只计一次，因此机构数不应简单相加。

### 2.1 常用计算公式

| 页面名称 | 公式 | 备注 |
| --- | --- | --- |
| 有效率 | `有效客户 / 总客户 × 100%` | 总客户为 0 时显示 0 或 `—`，由页面决定。 |
| 实际派单率 | `本期实际派单客户 / 本期建档客户 × 100%` | 存量客户在本期集中派单时可超过 100%，不代表数据重复。 |
| 派单成交率 | `本期派单成交客户 / 本期实际派单客户 × 100%` | 分子为同一客户集合的交集。 |
| 平均每单金额 | `成交金额 / 成交单量` | 成交单量为 0 时显示 `—`。 |
| 历史派单客户价值 | `截至所选月前一日的历史成交金额 / 历史实际派单去重客户数` | 截止到所选月份开始日前一天；分母为 0 时无值，不显示为 0。 |
| 非本月建档的本月派单 | `本月实际派单客户 - 本月新建客户派单` | 用来解释跨期客户在本月推进派单的数量。 |

## 3. 从 CRM 获取的业务数据

### 3.1 汇总指标字段

CRM 网关的 `/v1/query` 返回一行汇总。工作台字段映射如下。

| CRM 网关字段 | 工作台字段 | 类型 | 口径 |
| --- | --- | --- | --- |
| `total_customers` | `total_customers` / 总客户 | 整数 | 所选区间内建档的客户 ID 去重数。 |
| `valid_customers` | `valid_leads` / 有效客资 | 整数 | 所选区间内建档、且不属于无效客户类型的客户 ID 去重数。 |
| `dispatch_customers` | `dispatch_customers` / 本期实际派单客户 | 整数 | 所选区间内派单记录创建、客户 ID 去重数。 |
| `new_customer_dispatch_customers` | `new_customer_dispatch_customers` / 本期新建客户派单 | 整数 | 客户建档与派单记录创建均在所选区间的客户 ID 去重数。 |
| `dispatch_organizations` | `dispatch_organizations` / 派单机构数 | 整数 | 所选区间内发生派单的机构 ID 去重数；全品牌范围按跨品牌唯一机构去重。 |
| `deal_customers` | `deal_customers` / 成交客户 | 整数 | 所选区间内有效成交的客户 ID 去重数。 |
| `deal_organizations` | `deal_organizations` / 成交机构数 | 整数 | 所选区间内有效成交的机构 ID 去重数；全品牌范围按跨品牌唯一机构去重。 |
| `deal_amount` | `gmv` / 成交金额 | 金额 | 所选区间内有效成交金额之和。 |
| `deal_orders` | `deal_orders` / 成交单量 | 整数 | 所选区间内有效成交单 ID 去重数；为扩展返回字段。 |
| `dispatch_deal_customers` | `dispatch_deal_customers` / 派单成交客户 | 整数 | 本期有效成交客户中，在本期有派单记录的客户 ID 去重数；为扩展返回字段。 |
| `warning` | `warning` | 字符串 | 绑定、渠道关联或网关异常等可读原因；不是业务指标。 |

### 3.2 OA 权威汇总的接入约束

CRM OA 汇总接口开通后，网关会传入北京时间开始/结束日期与已授权渠道 ID 列表，并只接受以下四项权威结果：总客户、有效客户、派单客户、成交金额。接口还必须返回数据截至时间。网关对相同日期范围与渠道范围最多缓存 5 分钟；一旦该接口已启用但返回缺字段或不可用，查询直接进入待确认状态，不回退为可能不同口径的本地数值。

以下字段由工作台 API 根据上表计算，不是 CRM 原始字段：

| 工作台计算字段 | 计算方法 |
| --- | --- |
| `valid_rate` | `valid_leads / total_customers × 100` |
| `dispatch_rate` | `dispatch_customers / total_customers × 100` |
| `average_order_value` | `gmv / deal_orders` |
| `dispatch_customer_value` | `历史 gmv / 历史 dispatch_customers` |

### 3.2 项目、成交与周期字段

项目深层分析通过 CRM 的派单、派单项目、成交、成交项目和机构关联信息计算，返回字段如下。

| 顶层字段 | 类型 | 含义 |
| --- | --- | --- |
| `deal_orders` | 整数 | 所选区间内有效成交单量。 |
| `deal_customers` | 整数 | 所选区间内有效成交客户数。 |
| `gmv` | 金额 | 所选区间内有效成交金额。 |
| `average_order_value` | 金额 | `gmv / deal_orders`。 |
| `new_customer_dispatch_customers` | 整数 | 客户建档与派单均在所选区间的派单客户数。 |
| `cycle_days` | 数值或空 | 全部有效成交周期样本的平均天数。 |
| `cycle_samples` | 整数 | 可计算成交周期的样本数。 |

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `dispatch_projects[].name` | 字符串 | 首次派单归因项目；无项目归为“未标记项目”。 |
| `dispatch_projects[].dispatch_customers` | 整数 | 归因到该项目的本期实际派单客户数。 |
| `dispatch_projects[].share` | 百分比 | 该项目派单客户数 / 全部项目派单客户数。 |
| `dispatch_projects[].deal_customers` | 整数 | 该归因项目对应的本期成交客户数。 |
| `dispatch_projects[].deal_orders` | 整数 | 该归因项目对应的本期成交单量。 |
| `dispatch_projects[].gmv` | 金额 | 该归因项目对应的本期成交金额。 |
| `dispatch_projects[].cycle_days` | 数值或空 | 有效样本的平均派单至成交天数。 |
| `dispatch_projects[].cycle_samples` | 整数 | 有成交周期的样本数。 |
| `deal_projects[].name` | 字符串 | 成交单项目名称。 |
| `deal_projects[].deal_orders` | 整数 | 该成交项目的成交单量。 |
| `deal_projects[].deal_customers` | 整数 | 该成交项目的成交客户数。 |
| `deal_projects[].gmv` | 金额 | 该成交项目的成交金额。 |
| `cycle_buckets` | 三项整数数组 | 成交周期样本分布：`≤7 天`、`8–30 天`、`>30 天`。 |
| `organization_types[]` | 数组 | 按机构分类树归集的派单机构、派单客户、成交机构、成交客户和成交金额；返回分类路径，未匹配分类单列展示。 |

获客方向看板不是新增 CRM 数据，而是对 `dispatch_projects` 的二次归并：

- **三大项**：胸部整形、面部轮廓整形、吸脂整形；
- **微整注射**：含再生/胶原；
- **其他**：其余项目父类；
- 排序依据是本月实际派单客户数，展示数量和占比；不是按成交金额排序。

### 3.3 最近成交明细字段

| CRM 网关字段 | 类型 | 含义 |
| --- | --- | --- |
| `id` | 字符串 | 成交单 ID。 |
| `amount` | 金额 | 成交金额。 |
| `createdAt` | 时间 | 成交记录创建时间。 |
| `dealDate` | 日期 | CRM 记录的成交日期。 |
| `organization` | 字符串 | 成交机构名称；缺失时为“未知机构”。 |
| `projects` | 字符串 | 成交项目名称，多个项目以顿号连接。 |
| `cycleDays` | 整数 | 派单至成交的天数；异常或无法关联时按接口规则返回。 |

### 3.4 CRM 员工与渠道关联字段

| CRM 字段 | 工作台字段 | 用途 |
| --- | --- | --- |
| CRM 员工 ID | `crmEmployeeId` | 将工作台成员映射到其 CRM 渠道范围；不作为登录凭据。 |
| 员工创建日期 | `createdAt` | 用于 CRM 自动同步的入职日期参考。 |
| 员工关联渠道 ID | 仅服务端内部使用 | 将成员统计限定在其负责渠道；不下发给前端。 |
| 渠道名称 / 品牌归属 | 仅服务端内部使用 | 进行帧颜、野美、全部品牌范围筛选；不下发原始渠道清单。 |

### 3.5 开放平台明细接口与网关缓存字段

以下为 CRM 网关唯一允许调用的上游接口。每次调用都在网关服务端完成签名、游标分页、限流和字段白名单；浏览器、工作台 API 及页面均不会收到开放平台凭证、签名或明细原文。

| 开放平台明细接口 | 网关保存层 | 用于工作台统计的字段 |
| --- | --- | --- |
| `customers/search` | 长期客户归属索引 | `customer_id`、`channel_id`、`create_time`、`customer_type`、`update_time`、`del_flag` |
| `dispatches/search` | 近期经营缓存、历史派单账本 | `dispatch_id`、`customer_id`、`create_time`、`create_by`、`org_id`、`conversion_status`、`update_time`、`del_flag` |
| `dispatch-items/search` | 近期经营缓存 | `item_id`、`dispatch_id`、`customer_id`、`org_id`、`data_id`、`data_type`、`create_time`、`update_time`、`del_flag` |
| `deals/search` | 近期经营缓存、历史成交账本 | `deal_id`、`customer_id`、`dispatch_id`、`org_id`、`amount`、`deal_status`、`transaction_type`、`deal_type`、`deal_date`、`create_time`、`update_time`、`del_flag` |
| `deal-items/search` | 近期经营缓存 | `item_id`、`deal_id`、`dispatch_id`、`customer_id`、`org_id`、`data_id`、`data_type`、`amount`、`deal_date`、`create_time`、`update_time`、`del_flag` |
| `employees/search` | CRM 员工 | `crm_employee_id`、`create_time`、`enable_flag`、`managed_channel_ids`、`del_flag` |
| `departments/search` | 部门分类树 | `dept_id`、`parent_id`、负责人等开放平台默认部门树字段；当前仅作为服务端组织结构缓存，不直接参与经营金额计算 |
| `channels/search` | 渠道字典 | `channel_id`、`channel_name`、`channel_type_id`、`customer_pool_id`、`enable_flag`、`update_time`、`del_flag` |
| `channel-types/search` | 渠道分类树 | `type_id`、`type_name`、`parent_id`、`del_flag`；仅在服务端用于渠道归属，不下发前端 |
| `projects/search` | 项目字典 | `project_id`、`project_name`、`type_id`、`enable_flag`、`update_time`、`del_flag` |
| `project-types/search` | 项目分类树 | `type_id`、`type_name`、`parent_id`、`update_time`、`del_flag` |
| `organizations/search` | 机构字典 | `org_id`、`org_name`、`short_name`、`org_name_backup`、`org_type`、`cooperation_status`、`enable_flag`、`update_time`、`del_flag` |
| `organization-types/search` | 机构分类树 | `type_id`、`type_name`、`parent_id`、`del_flag` |

- 首次先同步近期经营窗口；客户归属索引独立续传，保证客户跨月派单和成交仍能准确归属渠道、品牌与成员。
- 历史派单客户价值只保存派单和成交的最小账本，不保存历史项目和其他原始经营明细。业务对象后续按 `update_time` 回拉并重叠至少一天，处理上游延迟与重复下发。
- 每个对象均同步 `del_flag` 的 0 与 1：删除记录保留为网关内部状态但不参与经营数字；客户删除会使其关联的派单、派单项目、成交和成交项目一并失效；成交、成交项目每天按创建时间回扫最近 90 天。
- 记录按上游 ID upsert，所有 ID 均按字符串保存，避免 64 位 ID 精度丢失；渠道、渠道分类和员工映射不向前端透传。

## 4. CRM 数据网关接口（服务端内部）

这些接口仅供工作台 API 的服务端调用，前端不可直接调用。内部认证由服务器私密配置完成，本文不记录认证值。

| 方法 | 路径 | 请求字段 | 返回核心字段 | 用途 |
| --- | --- | --- | --- | --- |
| `GET` | `/health` | 无 | `status` | 探测网关可用性。 |
| `POST` | `/v1/query` | `version`、`dimensions`、`measures`、`filters`、`limit` | `rows[0]` 的汇总指标字段 | 客资、派单、成交等摘要。 |
| `POST` | `/v1/historical-summary` | `date_from`、`date_to`、`brand`、`crm_employee_ids` | 历史派单去重客户、有效成交客户、成交单量、成交金额 | 历史派单客户价值。 |
| `POST` | `/v1/employees` | `crm_employee_ids: string[]` | `employees[].crm_employee_id`、`employees[].created_at` | 查询 CRM 员工创建日期。 |
| `POST` | `/v1/deep-dive` | `month`/`date`/`date_from`+`date_to`、`brand`、`crm_employee_ids` | 项目、成交、GMV、客单价、成交周期 | 派单项目、获客方向、成交项目与历史价值。 |
| `POST` | `/v1/recent-deals` | `month`、`crm_employee_ids`、`limit` | 最近成交明细字段 | 成交提醒与成交列表。 |

### 4.1 `/v1/query` 请求契约

```json
{
  "version": "1.0",
  "dimensions": [],
  "measures": [
    "total_customers",
    "valid_customers",
    "dispatch_customers",
    "new_customer_dispatch_customers",
    "dispatch_organizations",
    "deal_customers",
    "deal_organizations",
    "deal_amount"
  ],
  "filters": [
    { "field": "date_from", "op": "eq", "value": "2026-09-01" },
    { "field": "date_to", "op": "eq", "value": "2026-09-15" },
    { "field": "crm_employee_ids", "op": "eq", "value": "10001,10002" },
    { "field": "brand", "op": "eq", "value": "ZHENYAN" }
  ],
  "limit": 1
}
```

筛选字段白名单如下，所有筛选使用 `op: "eq"`：

| 字段 | 格式 | 规则 |
| --- | --- | --- |
| `month` | `YYYY-MM` | 与 `date`、日期范围三选一。 |
| `date` | `YYYY-MM-DD` | 查询该北京时间自然日。 |
| `date_from`、`date_to` | `YYYY-MM-DD` | 必须成对传入，包含首尾日期。 |
| `crm_employee_ids` | 逗号分隔数字字符串 | 可选；映射为成员可见的渠道范围。 |
| `brand` | `ZHENYAN`、`YEMEI`、`ALL` | 可选；品牌范围筛选。 |

`/v1/query` 的成功响应结构：

```json
{
  "rows": [
    {
      "total_customers": 0,
      "valid_customers": 0,
      "dispatch_customers": 0,
      "new_customer_dispatch_customers": 0,
      "dispatch_organizations": 0,
      "deal_customers": 0,
      "deal_organizations": 0,
      "deal_amount": 0,
      "deal_orders": 0,
      "dispatch_deal_customers": 0,
      "warning": "可选的可读提示"
    }
  ]
}
```

## 5. 工作台前端可调用接口（`/api`）

下表是页面使用的工作台 API。它们会先完成权限与组织范围校验，再聚合 CRM 数据；前端不应改为调用第 4 节的网关接口。

| 工作台接口 | 使用的 CRM 数据 | 主要页面/模块 |
| --- | --- | --- |
| `GET /api/metrics/summary` | 全部汇总指标、同步状态 | 工作台首页、通用指标卡。 |
| `GET /api/metrics/daily-guidance` | 当日有效客资 | 个人今日客资完成度；目标来自工作台目标管理，不来自 CRM 折算。 |
| `GET /api/metrics/personal-dashboard` | 当日总客户、有效客资、派单客户及团队/品牌均值 | 个人昨日数据、个人数据面板。 |
| `GET /api/metrics/member-progress` | 成员的汇总指标 | 组员与组长目标进度表。 |
| `GET /api/metrics/manager-dashboard` | 成员总客户、有效客资、派单客户 | 组长管理首页。 |
| `GET /api/metrics/yesterday-lead-completion` | 昨日有效客资 | 组长昨日客资完成度与移动经营简报。 |
| `GET /api/metrics/admin-yesterday-briefing` | 品牌昨日总客户、有效客资、派单、成交金额 | 超管昨日品牌简报。 |
| `GET /api/metrics/team-overview` | 团队月度/当日总客户、有效客资、派单、成交、GMV | 超管团队总览。 |
| `GET /api/metrics/team-ranking` | 成员日汇总指标 | 团队排行。 |
| `GET /api/metrics/team-performance` | 最近六个月有效客资、派单、成交、GMV | 团队经营趋势。 |
| `GET /api/metrics/brand-summary` | 品牌日期范围与当日汇总 | 品牌总览。 |
| `GET /api/metrics/data-center` | 品牌/团队/成员汇总指标 | 数据中心。 |
| `GET /api/metrics/weekly-report` | 周期汇总、项目深层分析 | 周报与个人周报。 |
| `GET /api/metrics/sales-board` | 深层项目、成交、项目归因 | 销售/派单项目看板；成员贡献只在打开对应区块后读取。 |
| `GET /api/metrics/deep-dive` | 项目、成交、周期字段 | 派单项目占比、成交项目分析。 |
| `GET /api/metrics/acquisition-direction` | 项目派单客户数及占比 | 经营简报“获客方向”。 |
| `GET /api/metrics/recent-deals` | 最近成交明细 | 成交提醒。 |
| `GET /api/metrics/historical-dispatch-value` | 截止上月的历史实际派单、历史成交金额 | 个人历史派单客户价值及团队/品牌参考。 |
| `GET /api/metrics/historical-dispatch-values` | 多成员的历史实际派单、历史成交金额 | 团队成员列表的历史派单客户价值。 |
| `GET /api/metrics/effectiveness` | 有效客资、派单、GMV | 效能/个人经营数据。 |
| `GET /api/metrics/intervention-effects` | 任务基线月份的总客户、有效客资或派单客户 | 管理干预效果追踪。 |
| `GET /api/daily-reports?date=...` | 所选日报日期的总客户 | 日报核验中的 CRM 客资与私信质量率；日报内容本身不来自 CRM。 |

## 6. 数据可信度、缓存与异常状态

所有 CRM 相关响应可带以下元数据，页面需保留展示或按其进行提示：

| 字段 | 含义 | 页面处理 |
| --- | --- | --- |
| `syncStatus: SUCCESS` | 当前请求成功取得网关数据 | 正常显示，并展示更新时间。 |
| `syncStatus: STALE` | 本次网关不可用，返回的是同条件最近一次成功缓存，或无可用数据 | 明确标注“缓存/待同步”，不能称为实时数据。 |
| `syncedAt` | 本次数据读取或缓存写入时间 | 展示为“数据更新时间”。 |
| `cacheValidUntil` | 该结果可安全复用到的时间 | 展示为“缓存有效至”。 |
| `cacheTtlSeconds` | 缓存时长（秒） | 用于可信度提示，不用于业务计算。 |
| `warning` | 绑定、渠道关联、异常等原因 | 优先展示原因；不要用 0 代替不可用数据。 |

- 常规 CRM 汇总、项目下钻和最近成交使用短时缓存并合并同条件并发请求，默认设计目标约 5 分钟。
- 网关摘要查询从派单/成交的所选日期范围优先读取，再关联客户渠道归属；避免全量渠道逐个回查流水。该优化不改变客户去重、时间范围或品牌归属口径。
- CRM 员工创建日期变动低，使用更长缓存；历史派单客户价值固定截止到上月末，适合按“成员 + 截止月份”缓存复用。
- 移动经营简报使用“昨日结算快照”：昨日取完整北京时间自然日，本月累计只取本月 1 日至昨日，不混入今天实时数据。
- 网关会限制高成本读取并在短暂过载时重试；若仍不可用，页面应显示可理解的网关异常，而不是无限加载或业务零值。

### 6.1 开放平台切换顺序

1. 仅在部署服务器的私密环境变量中配置开放平台 App Key 与 App Secret，不写入仓库、镜像、日志或工作台数据库。
2. 重建 CRM 网关后，先完成近期经营窗口和客户归属索引；索引未完成时页面会明确返回待同步，防止跨月客户被错算。
3. 先抽取昨日和本月的品牌、团队、成员范围与 CRM OA 复核；近期口径通过后即可切换工作台到 `gateway`。
4. 历史派单与成交账本在后台继续按小窗口补齐；历史派单客户价值在对应截止日期覆盖完成后自动展示。
5. 对账不通过时保留待确认状态并排查字段或口径，切勿用零值覆盖。

## 7. 哪些数据不是 CRM 数据

以下为工作台本地业务数据，可能与 CRM 指标一起展示，但不应被误认为是 CRM 返回：

- 登录账号、角色、品牌权限、团队、小组、在离职状态、休假与离职审批；
- 月目标、日目标、新人阶段规则、任务、管理跟进、通知与学习进度；
- 运营账号、私信数、内容数、日报文字和证据文件；
- 页面筛选、分页、排序、缓存状态、提示文案，以及由多个 CRM 指标计算出的进度、排名、团队/品牌均值。

例如：日报中的“私信数”“账号数”来自组员提交；日报核验所展示的“CRM 客资”才来自 CRM。个人/团队目标来自目标管理，不会由 CRM 自动改写。

## 8. 维护与变更要求

1. 新增 CRM 指标时，必须同时更新：网关白名单、工作台字段映射、本文字段字典和页面可信度提示。
2. 任何新页面均通过工作台 `/api` 获取数据，禁止加入浏览器直连 CRM、分析库或内部网关的代码。
3. 修改时间字段、客户去重或项目归因口径前，必须先同步更新本文第 2 节，并明确历史报表是否回算。
4. CRM 异常、缺少员工绑定或缺少渠道关联时，必须保留原因；不得将异常状态替换为真实业务零值。
5. 不得将 CRM 地址、令牌、用户名、密码、连接字符串、请求日志或原始敏感配置写入代码、提交、文档、截图或对话。
