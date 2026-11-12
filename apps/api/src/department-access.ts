import {AsyncLocalStorage} from 'node:async_hooks';
import {adminBrand,isGlobalAdmin} from './access-scope';
import type {StoredDepartment,StoredTeam} from './store';

type Member = {id:string;role:string;teamId:string|null;active:boolean;employmentStatus?:string};

export function belongsToDepartmentBrand(member:Member,department:Pick<StoredDepartment,'brand'>,teams:StoredTeam[]) {
  return member.active && member.employmentStatus!=='LEFT'
    && (adminBrand(member)??teams.find(team=>team.id===member.teamId)?.brand)===department.brand;
}

export function leadsDepartment(member:Member,department:StoredDepartment,teams:StoredTeam[]) {
  return department.headMemberId===member.id && belongsToDepartmentBrand(member,department,teams);
}

export function canViewDepartment(member:Member,department:StoredDepartment,teams:StoredTeam[]) {
  return isGlobalAdmin(member)||adminBrand(member)===department.brand||leadsDepartment(member,department,teams);
}

export const departmentContext=new AsyncLocalStorage<{actorId:string;teamId:string}>();

export function managedDepartmentTeams(member:Member,departments:StoredDepartment[],teams:StoredTeam[]) {
  return teams.flatMap(team=>{
    const department=departments.find(item=>item.id===team.departmentId&&item.brand===team.brand);
    return department&&leadsDepartment(member,department,teams)?[{id:team.id,name:team.name,departmentName:department.name}]:[];
  });
}
