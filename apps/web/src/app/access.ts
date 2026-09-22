import type { Role, User } from '../types';

export const managerFeatureOptions=[{value:'APPS',label:'应用中心'},{value:'LEARNING',label:'学习中心'},{value:'TASKS',label:'任务中心'},{value:'TEAM',label:'团队成员'},{value:'FOLLOW_UPS',label:'管理跟进'},{value:'METRICS',label:'目标管理'},{value:'DATA_CENTER',label:'数据中心'}];
export const managerHomeModuleOptions=[{value:'HOME_TEAM_PROGRESS',label:'团队今日进度'},{value:'HOME_ALERTS',label:'异常与待处理'},{value:'HOME_REPORTS',label:'团队填报概览'},{value:'HOME_PERSONAL',label:'组长个人今日数据'},{value:'HOME_LEARNING',label:'学习中心'}];
export const operatorFeatureOptions=[{value:'APPS',label:'应用中心'},{value:'LEARNING',label:'学习地图'},{value:'TASKS',label:'任务中心'},{value:'DATA_CENTER',label:'数据中心（我的周报）'}];
export const operatorHomeModuleOptions=[{value:'HOME_PERSONAL_DIMENSIONS',label:'我的三维看板'},{value:'HOME_PERSONAL_GOALS',label:'我的目标与进度'},{value:'HOME_PERSONAL_SALES',label:'我的成交看板'},{value:'HOME_LEARNING',label:'学习地图'}];

managerFeatureOptions.push({value:'DISPATCH_REFERENCE',label:'帧颜派单成交参考'});
operatorFeatureOptions.push({value:'DISPATCH_REFERENCE',label:'帧颜派单成交参考'});
const defaultFeaturesByRole:Partial<Record<Role,string[]>>={MANAGER:managerFeatureOptions.filter(item=>item.value!=='DISPATCH_REFERENCE').map(item=>item.value),OPERATOR:operatorFeatureOptions.filter(item=>item.value!=='DISPATCH_REFERENCE').map(item=>item.value)};
const defaultHomeModulesByRole:Partial<Record<Role,string[]>>={MANAGER:managerHomeModuleOptions.map(item=>item.value),OPERATOR:operatorHomeModuleOptions.map(item=>item.value)};
const isAdminRole=(role:Role|undefined)=>role==='SUPER_ADMIN'||role==='ZHENYAN_ADMIN'||role==='YEMEI_ADMIN';

/** A configured list replaces the role default; admins retain complete access. */
export const canViewFeature=(user:User|undefined,feature:string)=>{if(!user||isAdminRole(user.role))return true;const configured=(user.permissions??[]).filter(item=>!item.startsWith('HOME_')&&item!=='DAILY_REPORTS');return configured.length?configured.includes(feature):(defaultFeaturesByRole[user.role]??[]).includes(feature);};
export const canViewHomeModule=(user:User|undefined,module:string)=>{if(!user||isAdminRole(user.role))return true;const configured=(user.permissions??[]).filter(item=>item.startsWith('HOME_'));return configured.length?configured.includes(module):(defaultHomeModulesByRole[user.role]??[]).includes(module);};

export const canViewDispatchReference=(user:User|undefined,teams:{id:string;brand?:string}[])=>{
  if(!user?.active)return false;
  if(user.role==='SUPER_ADMIN'||user.role==='ZHENYAN_ADMIN')return true;
  return ['MANAGER','OPERATOR'].includes(user.role)&&user.permissions?.includes('DISPATCH_REFERENCE')&&teams.some(team=>team.id===user.teamId&&team.brand==='ZHENYAN');
};
