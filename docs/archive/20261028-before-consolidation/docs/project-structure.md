# 前端项目结构

本项目的前端按“应用外壳 → 业务功能 → 公共组件 → 基础能力”组织。这样做的目的不是为了增加目录，而是让一个功能的页面、样式和依赖尽量在同一处，避免后续改动时影响不相关看板。

```text
apps/web/src/
├── app/                         # 全局应用能力与访问配置
│   ├── access.ts                 # 角色可见功能、首页模块默认值与判断
│   └── PwaUpdatePrompt.tsx       # 全站 PWA 更新提示
├── features/                     # 按业务域拆分的界面功能
│   ├── daily-briefing/           # 移动端昨日经营简报
│   ├── goals/                    # 个人/团队目标及成员进度
│   ├── manager/                  # 组长驾驶舱、清单、昨日客资完成度
│   ├── personal/                 # 组员个人三维、目标、成交入口
│   └── sales/                    # 成交看板、销售预测与项目分析
├── shared/components/            # 跨功能复用的展示组件
│   ├── BoundedTable.tsx          # 桌面端限高表格与移动端横向阅读提示
│   ├── CrmDataStatus.tsx         # CRM 同步、缓存、异常状态说明
│   ├── FeedbackState.tsx         # 加载、空数据、读取失败状态
│   └── NewcomerTag.tsx           # 新人期身份标识
├── api.ts                        # 浏览器到工作台 API 的唯一请求入口
├── auth.tsx                      # 登录态与退出
├── types.ts                      # 前端业务数据类型
├── newcomer.ts                   # 新人阶段计算
├── goal-progress.ts              # 目标进度计算
├── member-metrics.ts             # 成员指标计算
├── sales-metrics.ts              # 成交指标计算
├── report-status.ts              # 日报状态计算
├── App.tsx                       # 路由、页面组合和遗留页面容器
└── styles.css / mobile.css        # 全站基础样式与响应式规则
```

## 依赖方向

`app` 和 `features` 可以依赖 `shared/components`、`api.ts`、`types.ts` 与纯计算文件；`shared/components` 只依赖类型和自身样式，不能反向依赖任何具体业务功能。一个业务域之间需要复用内容时，优先提取到 `shared/components` 或基础计算文件，而不是跨目录复制代码。

所有 CRM 数据仍仅由浏览器请求工作台 API，再由服务端 CRM 网关读取；前端不保存也不直连 CRM、ClickHouse 或数据库凭证。数据口径与接口字段见 [CRM 网关契约](crm-gateway-contract.md)。

## 新功能落位规则

- 新的组长管理、组员经营、数据分析页面：放入对应 `features/<domain>/`，组件与专属 CSS 同目录。
- 两个及以上业务域都使用的视觉组件：放入 `shared/components/`，并保持无业务接口请求。
- 角色权限、路由外壳、PWA 行为：放入 `app/`。
- 计算规则优先写成无 UI 副作用的根目录工具文件，并配套测试。
- `App.tsx` 负责路由和已有页面组合；后续新建完整页面不要继续堆入其中，应以业务域为单位逐步迁出。

## 验证方式

每次目录调整至少执行前端测试、生产构建和差异检查。目录重组不得改变接口路径、统计口径、角色权限或 CRM 异常时的展示逻辑。
