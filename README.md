# 帧野工作台

面向业务专员、管理人员和超级管理员的模块化企业工作台原型。独立工具保持独立部署与升级，工作台提供统一入口、角色视角、目标任务和CRM摘要。

## 本地运行

要求 Node.js 22+：

```bash
npm install
npm run dev
```

打开 `http://localhost:5173`。默认是演示模式，顶部提供运营、管理和超级管理员三个身份；数据保存在 `data/workbench.json`。

## Docker运行

安装 Docker 后：

```bash
cp .env.example .env
docker compose up --build
```

打开 `http://localhost`。默认启动轻量首发所需的前端、API和Nginx；数据保存在独立 Docker 卷。正式启用 PostgreSQL 或 Casdoor 时分别增加 `--profile database`、`--profile auth`，并先配置 HTTPS 与 OIDC 应用。

## 当前完成情况

- 角色化应用桌面与后台式导航；
- 三类演示账号和按角色/团队过滤的应用入口；
- 超级管理员应用管理：新增、编辑、停用、排序、角色与团队可见范围；
- 组织与成员管理：新增团队、成员，配置身份、归属和启停状态；
- 指标与目标管理：维护指标库，创建团队或个人月目标；
- 三个初始独立工具占位；
- 内嵌与新标签打开策略；
- 团队/个人月目标及CRM模拟摘要；
- 普通完成、提交验收两种任务闭环；
- NestJS API、Prisma PostgreSQL模型、PWA配置和Docker部署骨架；
- Casdoor容器、OIDC登录/回调/退出、令牌校验及成员账号绑定。

## 切换到统一登录

在 Casdoor 创建工作台应用，把回调地址设为 `https://你的工作台域名/auth/callback`，退出回调设为工作台首页。然后在 `.env` 中将前后端认证模式都改为 `oidc`，填写 Casdoor 地址和客户端ID。工作台成员的 `username` 必须与 Casdoor 登录账号一致；首次成功登录会自动绑定不可伪造的账号标识，成员停用后接口会拒绝访问。

本地预览使用 `data/workbench.json` 持久化应用与任务，采用原子替换写入；Docker部署将该目录挂载为独立数据卷。PostgreSQL的Prisma模型已经通过校验，正式切换数据库前仍需完成仓储层迁移和真实容器联调。

## 尚需真实资料

- 聊天辅助与AI自动获客的HTTPS域名（当前HTTP地址只能可靠地新标签页打开）；
- CRM接口文档、鉴权方式和指标字段；
- 正式域名及Casdoor OIDC客户端配置。
