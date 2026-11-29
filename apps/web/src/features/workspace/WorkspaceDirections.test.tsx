import {expect,it} from 'vitest';
import {workspaceDirections} from './WorkspaceDirections';
import type {User} from '../../types';

const user=(role:User['role'],permissions:string[]=[],extra:Partial<User>={}):User=>({
  id:'member',name:'示例',username:'example',crmEmployeeId:null,role,teamId:'team',
  active:true,mustChangePassword:false,permissions,joinedAt:'2026-01-01',joinedAtSource:'MANUAL',
  employmentStatus:'IN_SERVICE',leftAt:null,managerAssignedAt:null,...extra,
});

it('orders the four directions and opens the three data center views directly',()=>{
  const directions=workspaceDirections(user('MANAGER'));
  expect(directions.map(group=>group.label)).toEqual(['目标与方向','监督与执行','复盘与总结','学习与创新']);
  expect(directions[2].entries.map(entry=>entry.path)).toEqual([
    '/data-center?view=report','/data-center?view=compare','/data-center?view=sales','/#management-review',
  ]);
});

it('keeps personal views for members and respects disabled modules',()=>{
  const groups=workspaceDirections(user('OPERATOR',['DATA_CENTER','HOME_PERSONAL_GOALS']));
  const paths=groups.flatMap(group=>group.entries.map(entry=>entry.path));
  expect(paths).toContain('/#personal-goals');
  expect(paths).toContain('/dispatch-warnings');
  expect(paths).not.toContain('/metrics');
  expect(paths).not.toContain('/#personal-operations');
  expect(paths).not.toContain('/team');
  expect(paths).not.toContain('/learning?tab=map');
});

it('uses existing department access and limits workflow setup to the global administrator',()=>{
  const department=workspaceDirections(user('MANAGER',['APPS'],{departmentAdmin:true}));
  const departmentPaths=department.flatMap(group=>group.entries.map(entry=>entry.path));
  const globalPaths=workspaceDirections(user('SUPER_ADMIN')).flatMap(group=>group.entries.map(entry=>entry.path));
  expect(departmentPaths).toContain('/team');
  expect(departmentPaths).toContain('/metrics');
  expect(departmentPaths).not.toContain('/battle-steps');
  expect(globalPaths).toContain('/battle-steps');
});
