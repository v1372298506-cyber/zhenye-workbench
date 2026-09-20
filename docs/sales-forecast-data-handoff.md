# 成交模型预估 V2：数据下载与 Agent 交接清单

状态：供数据导出与开发交接使用。本文只描述需要交付的数据，不包含任何数据库密码、连接地址或密钥。

更新日期：2026-09-20

## 1. 最推荐的交付方式

请优先让数据同事导出 3 份已经整理好的 CSV，而不是把整库交给 Agent。这样字段少、隐私风险低，也最容易对账。

### 1.1 `forecast_dispatch_cohorts.csv`：派单队列

一行代表一位客户在一个月份最终归属的一次派单。客户在同一基准月只能出现一次；如当月有多条派单，保留当月最早有效派单记录的首个项目。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `brand_code` | 是 | 只允许 `ZHENYAN` 或 `YEMEI` |
| `crm_employee_id` | 是 | 客户对应运营的 CRM 员工 ID |
| `customer_key` | 是 | 客户 ID 的稳定脱敏值，同一客户跨文件必须保持一致 |
| `dispatch_id` | 是 | 派单记录 ID，可做稳定脱敏，但必须能与成交表关联 |
| `dispatch_created_at` | 是 | 派单记录创建时间，北京时间 |
| `dispatch_month` | 是 | `YYYY-MM`，由派单创建时间计算 |
| `customer_created_at` | 是 | 客户建档时间，北京时间 |
| `project_name_raw` | 是 | CRM 原始派单项目名 |
| `project_parent_name` | 是 | 工作台归并后的父项目；无法识别填“未标记项目” |
| `project_group` | 是 | `三大项`、`微整注射`、`其他`或`未标记项目` |
| `organization_id` | 否 | 派单承接机构 ID |
| `city_name` | 否 | 承接机构所在城市；无法确认留空，不得用客户城市猜测 |

### 1.2 `forecast_deals.csv`：有效成交

一行代表一笔有效成交。需要保留客户的所有有效成交，才能区分首次成交与复购。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `brand_code` | 是 | 只允许 `ZHENYAN` 或 `YEMEI` |
| `crm_employee_id` | 是 | 成交客户对应运营的 CRM 员工 ID |
| `customer_key` | 是 | 与派单文件完全一致的稳定脱敏客户键 |
| `deal_id` | 是 | 成交记录 ID，可做稳定脱敏 |
| `linked_dispatch_id` | 否 | CRM 成交关联的派单 ID；没有则留空 |
| `deal_created_at` | 是 | 成交记录创建时间，北京时间 |
| `deal_date` | 是 | 业务成交日期，北京时间日期 |
| `amount` | 是 | 该笔有效成交金额，数字格式，不带货币符号 |
| `deal_status` | 是 | CRM 原始成交状态 |
| `transaction_type` | 是 | CRM 原始交易类型 |
| `deal_project_name_raw` | 否 | 成交项目原始名称，仅用于核验，不用于决定派单归属项目 |
| `organization_id` | 否 | 成交机构 ID，仅用于核验 |

有效成交应与现有 OA 口径一致：排除已删除、已取消、测试客户、无效交易和金额不大于 0 的记录。不要在导出时只保留首次成交，否则无法计算复购。

### 1.3 `forecast_members.csv`：人员与品牌归属

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `crm_employee_id` | 是 | CRM 员工 ID |
| `member_name` | 是 | 用于同品牌 Top10 真实姓名展示 |
| `brand_code` | 是 | `ZHENYAN` 或 `YEMEI`，不能同时归入两个品牌 |
| `channel_id` | 是 | 员工负责的 CRM 渠道 ID；一人多渠道时可多行 |
| `employment_status` | 否 | 在职、离职或未知 |
| `left_at` | 否 | 离职日期；历史 Top10 需要标注“历史标杆” |

如果数据同事能准确产出以上 3 份文件，后续 Agent 不需要接触 CRM 数据库，也不需要拿到任何连接信息。

## 2. 无法预整理时的原始表导出方案

