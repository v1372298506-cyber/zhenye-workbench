# 工作台全模块数据接口与统计口径说明

核对日期：**2026-10-22**。代码基线：#226 / `bf48257`；应用发布基线：#225 / `ee4b18d`（2026-10-21发布记录）。本轮只核对代码、整理文档和推送GitHub，**没有再次登录生产核验、读取真实CRM、修改业务逻辑或部署**。

本文回答“哪种角色，哪个页面，哪块数据，从哪里来，怎么算”。不是接口优化愿望单；新平台需求另见[最终接口交付与验收单](open-platform-final-contract-20261021.md)。接口全量路径见[API路由索引](workbench-api-route-index-20261022.md)。旧文档中的镜像、五分钟结果缓存、已撤项目明细入口不能直接当作当前运行方式。

本文含内部角色/品牌编码，仅供管理与研发核对；不能直接作为非超管页面文案下发。没有真实客户、员工样本、账号口令、签名或存储访问地址。

## 阅读目录

1. [所有页面与角色](#1-所有页面与角色)
2. [数据来源、权限与时间总规则](#2-数据来源权限与时间总规则)
3. [CRM基础指标字典](#3-crm基础指标字典)
4. [组长首页：昨日完成度与管理看板](#4-组长首页昨日完成度与管理看板)
5. [团队目标、成员目标与历史价值](#5-团队目标成员目标与历史价值)
6. [团队/个人成交看板与深层数据](#6-团队个人成交看板与深层数据)
7. [超管首页与团队经营分析](#7-超管首页与团队经营分析)
8. [组员首页与成长档案](#8-组员首页与成长档案)
9. [每日经营简报](#9-每日经营简报)
10. [数据中心、周报、月度与导出](#10-数据中心周报月度与导出)
11. [日报、账号与核验](#11-日报账号与核验)
12. [管理跟进、任务、复盘与通知](#12-管理跟进任务复盘与通知)
13. [学习地图与学习库](#13-学习地图与学习库)
14. [团队成员、人事、休假](#14-团队成员人事休假)
15. [目标管理与指标配置](#15-目标管理与指标配置)
16. [应用、流程、设置、运行保障与账号](#16-应用流程设置运行保障与账号)
17. [派单成交参考计算器](#17-派单成交参考计算器)
18. [工作台→网关→开放平台接口](#18-工作台网关开放平台接口)
19. [加载、刷新、异常与保存边界](#19-加载刷新异常与保存边界)
20. [已确认的口径差异与核对注意事项](#20-已确认的口径差异与核对注意事项)
21. [源码定位](#21-源码定位)

## 1. 所有页面与角色

“能看到入口”还取决于超管配置的功能/首页模块；下表不是给所有账号默认开放全部功能。品牌超管与总超管不能混为一类权限。

| 页面/位置 | 前端路径 | 主要角色 | 具体板块 |
| --- | --- | --- | --- |
| 工作台首页 | `/` | 全部角色，各有视图 | 组长管理清单、昨日完成度、组员经营/团队目标/成交分析；组员三维/目标/成交/学习；超管品牌概览、团队对比、成长和管理完成率 |
| 顶部全局区域 | 所有页面 | 全部已登录角色 | 经营简报、通知、本人资料/修改密码、安装/PWA与退出 |
| 应用中心 | `/apps`、`/apps/:id` | 授权角色 | 应用卡、分类/常用入口、链接或嵌入工具；工具内部业务不是工作台CRM统计 |
| 学习中心 | `/learning` | 授权角色 | 学习地图、学习库；阶段课程、提交与审核；资料、合集、收藏、投稿与审核 |
| 任务中心 | `/tasks` | 授权角色 | 我的/团队任务、待办/提交/验收/完成、关联管理跟进 |
| 日报/每日核验 | `/daily-reports` | 组员填报；组长/管理员核验 | 账号明细、所选日私信与内容、证据、未提交名单、核验队列 |
| 团队成员 | `/team` | 获授权组长、管理员 | 团队/人员、在离职、入职来源、CRM绑定、模块权限、离职审批、休假排班 |
| 成员档案 | `/members/:id` | 后端返回范围内成员 | 成长分数、客资/派单/成交、学习、任务、趋势、首次达到平均时间 |
| 管理跟进 | `/follow-ups` | 获授权组长、管理员 | 工单列表、完成效率、预警规则、组长管理排行 |
| 目标管理 | `/metrics` | 获授权角色；组员只读自身 | 月/日目标、指定日期区间、长期日目标、指标配置 |
| 数据中心 | `/data-center` | 获授权角色 | 8项汇总、周报、月目标/累计、13项经营指标、项目分布、成员/团队行、CSV |
| 派单成交参考 | `/dispatch-reference` | 总超管、对应品牌超管；对应品牌且被授权的组长/组员 | 固定历史模型、手输派单数、前30/31—60天金额参考、样本与回测 |
| 应用与平台设置 | `/settings` | 管理员界面与细项角色限制 | 应用、指标/目标等配置；并非新的CRM数据源 |
| 作战流程管理 | `/battle-steps` | 总超管 | 动作顺序、指标门槛、关联应用、团队适用范围 |
| 运行保障 | `/operations` | 总超管 | API/数据库/网关健康、备份、巡检、操作审计 |

角色编码：总超管`SUPER_ADMIN`；品牌超管`ZHENYAN_ADMIN`/`YEMEI_ADMIN`；组长`MANAGER`；组员`OPERATOR`。前端功能编码见`app/access.ts`；后端仍按各接口角色和团队/品牌校验，不应把“菜单隐藏”当成全部接口均已按模块编码拦截。

## 2. 数据来源、权限与时间总规则

### 2.1 四种数据，不要混为“CRM都给的”

| 来源 | 内容 | 是否实时向CRM查询 |
| --- | --- | --- |
| **C：CRM开放平台** | 客户、有效客资、实际派单、成交主单/项目、机构分类、员工负责渠道与员工建档日期 | 通过工作台API→内部只读网关按需读取；浏览器不直连CRM |
| **W：工作台自有数据** | 工作台人员/团队、账号档案、日报私信/内容、目标、休假、离职申请、任务、跟进、规则、学习、收藏、审计 | 自有PostgreSQL；部分配置/任务/日报有进程内状态和JSON恢复文件，不向CRM索取这些数据 |
| **D：派生值** | 完成率、获客率、人均、预警、进度、管理分、成长分、项目归并 | 基于C/W计算，不是平台原始字段 |
| **M/F：固定模型/文件/运行状态** | 派单成交参考模型、OSS资料正文/媒体、服务器备份/巡检状态 | 不是当前CRM实时经营汇总；各自有生成/更新时间 |

### 2.2 授权范围

- 个人：工作台`crmEmployeeId`→开放平台员工`managed_channels`/兼容`managed_channel_ids`→负责渠道集合，再与允许品牌渠道求交集。不是按“谁创建客户”或“谁操作派单”归人。
- 团队：授权成员负责渠道的并集。共管同一渠道的两名成员可以分别看到相同客户；**个人行相加不保证等于团队渠道并集汇总**。
- 品牌：从渠道名称和渠道分类树路径识别品牌。`YEMEI`包含历史分类“智美星翰”；`ALL`只是工作台两品牌渠道并集，不是CRM全店所有渠道。
- 总超管可切换品牌/团队；品牌超管固定自身品牌；组长固定本组；组员的经营查询固定本人。不同接口的在职/在期人员条件不同，不能靠前端下拉框推断范围。
- “在期”：入职日≤区间结束，且无离职日或离职日≥区间开始；**不必然等于当前active**。成员目标进度额外要求当前启用且未离职；周报在期人员可以保留已离职但与该期重叠的人。
- 缺员工ID、员工无负责渠道、品牌映射空、越权与真实零产出是不同状态，不能互换。

### 2.3 时间

- 经营日期按北京时间自然日理解；界面`startDate/endDate`含首尾日。开放平台请求转换为带时区的起点和次日零点，按对应闭/开边界取数。
- `month=YYYY-MM`代表完整自然月查询窗，不自动截到昨天；当前月自然会包含今天已发生的记录。**简报/部分月成员参考**显式取本月1日至昨天；不能与含今天的月汇总直接硬对账。
- 自定义“周报”按所选起止日计算；名称叫周报不代表接口强制只允许7天。数据中心默认区间为“昨天所在周的周一→昨天”。
- `syncedAt/updatedAt`可能是工作台本次查询完成时间，不能当作CRM最后一次变更时间；`dataAsOf`未知时应保留未知。

## 3. CRM基础指标字典

以下C01—C10供后续所有板块引用。默认前提：合法授权渠道、记录未删除；客户归属按**客户当前渠道**。派单/成交事件关联的旧客户也要保留，不能限制客户必须本期建档。

| 编号 | 页面指标/API字段 | 原始对象/字段 | 当前计算口径 |
| --- | --- | --- | --- |
| C01 | 总客户/录入客户/获客：`total_customers` | 客户`customer_id,channel_id,create_time` | 区间内建档客户，客户ID去重 |
| C02 | 有效客资：`valid_leads`（网关`valid_customers`） | C01+`customer_type` | C01中`customer_type IS NULL`或类型≠6；不另加咨询负责人条件 |
| C03 | 本期实际派单：`dispatch_customers` | 派单`dispatch_id,customer_id,create_time`+客户当前渠道 | 区间内发生派单的客户ID去重，含上月/更早建档客户；同客户多笔只算1人 |
| C04 | 本期新建/建档客户派单：`new_customer_dispatch_customers` | 客户建档时间+派单记录创建时间 | 两个时间都在区间内的派单客户去重；不是“所有本月建档客户” |
| C05 | 派单机构：`dispatch_organizations` | 本期派单`org_id` | 有ID的机构去重，不按机构名称去重，不按客户去重 |
| C06 | 成交客户：`deal_customers` | 本期有效成交`customer_id` | 客户ID去重；不要求本期建档或本期有派单 |
| C07 | 成交金额：`gmv`（网关`deal_amount`） | 有效成交主单`amount` | 区间内有效主单金额求和，主单ID去重；不再叠加项目明细金额 |
| C08 | 成交订单：`deal_orders` | 有效成交`deal_id` | 同一统计期有效主单数；一客户多单分别计单 |
| C09 | 成交机构：`deal_organizations` | 有效成交`org_id` | 有ID的机构去重 |
| C10 | 本期派单且成交客户：`dispatch_deal_customers` | C03客户集合∩C06客户集合 | 两类事件都在区间内；用于派单成交率，不用C06直接除C03 |

**有效成交原始条件**：成交记录创建时间`create_time`进区间；`deal_status`按空/NULL→0后≠2，`transaction_type`按空/NULL→0后≠0。不是只认某几个已知枚举的白名单。成交客户归属按客户当前渠道，不改用保存业绩渠道`deal_channel_id`。退款、净收入、协作分佣不在现行GMV中另行推算。

| 派生指标 | 公式/边界 |
| --- | --- |
| 有效率`valid_rate` | C02÷C01×100% |
| 实际派单率`dispatch_rate` | C03÷C01×100%；因跨期客户可能大于100%，不是必然重复 |
| 派单成交率 | C10÷C03×100%；注意与项目行“该派单项目成交客户÷该项目派单客户”一致的集合 |
| 客单价/平均每单金额 | **C07÷C08**。这些经营页面目前是“每单”，不是“每成交客户”；模型参数中的成交客户客单价另见§17 |
| 非本期建档的本期派单 | C03−C04；不是“历史所有时间派单总数” |
| 获客率/话术转化率 | C01÷自填日报私信次数×100%；不是C02÷私信，也不是平台漏斗加微率 |

分母0时各页面可能返回0、null或显示`—`：成员转化卡通常无分母显示`—`；周报`weeklyRate`返回0；客单价补充接口无订单返回null。**不能以其中一个页面的显示替所有接口承诺统一零值策略。**

## 4. 组长首页：昨日完成度与管理看板

### 4.1 “组员昨日客资完成度”：你举的板块

接口：**`GET /api/metrics/yesterday-lead-completion`**。仅组长且有团队可读；无外部日期参数，始终取北京时间昨天及往前3天，共最近4个自然日。

| 展示 | 字段/来源 | 精确规则 |
| --- | --- | --- |
| 成员名单/姓名/账号/新人标识 | W成员+`newcomerStatus` | 本组、角色OPERATOR、昨天在期；不是按CRM有记录的人临时生成名单 |
| 昨日实际有效客资 | `rows[].validLeads`，C02 | 对每人昨天的CRM摘要取`valid_leads`；不是日报手工填的账号数、私信数或总客户 |
| 昨日要求 | `rows[].target` | **此接口当前只用入职阶段最低要求**：第1—7天0、第8—14天2、第15天起4；没有查组长手工DailyGoal |
| 完成/差额 | `status,missing` | 数据可靠且实际≥要求→COMPLETED；差额=max(要求−实际,0) |
| 休假 | `onLeave,ON_LEAVE` | W休假排班覆盖该日，先判休假，排除未完成及连续未完成 |
| 首周无需考核 | `NOT_REQUIRED` | 数据可确认且要求≤0；单独计人数，不列为“未完成” |
| CRM待确认 | `UNAVAILABLE` | 摘要非SUCCESS或带warning；实际/差额/连续天数为null，不计未完成 |
| 连续未完成 | `consecutiveMissedDays,history[]` | 从昨天向前逐日比C02与该日阶段要求；达标、无要求、休假即中断；遇无法确认数据则天数未知。最多看到4天，**显示4不证明正好只连续4天** |
| 顶部人数 | `summary` | memberCount、completed、notRequired、onLeave、belowTarget、unavailable；consecutive2/3/4是≥2/≥3/≥4，彼此包含，不能相加 |

例：第三周成员昨天有效客资3，阶段要求4→未完成、差1；昨天休假→休假，不判红；CRM超时→待确认，不是0。若组长手工设6，此板块当前仍按4，而简报卡可能按6，见§20。

刷新：点击该块刷新重新读取；direct响应TTL=0，不保留服务端完成结果。最近4天×人数是批量摘要请求，不是从日报字段倒算。

### 4.2 组员经营/异常与待处理

核心接口：`GET /api/metrics/manager-dashboard?date=...`；默认昨天，组长固定本组，只选OPERATOR在期人员。页面允许选别的历史日；“昨天”的读取还会更新管理预警状态/事件及工单达标状态。

| 列/卡片 | 字段 | 来源与口径 |
| --- | --- | --- |
| 正常运营账号/每人账号 | `accountCount` | W当前账号档案中状态NORMAL且平台抖音/小红书；**不是所选日历史快照** |
| 所选日私信 | `privateMessages` | W该日DailyReport.privateMessages；未填报内部可能为0，但必须结合reportStatus/reportUpdatedAt看，不当作已提交0私信 |
| 内容条数 | 核验明细`accountDetails[].contentCount` | W日报分账号内容，不来自CRM |
| 获客、有效客资、派单 | `totalCustomers,validLeads,dispatchCustomers` | 所选日C01/C02/C03；`crmBound/crmReadable/crmWarning`决定是否能用于判断 |
| 日目标 | `dailyLeadTarget` | 指定日手工目标优先于LONG_TERM，再与入职最低要求取max；这与§4.1不同 |
| 转化/话术效果 | `conversionRate` | 该日C01÷该日报私信×100%；需有日报、私信>0、CRM可确认；并非人工给话术评分 |
| 团队平均 | `benchmarks` | 账号/私信除当前组员数；团队转化用有效样本的客户合计÷私信合计，不是各人百分比平均 |
| 同阶段参考 | `tenureBenchmarks,tenureBenchmark` | 本组按1—7、8—30、31—90、90天以上分组；账号/私信/客资人均，转化按组合分子分母 |
| 整体参考 | `brandBenchmarks`；点击`manager-dashboard/benchmark` | 自身品牌在期OPERATOR的账号/日报与CRM渠道并集；客户人均=并集C01÷人数，转化=并集C01÷日报私信合计 |
| 填报/核验 | `reportStatus,reportUpdatedAt` | W日报是否存在、待核验、需补充、通过；CRM加载失败不等于没有日报 |
| 休假 | `onLeave,vacationNote,dataStatus=ON_LEAVE` | W排班；管理灯GRAY、alerts清空，不抹掉CRM真实产出 |
| 异常原因/等级 | `alerts[]` | 账号、私信、转化分别与有效规则比；不是只看昨日有效客资是否≥4 |
| 跟进 | `followUps[]` | W工单：目标、期限、处理/提交/验收；非CRM原始记录 |

默认预警规则：团队规则→品牌规则→全局规则→代码默认；默认基准TEAM_AVERAGE，低于基准100%是普通异常、低于60%为严重异常；默认话术要求至少10次私信。账号/私信可改固定标准；品牌话术基准才额外触发品牌CRM读取。

**管理灯不是昨日客资卡的红绿灯**：严重异常立即RED；普通异常首日OBSERVING、第二个不同源日期YELLOW、第三个RED；恢复首日RECOVERING、第二个不同源日期GREEN。同一源日期重读不推进天数，代码不是检查日期必须逐自然日相邻。工单逾期RED优先；未逾期跟进YELLOW优先；再看异常；不完整/观察/恢复期GRAY；完整无异常GREEN。

### 4.3 名单先显示、管理清单与管理复盘

| 板块 | 接口/数据 | 口径 |
| --- | --- | --- |
| 快速名单/日报状态 | `metrics/manager-dashboard/records?date&teamId` | 只读W账号/日报/休假，CRM字段null、assessmentStatus=PENDING；不查询CRM、不生成预警 |
| 待核验人数 | 名单/看板行`reportStatus` | 非APPROVED进入处理队列；“未提交”“待核验”“被退回”“休假”要分别看，不能仅以队列人数认定漏报 |
| 今日管理清单 | W日报、DailyGoal、任务、工单、复盘+昨日看板 | 列出未填/未核验/未设日目标/异常跟进等动作，个人工作量不是CRM采集 |
| 今日管理复盘 | `GET/POST /api/management-reviews` | 当天1条/组长；问题总结、采取动作、重点成员、明日计划、提交时间。写入只允许今天，必填三段文本 |
| 自动管理巡检 | 服务内`runAutomaticInspection` | 启动和每30分钟检查既有业务条件，按昨天更新管理状态；不是开放平台实时消息推送 |

### 4.4 今日团队/组长个人条与待办概览

`GET /api/metrics/today?date`返回`personal`、`team`和`benchmark`：personal是本人CRM员工负责渠道摘要；team是当前active非总超管成员负责渠道并集；benchmark将team各指标除以**去重已绑定CRM员工ID数量**（至少按1作除数），不等于只除OPERATOR人数。组员接口隐藏team对象，页面个人主卡通常另用personal-dashboard。

首页“团队今日进度”的总客资、有效客资、派单、成交金额分别C01/C02/C03/C07；“组长个人今日数据”取personal对应值。今日未完成任务、昨天已交/待核验/漏交数来自W任务与成员/日报匹配，不是CRM计数。管理清单的缺报/待核验会排除休假；其它简化摘要数字仍需看其名单是否包含休假，不能直接等同清单的应处理人数。

## 5. 团队目标、成员目标与历史价值

### 5.1 团队月度目标卡

展示有效客资、派单客户、成交金额三项：实际分别C02/C03/C07，来自`GET /api/metrics/summary?month=...`；团队目标来自W`GET /api/goals?month=all`中的TEAM目标。

| 展示 | 公式/来源 |
| --- | --- |
| 实际/团队目标/完成率 | 当前团队摘要÷TEAM目标；不再加“成员目标合计” |
| 成员目标合计与配置人数 | 当前在职启用且该月在期、非总超管成员的USER目标；**排除本月入职者的目标**；包括组长自身符合条件的目标 |
| 时间进度 | 当前月今天日序÷本月天数；历史月100%，未来月0% |
| 按时间应完成 | 目标×时间进度 |
| 距目标差额 | max(目标−实际,0) |
| 进度状态 | 无目标UNSET；不可靠UNAVAILABLE；未开始NOT_STARTED；实际≥目标DONE；月底未完或完成率落后时间进度>5个百分点BEHIND；领先>5个百分点AHEAD；否则ON_TRACK |

当月入职者的**实际客资/成交仍计入**，只是目标合计排除；实际范围仍受团队当前成员与绑定渠道限制。

### 5.2 “组员与组长目标进度”表/我的目标

接口：`GET /api/metrics/member-progress?teamId&startDate&endDate`。组员只取本人；组长本组；管理员选可见团队。当前在职启用、非总超管、与所选期重叠的人逐人摘要。

| 列 | 实际/目标/判定 |
| --- | --- |
| 录入客户 | C01，只显示实际，无本栏月目标 |
| 有效客资/派单客户/成交金额 | C02/C03/C07；整月时匹配USER月目标，任意非整月区间只看实际，不与整月目标硬比 |
| 行综合进度 | 有效客资和成交目标为必需配置；任一已配置指标未知→待确认、任一落后→落后、全部已配置指标DONE→完成；否则正常。派单目标缺失不必然使整行“目标未齐” |
| 当月入职标识 | 当前选择完整月且入职月相同→“本月入职，不纳入目标” |
| 有效率/派单率/派单成交率/平均每单金额 | 按§3对应分子分母；无合法分母显示`—` |
| 该表合计 | **逐成员实际值相加**，不是重新查询团队渠道并集；有缺失则不完整，搜索只影响显示行、不改变其全成员合计 |

注意：该表逐人合计与团队摘要/品牌摘要不是同一个去重层；共管渠道时不保证相同。

### 5.3 历史派单客户价值

- 单人/当前组参考：`GET /api/metrics/historical-dispatch-value?month&teamId`；逐人批量：`.../historical-dispatch-values?month&teamId&memberIds`；点击参考带`reference=TEAM|BRAND`。
- 每名成员起点=其工作台入职日期按北京时间取日，缺省2000-01-01；终点=**所选月份1日的前一天**。例如10月卡到9月30日，不包含10月。
- 个人价值=`历史有效成交主单GMV ÷ 同一历史窗口内实际派单去重客户数`，四舍五入2位。分子按当前负责渠道，不是只追踪分母客户在未来的成交；不是本月客单价，也不是预测金额。
- 团队/品牌“参考平均”=可计算个人价值的**算术平均**，不是团队总GMV÷团队去重派单人数。返回memberCount/sampleCount，部分不可用要标明。
- 起点晚于历史终点、分母0、未绑定、接口异常均可能无值；无历史样本与接口失败应区别，不一律解释为CRM0。
- 当前direct不使用完成结果缓存；历史表的cached/cachedAt只为兼容旧模式。官方统计只在能证明范围等价时替代历史派单人数，GMV仍沿原当前客户渠道规则，详见§18。

## 6. 团队/个人成交看板与深层数据

### 6.1 成交概览与环比

接口：`GET /api/metrics/sales-board?teamId&startDate&endDate&brand&section=overview`；组员只本人，无成员贡献页；组长固定本组；管理员选择可见团队。

| 展示 | 字段 | 计算 |
| --- | --- | --- |
| 成交金额 | `current.gmv` | 本期C07，不只限本期派单客户 |
| 成交订单 | `current.deal_orders` | 本期C08 |
| 客单价 | `current.average_order_value` | 当前深层结果GMV÷当前有效单数；不是拿月金额除周订单 |
| 平均成交周期/样本/分布 | `cycle_days,cycle_samples,cycle_buckets` | 见§6.3，不应仅依据脚注文案理解 |
| 上期/较上期 | `previous*` | 起止日平移到上个月对应日，月底夹到合法月末；整月对比上个完整月，不是“往前同样天数” |

日期不得晚于今天，最大跨度由`salesPeriod`限制（差值不超过366天）。金额/订单百分比=(本期−上期)÷abs(上期)；上期0、本期非0显示“新增”；周期显示增加/缩短天数。

### 6.2 派单项目、成交项目、成员贡献、机构

| 板块 | 数据/接口 | 口径 |
| --- | --- | --- |
| 派单项目行 | `sales-board.current.dispatch_projects`；深层`metrics/deep-dive` | 每客户只归本期最早派单记录的首个有效项目；显示派单人数/占比、该批客户本期成交人数/率、订单、主单金额、周期 |
| 派单项目金额 | 行`gmv` | 归因到该派单项目的客户在本期全部有效成交主单金额；不要求成交项目与派单项目同名，因此行总额可能小于成交概览 |
| 成交项目行 | `deal_projects` | 本期有效成交的内嵌项目items；项目金额取item.amount，不重复加整笔主单；订单/客户在项目内去重，不同项目间可重叠 |
| 成交项目金额占比 | 行gmv÷所有成交项目明细金额合计 | 分母不是主单总GMV；明细分摊可能与主单金额不一致 |
| 项目单均 | 行gmv÷该项目去重成交订单数 | 同一单多个项目，跨项目订单数/人数不可直接相加 |
| 成员贡献 | `sales-board?section=members` | 按需读取每成员当前/上期C07、C08；贡献占比=个人GMV÷团队去重GMV；共管或未绑定时合计不强制归一为100% |
| 机构分类 | `metrics/deep-dive.organization_types` | 当前期间按机构分类树归组的派单机构、派单客户、成交机构、成交客户、主单GMV；返回分类path；不是城市维度 |
| 深层总览 | `GET /api/metrics/deep-dive?month|date|startDate&endDate&brand` | 总单量/人数/机构/GMV/每单金额、两类项目、周期、机构分类；默认月，组员不能直接调用此管理接口 |

项目最早规则：派单`create_time`升序、数值派单ID稳定排序；首笔内项目按`create_time`/数值明细ID排序取首个。无项目仍纳入派单分母，归为“未标记项目”，不能为好看而删除。

前端业务归并：胸部整形、面部轮廓整形、吸脂整形→“三大项”；微整注射包含“再生/胶原”；其余按眼、鼻、毛发、口腔、私密、看脸、冷门、其他等分组。由项目名称匹配规则完成，不是开放平台另外返回了一个经营大类字段。

### 6.3 四种“周期”当前并非完全一致

共同终点是成交业务日期`deal_date`，起点是某条派单的`create_time`，按自然日差；负值、缺日期不计样本。

| 位置 | 母体/起点 | 当前注意 |
| --- | --- | --- |
| 深层顶层/成交概览周期与≤7、8—30、>30天桶 | 本期实际派单客户的本期有效成交，以客户本期最早派单为起点 | **不覆盖所有本期成交**；本期只有成交、没有派单的客户不在此周期母体 |
| 派单项目周期 | 与上一行同样客户归因、起点 | 项目上卷按样本数加权，不平均各项目均值 |
| 成交项目周期 | 该成交单`dispatch_id`关联派单起点 | 遍历item追加周期；同单同项目多个item会重复计周期样本，虽然订单数去重 |
| 近期成交周期 | 成交单`dispatch_id`关联派单起点 | 现有适配层使用`cycle or 0`，未知与真实0天被合并，不能将其0解释为确定当天成交 |

成交看板脚注写“订单关联派单日期→该笔成交日期”，与顶层实际算法有差异。本文据实现说明，不在本轮擅自改计算。

### 6.4 近期成交与成交提醒

`GET /api/metrics/recent-deals?month`是补充卡片：按角色的本人/本组/授权品牌当前负责渠道读取所选自然月有效主单，按`create_time`与数值`deal_id`降序截取，当前请求默认最多8笔；不是CRM实时推送。

返回`id/amount/createdAt/dealDate/organization/projects/cycleDays`。amount为主单金额，createdAt为主单建档时刻，dealDate为业务成交日，机构名来自机构目录；当前projects固定提示到数据中心查看，并没有在提醒卡逐笔获取项目明细。成交惊喜/新增提醒还使用浏览器记住的上次查看标记或金额差，不可当成服务端新单审计。查询异常目前被API转为`deals:[]`，空列表不能独立证明无成交。

## 7. 超管首页与团队经营分析

### 7.1 品牌经营概览

`GET /api/metrics/brand-summary?brand&startDate&endDate`：总超管可ALL/单品牌；品牌超管被固定自身品牌。网页默认本月1日至昨天，接口省略日期则默认本月1日至今天。

| 板块 | 返回值 | 说明 |
| --- | --- | --- |
| 所选期六/八项经营数 | `month.values` | C01/C02/C03/C07及率等，品牌渠道并集，包含没有工作台员工绑定的品牌渠道 |
| 今日结果 | `today.values` | 今天独立C01/C02/C03/C07，不随上面的历史区间改成历史“今日” |
| 品牌目标/完成 | `goals,completion` | WBrandGoal，以startDate所在月查；ALL目标是独立保存的ALL，不自动相加两个单品牌目标 |
| 两品牌合计 | brand=ALL | 两品牌渠道并集按事实去重；共用机构只计1家，机构数不能直接加两品牌数 |

### 7.2 团队经营对比、排行、趋势与经营提醒

| 板块/接口 | 指标与口径 |
| --- | --- |
| `metrics/team-overview?month&date` | 每团队当前active非总超管人员的CRM月摘要与指定日摘要；成员数含组长；日目标分母只累加OPERATOR的max(手工目标,阶段要求)；指定日有效客资÷日目标为goalCompletionRate；待办=非DONE团队任务 |
| 团队状态`status` | 月有效率<70%或月派单/录入比<50%→RISK；否则日完成率<80%或有未完任务→ATTENTION；否则HEALTHY。它不是只看昨日客资的红绿规则 |
| `metrics/team-ranking?date&teamId` | 当前active非总超管人员逐人指定日C01/C02/C03/C06/C07；target=max(指定日/长期目标,阶段要求)，按完成率、有效客资、GMV降序排行；不是按昨日连续未完排序 |
| `metrics/team-performance?month&teamId` | 截至所选月连续6个完整自然月的摘要、当前月与上月对比；total/valid/dispatch/deal阶段，派单到成交用C10÷C03；趋势各桶不是跨桶客户并集 |
| 环比 | (当前−上期)÷上期；上期0且当前非0代码给100%，与成交看板“新增”文案不同 |
| 经营提示 | 有效率<70%、派单/录入比<60%、派单成交率<20%、四项指标环比≤−20%触发；这些是该接口的固定阈值，不等于可配置管理预警规则 |

### 7.3 新人成长与管理执行完成率

接口：`GET /api/metrics/effectiveness?month&date`；个人档案与首页经营分析复用。CRM按人取当月累计至昨天（历史月到月末）及指定日；本组OPERATOR作为基准样本。

| 指标 | 计算/来源 |
| --- | --- |
| 有效客资/派单/GMV基准 | 本组个人对应期间数的算术平均（不是品牌并集人均） |
| 成长分`averageScore` | 三项“个人÷对应组平均”分别最多1.2，再取平均×100四舍五入；基准0时该项比率按1 |
| 达平均状态 | ≥100 AVERAGE_REACHED；≥80 NEAR_AVERAGE；否则BELOW_AVERAGE |
| 新人/阶段 | 入职≤7首周，≤30试用成长，再为稳定提升；不是CRM客户新老客 |
| 学习完成率 | W已完成LearningProgress数量÷该团队启用可用课程数；无课程100%；学习库阅读/收藏不计入 |
| 未完成任务 | W本人非DONE任务数 |
| 日目标覆盖率 | 设了指定日或长期日目标的组员数÷组员数；它不等于所有系统最低要求已满足 |
| 干预覆盖率 | 低于平均的成员中，有本月到期任务的成员比例；无低于平均者100% |
| 任务闭环率 | 本月到期任务DONE比例；无本月任务100% |
| 管理分 | 上述目标覆盖、干预覆盖、任务闭环三率算术平均 |
| 达平均用时/首次达平均 | WEffectivenessSnapshot首次AVERAGE_REACHED日期−入职时间；不是每次从全部CRM明细回放算出 |
| 连续低于平均/7—30天趋势 | 自有成长快照历史；缺日期中断连续统计 |

该接口在当前月、当天、全体CRM样本成功时会**保存EffectivenessSnapshot衍生快照**，并可同步已绑定员工的CRM建档日期作为入职日期。普通经营直查无结果缓存，不代表此成长历史完全不落地；保存边界见§19/§20。

## 8. 组员首页与成长档案

### 8.1 我的三维看板

`GET /api/metrics/personal-dashboard?date`仅OPERATOR，默认昨天；字段accountCount、privateMessages、totalCustomers、conversionRate等。

| 展示 | 数据 | 边界 |
| --- | --- | --- |
| 运营账号 | W当前NORMAL抖音/小红书账号数 | 不是指定日历史账号数量 |
| 所选日私信/填报时间/状态 | WDailyReport | 缺日报返回null，不伪装已提交 |
| 获客 | C01 | 不是有效客资；有效客资C02、派单C03另有返回 |
| 私信转化 | C01÷日报私信×100% | 无日报、私信0、CRM不可靠为null |
| 今日/日客资要求 | `dailyLeadTarget` | 对指定日手工或长期目标与阶段要求取max |
| 本组/整体对比 | 点击`metrics/personal-benchmarks?date&scope=TEAM|BRAND` | 本组/同品牌当前active OPERATOR；账号/私信人均，客资用渠道并集÷人数，转化用组合分子/分母；未绑定则客资/转化不展示 |

默认personal-dashboard只给参考的pending占位，不主动连带查整个品牌。整体参考是自己的品牌，不是另一品牌。

### 8.2 我的目标、成交、行动与档案

| 板块 | 接口/规则 |
| --- | --- |
| 我的目标与进度 | 复用§5.2 member-progress+USER月目标；允许整月/今天/昨天/区间，非整月不硬比整月目标 |
| 今日有效客资建议 | `metrics/daily-guidance`：suggestedToday/requiredToday=max(组长指定日或长期目标,阶段最低要求)，不再用剩余月目标÷剩余天数折算 |
| 今日已完成/还需完成 | 今天C02；remaining=max(requiredToday−todayActual,0)，必须结合syncStatus。该接口内部todayActual仍有`??0`，异常不能拿它的0做已确认判断 |
| 我的成交看板 | §6 sales-board个人scope；无团队成员贡献Tab |
| 作战流程/下一步动作 | `battle-steps`：按排序读取W动作；应用、学习、任务关闭或指定指标达到threshold决定完成，不是CRM自动生成新的流程 |
| 我的管理跟进 | `management-follow-ups`：本人未闭环工单；提交结果进通知/组长验收 |
| 个人诊断与训练推荐 | 首页用本人/基准的有效率、派单/录入比、私信转化、目标差额匹配现有课程/动作；规则推断，不是新外部AI诊断接口 |
| 成长档案`/members/:id` | `metrics/effectiveness`返回的成长分、学习率、任务数、首次达平均、趋势等；可见性依赖当前角色数据返回范围，不另抓CRM客户明细 |

## 9. 每日经营简报

入口位于顶部，所有模块可手动打开；≤900px手机首页对组长/组员按“账号+北京时间当天”本机标记每天自动一次。总/品牌超管手动看品牌昨日总览。确认标记只是localStorage的done，不是CRM结果缓存，也不是服务端已读审计。

| 简报位置 | 接口/来源 | 当前口径 |
| --- | --- | --- |
| 组长逐人卡：昨日有效客资/目标 | `manager-dashboard?date=昨天` | 实际C02；要求max(手工/长期,阶段要求)；可靠未完红、完成/无需要求绿、未确认灰；月度结果不改整卡颜色 |
| 组员本人卡 | `personal-dashboard?date=昨天` | 同上；本人资料及日报私信/获客/派单 |
| 本月有效客资/成交与进度 | `member-progress`本月1日至昨天+WUSER目标 | 本月入职者在组长卡月目标置0；完成率差昨日时间进度超过5个百分点提示落后 |
| 连续未完成标记 | `yesterday-lead-completion` | 复用§4.1最近4天状态，**其目标可能与本卡不同** |
| 本月新建客户派单/实际派单 | `metrics/acquisition-direction?month&memberId` | 本月到昨天的C04/C03；历史月到月末；非本月建档量=两者差 |
| 获客方向 | 同上；组长末页加`scope=TEAM` | 以本期实际派单、一客一项目为母体；三大项/微整注射/其他的客户数、占总派单比例，降序；其他显示细分项目 |
| 团队末页已完成人数/名单 | lead-completion的COMPLETED行 | completed÷memberCount；含休假/无需要求人数在总人数内，不是“应考核人数达标率” |
| 团队末页有效客资/GMV进度 | 优先传入`teamSummary`，无则成员卡月值相加；TEAM目标优先，次用成员目标合计 | 当前teamSummary来自整月summary，**可能含今天**，与逐人卡截至昨天存在差异，不应笼统宣称末页也严格截至昨天 |
| 超管昨日总览 | `metrics/admin-yesterday-briefing` | 授权品牌范围内、昨天在期OPERATOR负责渠道并集；昨日C01/C02/C03/C07；日目标合计，休假目标0；总超管ALL、品牌超管固定自身品牌 |

超管简报的“品牌总览”**不是首页brand-summary全品牌渠道总量**：它由工作台已纳入OPERATOR映射渠道汇总，不覆盖未绑定/无工作台组员的品牌渠道。目标合计完成率也不是逐人达标人数比例。

交互门槛：组长每人停留约450ms记录看过，并到团队汇总后可退出；获客方向异步未返回不阻塞退出；请求失败或无成员允许进入工作台；手动打开可直接关闭。不是“一定要所有CRM查询成功才能进入”。

## 10. 数据中心、周报、月度与导出

### 10.1 分段请求与筛选

| 片区 | 接口 | 范围 |
| --- | --- | --- |
| 顶部8项汇总 | `metrics/data-center?...&summaryOnly=true` | brand/startDate/endDate/teamId/**userId**；组员强制自身，组长固定本组 |
| 明细表 | 同接口`rowsOnly=true` | 无团队筛选时逐团队，有团队时逐成员；受相同userId筛选 |
| 周报主体 | `metrics/weekly-report?...&section=week` | brand/startDate/endDate/teamId；无userId参数；组员由身份限定本人 |
| 月目标/月累计 | 同接口`section=month` | 截至endDate所在月1日→endDate；不是全区间跨月累计 |
| 项目占比及两项后段指标 | `metrics/weekly-report/projects` | 当前团队/品牌或组员本人，与周报期间一致；不含userId筛选 |

前端明确提示：组长/管理员选单成员，只改变上方汇总和下方明细；中间周报、月累计、项目仍是当前团队/品牌。5段各自加载/重试，220ms筛选防抖，旧条件响应废弃。

### 10.2 顶部/明细所有数值

顶部：总客户C01、有效客户C02、实际派单C03、派单机构C05、建档派单C04、成交客户C06、成交机构C09、成交金额C07。明细额外给memberCount、valid_rate=C02/C01、dispatch_rate=C03/C01、syncStatus/warning/syncedAt。

### 10.3 周报所有指标

| 展示 | 字段 | 来源/公式 |
| --- | --- | --- |
| 运营组员人数 | `week.memberCount` | W所选期间在期OPERATOR人数；CRM范围可含同范围组长，所以“经营分子/运营人数分母”要一起看 |
| 新增/离职/净增长 | `joined,left,netGrowth` | W入职/批准离职日落区间；净增=新增−离职 |
| 周私信 | `privateMessages` | W所选期日报求和；当前实现没有仅统计APPROVED的额外过滤 |
| 内容条数 | `contentCount` | 同期日报账号明细contentCount求和；空值按0累计 |
| 人均工作量 | `workloadPerMember` | (私信次数+内容条数)÷运营组员人数，不是“人均私信” |
| 本周客户/人均获客 | `totalCustomers,customersPerMember` | C01；C01÷运营人数 |
| 获客率 | 前端计算 | C01÷同期自填日报私信×100% |
| 本周有效/人均有效 | `validLeads,validPerMember` | C02；C02÷运营人数 |
| 有效率 | `validRate` | C02÷C01×100% |
| 实际派单/人均派单 | `dispatchCustomers,dispatchPerMember` | C03；C03÷运营人数 |
| 实际派单率 | `dispatchRate` | C03÷C01×100%，可超过100% |
| 成交金额/成交人数 | `gmv,dealCustomers` | C07/C06，不是项目行金额合计 |
| 派单成交率 | projects接口`dispatchDealRate` | 各归因项目dealCustomers之和÷各项目dispatchCustomers之和；即本期派单且成交/实际派单 |
| 客单价 | projects接口`averageOrderValue` | **该项目补充结果自身gmv÷自身deal_orders**；避免周月不同分母混除；无单为null |

主体周报`dealOrders/dispatchDealRate/averageOrderValue`先给null，不等待项目；后两项由项目接口独立补齐。项目失败不会把周报C01/C02/C07一并标无效。

### 10.4 月目标卡与项目表

- 两张目标卡：当月GMV目标、当月有效客资目标。组员取自身USER目标；单品牌无团队时优先BrandGoal；否则TEAM目标合计，再兜底OPERATOR USER目标合计。ALL不自动取单品牌BrandGoal相加。
- 月数据=结束日所在月1日至结束日，月进度=月累计÷月目标；周进度=所选区间实际÷月目标，是对月目标的贡献，不是周目标完成率。
- 派单项目：父类→细分/原始项目，人数/占比、成交客户/订单/GMV；以本期实际派单而非客户建档筛分母；无项目保留。`projectSyncStatus=PARTIAL`表示未绑定组员未覆盖，不能假装全员完整。

CSV：浏览器导出已加载明细行，字段为对象、成员数、总/有效客户、有效率、实际/建档派单、派单机构、派单率、成交客户/机构/金额。不是重新向CRM导出全量客户。当前按钮以汇总可靠且有行解锁，**并非逐行检查都可靠后才允许导出**，异常行及CSV转义边界见§20。

## 11. 日报、账号与核验

### 11.1 数据分别从哪里来

| 板块/字段 | 接口 | 来源 |
| --- | --- | --- |
| 账号档案：账号名、主页、平台、NORMAL/ABNORMAL | `GET /api/operating-accounts?userId` | WOperatingAccount；默认本人；账号不存在可从本人最近一次有明细的日报恢复档案 |
| 当日每账号私信、内容 | `GET /api/daily-reports?date`；写入`POST /api/daily-reports` | WDailyReport.accountDetails，不从CRM获客量推算 |
| 账号总数/正常数 | 日报`accountCount,activeAccounts` | 有明细时分别取行数和NORMAL数；这里可含支持的其他平台，**不等于管理看板只算正常抖音/小红书** |
| 总私信 | `privateMessages` | 有账号明细时取各行私信之和；不直接用运营账号读取接口返回的默认0 |
| 内容条数 | `accountDetails[].contentCount` | 本日自填，可空；不是历史累计内容数 |
| 客资/质量参考 | 指定日daily-reports附加`crmLeads,qualityRate` | crmLeads是该成员当日C01总客户；qualityRate=C01÷日报私信；不是有效客资率 |
| 证据与说明 | `evidenceUrl,evidenceNote`；`POST /api/evidence-files` | 自有证据文件和数据库元数据；仅授权本人/本组/管理员可读；图片/录音/PDF，单文件12MiB限制 |
| 首次/最后提交时间 | `createdAt,updatedAt` | 创建时保留首次时间；重提更新updatedAt，核验也更新updatedAt，不能把它永远当纯“组员最后提交” |
| 核验与意见 | `PATCH /api/daily-reports/:id/review` | PENDING、APPROVED、NEEDS补充；reviewerId/reviewedAt/reviewNote |

### 11.2 日期、保存与名单

- 默认今日填昨天；不许填今天/未来。可补本月昨天以前；每月1日仍允许昨天即上月末日；其它上月旧日限制。已APPROVED不可自行改，需管理退回。
- 明细支持抖音/小红书/闲鱼/视频号/其他；每行账号、主页、平台、非负有限数私信必验，内容空或非负；保存账号档案后写日报，返回成功才代表已提交。
- `GET daily-reports?date=all`是最近最多120条列表、不附逐日CRM；指定日最多100条并附CRM。不是全历史分页导出。
- “未交的人”不能只看日报列表，因为不存在日报就没有行；页面将授权成员名单/休假与所选日报对照生成未提交名单。核验下一位来自当前待处理队列，非CRM下一个客户。
- 日报提交成功≠已通过核验；重提会回PENDING。CRM查询失败不应影响日报写入/保存自身事实。

## 12. 管理跟进、任务、复盘与通知

### 12.1 管理工单

| 内容 | 接口/来源 | 当前规则 |
| --- | --- | --- |
| 本人/本组工单 | `GET /api/management-follow-ups?teamId` | WManagementFollowUp，附成员/管理者资料与关联任务；不需即时CRM才能读取已保存工单 |
| 建立工单 | `POST /api/management-follow-ups` | 组长、本组在职OPERATOR；须引用已保存的该维度有效预警状态；账号/私信目标最低floor(当前值)+1，话术效果最低当前+0.01；未来期限和动作说明必填 |
| 自动派任务 | 同一创建过程 | WTask，assigneeId、followUpId、改善动作、期限；不是在CRM建任务 |
| 组员提交结果 | `POST .../:id/submit` | submissionNote、证据、PENDING提交；不等于已验收或自动变绿 |
| 组长验收/退回 | `PATCH .../:id/review` | 通过GREEN并填resolvedAt；退回带意见，逾期RED/未逾期YELLOW |
| 自动达标 | 昨日manager-dashboard读取 | 值达到目标且样本可靠，或已批准/自动批准视为完成；PENDING提交可AUTO_APPROVED；CRM异常不以0或未知转绿 |
| 工单状态 | Wstatus | YELLOW跟进中、过期未完成RED、已完成GREEN，与数据预警的OBSERVING/RECOVERING不是同一枚举 |

`GET management-follow-ups/center`支持team/status/dimension/member筛选，返回工单+成员名+组长名+团队名+关联任务，且会先刷新各团队昨日管理看板；所以**中心整体刷新仍可能等CRM**，不能因创建/本人列表不依赖CRM就宣称所有跟进页面完全脱钩。

### 12.2 跟进中心与组长管理排行

| 指标 | 当前公式 |
| --- | --- |
| 工单总数/黄红绿/待验收 | W工单状态计数；GREEN且有resolvedAt计已完成 |
| 异常响应率 | 中心总览：管理状态handledCount合计÷alertCount合计；无检出总览给100%。排行：所选期事件有handledAt数÷检出事件数，无事件给0 |
| 红灯消除率 | 中心总览：redResolvedCount合计÷redCount合计；无红灯总览给100%。排行：所选期有redAt事件中已resolved比例，无红灯事件给0 |
| 按时完成率 | 已GREEN工单中resolvedAt≤dueAt比例 |
| 平均解决时长 | GREEN工单(解决−创建)小时平均，四舍五入1位 |
| 组长排行 | `management-follow-ups/manager-ranking?startDate&endDate`，取管理预警事件和工单；起点不早于组长上任/入职日，不把前任事件算新任成绩 |
| 样本等级 | 检出异常≥20充足、≥5有限、其余LOW；不是统计显著性证明 |

### 12.3 任务中心与干预效果

- `GET/POST /api/tasks`及`PATCH/DELETE /api/tasks/:id`；提交/通过/退回分别`PATCH .../:id/submit|approve|reject`。组员只本人，组长本组或分配给自身，管理员授权范围。
- 字段：标题、说明、成员、创建者、团队、截止、requiresApproval、status、submittedAt/completedAt、followUpId、diagnosisType、baselineMetric/baselineValue/baselineAt。计数基于W任务，不是CRM。
- 状态TODO→提交SUBMITTED或无需验收直接DONE→通过DONE/退回REJECTED；任务执行与管理工单业务对象分别保留关联。
- `GET metrics/intervention-effects`：最近最多8个有诊断类型/基线的任务。current取**任务基线所在月**当前CRM对应指标；change=current−baseline。增长IMPROVED，DONE已过3天但未增长RETRY，否则OBSERVING。不是实验因果效果；基线保存值是自有管理事实，不能拿它当实时源数据。

### 12.4 通知中心

`GET /api/notifications`，网页每60秒和打开时重读；红点=当前pending通知>0，**不是已读/未读消息数**，点击查看不直接清红点。

| 通知 | 来源 | pending/操作 |
| --- | --- | --- |
| 离职申请 | WLeaveRequest | PENDING；管理员范围内可通过/驳回；组长看本组申请状态 |
| 管理跟进分配 | WManagementFollowUp | 组员看本人未闭环目标/动作/期限，跳转任务/执行 |
| 跟进结果待验收 | 工单submissionStatus=PENDING | 组长/管理员打开跟进中心验收 |

目前没有全员通告发布接口、独立消息阅读回执或CRM业务变更推送；不能把规划中的通告功能写成已接入。

## 13. 学习地图与学习库

### 13.1 学习地图

| 板块/字段 | 接口/来源 | 计算 |
| --- | --- | --- |
| 阶段、课程、说明、内容、合格标准 | `GET learning/modules` | WLearningModule，启用且团队适用，sort排序；非CRM数据 |
| 学习完成标识 | WLearningProgress，模块列表合并 | 与本人moduleId匹配，不是读过网页就自动全部通过 |
| 课程作答/提交状态/反馈 | `POST learning/modules/:id/submit`、`GET learning/submissions` | WLearningSubmission；至少10字；组长/管理员审核，批准后写LearningProgress |
| 完成兼容入口 | `POST learning/modules/:id/complete` | 既有课程完成方式兼容；需看课程考核类型，不是学习库视频“播完”接口 |
| 管理课程 | `admin/learning/modules`的GET/POST/PATCH/DELETE | 总超管配置，删除会移除课程完成关系；不改变CRM |

### 13.2 学习库浏览/详情/合集

| 板块 | 接口/字段 | 规则 |
| --- | --- | --- |
| 分类/形式/范围/限额 | `GET learning-library/options` | 分类PRIVATE_MESSAGE私信分享、CONTENT_SHARING内容分享、DAILY_LEAD_TOP每日客资TOP、CONSULTATION_FEEDBACK咨询反馈；形式TEXT/IMAGE_TEXT/VIDEO；给canReview、canManageCollections等 |
| 瀑布资料列表 | `GET learning-library/resources?q&category&form&scope&collectionId` | W资源元数据及已发布版本；搜索标题/摘要/标签；默认发布时间倒序；实现先取最近更新的最多300条再过滤，total是本次可见过滤结果，不是无限历史总数 |
| 收藏 | `POST/DELETE learning-library/resources/:id/favorite` | W本人favorite关系；个人收藏不是学习完成率，不上传CRM |
| 合集 | `GET learning-library/collections` | 元数据、封面短期读URL、读者有权限的条目数；最多100合集、单合集读取至60资料，sort/位置排序 |
| 资料详情 | `GET learning-library/resources/:id` | title/summary/tags/category/form/statisticDate/作者团队/版本/发布时间；bodyUrl、coverUrl、media[].url/mimeType是短期授权对象地址 |
| 正文/图/视频播放 | 浏览器按授权URL向OSS读 | 正文/图片/视频对象在OSS，数据库存对象key、元数据及版本关系；不是从CRM流式拉视频 |
| 显示版本 | publishedRevisionId、工作revision | 作者/审核者可看到工作稿；其他读者看已发布稿，改版待审仍可读旧已发布版本；归档撤下 |

权限：总超管可两品牌及SHARED；其他角色读自身品牌+SHARED。非总超管不显示另一品牌名称；SHARED等范围用适当中性标签。品牌超管审自身品牌且不能自审；总超管投稿可直接发布/硬删除未命名资料；普通作者可编辑自身，已发布通过新revision改版。

### 13.3 投稿、上传、审核与删除

- 新稿`POST resources`；修改`PATCH resources/:id`；已发布开新版本`POST .../:id/revisions`；提交`POST .../:id/submit`；审核`PATCH admin/learning-library/resources/:id/review`；归档`POST .../:id/archive`；总超管硬删`DELETE admin/learning-library/resources/:id`。
- 上传流程：`POST .../:id/uploads`申请单对象授权→浏览器PUT直传OSS→`POST .../:id/uploads/complete`完成校验/关联→保存/提交；正文也按对象存储，不把完整正文塞进CRM。
- 默认上限：12图片、单图10MiB；1个MP4、单视频300MiB；正文30000字符；可由服务器私密配置调整，**本文不读取线上实际值**。视频时长本身不限；每次上传还校验稿件形式、文件类型、对象大小、完成状态。
- 提交要求标题/分类/形式/问题摘要/正文；图文须有图，视频须有视频；DAILY_LEAD_TOP还需statisticDate。TOP资料是作者分享，不是自动生成的CRM实时排名。
- 合集维护`POST/PATCH/DELETE admin/learning-library/collections`，字段brandScope/title/description/coverKey/resourceIds/sort，成员可见条目仍二次校权。
- 页面不展示“审核与操作记录”，但LearningResourceAudit和AuditLog仍保留。**隐藏审计UI不等于删除后台审计数据**。

## 14. 团队成员、人事、休假

| 板块 | 接口/存储 | 字段/口径 |
| --- | --- | --- |
| 团队/成员目录 | `GET teams,members` | WTeam/Member；姓名、登录名、角色、团队、品牌、active、入职/来源、离职日、模块权限、CRM员工ID；不是从CRM自动多加一个工作台成员 |
| 新建/修改/删除 | `admin/teams`、`admin/members` | 工作台管理写入，不改CRM原员工/渠道 |
| CRM绑定 | 成员`crmEmployeeId`+后台员工查询 | ID只是关联取数，不是密码；没有关联渠道则返回明确原因，不自动用同姓名猜归属 |
| 入职日/来源 | `joinedAt,joinedAtSource` | 管理设置或同步员工建档create_time；同步入口会更新并保存工作台资料；员工建档日并不保证等于企业微信人事入职日 |
| 在职人数/新增/离职 | 成员状态/入职/leftAt，界面选择的月份 | 当前人数看active与LEFT；期间人事统计看日期重叠；不同页面是否含组长按各段定义，不存在统一“所有人数”分母 |
| 离职申请 | `POST admin/members/:id/leave-requests` | 组长申请本组在职OPERATOR，leaveDate不得早于入职；提醒与企业微信离职日期一致，**没有企微自动校验接口** |
| 离职审批 | `GET admin/leave-requests`；`PATCH .../:id` | 总/品牌管理员按范围批准后active=false、LEFT、leftAt生效并使旧会话版本失效；未批准仍是待审批，不等于已离职 |
| 休假排班 | `GET/POST/DELETE member-vacations` | WMemberVacation含memberId/startDate/endDate/note/createdBy；组长点击成员+本周日期，本质写日期范围；不向CRM写休假 |
| 休假联动 | 完成度/管理名单/核验对照 | 休假不计客资未完成、连续未完/应填报异常，CRM实际产出保留；简报及今日目标的联动差异见§20 |
| 批量模块权限 | `POST admin/members/batch-permissions` | Wpermissions；普通角色首页/导航覆盖配置，管理功能与首页卡分开，不把权限编码当经营指标 |

## 15. 目标管理与指标配置

| 板块 | 读取/写入 | 数据与口径 |
| --- | --- | --- |
| 指标定义 | `GET metric-definitions`；`POST/PATCH admin/metric-definitions` | code/name/unit/enabled等W配置；增加一个定义不代表CRM已提供同code数值 |
| 月团队/个人目标 | `GET goals?month|all`；`POST admin/goals`批量；`PATCH/DELETE admin/goals/:id` | month、scope=TEAM/USER、teamId/userId、metricCode、target；批量targetIds×metricTargets，按月/人/指标更新或新增 |
| 品牌月目标 | `GET admin/brand-goals?month&brand`、`POST admin/brand-goals/batch` | 有效客资/派单/GMV；ALL与单品牌分别存；不由CRM或月进度反推目标 |
| 日目标列表 | `GET daily-goals?date|all` | 指定日优先LONG_TERM；与阶段最低要求合成有效目标；date=all列已保存配置，不等于系统为所有天展开的目标 |
| 批量日目标区间 | `POST daily-goals/batch` | targetIds、target、startDate/endDate或date=LONG_TERM；首尾均含，跨度差≤30天，即最多31个自然日；每人每日一条，更新已存在条目 |
| 阶段最低值 | `onboardingLeadTarget` | 北京时间入职日算第1天；1—7天0、8—14天2、15天起4；具体日期批量不能低于当日阶段底线；长期配置在读取时取max |

组长可为本组及自身设置允许的目标，管理员按品牌/团队范围；组员只看自己。月目标编辑/删除等细项接口有各自角色限制，不把“能打开目标页”当全部写权限。

## 16. 应用、流程、设置、运行保障与账号

| 板块 | 接口/来源 | 说明 |
| --- | --- | --- |
| 应用卡/分类/跳转/嵌入 | `GET apps`，`admin/apps` CRUD | WRegisteredApp：名称、分类、说明、URL、打开方式、团队适用、启用、排序；不统计工具里客户记录 |
| 作战流程/完成门槛 | `GET battle-steps`，`admin/battle-steps` CRUD | WBattleStep：completionType、metricCode、threshold、actionType/appId、sort/teamIds/enabled；CRM指标只提供执行判据 |
| 平台设置 | `/settings`使用上述管理接口 | 应用/团队/成员/指标等管理元数据，不是一条独立“后台数据接口” |
| API/数据库健康 | `GET admin/operations` | API服务本身状态；数据库SELECT1耗时与配置类数量；不是CRM业务查询耗时 |
| CRM网关健康 | operations中`services.crm` | 网关health检查本地配置/就绪；**healthy不代表某品牌数据对账正确或性能达标** |
| 自动备份/巡检 | 同接口`backup,monitor` | 服务器状态JSON文件读入的执行时刻、状态、大小/保留期；页面60秒刷新；默认文案每日03:30/14天等，不在本轮重新确认计划实际运行 |
| 操作日志 | `auditLogs` | W最近100条AuditLog，操作人/动作/对象/时间；不是CRM操作审计全量 |
| 登录/个人资料 | `POST auth/login`、`GET me` | 工作台本地账号；登录名移除空白；口令不作为CRM关联ID。会话不在本文记录 |
| 自助修改密码 | `POST auth/change-password` | 已登录各角色均可，当前密码校验+新密码至少8字符；成功刷新会话版本。管理员重置走`POST admin/members/:id/reset-password` |
| PWA/安装/更新 | 浏览器与静态资源 | 不调用CRM；发布版本/静态缓存策略不同于经营数据刷新 |

运行保障只对总超管开放；品牌管理员不因是“子超管”自动获得服务器运维权限。

## 17. 派单成交参考计算器

当前已挂路由的是`/dispatch-reference`；**不是**历史`SalesForecastPage.tsx`里所有V2快照界面都仍可访问。当前Nest注册ApiController和DispatchReferenceController，没有注册历史SalesForecast控制器。

唯一当前读取：`GET /api/dispatch-reference/model`。服务端读已有固定模型JSON并验证结构，不在页面打开时实时扫描CRM历史；没有模型或校验失败明确不可用，不编造金额。只开放对应品牌参数及授权角色；不读取/展示另一品牌模型。

| 具体数据 | 模型/输入字段 | 口径 |
| --- | --- | --- |
| 项目父类/子项目 | `projects[].name,parent,level` | 固定模型定义；用户选择项目，不是自动代入当前个人派单结构 |
| 派单人数 | 用户手输`customers` | 0—1000000整数；输入应是首次派到该项目的去重人数；父类内跨子项目客户去重，跨项目预估不可随意相加 |
| 训练范围/生成时刻 | `trainingStart,cutoffExclusive,generatedAt,modelVersion` | 固定一年历史训练窗，只纳入已观察满60天的成熟样本；不是“到今天实时”的参数 |
| 前30天/第31—60天金额 | `customers×windows[].rate×ticket` | rate=该时段成交客户÷成熟派单样本；ticket=该时段金额÷成交客户，**这是按客户而非按订单的参数** |
| 复购贡献 | `customers×repeatPerCustomer` | 已包含在总金额内，不额外再加一次；第2个月人数与第1月可能重叠，不能加成去重成交人数 |
| 两月累计 | 两个窗口金额相加 | 数学均值，不是保底/承诺；包含客户派单后的有效成交，不强制成交项目同名 |
| 60天成交人数/再次购买率 | `buyers60,repeatBuyers60,repeatRate60` | 再次购买人数÷60天成交人数；不是CRM“老客”标签比例 |
| 首次成交周期均值/中位数 | `meanCycleDays,medianCycleDays` | 仅60天内已成交者样本，不代表未成交者未来周期 |
| 样本与回测 | `samples,backtest.months/results[].wape,bias` | WAPE=各回测月绝对误差合计÷实际金额合计；不是单月百分比简单平均 |
| 是否输出/如何展示 | `reliabilityProfile` | 当前项目须SELF、自身≥100成熟派单且≥10成交才给金额；≥5回测月且累计WAPE<0.5才REFERENCE，否则DIRECTIONAL；父类回退不能冒充子项目可靠预测 |

历史SalesForecastSnapshot/Run/Backtest表、旧页面文件或服务端`forecast-model.json`文件存在，不代表当前页面仍使用这些路径。此文不读取任何线上模型具体参数，也不把规划中的Top10对标模板写成已实现。

## 18. 工作台→网关→开放平台接口

### 18.1 工作台内部网关

以下不是给浏览器或第三方直接访问的公网CRM接口，具体主机与认证值不在文档里。

| 内部接口 | 调用方/返回 |
| --- | --- |
| `GET /health` | 服务就绪/来源；不触发CRM全量业务查询 |
| `POST /v1/employees` | 员工ID→建档日期，用于入职来源同步 |
| `POST /v1/query` | 一范围C01—C10摘要；工作台内部filters/query格式不是开放平台外部协议 |
| `POST /v1/query-batch` | 多范围摘要，按项返回成功/失败；在单次请求内复用已覆盖日期/同ID数据 |
| `POST /v1/historical-summary` | 指定历史起止、品牌、员工范围摘要 |
| `POST /v1/historical-summary-batch` | 多成员独立历史窗，供历史价值 |
| `POST /v1/dispatch-projects` | 周报项目轻量路径，返回派单项目、当前有效单数与GMV；不加载无关机构/成交项目分类 |
| `POST /v1/deep-dive` | 完整派单/成交项目、机构类别、周期与顶层成交事实 |
| `POST /v1/recent-deals` | 本月最近若干有效单；先按现行scope/时间读取再倒序截N，不是源端原生top-N |

### 18.2 现行开放平台对象与字段

公共前缀`/api/open/crm/v1`，以下实际读取均为POST。direct采用当前顶层字段协议、字符串长ID、游标after/limit；不向开放平台发送旧filters/properties。

| 出口 | 所用主要字段/关联 | 供哪些板块 |
| --- | --- | --- |
| `/customers/search` | customer_id/channel_id/create_time/customer_type/update_time/del_flag | C01/C02、当前客户渠道归属、建档派单交集 |
| `/dispatches/search` | dispatch_id/customer_id/create_time/org_id、内嵌customer和items | C03/C04/C05/C10、项目归因、周期 |
| `/deals/search` | deal_id/customer_id/dispatch_id/org_id/amount/deal_status/transaction_type/deal_date/create_time、内嵌customer/items | C06—C10、项目金额、周期、近期成交 |
| 派单内嵌`items` | item_id/dispatch_id/data_id/data_type/create_time/del_flag | 首个派单项目；不再调用已撤`dispatch-items/search` |
| 成交内嵌`items` | item_id/deal_id/data_id/data_type/amount/create_time/del_flag | 成交项目分摊；不再调用已撤`deal-items/search` |
| `/employees/search` | 员工ID/create_time、managed_channels或兼容IDs | 绑定负责渠道与入职日期；不是用员工姓名猜客户 |
| `/channels/search`、`/channel-types/tree` | channel_id/channel_name/channel_type_id与分类路径/父级/删除标记 | 品牌范围、负责渠道与品牌求交集 |
| `/projects/search`、`/project-types/tree` | 项目ID/名称/类型与分类路径 | 项目名称还原；经营大类另由工作台名称规则归并 |
| `/organizations/search`、`/organization-types/tree` | 机构ID/名称/类型与分类路径 | 近期机构名、深层机构分类；不是城市统计出口 |

平台现有统计中，**真正用于当前业务的只有历史派单人数的**`/aggregates/performance`和`/aggregates/performance/batch`：仅授权员工负责渠道、品牌交集、启用状态等可证明等价时使用`dispatch_customer_count`，前后复核关联。历史GMV仍按客户当前渠道和原有效主单规则查询，不直接改为保存业绩轴统计。

`/aggregates/performance/search`、`/aggregates/performance-series`、`/analytics/people/search`、`/analytics/details`、`/aggregates/acquisition-funnel`虽已在平台开放/小样本验证过，不等于当前首页/周报/项目全部已使用；平台漏斗批次转化也不替代本期有效客资。`lead_count`语义是建档客户数，不是私信条数。

## 19. 加载、刷新、异常与保存边界

| 行为 | 当前实现 |
| --- | --- |
| 直查与重试 | CRM经营按需查询，direct不保存服务端完成结果，TTL=0；同优先级/品牌/成员集合/等价日期窗只共享在途请求；失败释放，手动重试重新查询。API direct不会自动重扫3遍 |
| 页面刷新 | useWorkspace可见页面约5分钟一次/回到可见时按间隔检查；模块自己另有请求、手动刷新。这个刷新间隔不是开放平台每5分钟同步，也不是所有页面定时刷新承诺 |
| 独立加载 | 首页摘要、名单、目标、任务/日报独立；周报/月份/项目/明细分段；参考/历史/深层按需读取，不等待它们才展示快速名单 |
| 限流 | 网关4路经营准入、2路统计在途、单查询40秒/200页预算；已知path至少0.3秒，共用≤200/滚动分钟保守总额；未知path及慢于60秒配置保守串行；429冷却有范围区分 |
| 基础可信条件 | 同时检查syncStatus、warning、绑定、当前筛选匹配；SUCCESS但带warning/values空不是“所有数值确定为0” |
| 异常显示 | 主汇总/目标/项目以`—`、待绑定、待确认及具体错误提示；PARTIAL说明覆盖不足；不能把“HTTP200但error”当成功 |
| 时间字段 | syncedAt常为查询完成时间；dataAsOf才可能表示源截至；缓存有效期为当前direct即刻过期；品牌简报脚注旧“五分钟更新”不是源实时性证明 |
| W数据保存 | 账号、日报、目标、休假、人事、任务、学习、预警/工单/复盘在自有数据库；配置JSON恢复文件≠CRM全量镜像 |
| 衍生业务保存 | 成长EffectivenessSnapshot、管理预警事件/工单基线、诊断任务基线确实会保存CRM衍生值；不是所有包含CRM数值的东西都完成即销毁 |
| 历史回滚遗留 | legacy镜像/历史价值缓存代码和表仍在，但当前direct不用它们提供普通经营结果；不得在文档里把遗留结构写成当前必需同步链路 |
| 静态/资料缓存 | 哈希JS/CSS缓存、HTML/PWA更新策略、OSS授权URL/视频传输与CRM数据缓存是三件事；不能混写为“缓存CRM” |

未知不补0是产品规则，但仍有次要接口内部`??0`或catch→[]，下表如实列出；本文没有顺手修复或对线上现象作未经验证的结论。

## 20. 已确认的口径差异与核对注意事项

下面均为**代码可确认的现状**；不是本轮新改动，也不代表已逐账号在生产复现。需要修改应另行确认/实施，不会在“整理说明并push”中悄悄改业务结果。

| 编号 | 差异/边界 | 影响 |
| --- | --- | --- |
| D01 | 昨日完成度只用0/2/4阶段目标；管理看板/简报/个人目标取max(阶段,手工) | 手工日目标更高时，同一人不同块可一个达标一个未达标；首周提示不等于后端必然忽略手工高目标 |
| D02 | 休假已影响完成度和管理灯；简报逐人tone及移动日完成灯未直接用onLeave跳过，目标仍可能>0 | 排班后的简报红卡可能与首页休假状态不一致 |
| D03 | 简报逐人成绩月累计到昨天，团队末页优先用传入完整月摘要 | 团队末页可能混入今天，不是严格同一结算截点 |
| D04 | 团队目标/品牌摘要渠道并集；成员进度表“合计”按个人行相加 | 共管渠道使表合计与团队卡不同，不必然是接口漏数 |
| D05 | 品牌首页用全部品牌渠道；超管昨日简报只用纳入的OPERATOR绑定渠道 | 名字都叫品牌数据，但覆盖不同；简报unbound当前用“成员数−去重员工ID数”，重复绑定也会抬高该提示人数 |
| D06 | 档案账号是当前值；日报账号是所选日快照；管理只计NORMAL抖音/小红书 | 不同表账号数不同可能合理，不能按同一字段名硬对账 |
| D07 | 周报工作量分母只OPERATOR；CRM范围可含组长；不同页面目标优先级不同 | 人均或目标完成率需连同分子/分母/范围看 |
| D08 | 经营“客单价”实际GMV÷订单；固定模型ticket按成交客户 | 二者数值不同不能直接说模型或经营表错误，应明确每单/每客户 |
| D09 | 四种周期母体/起点不同；成交项目items可能重复加周期；近期未知cycle归0 | 均值/样本不能全站直接互比，脚注有待统一 |
| D10 | recent-deals失败catch返回[]，项目名固定“请在数据中心查看” | 空列表不必然本月无成交，不能承诺近期卡包含真实项目明细 |
| D11 | 一些成长/排行/趋势/干预接口内部把缺值转0；成长分也未一律排除未知样本后再算 | 必须结合syncStatus，不把次要卡的0/分数当已确认CRM考核；某些状态未逐成员完整携带需后续治理 |
| D12 | 数据中心CSV仅以汇总可靠、有明细解锁，未逐行检查；join(',')无完整字段转义 | 导出可能带不可确认行或逗号/换行字段错列，不等同严格对账文件 |
| D13 | 学习库最多300候选再过滤、合集/日报有限条数 | 页面total/空结果不是整个系统无限历史总量；不能承诺已全量分页 |
| D14 | 当前成长快照与管理业务基线会落库 | “不保存CRM数据”的口头表述应拆成“不维护CRM明细镜像/经营结果缓存”和“保存必要衍生管理历史”后明确边界 |
| D15 | 部分公共管理读取（如规则、复盘）未像经营接口一样逐条套品牌过滤 | 文档不冒充已完成全接口权限审计；若要保证所有管理元数据不泄露范围，需单独复核这些入口 |
| D16 | UI功能权限和后端数据角色/范围是两层 | 隐藏一个模块不等于其所有API被该模块编码禁用；不能将可见性配置当全接口数据授权证明 |

已明确但不算bug的区别：数据中心单成员筛选不改变中部周报（页面有说明）；成员/机构跨分组可能重叠；本月实际派单可多于本月有效客户；简报“已看过”不是后台学习/日报审核完成。

## 21. 源码定位

以下相对链接在GitHub可直接查看；定位以函数/组件名为主，行号会随更新变化。

| 说明范围 | 核对来源 |
| --- | --- |
| 角色、路由与全部板块挂载 | [App.tsx](../../../../apps/web/src/App.tsx)、[可见模块](../../../../apps/web/src/app/access.ts)、[后端控制器](../../../../apps/api/src/main.ts) |
| 昨日完成度/阶段最低值 | [完成度纯逻辑](../../../../apps/api/src/yesterday-lead-completion.ts)、[阶段要求](../../../../apps/api/src/onboarding-lead-target.ts)、[展示卡](../../../../apps/web/src/features/manager/ManagerYesterdayLeadCompletion.tsx) |
| 管理灯、趋势、基准 | [alert-status](../../../../apps/api/src/alert-status.ts)、[dashboard-status](../../../../apps/api/src/dashboard-status.ts)、[读取/规则](../../../../apps/api/src/crm-read-plan.ts)、[参考](../../../../apps/api/src/personal-benchmark.ts)、[快速名单](../../../../apps/api/src/manager-records.ts) |
| 团队/成员目标与历史价值 | [TeamGoalsBoard](../../../../apps/web/src/features/goals/TeamGoalsBoard.tsx)、[MemberProgressPanel](../../../../apps/web/src/features/goals/MemberProgressPanel.tsx)、[进度公式](../../../../apps/web/src/goal-progress.ts)、[历史价值](../../../../apps/api/src/historical-dispatch-value.ts) |
| 成交与周期 | [SalesBoard](../../../../apps/web/src/features/sales/SalesBoard.tsx)、[对比日期](../../../../apps/api/src/sales-period.ts)、[Metrics.deep_dive/_cycle](../../../../services/crm-gateway/app.py) |
| 周报/归并/方向 | [weekly-report](../../../../apps/api/src/weekly-report.ts)、[分段读取](../../../../apps/web/src/features/data-center/section-reads.ts)、[简报](../../../../apps/web/src/features/daily-briefing/MobileDailyBriefing.tsx) |
| 日报日期/提交/存储 | [日期限制](../../../../apps/api/src/report-date-policy.ts)、[存储](../../../../apps/api/src/store.ts)、[数据模型](../../../../apps/api/prisma/schema.prisma) |
| 学习库 | [状态/可见性](../../../../apps/api/src/learning-library/visibility.ts)、[上传策略](../../../../apps/api/src/learning-library/upload-policy.ts)、[前端](../../../../apps/web/src/features/learning-library/LearningLibraryPage.tsx) |
| 固定模型 | [当前读取控制器](../../../../apps/api/src/dispatch-reference/api.ts)、[模型校验](../../../../apps/api/src/dispatch-reference/model.ts)、[前端公式/可信度](../../../../apps/web/src/features/dispatch-reference/reference-model.ts) |
| CRM真实查询 | [字段映射](../../../../apps/api/src/crm-gateway.ts)、[SearchSource](../../../../services/crm-gateway/search_query.py)、[统计等价条件](../../../../services/crm-gateway/statistics_query.py)、[渠道/业务聚合](../../../../services/crm-gateway/app.py) |

本轮不修改上述业务实现。新平台接口需求与这里的“现状字典”用途不同：需求单用于对方交付，本文用于你逐块核对现有产品。
