# 帧野工作台维护手册

## 接手先查哪里

| 范围 | 维护入口 | 验证办法 |
| --- | --- | --- |
| 网页和页面取数 | `apps/web/src/features`、`apps/web/src/app` | 查看路由和交互测试，核对加载失败、切换品牌和部门时的请求。 |
| API、组织和权限 | `apps/api/src/app.module.ts`、`apps/api/src/auth`、各业务控制器 | 核对后端账号范围，覆盖总超管、品牌超管、部门负责人、组长和组员。 |
| 报表和 CRM | `apps/api/src/data-center`、`services/crm-gateway` | 用固定日期和同一批示例回包核对派单、星级、成交和待确认状态。 |
| 业务库及文件 | PostgreSQL 结构在 `apps/api/prisma/schema.prisma`，资料存储配置由运维保管 | 分别验证数据库恢复、附件可访问和必要配置。数据库演练只覆盖 PostgreSQL。 |

指标定义见[业务规则](business-rules.md)，关键入口和历次对照见[现代化改造验收](project-modernization-acceptance.md)。

## 改动与回归

首次准备使用 Node.js 22、Python 3.12。运行 `npm ci`、`npm run prisma:generate --workspace=@zhenyan/api`，以及 `python3 -m pip install -r services/crm-gateway/requirements.txt`。

```sh
scripts/check-workbench.sh
```

GitHub 的 `Workbench checks` 在 PR、主分支更新和手动运行时执行相同检查。测试使用合成数据和模拟 CRM。另一个任务用 Docker 生成 PostgreSQL 样例备份，验证可恢复、损坏和缺表三种情形。GitHub 同步之后才能看到远端运行记录，仓库规则可要求合并前两个检查都通过。

- 变更前用现有测试固定输入、角色、品牌、日期、预期结果。数据中心优先查 `department-access.test.ts` 和 `read-only-queries.test.ts`，星级和聚合从 CRM 网关对应测试查起。接口迁移或重构在两个版本上运行同一用例。口径有意变化时，在提交中记录旧结果、新结果和业务依据。
- CRM 上游更新先核对请求字段、分页、状态及返回口径。保留空数据、有效零、未绑定、超时或待确认的样例。真实两品牌的验证使用获准的只读查询，留脱敏结果及时间。
- **记录已执行的测试和真实证据**。本地样例、单次线上查询、正常高峰实测分别登记。

## 核对和发布

每次先查看 GitHub 的主分支和线上三项服务的版本。网页、API、CRM 网关可在不同版本，各自以实际运行的 Git 提交为准。核对版本分叉时先比较双方独有提交，保留远端独有文档或代码，使用普通推送完成同步。

```sh
git ls-remote --heads origin refs/heads/main
python3 scripts/release_workbench.py status --host "$WORKBENCH_HOST" --identity "$WORKBENCH_IDENTITY" --execute
```

`WORKBENCH_HOST` 和 `WORKBENCH_IDENTITY` 在运维本机配置。获得当次发布授权后才执行生产切换。纯网页改动可走[轻量网页发布](web-release.md)。常规 API、网页和网关代码发布可指定一个或多个服务，并分别填线上 SHA。

```sh
python3 scripts/release_workbench.py prepare --version "$RELEASE_VERSION" \
  --from-api "$CURRENT_API_SHA" --from-web "$CURRENT_WEB_SHA" --output "$RELEASE_BUNDLE"
python3 scripts/release_workbench.py deploy "$RELEASE_BUNDLE" \
  --host "$WORKBENCH_HOST" --identity "$WORKBENCH_IDENTITY"
# 核对计划后，在已授权的发布操作中追加 --execute。
```

网关代码更新加 `--from-gateway "$CURRENT_GATEWAY_SHA"`。发布使用已有镜像离线构建，按已选服务切换。脚本校验生产基线、源码摘要、API 健康、网页资源，以及其他服务和宿主 8000 端口。切换失败时按逆序恢复旧镜像与源码。依赖、数据库结构、运行配置或运行文件退役单独评审并准备发布包，数据库结构变更前完成备份和恢复验证。

