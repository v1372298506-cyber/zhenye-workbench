# CRM 数据网关接入契约

工作台的数据来源为 `taoxi-project/llm_auto_report` 所定义的 ClickHouse / MySQL 业务口径。工作台不复制该仓库的数据库直连代码和凭据，而是消费其规划中的独立语义数据网关。

## 请求

`POST /v1/query`，使用 `Authorization: Bearer <token>`。首批请求只允许以下度量：

- `valid_customers`：有效客户数；
- `deal_customers`：成交客户数；
- `deal_amount`：成交金额。

工作台发送月份以及可选团队、成员范围，不发送SQL。示例：

```json
{
  "version": "1.0",
  "dimensions": [],
  "measures": ["valid_customers", "deal_customers", "deal_amount"],
  "filters": [
    { "field": "month", "op": "eq", "value": "2026-08" },
    { "field": "team_id", "op": "eq", "value": "team-1" }
  ],
  "limit": 1
}
```

## 响应

```json
{
  "rows": [{
    "valid_customers": 232,
    "deal_customers": 28,
    "deal_amount": 210720
  }]
}
```

网关不可用时，工作台保留最近一次成功摘要并标记为 `STALE`；从未成功同步时回退到明确标识的模拟数据。数据库凭据只能存在于网关服务器。

## 待CRM网关确认

`llm_auto_report` 当前只有网关需求草案，尚无可调用HTTP服务。正式联调前需在网关语义层增加 `team_id`、`user_id` 和 `month` 白名单过滤，并明确工作台团队/成员ID与CRM `sys_user`、部门树之间的映射。
