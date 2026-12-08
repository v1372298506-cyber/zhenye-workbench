# 历史文档归档

这里保存整理前的规则、方案、需求单和发布记录，供追溯与专项排查使用，不是当前全局规则来源。
现行入口：[协作规则](../../AGENTS.md)、[业务规则](../business-rules.md)、[当前状态](../current-status.md)。

## 本次整理边界

- 改动范围：收敛规则入口、保留历史、修正相对链接，取消默认全量阅读历史文档。
- 独占文件：`AGENTS.md`、`README.md`、`docs/**`；任务分支 `claim/rules-consolidation-20261028`。
- 不碰范围：应用代码、数据库、凭证、服务器、首页草图，以及其它任务分支和已有暂存改动。
- 依赖与合并顺序：以本地 `main` 的 `#242 / b3f3101` 为基线；文档检查后提交，合回本地主支，释放本次临时工作目录。没有推送或部署授权。

## 如何查历史

只在需要核对当时实现、接口迭代或发布证据时读取具体文件。归档目录通过本目录的 `.ignore` 排除常规 `rg` 搜索；专项检索可使用 `rg --no-ignore <关键词> docs/archive/`。

- [整理前的根目录协作规则](20261028-before-consolidation/agent-rules.md)
- [整理前的项目入口](20261028-before-consolidation/project-readme.md)
- [历史状态与发布记录](20261028-before-consolidation/docs/current-status.md)
- [2026-10-22 全模块指标与已知实现差异](20261028-before-consolidation/docs/workbench-module-data-dictionary-20261022.md)
- [历史 CRM 字段与网关契约](20261028-before-consolidation/docs/crm-gateway-contract.md)
- [目录划分与模块落位说明](20261028-before-consolidation/docs/project-structure.md)
- [独立工具接入说明](20261028-before-consolidation/docs/module-integration.md)
- [备份、巡检与恢复操作](20261028-before-consolidation/docs/operations.md)
- [学习库第一版需求与实施记录](20261028-before-consolidation/docs/learning-library-v1.md)

整理前的 36 份主支 Markdown 均保留在 `20261028-before-consolidation/` 下。旧 `AGENTS.md` 改名为 `agent-rules.md`，避免被当成归档目录的新协作指令。正文保留，重定位必要的 Markdown 相对链接，并清理一处文件末尾多余空行；原始字节仍可从 `#242` 查看。

归档里的版本号、容量、耗时、缓存建议和终端阶段安排仅代表当时事实。当前行为以实际代码、现行规则及用户后续明确要求核对；不根据旧方案自行改口径或扩大操作范围。

## 本次验证

- 36 份历史正文全部保留，仅重定位 Markdown 相对链接、规范一处末尾空行。
- 已核对 235 个原有可解析链接和 26 个当前入口链接。
- 常规 Markdown 搜索只显示协作规则、项目入口、业务规则、当前状态与本归档索引 5 个文件。
- 应用、网关、脚本、部署配置和原有 stash 内容未变；纯文档检查，不运行无关构建或真实业务查询。