发布成功后，核对日志中的版本及 `release` 目录，再记录操作时间、实际服务版本、权限抽测和数据验证范围。服务器发布目录保存镜像标识、前后源码摘要、切换配置和结果。若需要回滚，确认仍处在该次发布的版本后使用它输出的目录名。

```sh
python3 scripts/release_workbench.py rollback "$RELEASE_DIRECTORY" \
  --host "$WORKBENCH_HOST" --identity "$WORKBENCH_IDENTITY"
# 核对计划后，在已授权的回滚操作中追加 --execute。
```

## 巡检与恢复

- **日常健康**使用现有 `scripts/monitor-workbench.sh` 查看网页、API、数据库和 CRM 网关状态，并核对经营快照结果。它包含已有的快照补偿动作。只查看线上版本时用上面的只读命令。
- **报表质量**在服务器的工作台目录，以有 Docker 读取权限的账号执行 `scripts/workbench-query-report.sh 60m`。输出按固定路由汇总样本数、完整数、超一秒次数、请求 P50/P95/P99，以及单次请求最慢 CRM 调用的 P95。完整比例用 `complete ÷ samples`。出现待确认时，优先区分 CRM 绑定、上游异常和工作台读取失败。流式文件有独立传输标准，观测到的请求重叠数只代表采样请求。
- **备份恢复**在隔离维护机准备与生产主版本一致的 PostgreSQL 镜像。执行 `scripts/verify-workbench-restore.sh /受控备份目录/workbench.dump /受控备份目录/evidence.tar.gz`。脚本把数据库恢复到无网络的临时 PostgreSQL，并按恢复后的附件索引核对归档条目和大小。旧备份可只传数据库文件。按备份编号记录结果，配置文件可用 Compose 只读校验，私密值留在受控目录。
- **文件恢复边界**日报、任务等使用的本地证据附件由备份脚本写入 `evidence.tar.gz`。学习库 OSS 对象与数据库引用分开维护。抽查或读取对象能验证现有内容可访问，历史版本恢复需要确认 OSS 版本保留或独立备份策略。
- **节奏**发布后核对服务版本与关键读数。每周汇总报表失败和慢查询。每月演练恢复，并核对备份的新鲜度、保留期和可用性。

## 验收记录

每次记录日期、操作人、服务版本和 Git 提交、验证的角色及业务范围、失败或差异、回滚路径。持续保留简短状态，旧记录归档。样例恢复结果、真实备份演练和正常高峰性能分别登记。

2026-12-08 核对基线。线上网页和 API 为 #364（`d7f7164`），CRM 网关为 #363（`0e51c69`），三项健康。GitHub 主分支为 #355（`b52106e`），仍需授权同步。联合发布已用 #364 包演练检查，回滚有模拟测试。使用本机 PostgreSQL 16 实测合成备份，完整备份恢复成功，损坏备份和缺少关键表的备份均被拒绝。真实生产备份和新发布脚本的生产切换由运维另行登记。

### 2026-12-08 生产备份恢复演练

北京时间 18:03，对当天 03:34 完成的 PostgreSQL 备份（编号 `20261208-033456`）进行隔离恢复。恢复和抽查耗时 6.39 秒，成员、小组、日报和任务 4 张关键表均可查询。临时 PostgreSQL 无外部网络，备份文件留在原服务器。演练前后线上网页、API、CRM 网关、PostgreSQL 及独立服务端口检查一致。附件恢复和完整业务对账另行记录。

### 2026-12-08 补充恢复核对

- 同一备份的 Compose 和环境配置可解析，`workbench.json` 可读。9 张业务表逐表与原始备份计数对齐，组织与学习库发布版本的三项关联检查通过。实时 CRM 报表数据由开放平台提供，需按上游的恢复和对账流程另行验收。
- 对照恢复出的附件索引，将 40 个证据文件补入同一私有备份的 `evidence.tar.gz`。从归档恢复后逐个核对 SHA-256，40 个均一致。演练前后线上服务与独立服务端口检查一致。
- 读取了恢复后学习库引用的全部 24 个 OSS 对象的文件内容片段。OSS 历史版本保留和独立副本仍待确认。后续自动备份的附件归档代码已完成验证，随备份脚本更新生效。
