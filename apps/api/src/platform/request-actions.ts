import { CrmGatewayClient } from "../crm-gateway";
import { store } from "./workbench-state";
import { currentUser } from "../auth/request-access";

export async function audit(id:string|undefined,action:string,resource:string,resourceId?:string,details?:Record<string,unknown>){try{await store.audit(currentUser(id),action,resource,resourceId,details);}catch(error){console.error('Audit log write failed',error);}}

export async function syncJoinedAt(crm: CrmGatewayClient, members:typeof store.members){const bound=members.filter((member)=>member.crmEmployeeId);if(!bound.length)return 0;try{const profiles=await crm.employees(bound.map((member)=>member.crmEmployeeId!));const byId=new Map(profiles.map((item)=>[item.crmEmployeeId,item.createdAt]));let changed=0;for(const member of bound){const date=byId.get(member.crmEmployeeId!);if(!date)continue;const joinedAt=new Date(`${date}T00:00:00+08:00`).toISOString();if(member.joinedAt!==joinedAt||member.joinedAtSource!=='CRM'){member.joinedAt=joinedAt;member.joinedAtSource='CRM';changed++;}}if(changed)await store.save();return changed;}catch(error){console.error('CRM employee joined-at sync failed',error);return 0;}}
