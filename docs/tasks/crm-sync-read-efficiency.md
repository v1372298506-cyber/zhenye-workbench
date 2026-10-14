# 开放平台按需查询接入

任务认领：`claim/crm-sync-read-efficiency`，基于 `#210`。

## 改动范围

2026-10-14 用户明确将数据职责调整为：开放平台提供按需要查询的数据与统计，工作台不再维护 CRM 客户、派单、成交明细镜像。原计划的字典镜像优化和历史回灌因此撤销。

本任务建立直接查询适配边界、批量统计契约、有限超时和非重试错误处理，并列出接口交付前置条件。默认直查模式不启动 SQLite 镜像或后台同步；接口缺失时明确不可用。线上尚未切换，需要平台交付、对账和用户部署指令。

## 独占文件和目录

- `services/crm-gateway/direct_query.py`、`app.py`、`open_platform.py`、`sync_open_platform.py`、`Dockerfile` 及对应测试。
- `apps/api/src/crm-gateway.ts`、`main.ts` 及 CRM 测试。
- `apps/web/src/types.ts`、`shared/components/CrmDataStatus.tsx`、`features/manager/ManagerYesterdayLeadCompletion.tsx`，仅涉及 CRM 查询状态，不做页面重设计。
- `apps/web/src/features/daily-briefing/MobileDailyBriefing.tsx`，取消经营数值与获客方向的浏览器持久化，仅保留每日已读标记。
- `docker-compose.yml` 中新增直查配置。
- 本说明、直查需求、CRM 契约和架构文档。

## 不碰范围

账号、日报、排班、目标、工单、任务、通知、学习库、数据库业务记录、线上配置、现有备份及独立聊天服务。旧 CRM 镜像文件不删除。

## 依赖与合并顺序

本任务单独实施，不派生并行代理。先明确平台契约，再完成适配和测试；平台现有指南没有经营汇总接口，不能把拟议路径标为已存在。正式直查依赖平台交付可查询接口并验证权限与统计口径。

## 本地验收与交付状态

2026-10-14：API、网页构建通过；API 179 项、网页 25 项、网关 71 项测试通过。直查契约测试使用模拟平台响应，尚未验证真实平台的返回格式、OA 对账、历史覆盖或 200 人并发承载。

主要覆盖：48 个成员/日期范围合并为一次平台请求、请求顺序重排、同条件在途合并、响应后不缓存、单项异常与字段缺失隔离、未绑员工不扩大查询范围、64 位 ID 字符串、品牌范围、历史请求无本地日期截断、直查不创建镜像或启动后台/手动同步。

未合入主仓、未部署、未 push；主仓和线上仍为 `#210`。交付依赖详见 `docs/open-platform-realtime-query-requirements.md`。不得在平台尚未交付并通过联调时把默认直查配置用于线上，否则现有看板会明确报能力未配置。
