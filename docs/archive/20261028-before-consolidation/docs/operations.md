# 帧野工作台运行保障

## 自动任务

- PostgreSQL 每天 03:30 自动备份，保留 14 天。
- 每 5 分钟检查网页、API、PostgreSQL 和 CRM 网关。
- 备份与监控状态展示在超管“运行保障”页面。
- 关键账号、团队、目标、任务及应用变更写入 PostgreSQL 审计日志。

## 恢复步骤

1. 停止 API，避免恢复期间产生新写入。
2. 选取 `/opt/zhenyan-workbench/backups/` 中的备份目录。
3. 先备份当前数据库，再执行：
   `docker compose exec -T postgres pg_restore -U workbench -d workbench --clean --if-exists < backups/备份目录/workbench.dump`
4. 启动 API，确认 `/api/health` 正常，并在超管页面核对成员、团队、目标和任务数量。
5. 若数据库无法恢复，可用同目录的 `workbench.json` 作为应急迁移源。

恢复属于破坏性操作，必须先保留当前数据库，并在业务低峰执行。
