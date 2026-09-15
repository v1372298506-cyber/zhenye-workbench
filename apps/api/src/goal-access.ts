type Actor = { id: string; role: string; teamId: string | null };
type GoalRef = { scope: string; userId: string | null; teamId: string | null };

export function canWriteGoal(actor: Actor, scope:string, targetId:string, members:Array<{id:string;teamId:string|null;role:string;active:boolean;employmentStatus?:string}>) {
  if(['SUPER_ADMIN','ZHENYAN_ADMIN','YEMEI_ADMIN'].includes(actor.role))return true;
  if(actor.role!=='MANAGER'||!actor.teamId)return false;
  return scope==='TEAM'?targetId===actor.teamId:members.some(member=>member.id===targetId&&member.teamId===actor.teamId&&(member.role==='OPERATOR'||member.id===actor.id)&&member.active&&member.employmentStatus!=='LEFT');
}

export function canReadGoal(actor: Actor, goal: GoalRef, members: Array<{ id: string; teamId: string | null }>) {
  if (['SUPER_ADMIN','ZHENYAN_ADMIN','YEMEI_ADMIN'].includes(actor.role)) return true;
  if (goal.scope === 'USER' && goal.userId === actor.id) return true;
  if (actor.role !== 'MANAGER' || !actor.teamId) return false;
  return goal.scope === 'TEAM' ? goal.teamId === actor.teamId : members.some((member) => member.id === goal.userId && member.teamId === actor.teamId);
}
