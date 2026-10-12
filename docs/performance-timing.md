# 数据加载全链路耗时统计

## 目的与范围

为工作台 CRM 指标请求建立同一个请求 ID，按浏览器、工作台 API、CRM 网关三个边界记录耗时，便于区分浏览器网络等待、API 处理/缓存、网关本地查询和后台同步是否互相争用。当前只记录指标类 API 和网关 `/v1/*` 请求；不采集请求/响应正文、用户 ID、员工 ID、客户 ID、品牌筛选参数、凭证或 CRM 返回内容。

## 关联方式

浏览器为每个 API 请求生成 UUID，经 `X-Request-ID` 传给工作台 API；API 原样返回该 ID，并在请求上下文中传递给 CRM 网关。网关校验格式后继续使用；格式不合法时会自行生成新 ID。相同请求的浏览器控制台、API 日志和网关日志可按 `requestId` 关联。

## 观测点

- 浏览器控制台：`[workbench:request-timing]`，包含不带查询参数的路由、HTTP 状态和完整 fetch+JSON 解析耗时。
- API 标准输出：`workbench_request_timing`，包含 API 总耗时，以及每种 CRM 操作的调用次数、缓存命中/合并/未命中/失败数、累计耗时和最长耗时。
- CRM 网关标准输出：`crm_gateway_request_timing`，包含 `/v1/*` 路由、状态和网关端到端耗时；可与 API 的 CRM 未命中耗时对照。
- CRM 网关标准输出：`crm_gateway_sync_timing`，只在实际同步或同步异常时记录同步结果类别和耗时，用于判断后台同步是否与查询慢同时发生。

日志采用单行 JSON，所有持续时间单位为毫秒。不要将完整请求 URL、查询参数、请求体或环境变量加入这些日志。

## 读取近期统计

在服务器上查看最近 30 分钟的工作台 API 与 CRM 网关日志：

```sh
cd /opt/zhenyan-workbench
sudo docker compose logs --since=30m api crm-gateway
```

按 `requestId` 关联同一请求；比较浏览器 `durationMs`、API `durationMs`、API 内 `crm[操作].maxMs/totalMs` 与网关 `durationMs`。若 API 请求总耗时远大于 CRM 操作累计耗时，优先检查 API 自身计算/存储；若 CRM 未命中耗时接近网关耗时，瓶颈在网关查询或锁等待；若同步耗时与查询高耗时重叠，再评估同步隔离。

本统计用于定位，不会自动改变缓存时间、CRM 刷新周期、查询口径或业务数据，也不新增持久化遥测表。
