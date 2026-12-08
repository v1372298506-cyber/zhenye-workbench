# 帧野工作台

面向组员、组长和超管的运营工作台：个人获客与成交、团队管理、目标、任务和学习。
核心目标是缩短新人达到团队平均水平的时间，提高管理标准的执行完成率。

## 按需入口

| 要做什么 | 读取位置 |
| --- | --- |
| 开发协作、分支和授权 | [AGENTS.md](AGENTS.md)，日常唯一基础规则入口 |
| 核对指标、权限、时间和例外 | [业务规则](docs/business-rules.md)，只读涉及的小节 |
| 仅发布网页、构建复用与回滚 | [轻量网页发布](docs/web-release.md) |
| 日常维护、自动回归、服务发布和数据库恢复 | [工作台维护手册](docs/maintenance.md) |
| 接续工作、核对版本与未解决项 | [当前状态](docs/current-status.md) |
| 追溯旧方案、接口迭代或发布证据 | [历史归档](docs/archive/README.md)，专项按需读取 |

不要在每次开工前全量阅读文档；历史蓝图、阶段要求和需求单不代表当前实现或持续授权。

## 项目与本地运行

`apps/web` 为 React 前端，`apps/api` 为 NestJS/Prisma API，`services/crm-gateway` 为 CRM 网关；PostgreSQL 保存工作台业务记录。

要求 Node.js 22+，前端开发端口默认 5173：

```bash
npm install
npm run dev
```

完整环境可按 `.env.example` 配置后运行 `docker compose up -d --build`；不要提交环境凭证。实际启动配置以包脚本和 Compose 文件为准。
