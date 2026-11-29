import {AimOutlined, AppstoreOutlined, ArrowRightOutlined, BarChartOutlined, CalendarOutlined, CheckCircleOutlined, CompassOutlined, MessageOutlined, ReadOutlined, TeamOutlined, ThunderboltOutlined, WarningOutlined} from '@ant-design/icons';
import {Link} from 'react-router-dom';
import type {ReactNode} from 'react';
import {canViewFeature, canViewHomeModule} from '../../app/access';
import type {User} from '../../types';
import './workspace-directions.css';

type WorkspaceEntry = {path: string; label: string; description: string; icon: ReactNode};
export type WorkspaceDirection = WorkspaceEntry & {entries: WorkspaceEntry[]};

export function workspaceDirections(user: User): WorkspaceDirection[] {
  const manager = user.role === 'MANAGER';
  const operator = user.role === 'OPERATOR';
  const feature = (code: string) => canViewFeature(user, code);
  const managesTeam = !operator || Boolean(user.departmentAdmin);
  const comparesTeams = !manager&&!operator || Boolean(user.departmentLead);
  const entries = (items: (WorkspaceEntry | false)[]) => items.filter((item): item is WorkspaceEntry => item !== false);

  const groups: WorkspaceDirection[] = [
    {
      path: '/workspace/goals', label: '目标与方向', icon: <AimOutlined/>, description: '设定派单与成交目标，查看进度和获客重点',
      entries: entries([
        managesTeam && feature('METRICS') && {path:'/metrics', label:'目标管理', description:'查看与设置权限范围内的每日、月度目标', icon:<AimOutlined/>},
        manager && {path:'/#team-goals', label:'团队目标看板', description:'查看本组和组员的月度目标进度', icon:<TeamOutlined/>},
        operator && canViewHomeModule(user, 'HOME_PERSONAL_GOALS') && {path:'/#personal-goals', label:'我的目标与进度', description:'查看个人派单和成交目标的完成情况', icon:<BarChartOutlined/>},
        (manager || operator) && {path:'/workspace/goals/acquisition', label:'本月获客方向', description:'按派单项目查看本月的获客结构', icon:<CompassOutlined/>},
      ]),
    },
    {
      path: '/workspace/execution', label: '监督与执行', icon: <CheckCircleOutlined/>, description: '跟进今日经营、日报和待处理事项',
      entries: entries([
        manager && {path:'/#manager-checklist', label:'今日管理清单', description:'查看今日待核验、跟进和验收事项', icon:<CheckCircleOutlined/>},
        manager && {path:'/#member-operations', label:'组员经营', description:'按日期查看组员经营数据和异常', icon:<TeamOutlined/>},
        operator && canViewHomeModule(user, 'HOME_PERSONAL_DIMENSIONS') && {path:'/#personal-operations', label:'我的三维看板', description:'查看个人账号、私信、获客和对标', icon:<BarChartOutlined/>},
        manager && {path:'/#yesterday-dispatch', label:'昨日派单完成度', description:'查看昨日达标人数和组员明细', icon:<BarChartOutlined/>},
        (!operator || Boolean(user.teamId || user.departmentLead)) && {path:'/dispatch-warnings', label:'派单预警', description:'查看权限范围内的未达标记录', icon:<WarningOutlined/>},
        {path:'/daily-reports', label:operator?'每日数据填报':manager?'每日核验':'数据核验', description:operator?'填写和查看自己的日报':'查看、核验权限范围内的日报', icon:<MessageOutlined/>},
        !operator && feature('FOLLOW_UPS') && {path:'/follow-ups', label:'管理跟进', description:'处理异常工单和跟进结果', icon:<WarningOutlined/>},
        feature('TASKS') && {path:'/tasks', label:'任务中心', description:'处理任务、提交结果和验收', icon:<CheckCircleOutlined/>},
        feature('APPS') && {path:'/apps', label:'应用中心', description:'打开日常运营工具', icon:<AppstoreOutlined/>},
        user.role === 'SUPER_ADMIN' && {path:'/battle-steps', label:'作战流程', description:'配置每日标准动作及完成条件', icon:<ThunderboltOutlined/>},
        managesTeam && feature('TEAM') && {path:'/team', label:manager&&!user.departmentAdmin?'团队成员':'团队管理', description:manager&&!user.departmentAdmin?'查看本组成员与排休':'查看权限范围内的团队、排休和离职审批', icon:<TeamOutlined/>},
      ]),
    },
    {
      path: '/workspace/review', label: '复盘与总结', icon: <BarChartOutlined/>, description: '看报表、横向对比，记录管理复盘',
      entries: entries([
        feature('DATA_CENTER') && {path:'/data-center?view=report', label:'周报/月报', description:'查看所选时间的经营表现和目标进度', icon:<CalendarOutlined/>},
        feature('DATA_CENTER') && {path:'/data-center?view=compare', label:comparesTeams?'成员与团队对比':operator&&!user.departmentAdmin?'个人数据对比':'成员对比', description:'按权限范围查看并排序经营指标', icon:<TeamOutlined/>},
        feature('DATA_CENTER') && {path:'/data-center?view=sales', label:'成交分析', description:'查看派单项目、成交项目和成员贡献', icon:<BarChartOutlined/>},
        manager && {path:'/#management-review', label:'每日管理复盘', description:'记录今日问题、采取的动作和明日计划', icon:<MessageOutlined/>},
      ]),
    },
    {
      path: '/workspace/learning', label: '学习与创新', icon: <ReadOutlined/>, description: '完成学习实操，沉淀可复用的经验',
      entries: entries([
        feature('LEARNING') && {path:'/learning?tab=map', label:manager?'实操验收':'学习地图', description:manager?'查看并验收组员提交的实操':'查看学习路径和实操要求', icon:<CheckCircleOutlined/>},
        feature('LEARNING') && {path:'/learning?tab=library', label:'学习库', description:'浏览获客、派单与质量、转化经验及投稿', icon:<ReadOutlined/>},
      ]),
    },
  ];
  return groups.filter(group=>group.entries.length>0);
}

export function WorkspaceHomeLinks({directions}: {directions: WorkspaceDirection[]}) {
  return <nav className="workspace-home-links" aria-label="工作方向">
    {directions.map(direction=><Link to={direction.path} key={direction.path}>
      <span className="workspace-direction-icon">{direction.icon}</span>
      <strong>{direction.label}</strong>
      <ArrowRightOutlined className="workspace-direction-arrow" aria-hidden/>
    </Link>)}
  </nav>;
}

export function WorkspaceDirectionPage({direction}: {direction: WorkspaceDirection}) {
  return <main className="page workspace-direction-page">
    <header className="workspace-direction-header">
      <span className="workspace-direction-icon">{direction.icon}</span>
      <div><h1>{direction.label}</h1><p>{direction.description}</p></div>
    </header>
    <div className="workspace-direction-links">
      {direction.entries.map(entry=><Link key={entry.path} to={entry.path}>
        <span className="workspace-direction-icon">{entry.icon}</span>
        <span><strong>{entry.label}</strong><small>{entry.description}</small></span>
        <ArrowRightOutlined className="workspace-direction-arrow" aria-hidden/>
      </Link>)}
    </div>
  </main>;
}
