import {expect,it} from 'vitest';
import {activeWorkspaceEntry,workspaceDirections} from './WorkspaceDirections';
import type {User} from '../../types';

const user=(role:User['role'],permissions:string[]=[],extra:Partial<User>={}):User=>({
  id:'member',name:'示例',username:'example',crmEmployeeId:null,role,teamId:'team',
  active:true,mustChangePassword:false,permissions,joinedAt:'2026-01-01',joinedAtSource:'MANUAL',
  employmentStatus:'IN_SERVICE',leftAt:null,managerAssignedAt:null,...extra,
});

it('keeps the requested group order and only the selected submenu entries',()=>{
  const directions=workspaceDirections(user('MANAGER',[],{departmentAdmin:true}));
  expect(directions.map(group=>group.label)).toEqual(['目标与方向','监督与执行','复盘与总结','学习与创新']);
  expect(directions[0].entries.map(entry=>entry.label)).toEqual(['目标管理','本月获客方向']);
  expect(directions[1].entries.map(entry=>entry.label)).toEqual(['管理跟进','任务中心','应用中心','团队管理']);
  expect(directions[2].entries.map(entry=>entry.label)).toEqual(['数据中心']);
});

it('keeps personal views for members and respects disabled modules',()=>{
  const groups=workspaceDirections(user('OPERATOR',['DATA_CENTER','HOME_PERSONAL_GOALS']));
  const paths=groups.flatMap(group=>group.entries.map(entry=>entry.path));
  expect(paths).toContain('/#personal-goals');
  expect(paths).not.toContain('/dispatch-warnings');
  expect(paths).not.toContain('/daily-reports');
  expect(paths).not.toContain('/metrics');
  expect(paths).not.toContain('/#personal-operations');
  expect(paths).not.toContain('/team');
  expect(paths).not.toContain('/learning');
});

it('keeps approval scopes and a four-entry execution group for the global administrator',()=>{
  const department=workspaceDirections(user('MANAGER',['APPS'],{departmentAdmin:true}));
  const departmentPaths=department.flatMap(group=>group.entries.map(entry=>entry.path));
  const global=workspaceDirections(user('SUPER_ADMIN'));
  expect(departmentPaths).toContain('/team');
  expect(departmentPaths).toContain('/metrics');
  expect(global.find(group=>group.key==='execution')?.entries.map(entry=>entry.path))
    .toEqual(['/follow-ups','/tasks','/apps','/team']);
});

it.each(['SUPER_ADMIN','ZHENYAN_ADMIN','YEMEI_ADMIN'] as const)(
  'shows acquisition direction in the goals group for %s without a team',role=>{
    const groups=workspaceDirections(user(role,[],{teamId:null}));
    expect(groups.find(group=>group.key==='goals')?.entries.map(entry=>entry.label))
      .toEqual(['目标管理','本月获客方向']);
    expect(activeWorkspaceEntry(groups,{pathname:'/workspace/goals/acquisition',search:'',hash:''}))
      .toEqual({groupKey:'goals',entryKey:'/workspace/goals/acquisition'});
  },
);

it('highlights the original submenu destination for tabs and embedded apps',()=>{
  const directions=workspaceDirections(user('MANAGER'));
  expect(activeWorkspaceEntry(directions,{pathname:'/data-center',search:'?view=sales',hash:''}))
    .toEqual({groupKey:'review',entryKey:'/data-center'});
  expect(activeWorkspaceEntry(directions,{pathname:'/learning',search:'?tab=library',hash:''}))
    .toEqual({groupKey:'learning',entryKey:'/learning?tab=library'});
  expect(activeWorkspaceEntry(directions,{pathname:'/apps/example',search:'',hash:''}))
    .toEqual({groupKey:'execution',entryKey:'/apps'});
  expect(activeWorkspaceEntry(directions,{pathname:'/',search:'',hash:''}))
    .toEqual({groupKey:undefined,entryKey:'/'});
});
