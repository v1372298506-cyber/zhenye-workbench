type Member={id:string;role:string;teamId:string|null;active:boolean;employmentStatus?:string};
type Team={id:string};

export function visibleTeams<T extends Team>(actor:{role:string;teamId:string|null},teams:T[]){
  return actor.role==='SUPER_ADMIN'?teams:teams.filter(team=>team.id===actor.teamId);
}

export function boardMembers<T extends Member>(actor:T,members:T[],requestedTeam?:string){
  if(actor.role==='OPERATOR')return members.filter(m=>m.id===actor.id&&m.active&&m.employmentStatus!=='LEFT');
  const teamId=actor.role==='MANAGER'?actor.teamId:requestedTeam;
  if(!teamId)return [];
  return members.filter(m=>m.teamId===teamId&&m.active&&m.employmentStatus!=='LEFT'&&m.role!=='SUPER_ADMIN');
}
