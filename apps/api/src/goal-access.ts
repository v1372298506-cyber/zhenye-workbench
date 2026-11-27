import { canAccessMember, canAccessTeam, isAdmin, isGlobalAdmin, type ScopedTeam } from './access-scope';
import type {DepartmentAdminScope} from './department-access';

type Actor = { id: string; role: string; teamId: string | null; departmentAccess?:DepartmentAdminScope };
type GoalRef = { scope: string; userId: string | null; teamId: string | null };
type Member = {id:string;teamId:string|null;role:string;active:boolean;employmentStatus?:string};

export function canWriteGoal(actor: Actor, scope:string, targetId:string|null, members:Member[], teams:ScopedTeam[]) {
  if (scope !== 'TEAM' && scope !== 'USER') return false;
  if (isGlobalAdmin(actor)) return true;
  if (actor.departmentAccess) {
    if(scope==='TEAM')return !!targetId&&actor.departmentAccess.teamIds.has(targetId);
    const target=members.find(member=>member.id===targetId);
    return !!target?.teamId&&target.active&&target.employmentStatus!=='LEFT'
      &&(target.role==='MANAGER'||target.role==='OPERATOR')&&actor.departmentAccess.teamIds.has(target.teamId);
  }
  if (scope === 'TEAM') return isAdmin(actor) && canAccessTeam(actor,targetId,teams);
  const member = members.find(item => item.id === targetId);
  if (isAdmin(actor)) return canAccessMember(actor,member,teams);
  return actor.role === 'MANAGER' && !!actor.teamId && !!member
    && member.teamId === actor.teamId && (member.role === 'OPERATOR' || member.id === actor.id)
    && member.active && member.employmentStatus !== 'LEFT';
}

export function canReadGoal(actor: Actor, goal: GoalRef, members: Array<{ id: string; teamId: string | null }>) {
  if (['SUPER_ADMIN','ZHENYAN_ADMIN','YEMEI_ADMIN'].includes(actor.role)) return true;
  if (goal.scope === 'USER' && goal.userId === actor.id) return true;
  if(actor.departmentAccess){
    const teamId=goal.scope==='TEAM'?goal.teamId:members.find(member=>member.id===goal.userId)?.teamId;
    return !!teamId&&actor.departmentAccess.teamIds.has(teamId);
  }
  if (actor.role !== 'MANAGER' || !actor.teamId) return false;
  return goal.scope === 'TEAM' ? goal.teamId === actor.teamId : members.some((member) => member.id === goal.userId && member.teamId === actor.teamId);
}
