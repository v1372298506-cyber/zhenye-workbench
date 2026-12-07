import { canSignIn } from "./session";

export const publicMember = (member: any) => ({ id:member.id, name:member.name, username:member.username, crmEmployeeId:member.crmEmployeeId, role:member.role, teamId:member.teamId, active:canSignIn(member), mustChangePassword:member.mustChangePassword, permissions:member.permissions??[], joinedAt:member.joinedAt,joinedAtSource:member.joinedAtSource??'MANUAL',employmentStatus:member.employmentStatus??(member.active===false?'LEFT':'IN_SERVICE'),leftAt:member.leftAt??null,managerAssignedAt:member.managerAssignedAt??null });
