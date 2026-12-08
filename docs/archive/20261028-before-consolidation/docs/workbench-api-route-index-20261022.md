# 当前注册API完整索引

核对日期：2026-10-22。代码基线：#226 / `bf48257`，应用#225。由Nest当前实际注册的ApiController、DispatchReferenceController提取，共 **130 条路由**。不是旧代码全文搜索出的所有候选接口，更不是对外开放平台接口清单。

业务指标、来源、公式、角色和界面关联见[全模块数据字典](workbench-module-data-dictionary-20261022.md)。本表列method/path、代码声明的Query参数与定位；路径中的`:id`等是动态路径参数，写操作Body字段在主体各模块说明。参数名不是任何真实账号或凭证值。

## 使用说明

- 浏览器统一访问`/api`；会话/内部签名由服务端处理，本文不写认证值。无权可能返回HTTP错误，也可能HTTP200携带`{error:...}`，不能只看状态码。
- `—`表示没有声明Query参数，不表示没有Body或路径参数。
- `*`是`learning-library/resources`接收整体Query，实际使用`q/category/form/scope/collectionId`。
- `learning-library/local-objects`是本地开发存储适配器的签名读写；生产OSS直传不等于浏览器走这条流式API，签名/URL不得复制进文档。
- 历史SalesForecast相关文件/表并不代表有注册对应控制器；当前已注册模型读取只有`dispatch-reference/model`。
- 某些GET有自有业务副作用：昨日管理看板会更新预警/工单状态，跟进中心会触发该评估，effectiveness可能保存成长快照；不能因为GET就称全链路不落库。

## 全量路由表

