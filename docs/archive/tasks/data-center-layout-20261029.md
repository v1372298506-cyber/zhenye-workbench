# 数据中心与团队目标看板精简

范围：仅前端展示；删除机构数量、名称和分类展示及导出列；团队目标页移除趋势、驾驶舱、复盘卡片，增高成员进度。
独占：App.tsx、MemberProgressPanel.tsx、styles.css、desktop-preview.tsx。
不碰：CRM 接口、统计算法、权限、每日复盘入口与校验、线上环境。
依赖：main #251；本地预览，不部署、不推送。
