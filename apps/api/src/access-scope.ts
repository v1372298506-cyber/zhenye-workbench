export type Brand = 'ZHENYAN' | 'YEMEI';

export type ScopedActor = { role:string; teamId:string|null };
export type ScopedTeam = { id:string; brand?:string };
export type ScopedMember = { id:string; teamId:string|null };

export const isGlobalAdmin = (actor:Pick<ScopedActor,'role'>) => actor.role==='SUPER_ADMIN';
export const isBrandAdmin = (actor:Pick<ScopedActor,'role'>) => actor.role==='ZHENYAN_ADMIN'||actor.role==='YEMEI_ADMIN';
export const isAdmin = (actor:Pick<ScopedActor,'role'>) => isGlobalAdmin(actor)||isBrandAdmin(actor);
export const adminBrand = (actor:Pick<ScopedActor,'role'>):Brand|null => actor.role==='ZHENYAN_ADMIN'?'ZHENYAN':actor.role==='YEMEI_ADMIN'?'YEMEI':null;

export const visibleTeamsFor = <T extends ScopedTeam>(actor:ScopedActor,teams:T[]) => {
  if(isGlobalAdmin(actor))return teams;
  const brand=adminBrand(actor);
  if(brand)return teams.filter(team=>(team.brand??'ZHENYAN')===brand);
  return teams.filter(team=>team.id===actor.teamId);
};

export const canAccessTeam = (actor:ScopedActor,teamId:string|null|undefined,teams:ScopedTeam[]) => {
  if(!teamId)return false;
  if(isGlobalAdmin(actor))return teams.some(team=>team.id===teamId);
  const brand=adminBrand(actor);
  if(brand)return teams.some(team=>team.id===teamId&&(team.brand??'ZHENYAN')===brand);
  return actor.teamId===teamId;
};

export const canAccessMember = (actor:ScopedActor,member:ScopedMember|undefined,teams:ScopedTeam[]) =>
  !!member&&canAccessTeam(actor,member.teamId,teams);