| 方法 | 工作台接口 | Query参数 | 源码位置 |
| --- | --- | --- | --- |
| GET | `/api/health` | — | [main.ts:203](../../../../apps/api/src/main.ts#L203) |
| POST | `/api/evidence-files` | — | [main.ts:205](../../../../apps/api/src/main.ts#L205) |
| GET | `/api/evidence-files/:fileId` | — | [main.ts:208](../../../../apps/api/src/main.ts#L208) |
| POST | `/api/auth/login` | — | [main.ts:209](../../../../apps/api/src/main.ts#L209) |
| POST | `/api/auth/change-password` | — | [main.ts:216](../../../../apps/api/src/main.ts#L216) |
| GET | `/api/me` | — | [main.ts:222](../../../../apps/api/src/main.ts#L222) |
| GET | `/api/companies` | — | [main.ts:223](../../../../apps/api/src/main.ts#L223) |
| GET | `/api/teams` | — | [main.ts:224](../../../../apps/api/src/main.ts#L224) |
| GET | `/api/members` | — | [main.ts:225](../../../../apps/api/src/main.ts#L225) |
| GET | `/api/admin/leave-requests` | `status` | [main.ts:229](../../../../apps/api/src/main.ts#L229) |
| POST | `/api/admin/members/:id/leave-requests` | — | [main.ts:234](../../../../apps/api/src/main.ts#L234) |
| PATCH | `/api/admin/leave-requests/:id` | — | [main.ts:243](../../../../apps/api/src/main.ts#L243) |
| GET | `/api/member-vacations` | `startDate`、`endDate`、`teamId` | [main.ts:257](../../../../apps/api/src/main.ts#L257) |
| POST | `/api/member-vacations` | — | [main.ts:262](../../../../apps/api/src/main.ts#L262) |
| DELETE | `/api/member-vacations/:id` | — | [main.ts:268](../../../../apps/api/src/main.ts#L268) |
| GET | `/api/management-reviews` | `date` | [main.ts:271](../../../../apps/api/src/main.ts#L271) |
| GET | `/api/management-alert-rules` | — | [main.ts:275](../../../../apps/api/src/main.ts#L275) |
| PATCH | `/api/management-alert-rules/:dimension` | — | [main.ts:279](../../../../apps/api/src/main.ts#L279) |
| PATCH | `/api/management-alert-states/:stateId/action` | — | [main.ts:288](../../../../apps/api/src/main.ts#L288) |
| POST | `/api/management-reviews` | — | [main.ts:289](../../../../apps/api/src/main.ts#L289) |
| GET | `/api/apps` | — | [main.ts:296](../../../../apps/api/src/main.ts#L296) |
| GET | `/api/battle-steps` | — | [main.ts:300](../../../../apps/api/src/main.ts#L300) |
| GET | `/api/admin/battle-steps` | — | [main.ts:303](../../../../apps/api/src/main.ts#L303) |
| POST | `/api/admin/battle-steps` | — | [main.ts:304](../../../../apps/api/src/main.ts#L304) |
| PATCH | `/api/admin/battle-steps/:id` | — | [main.ts:309](../../../../apps/api/src/main.ts#L309) |
| DELETE | `/api/admin/battle-steps/:id` | — | [main.ts:312](../../../../apps/api/src/main.ts#L312) |
| GET | `/api/learning/modules` | — | [main.ts:315](../../../../apps/api/src/main.ts#L315) |
| POST | `/api/learning/modules/:id/complete` | — | [main.ts:318](../../../../apps/api/src/main.ts#L318) |
| POST | `/api/learning/modules/:id/submit` | — | [main.ts:321](../../../../apps/api/src/main.ts#L321) |
| GET | `/api/learning/submissions` | — | [main.ts:322](../../../../apps/api/src/main.ts#L322) |
| PATCH | `/api/learning/submissions/:id/review` | — | [main.ts:323](../../../../apps/api/src/main.ts#L323) |
| GET | `/api/admin/learning/modules` | — | [main.ts:324](../../../../apps/api/src/main.ts#L324) |
| POST | `/api/admin/learning/modules` | — | [main.ts:325](../../../../apps/api/src/main.ts#L325) |
| PATCH | `/api/admin/learning/modules/:id` | — | [main.ts:328](../../../../apps/api/src/main.ts#L328) |
| DELETE | `/api/admin/learning/modules/:id` | — | [main.ts:331](../../../../apps/api/src/main.ts#L331) |
| GET | `/api/learning-library/options` | — | [main.ts:337](../../../../apps/api/src/main.ts#L337) |
| GET | `/api/learning-library/collections` | — | [main.ts:349](../../../../apps/api/src/main.ts#L349) |
| GET | `/api/learning-library/resources` | `*` | [main.ts:360](../../../../apps/api/src/main.ts#L360) |
| POST | `/api/admin/learning-library/collections` | — | [main.ts:380](../../../../apps/api/src/main.ts#L380) |
| PATCH | `/api/admin/learning-library/collections/:id` | — | [main.ts:400](../../../../apps/api/src/main.ts#L400) |
| DELETE | `/api/admin/learning-library/collections/:id` | — | [main.ts:425](../../../../apps/api/src/main.ts#L425) |
| GET | `/api/learning-library/my-submissions` | — | [main.ts:432](../../../../apps/api/src/main.ts#L432) |
| GET | `/api/learning-library/resources/:id` | — | [main.ts:440](../../../../apps/api/src/main.ts#L440) |
| POST | `/api/learning-library/resources` | — | [main.ts:466](../../../../apps/api/src/main.ts#L466) |
| PATCH | `/api/learning-library/resources/:id` | — | [main.ts:484](../../../../apps/api/src/main.ts#L484) |
| POST | `/api/learning-library/resources/:id/revisions` | — | [main.ts:507](../../../../apps/api/src/main.ts#L507) |
| POST | `/api/learning-library/resources/:id/uploads` | — | [main.ts:527](../../../../apps/api/src/main.ts#L527) |
| POST | `/api/learning-library/resources/:id/uploads/complete` | — | [main.ts:543](../../../../apps/api/src/main.ts#L543) |
| POST | `/api/learning-library/resources/:id/submit` | — | [main.ts:565](../../../../apps/api/src/main.ts#L565) |
| POST | `/api/learning-library/resources/:id/favorite` | — | [main.ts:591](../../../../apps/api/src/main.ts#L591) |
| DELETE | `/api/learning-library/resources/:id/favorite` | — | [main.ts:599](../../../../apps/api/src/main.ts#L599) |
| POST | `/api/learning-library/resources/:id/archive` | — | [main.ts:606](../../../../apps/api/src/main.ts#L606) |
| DELETE | `/api/admin/learning-library/resources/:id` | — | [main.ts:623](../../../../apps/api/src/main.ts#L623) |
| GET | `/api/admin/learning-library/review-queue` | — | [main.ts:639](../../../../apps/api/src/main.ts#L639) |
| PATCH | `/api/admin/learning-library/resources/:id/review` | — | [main.ts:655](../../../../apps/api/src/main.ts#L655) |
| POST | `/api/admin/learning-library/resources/:id/propose-shared` | — | [main.ts:687](../../../../apps/api/src/main.ts#L687) |
| PUT | `/api/learning-library/local-objects` | `key`、`expires`、`token` | [main.ts:697](../../../../apps/api/src/main.ts#L697) |
| GET | `/api/learning-library/local-objects` | `key`、`expires`、`token` | [main.ts:705](../../../../apps/api/src/main.ts#L705) |
| GET | `/api/admin/apps` | — | [main.ts:712](../../../../apps/api/src/main.ts#L712) |
| GET | `/api/admin/operations` | — | [main.ts:715](../../../../apps/api/src/main.ts#L715) |
| POST | `/api/admin/apps` | — | [main.ts:720](../../../../apps/api/src/main.ts#L720) |
| PATCH | `/api/admin/apps/:id` | — | [main.ts:725](../../../../apps/api/src/main.ts#L725) |
| DELETE | `/api/admin/apps/:id` | — | [main.ts:730](../../../../apps/api/src/main.ts#L730) |
| POST | `/api/admin/teams` | — | [main.ts:731](../../../../apps/api/src/main.ts#L731) |
| PATCH | `/api/admin/teams/:id` | — | [main.ts:737](../../../../apps/api/src/main.ts#L737) |
| DELETE | `/api/admin/teams/:id` | — | [main.ts:744](../../../../apps/api/src/main.ts#L744) |
| POST | `/api/admin/members` | — | [main.ts:750](../../../../apps/api/src/main.ts#L750) |
| PATCH | `/api/admin/members/:id` | — | [main.ts:768](../../../../apps/api/src/main.ts#L768) |
| POST | `/api/admin/members/batch-permissions` | — | [main.ts:801](../../../../apps/api/src/main.ts#L801) |
| DELETE | `/api/admin/members/:id` | — | [main.ts:816](../../../../apps/api/src/main.ts#L816) |
| POST | `/api/admin/members/:id/reset-password` | — | [main.ts:822](../../../../apps/api/src/main.ts#L822) |
| POST | `/api/admin/metric-definitions` | — | [main.ts:826](../../../../apps/api/src/main.ts#L826) |
| PATCH | `/api/admin/metric-definitions/:id` | — | [main.ts:832](../../../../apps/api/src/main.ts#L832) |
| POST | `/api/admin/goals` | — | [main.ts:837](../../../../apps/api/src/main.ts#L837) |
| PATCH | `/api/admin/goals/:id` | — | [main.ts:858](../../../../apps/api/src/main.ts#L858) |
| DELETE | `/api/admin/goals/:id` | — | [main.ts:864](../../../../apps/api/src/main.ts#L864) |
| GET | `/api/metric-definitions` | — | [main.ts:869](../../../../apps/api/src/main.ts#L869) |
| GET | `/api/goals` | `month` | [main.ts:870](../../../../apps/api/src/main.ts#L870) |
| GET | `/api/daily-goals` | `date` | [main.ts:874](../../../../apps/api/src/main.ts#L874) |
| GET | `/api/operating-accounts` | `userId` | [main.ts:880](../../../../apps/api/src/main.ts#L880) |
| GET | `/api/daily-reports` | `date` | [main.ts:895](../../../../apps/api/src/main.ts#L895) |
| POST | `/api/daily-reports` | — | [main.ts:901](../../../../apps/api/src/main.ts#L901) |
| PATCH | `/api/daily-reports/:id/review` | — | [main.ts:918](../../../../apps/api/src/main.ts#L918) |
| POST | `/api/daily-goals/batch` | — | [main.ts:921](../../../../apps/api/src/main.ts#L921) |
| DELETE | `/api/daily-goals/:id` | — | [main.ts:931](../../../../apps/api/src/main.ts#L931) |
| GET | `/api/metrics/daily-guidance` | — | [main.ts:934](../../../../apps/api/src/main.ts#L934) |
| GET | `/api/metrics/summary` | `month`、`teamId`、`userId` | [main.ts:941](../../../../apps/api/src/main.ts#L941) |
| GET | `/api/metrics/historical-dispatch-value` | `month`、`reference`、`teamId` | [main.ts:954](../../../../apps/api/src/main.ts#L954) |
| GET | `/api/metrics/historical-dispatch-values` | `month`、`memberIds`、`teamId` | [main.ts:969](../../../../apps/api/src/main.ts#L969) |
| GET | `/api/metrics/brand-summary` | `brand`、`startDate`、`endDate` | [main.ts:980](../../../../apps/api/src/main.ts#L980) |
| GET | `/api/metrics/sales-board` | `teamId`、`startDate`、`endDate`、`brand`、`section` | [main.ts:991](../../../../apps/api/src/main.ts#L991) |
| GET | `/api/metrics/member-progress` | `teamId`、`startDate`、`endDate` | [main.ts:1028](../../../../apps/api/src/main.ts#L1028) |
| GET | `/api/metrics/personal-dashboard` | `date` | [main.ts:1044](../../../../apps/api/src/main.ts#L1044) |
| GET | `/api/metrics/personal-benchmarks` | `date`、`scope` | [main.ts:1063](../../../../apps/api/src/main.ts#L1063) |
| GET | `/api/metrics/data-center` | `brand`、`startDate`、`endDate`、`teamId`、`userId`、`summaryOnly`、`rowsOnly` | [main.ts:1077](../../../../apps/api/src/main.ts#L1077) |
| GET | `/api/metrics/weekly-report` | `brand`、`startDate`、`endDate`、`teamId`、`section` | [main.ts:1099](../../../../apps/api/src/main.ts#L1099) |
| GET | `/api/metrics/weekly-report/projects` | `brand`、`startDate`、`endDate`、`teamId` | [main.ts:1121](../../../../apps/api/src/main.ts#L1121) |
| GET | `/api/admin/brand-goals` | `month`、`brand` | [main.ts:1140](../../../../apps/api/src/main.ts#L1140) |
| POST | `/api/admin/brand-goals/batch` | — | [main.ts:1143](../../../../apps/api/src/main.ts#L1143) |
| GET | `/api/metrics/deep-dive` | `month`、`date`、`startDate`、`endDate`、`brand` | [main.ts:1151](../../../../apps/api/src/main.ts#L1151) |
| GET | `/api/metrics/acquisition-direction` | `month`、`memberId`、`scope` | [main.ts:1159](../../../../apps/api/src/main.ts#L1159) |
| GET | `/api/metrics/effectiveness` | `month`、`date` | [main.ts:1179](../../../../apps/api/src/main.ts#L1179) |
| POST | `/api/internal/effectiveness-snapshot` | — | [main.ts:1199](../../../../apps/api/src/main.ts#L1199) |
| GET | `/api/metrics/recent-deals` | `month` | [main.ts:1200](../../../../apps/api/src/main.ts#L1200) |
| GET | `/api/metrics/today` | `date` | [main.ts:1210](../../../../apps/api/src/main.ts#L1210) |
| GET | `/api/metrics/team-ranking` | `date`、`teamId` | [main.ts:1214](../../../../apps/api/src/main.ts#L1214) |
| GET | `/api/metrics/manager-dashboard/records` | `date`、`teamId` | [main.ts:1230](../../../../apps/api/src/main.ts#L1230) |
| GET | `/api/metrics/manager-dashboard/benchmark` | `date`、`teamId` | [main.ts:1238](../../../../apps/api/src/main.ts#L1238) |
| GET | `/api/metrics/manager-dashboard` | `date`、`teamId` | [main.ts:1250](../../../../apps/api/src/main.ts#L1250) |
| GET | `/api/metrics/yesterday-lead-completion` | — | [main.ts:1284](../../../../apps/api/src/main.ts#L1284) |
| GET | `/api/metrics/admin-yesterday-briefing` | — | [main.ts:1305](../../../../apps/api/src/main.ts#L1305) |
| GET | `/api/management-follow-ups` | `teamId` | [main.ts:1328](../../../../apps/api/src/main.ts#L1328) |
| GET | `/api/notifications` | — | [main.ts:1329](../../../../apps/api/src/main.ts#L1329) |
| GET | `/api/management-follow-ups/center` | `teamId`、`status`、`dimension`、`memberId` | [main.ts:1330](../../../../apps/api/src/main.ts#L1330) |
| GET | `/api/management-follow-ups/manager-ranking` | `startDate`、`endDate` | [main.ts:1331](../../../../apps/api/src/main.ts#L1331) |
| POST | `/api/management-follow-ups` | — | [main.ts:1332](../../../../apps/api/src/main.ts#L1332) |
| POST | `/api/management-follow-ups/:id/submit` | — | [main.ts:1333](../../../../apps/api/src/main.ts#L1333) |
| PATCH | `/api/management-follow-ups/:id/review` | — | [main.ts:1334](../../../../apps/api/src/main.ts#L1334) |
| PATCH | `/api/management-follow-ups/:id` | — | [main.ts:1335](../../../../apps/api/src/main.ts#L1335) |
| GET | `/api/metrics/team-overview` | `month`、`date` | [main.ts:1336](../../../../apps/api/src/main.ts#L1336) |
| GET | `/api/metrics/team-performance` | `month`、`teamId` | [main.ts:1339](../../../../apps/api/src/main.ts#L1339) |
| GET | `/api/tasks` | — | [main.ts:1351](../../../../apps/api/src/main.ts#L1351) |
| GET | `/api/metrics/intervention-effects` | — | [main.ts:1358](../../../../apps/api/src/main.ts#L1358) |
| POST | `/api/tasks` | — | [main.ts:1362](../../../../apps/api/src/main.ts#L1362) |
| PATCH | `/api/tasks/:id` | — | [main.ts:1374](../../../../apps/api/src/main.ts#L1374) |
| DELETE | `/api/tasks/:id` | — | [main.ts:1375](../../../../apps/api/src/main.ts#L1375) |
| PATCH | `/api/tasks/:id/submit` | — | [main.ts:1376](../../../../apps/api/src/main.ts#L1376) |
| PATCH | `/api/tasks/:id/approve` | — | [main.ts:1384](../../../../apps/api/src/main.ts#L1384) |
| PATCH | `/api/tasks/:id/reject` | — | [main.ts:1389](../../../../apps/api/src/main.ts#L1389) |
| GET | `/api/dispatch-reference/model` | — | [dispatch-reference/api.ts:9](../../../../apps/api/src/dispatch-reference/api.ts#L9) |

## 层级区别

上述是工作台自己的API。内部网关9个端点及开放平台对象/统计出口另见数据字典§18；不能把工作台的`/metrics/*`直接当作平台已交付的汇总接口。前端SPA路径、第三方工具地址、OSS授权地址也不计入本表。
