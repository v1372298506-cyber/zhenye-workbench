import {AimOutlined, AppstoreOutlined, ArrowRightOutlined, BarChartOutlined, CheckCircleOutlined, CompassOutlined, ReadOutlined, TeamOutlined, WarningOutlined} from '@ant-design/icons';
import type {ReactNode} from 'react';
import {canViewFeature, canViewHomeModule} from '../../app/access';
import type {User} from '../../types';
import './workspace-directions.css';

type WorkspaceEntry = {path: string; label: string; icon: ReactNode};
export type WorkspaceDirection = {key: string; label: string; icon: ReactNode; entries: WorkspaceEntry[]};

export function workspaceDirections(user: User): WorkspaceDirection[] {
  const manager = user.role === 'MANAGER';
  const operator = user.role === 'OPERATOR';
  const feature = (code: string) => canViewFeature(user, code);
  const managesTeam = !operator || Boolean(user.departmentAdmin);
  const entries = (items: (WorkspaceEntry | false)[]) => items.filter((item): item is WorkspaceEntry => item !== false);

  const groups: WorkspaceDirection[] = [
    {
      key: 'goals', label: '目标与方向', icon: <AimOutlined/>,
      entries: entries([
        managesTeam && feature('METRICS') && {path:'/metrics', label:'目标管理', icon:<AimOutlined/>},
        operator && canViewHomeModule(user, 'HOME_PERSONAL_GOALS') && {path:'/#personal-goals', label:'我的目标与进度', icon:<BarChartOutlined/>},
        (manager || operator || user.role==='SUPER_ADMIN') && {path:'/workspace/goals/acquisition', label:'本月获客方向', icon:<CompassOutlined/>},
      ]),
    },
    {
      key: 'execution', label: '监督与执行', icon: <CheckCircleOutlined/>,
      entries: entries([
        !operator && feature('FOLLOW_UPS') && {path:'/follow-ups', label:'管理跟进', icon:<WarningOutlined/>},
        feature('TASKS') && {path:'/tasks', label:'任务中心', icon:<CheckCircleOutlined/>},
        feature('APPS') && {path:'/apps', label:'应用中心', icon:<AppstoreOutlined/>},
        managesTeam && feature('TEAM') && {path:'/team', label:manager&&!user.departmentAdmin?'团队成员':'团队管理', icon:<TeamOutlined/>},
      ]),
    },
    {
      key: 'review', label: '复盘与总结', icon: <BarChartOutlined/>,
      entries: entries([
        feature('DATA_CENTER') && {path:'/data-center', label:'数据中心', icon:<BarChartOutlined/>},
      ]),
    },
    {
      key: 'learning', label: '学习与创新', icon: <ReadOutlined/>,
      entries: entries([
        feature('LEARNING') && {path:'/learning', label:operator?'学习地图':'学习中心', icon:<CheckCircleOutlined/>},
        feature('LEARNING') && {path:'/learning?tab=library', label:'学习库', icon:<ReadOutlined/>},
      ]),
    },
  ];
  return groups.filter(group=>group.entries.length>0);
}

export function activeWorkspaceEntry(
  directions: WorkspaceDirection[],
  location: {pathname:string; search:string; hash:string},
) {
  const {pathname,search,hash}=location;
  const library=pathname==='/learning'&&new URLSearchParams(search).get('tab')==='library';
  const entryKey=library?'/learning?tab=library':pathname.startsWith('/apps/')?'/apps':pathname==='/'?pathname+hash:pathname;
  const direction=directions.find(group=>group.entries.some(entry=>entry.path===entryKey));
  return {groupKey:direction?.key,entryKey:direction?entryKey:pathname==='/'?'/':undefined};
}

export function WorkspaceHomeLinks({directions,onOpen}: {
  directions: WorkspaceDirection[];
  onOpen: (key:string)=>void;
}) {
  return <nav className="workspace-home-links" aria-label="工作方向">
    {directions.map(direction=><button type="button" key={direction.key} onClick={()=>onOpen(direction.key)}>
      <span className="workspace-direction-icon">{direction.icon}</span>
      <strong>{direction.label}</strong>
      <ArrowRightOutlined className="workspace-direction-arrow" aria-hidden/>
    </button>)}
  </nav>;
}