如果暂时无法生成上述 3 份整理表，可按下面清单导出最小原始字段。表名按当前 CRM 数据源描述；实际导出页面名称不同也可以，只要字段含义一致。

| 文件 | 当前来源 | 必需字段 |
| --- | --- | --- |
| `customers.csv` | `ods.customer` | `id`、`channel_id`、`create_time`、`customer_type`、`tenant_id`、`del_flag` |
| `dispatches.csv` | `ods.customer_dispatch` | `id`、`customer_id`、`create_time`、承接机构 ID（若该表具备）、`tenant_id`、`del_flag` |
| `dispatch_items.csv` | `ods.dispatch_item` | `id`、`dispatch_id`、`data_type`、`data_id`、`tenant_id`、`del_flag` |
| `projects.csv` | `ods.project` | `id`、`project_name`、`tenant_id`、`del_flag` |
| `project_types.csv` | `ods.project_type` | `id`、`type_name`、`tenant_id`、`del_flag` |
| `deals.csv` | `ods.customer_deal` | `id`、`customer_id`、`dispatch_id`、`create_time`、`deal_date`、`amount`、`org_id`、`deal_status`、`transaction_type`、`tenant_id`、`del_flag` |
| `deal_items.csv` | `ods.customer_deal_item` | `id`、`deal_id`、`data_type`、`data_id`、`amount`、`tenant_id`、`del_flag` |
| `organizations.csv` | `ods.organization` | `id`、`org_name`、城市字段、`del_flag` |
| `channels.csv` | `ods.channel` | `id`、`channel_name`、`enable_flag`、`del_flag` |
| `channel_managers.csv` | `channel_manager` | `user_id`、`channel_id`、`tenant_id`、`del_flag` |
| `crm_employees.csv` | `sys_user` | `id`、员工显示姓名、`create_time`、在离职状态与离职日期（如有）、`del_flag` |

注意：承接机构城市和 CRM 员工姓名的具体数据库列名，当前工作台没有依赖，导出人员应按 CRM 实际字段选择。若 CRM 中确实没有可靠城市或离职日期，字段可以留空，Agent 必须显示“城市待确认”或“状态未知”，不能猜测。

## 3. 时间范围与数据截止规则

- 导出 CRM 建立以来的全部可靠历史，截止到最近一个已结束自然月的最后一天 23:59:59。
- 时间统一使用北京时间 `Asia/Shanghai`，格式为 `YYYY-MM-DD HH:mm:ss`。
- 若全量历史过大，最低应提供最近 24 个完整月；少于 12 个成熟月时只能先做验证版。
- 预测第 1 个月成交时，只能使用已经完整观察过后续 1 个月的历史派单队列。
- 预测第 2 个月成交时，只能使用已经完整观察过后续 2 个月的历史派单队列。
- 数据截止月前 1—2 个月的未成熟队列可以交付，但不能被当作“未成交样本”。

## 4. 绝对不要下载或交付的内容

- 客户姓名、手机号、微信号、身份证、详细地址；
- 私信内容、聊天记录、病历、图片、录音、视频和备注全文；
- 数据库地址、端口、账号、密码、连接字符串；
- 网关 Token、`.env`、SSH 私钥、PEM 文件和服务器配置；
- 与成交预测无关的整库备份。

客户关联只需要稳定的 `customer_key`。建议由数据同事使用带私密盐值的哈希生成；盐值不要交给 Agent。相同原始客户 ID 在所有文件中必须生成相同的脱敏值，否则无法关联派单和成交。

## 5. 文件格式与打包方式

- 首选 CSV，UTF-8 编码，第一行为英文列名，逗号分隔；大文件也可使用 Parquet。
- 不建议 Excel：行数限制、日期自动转换和金额格式容易导致数据失真。
- 空值保持为空，不要用 `0`、`-`、`未知`代替时间、ID或金额的缺失值。
- 金额使用纯数字并保留原始小数，不要带千位分隔符或“元”。
- 建议目录名：`sales-forecast-source-YYYYMMDD/`。
- 打包为加密压缩包：`sales-forecast-source-YYYYMMDD.zip`，压缩包密码通过另一条安全通道发送。
- 同时提供 `manifest.json` 和 `SHA256SUMS.txt`，用于确认数据截止时间、文件数量与文件完整性。

