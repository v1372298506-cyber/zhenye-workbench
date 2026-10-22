# 帧野工作台

帧野工作台是一套面向业务专员、组长和超级管理员的岗位能力复制系统。它不把现有工具强行合并，而是统一账号、入口、目标、学习、任务、管理动作和 CRM 结果，让新人更快达到团队平均水平，让组长按公司标准完成管理。

## 当前状态

- 线上地址：`http://47.100.82.52/`
- 日常分支：`workbench-dev`
- 应用发布版本：`#225`（2026-10-21发布；文档/推送提交不等于重新部署应用）
- 认证：管理员开户的本地账号体系；Casdoor 暂停
- 数据：PostgreSQL 保存工作台数据，真实 CRM 网关提供经营数据
- 部署：Docker Compose + Nginx，网页支持 PWA
- 发布规则：每次变更使用 `#序号` 提交；没有用户明确指令不得 push

完整产品框架、完成度和下一步以 [项目总蓝图](docs/project-blueprint.md) 为准。

当前每个页面板块的取数接口、字段、公式和已知差异，以 [全模块数据字典](docs/workbench-module-data-dictionary-20261022.md) 为准；它说明现状，不将旧镜像或未接入接口当成当前链路。

## 项目结构

```text
apps/web                 React + TypeScript + Vite + Ant Design
apps/api                 NestJS + Prisma API
services/crm-gateway     真实 CRM 语义数据网关
nginx                    统一反向代理
deploy/systemd           自动备份与巡检任务
docs                     产品、接口、部署与路线文档
```

## 本地运行

要求 Node.js 22+：

```bash
npm install
npm run dev
```

前端默认打开 `http://localhost:5173`。完整环境建议使用 Docker：

```bash
cp .env.example .env
docker compose up -d --build
```

不要把 `.env`、CRM 数据库配置或服务器私密目录提交到 GitHub。

## 文档索引

- [全模块数据字典](docs/workbench-module-data-dictionary-20261022.md)：全部角色、页面、具体指标、数据来源、统计口径、日期/去重/权限/异常与已知差异
- [当前API完整索引](docs/workbench-api-route-index-20261022.md)：当前实际注册的130条工作台接口、查询参数和源码定位
- [项目总蓝图](docs/project-blueprint.md)：产品框架、角色、功能完成度、问题和优先级
- [后续路线](docs/roadmap.md)：产品北极星、实施记录和阶段计划
- [CRM 网关契约](docs/crm-gateway-contract.md)：真实数据请求、口径和安全边界
- [前端项目结构](docs/project-structure.md)：模块目录、公共组件与新增功能落位规则
- [协作防撞协议](docs/collaboration-protocol.md)：任务认领、worktree 锁与并行文件边界
- [独立模块接入规范](docs/module-integration.md)：现有工具如何注册和后续统一身份
- [运行保障](docs/operations.md)：备份、监控和恢复流程
