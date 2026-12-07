import { Role } from "../data";
import { type StoredMember } from "../store";
import { departmentAdminScope, departmentContext, type DepartmentAdminScope } from "../department-access";
import { adminBrand, canAccessMember, canAccessTeam, isAdmin, isBrandAdmin, visibleTeamsFor } from "../access-scope";
import { measureQueryStage } from "../request-timing";
import { store } from "../platform/workbench-state";

export const accountUser = (id?: string) => store.members.find(m=>m.id===id&&m.active)??store.members.find(m=>m.role==='OPERATOR'&&m.active)??store.members[0];

type WorkbenchActor=StoredMember&{departmentAccess?:DepartmentAdminScope};

export const currentUser = (id?: string):WorkbenchActor => measureQueryStage('actorLookup',()=>{
  const actor=accountUser(id),scope=departmentContext.getStore();
  const departmentAccess=departmentAdminScope(actor,store.departments??[],store.teams);
  if(scope&&scope.actorId===id)return {...actor,departmentAccess,role:'MANAGER',teamId:scope.teamId,permissions:[]};
  return departmentAccess?{...actor,departmentAccess}:actor;
});

export const canManage = (role: Role) => role === 'MANAGER' || isAdmin({role});

export const canManagerEditMember = (actor:any, member:any) => actor.role==='MANAGER'&&!!actor.teamId&&member.teamId===actor.teamId&&member.role==='OPERATOR';

export const teamsForActor = (actor:any) => visibleTeamsFor(actor,store.teams);

const scopedTeamIds = (actor:any) => new Set(teamsForActor(actor).map(team=>team.id));

export const canAccessTeamScope = (actor:any,teamId:string|null|undefined) => measureQueryStage('scopeCheck',()=>canAccessTeam(actor,teamId,store.teams));

export const canAccessMemberScope = (actor:any,member:any) => measureQueryStage('scopeCheck',()=>canAccessMember(actor,member,store.teams));

export const isBrandScopedAdmin = (actor:any) => isBrandAdmin(actor);

export const isTeamAdmin = (actor:WorkbenchActor) => Boolean(actor.departmentAccess)||isAdmin(actor);

export const canAdminTeam = (actor:WorkbenchActor,teamId:string|null|undefined) =>
  actor.departmentAccess?!!teamId&&actor.departmentAccess.teamIds.has(teamId):canAccessTeamScope(actor,teamId);

export const canReadDepartmentMember = (actor:WorkbenchActor,member:StoredMember|undefined) =>
  !!member&&(member.role==='MANAGER'||member.role==='OPERATOR')&&!!member.teamId&&!!actor.departmentAccess?.teamIds.has(member.teamId);

export const canAdminMember = (actor:WorkbenchActor,member:StoredMember|undefined) => actor.departmentAccess
  ?canReadDepartmentMember(actor,member)&&!(store.departments??[]).some(department=>department.headMemberId===member?.id)
  :canAccessMemberScope(actor,member);

export const isOperatingDepartment = (actor:WorkbenchActor) => !!actor.departmentAccess&&!departmentContext.getStore()?.teamId;

export const reportTeamScope = (actor:WorkbenchActor,requestedTeamId?:string) => {
  const department=isOperatingDepartment(actor)?actor.departmentAccess:undefined;
  const teamId=department?requestedTeamId:actor.role==='MANAGER'||actor.role==='OPERATOR'?actor.teamId:requestedTeamId;
  const teams=department?store.teams.filter(team=>department.teamIds.has(team.id)):teamsForActor(actor);
  const fixedBrand=department?.brand??adminBrand(actor)??((actor.role==='MANAGER'||actor.role==='OPERATOR')?store.teams.find(team=>team.id===actor.teamId)?.brand??'ZHENYAN':undefined);
  return {department,teamId,teams,fixedBrand,personal:actor.role==='OPERATOR'&&!department};
};
