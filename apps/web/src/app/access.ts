import type { Role, User } from '../types';

export const managerFeatureOptions=[{value:'APPS',label:'应用中心'},{value:'LEARNING',label:'学习中心'},{value:'TASKS',label:'任务中心'},{value:'TEAM',label:'团队成员'},{value:'FOLLOW_UPS',label:'管理跟进'},{value:'METRICS',label:'目标管理'},{value:'DATA_CENTER',label:'数据中心'},{value:'SALES_FORECAST',label:'成交预估'}];
export const managerHomeModuleOptions=[{value:'HOME_TEAM_PROGRESS',label:'团队今日进度'},{value:'HOME_ALERTS',label:'异常与待处理'},{value:'HOME_REPORTS',label:'团队填报概览'},{value:'HOME_PERSONAL',label:'组长个人今日数据'},{value:'HOME_LEARNING',label:'学习中心'}];
export const operatorFeatureOptions=[{value:'APPS',label:'应用中心'},{value:'LEARNING',label:'学习地图'},{value:'TASKS',label:'任务中心'},{value:'DATA_CENTER',label:'数据中心（我的周报）'},{value:'SALES_FORECAST',label:'成交预估'}];
export const operatorHomeModuleOptions=[{value:'HOME_PERSONAL_DIMENSIONS',label:'我的三维看板'},{value:'HOME_PERSONAL_GOALS',label:'我的目标与进度'},{value:'HOME_PERSONAL_SALES',label:'我的成交看板'},{value:'HOME_LEARNING',label:'学习地图'}];

const defaultFeaturesByRole:Partial<Record<Role,string[]>>={MANAGER:managerFeatureOptions.map(item=>item.value),OPERATOR:operatorFeatureOptions.map(item=>item.value)};
const defaultHomeModulesByRole:Partial<Record<Role,string[]>>={MANAGER:managerHomeModuleOptions.map(item=>item.value),OPERATOR:operatorHomeModuleOptions.map(item=>item.value)};
const isAdminRole=(role:Role|undefined)=>role==='SUPER_ADMIN'||role==='ZHENYAN_ADMIN'||role==='YEMEI_ADMIN';

/** A configured list replaces the role default; admins retain complete access. */
export const canViewFeature=(user:User|undefined,feature:string)=>{if(!user||isAdminRole(user.role))return true;const configured=(user.permissions??[]).filter(item=>!item.startsWith('HOME_')&&item!=='DAILY_REPORTS');return configured.length?configured.includes(feature):(defaultFeaturesByRole[user.role]??[]).includes(feature);};
export const canViewHomeModule=(user:User|undefined,module:string)=>{if(!user||isAdminRole(user.role))return true;const configured=(user.permissions??[]).filter(item=>item.startsWith('HOME_'));return configured.length?configured.includes(module):(defaultHomeModulesByRole[user.role]??[]).includes(module);};