`manifest.json` 至少包含：

```json
{
  "exported_at": "2026-09-20 18:00:00",
  "timezone": "Asia/Shanghai",
  "source_cutoff": "2026-08-31 23:59:59",
  "brands": ["ZHENYAN", "YEMEI"],
  "files": [
    {"name": "forecast_dispatch_cohorts.csv", "rows": 0},
    {"name": "forecast_deals.csv", "rows": 0},
    {"name": "forecast_members.csv", "rows": 0}
  ]
}
```

## 6. 必须同时给出的对账表

请再提供一份 `control_totals.csv`。每个品牌、每个自然月一行，至少包含：

| 字段 | 说明 |
| --- | --- |
| `brand_code` | 品牌 |
| `month` | 自然月 |
| `customer_count` | 建档去重客户数 |
| `dispatch_customer_count` | 实际派单去重客户数 |
| `dispatch_record_count` | 派单记录数 |
| `dispatch_customer_with_project_count` | 已识别派单项目的去重客户数 |
| `dispatch_customer_without_project_count` | 未识别项目的去重客户数 |
| `deal_customer_count` | 有效成交去重客户数 |
| `deal_order_count` | 有效成交单数 |
| `deal_amount_sum` | 有效成交金额合计 |
| `excluded_cancelled_deal_count` | 被排除的取消成交数 |
| `excluded_deleted_count` | 被排除的删除记录数 |
| `excluded_test_customer_count` | 被排除的测试客户数 |

这些总数应能与 CRM OA 同月份、同品牌页面核对。帧颜与野美必须分别对账，不能只提供两个品牌合计数。若存在差异，请在 `README.txt` 中写明差异月份、差异值和已知原因。

## 7. 数据存放建议

### 7.1 本次交给 Agent

建议放在工作台代码仓库之外，例如：

```text
/Users/vseven/Documents/帧颜/secure-data/sales-forecast-v2/2026-09-20/
```

原始数据不得复制到 `workbench/` 或任何 Git worktree，不得提交到 GitHub。Agent 只从上述本地路径读取，输出脱敏后的校验报告和聚合模型快照。

### 7.2 长期保存

- 原始明细：保存在本地加密目录，或放入独立的阿里云 OSS 私有桶；开启服务端加密、最小权限、访问日志和生命周期清理，不开放公网匿名访问。
- 工作台服务器：只保存已经聚合的“品牌 × 项目 × 成熟月份”参数、回测结果和模型版本，不保存客户明细文件。
- 网页端：只能读取聚合结果，不能下载原始客户级数据。
- 每次模型更新保留 `source_cutoff`、模型版本、参数来源和对账结果，便于追溯。

## 8. Agent 收到数据后的验收顺序

1. 验证压缩包校验值和 `manifest.json`。
2. 检查两个品牌是否严格隔离、员工是否只归属一个品牌。
3. 检查客户键是否能跨派单与成交文件稳定关联。
4. 按客户和月份重做派单去重及唯一项目归属。
5. 将月度总数与 `control_totals.csv`、CRM OA 对账。
6. 检查成熟周期，避免把尚未走完 M+1/M+2 的客户算作未成交。
7. 生成项目成交率、成交客户客单价、成交周期、复购参数和滚动回测。
8. 只有对账通过后，才生成供工作台使用的聚合模型快照。

## 9. 最小可交付包

如果时间紧，本次先交下面 6 个文件即可启动开发：

```text
forecast_dispatch_cohorts.csv
forecast_deals.csv
forecast_members.csv
control_totals.csv
manifest.json
README.txt
```

其中最关键的是：客户稳定脱敏键、派单创建时间、唯一派单项目、有效成交时间与金额、CRM 员工 ID、品牌，以及按品牌按月的对账总数。缺少其中任何一项，成交模型都不能被标记为可靠预估。
