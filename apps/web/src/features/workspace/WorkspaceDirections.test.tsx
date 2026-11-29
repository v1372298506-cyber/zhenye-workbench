import {expect,it} from 'vitest';
import {activeWorkspaceEntry,workspaceDirections} from './WorkspaceDirections';
import type {User} from '../../types';

const user=(role:User['role'],permissions:string[]=[],extra:Partial<User>={}):User=>({
  id:'member',name:'示例',username:'example',crmEmployeeId:null,role,teamId:'team',
  active:true,mustChangePassword:false,permissions,joinedAt:'2026-01-01',joinedAtSource:'MANUAL',
  employmentStatus:'IN_SERVICE',leftAt:null,managerAssignedAt:null,...extra,
});

it('orders the four directions and retains the original menu destinations as children',()=>{
  const directions=workspaceDirections(user('MANAGER'));
  expect(directions.map(group=>group.label)).toEqual(['目标与方向','监督与执行','复盘与总结','学习与创新']);
  const entries=directions.flatMap(group=>group.entries);
  for(const path of ['/daily-reports','/apps','/learning','/tasks','/team','/follow-ups','/metrics','/data-center']){
    expect(entries.filter(entry=>entry.path===path)).toHaveLength(1);
  }
  expect(directions[2].entries[0]).toMatchObject({path:'/data-center',label:'数据中心'});
});

it('keeps personal views for members and respects disabled modules',()=>{
  const groups=workspaceDirections(user('OPERATOR',['DATA_CENTER','HOME_PERSONAL_GOALS']));
  const paths=groups.flatMap(group=>group.entries.map(entry=>entry.path));
  expect(paths).toContain('/#personal-goals');
  expect(paths).toContain('/dispatch-warnings');
  expect(paths).not.toContain('/metrics');
  expect(paths).not.toContain('/#personal-operations');
  expect(paths).not.toContain('/team');
  expect(paths).not.toContain('/learning');
});

it('uses existing department access and limits workflow setup to the global administrator',()=>{
  const department=workspaceDirections(user('MANAGER',['APPS'],{departmentAdmin:true}));
  const departmentPaths=department.flatMap(group=>group.entries.map(entry=>entry.path));
  const globalPaths=workspaceDirections(user('SUPER_ADMIN')).flatMap(group=>group.entries.map(entry=>entry.path));
  expect(departmentPaths).toContain('/team');
  expect(departmentPaths).toContain('/metrics');
  expect(departmentPaths).not.toContain('/battle-steps');
  for(const settings of ['/battle-steps','/settings','/operations']){
    expect(globalPaths).toContain(settings);
    expect(departmentPaths).not.toContain(settings);
  }
});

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
