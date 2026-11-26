import type { Role } from './data';

/**
 * 组长、组员可由超管配置的前端模块编码。
 * 新增编码时必须同时补齐：管理端选择项、导航/路由守卫、首页渲染及对应测试。
 */
export const configurablePermissionCodes = new Set([
  'APPS', 'LEARNING', 'TASKS', 'TEAM', 'FOLLOW_UPS', 'METRICS', 'DATA_CENTER',
  'HOME_TEAM_PROGRESS', 'HOME_ALERTS', 'HOME_REPORTS', 'HOME_PERSONAL', 'HOME_LEARNING',
  'HOME_PERSONAL_DIMENSIONS', 'HOME_PERSONAL_GOALS', 'HOME_PERSONAL_SALES',
]);

export const normalizedPermissions = (role: Role, value: unknown) =>
  ['MANAGER', 'OPERATOR'].includes(role) && Array.isArray(value)
    ? [...new Set(value.map(String).filter((code) => configurablePermissionCodes.has(code)))]
    : [];

export function updatedMemberPermissions(role:Role,value:unknown,previous:string[]=[]){
  const permissions=normalizedPermissions(role,value);
  const retiredReference='DISPATCH_REFERENCE';
  const previousFeatures=previous.filter(code=>!code.startsWith('HOME_')&&code!=='DAILY_REPORTS');
  // Preserve the explicit empty feature scope of old reference-only accounts.
  if(previousFeatures.length>0&&previousFeatures.every(code=>code===retiredReference)
    && !permissions.some(code=>!code.startsWith('HOME_'))){
    return [...permissions,retiredReference];
  }
  return permissions;
}

export const hasRequiredHomeModule = (role: Role, permissions: string[]) =>
  role === 'MANAGER'
    ? permissions.some((code) => code.startsWith('HOME_'))
    : permissions.some((code) => code.startsWith('HOME_PERSONAL_') || code === 'HOME_LEARNING');
