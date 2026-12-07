import type { Role, User } from '../types';

export const managerFeatureOptions=[{value:'APPS',label:'应用中心'},{value:'LEARNING',label:'学习中心'},{value:'TASKS',label:'任务中心'},{value:'TEAM',label:'团队成员'},{value:'FOLLOW_UPS',label:'管理跟进'},{value:'METRICS',label:'目标管理'},{value:'DATA_CENTER',label:'数据中心'}];
export const managerHomeModuleOptions=[{value:'HOME_TEAM_PROGRESS',label:'团队今日进度'},{value:'HOME_ALERTS',label:'异常与待处理'},{value:'HOME_REPORTS',label:'团队填报概览'},{value:'HOME_PERSONAL',label:'组长个人今日数据'},{value:'HOME_LEARNING',label:'学习中心'}];
export const operatorFeatureOptions=[{value:'APPS',label:'应用中心'},{value:'LEARNING',label:'学习地图'},{value:'TASKS',label:'任务中心'},{value:'DATA_CENTER',label:'数据中心（我的周报）'}];
export const operatorHomeModuleOptions=[{value:'HOME_PERSONAL_DIMENSIONS',label:'我的三维看板'},{value:'HOME_PERSONAL_GOALS',label:'我的目标与进度'},{value:'HOME_LEARNING',label:'学习地图'}];

const defaultFeaturesByRole:Partial<Record<Role,string[]>>={MANAGER:managerFeatureOptions.map(item=>item.value),OPERATOR:operatorFeatureOptions.map(item=>item.value)};

// Old records can explicitly grant only the retired module. Keep their feature scope empty.
export const isRetiredFeature=(code:string)=>code==='DISPATCH_REFERENCE';
const isOptionalFeature=(code:string)=>!code.startsWith('HOME_')&&code!=='DAILY_REPORTS';
export const hasOnlyRetiredFeature=(permissions:string[]=[])=>{
  const features=permissions.filter(isOptionalFeature);
  return features.length>0&&features.every(isRetiredFeature);
};
const defaultHomeModulesByRole:Partial<Record<Role,string[]>>={MANAGER:managerHomeModuleOptions.map(item=>item.value),OPERATOR:operatorHomeModuleOptions.map(item=>item.value)};
export const roleBrand=(role:Role|undefined):'ZHENYAN'|'YEMEI'|undefined=>role==='ZHENYAN_ADMIN'?'ZHENYAN':role==='YEMEI_ADMIN'?'YEMEI':undefined;
export const isAdminRole=(role:Role|undefined)=>role==='SUPER_ADMIN'||role==='ZHENYAN_ADMIN'||role==='YEMEI_ADMIN';
const departmentFeatures=new Set(['TEAM','METRICS','DATA_CENTER','TASKS','FOLLOW_UPS','LEARNING']);

/** A configured list replaces the role default; admins retain complete access. */
export const canViewFeature=(user:User|undefined,feature:string)=>{if(isRetiredFeature(feature))return false;if(!user||isAdminRole(user.role)||user.departmentAdmin&&departmentFeatures.has(feature))return true;const configured=(user.permissions??[]).filter(isOptionalFeature);return configured.length?configured.includes(feature):(defaultFeaturesByRole[user.role]??[]).includes(feature);};
export const canViewHomeModule=(user:User|undefined,module:string)=>{if(!user||isAdminRole(user.role))return true;const configured=(user.permissions??[]).filter(item=>item.startsWith('HOME_'));return configured.length?configured.includes(module):(defaultHomeModulesByRole[user.role]??[]).includes(module);};
