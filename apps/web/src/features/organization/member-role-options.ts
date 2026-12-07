import type { Role } from "../../types";

export const roleLabel = {
  OPERATOR: "业务专员",
  MANAGER: "组长",
  SUPER_ADMIN: "超级管理员",
  ZHENYAN_ADMIN: "品牌超管",
  YEMEI_ADMIN: "品牌超管",
};

export const globalMemberRoleLabel = {
  ...roleLabel,
  ZHENYAN_ADMIN: "帧颜超管",
  YEMEI_ADMIN: "野美超管",
};

export const newMemberRoleOptions=(actorRole?:Role,departmentAdmin=false)=>{
  if(actorRole==='SUPER_ADMIN')return Object.entries(globalMemberRoleLabel).map(([value,label])=>({value,label}));
  const roles:Role[]=actorRole==='MANAGER'&&!departmentAdmin?['OPERATOR']:['OPERATOR','MANAGER'];
  return roles.map(value=>({value,label:roleLabel[value]}));
};

export const isBrandAdminRole=(role:Role|undefined)=>role==='ZHENYAN_ADMIN'||role==='YEMEI_ADMIN';
