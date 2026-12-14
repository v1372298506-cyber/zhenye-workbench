import { beijingMemberDate, shanghaiDate, shiftDate } from "../report-period";
import { visibleTeams } from "../board-scope";
import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { company, Role } from "../data";
import { CrmGatewayClient } from "../crm-gateway";
import { type StoredDepartment, type StoredLeaveRequest, type StoredMember, type StoredTeam } from "../store";
import { belongsToDepartmentBrand, canViewDepartment, departmentContext, managedDepartmentTeams } from "../department-access";
import { normalizeUsername } from "../username";
import { adminBrand, isAdmin, isGlobalAdmin } from "../access-scope";
import { hasRequiredHomeModule, normalizedPermissions, updatedMemberPermissions } from "../permissions";
import { accountUser, canAccessMemberScope, canAccessTeamScope, canAdminMember, canAdminTeam, canManagerEditMember, canReadDepartmentMember, currentUser, isBrandScopedAdmin, isOperatingDepartment, isTeamAdmin } from "../auth/request-access";
import { store } from "../platform/workbench-state";
import { publicMember } from "../auth/public-member";
import { setPassword } from "../auth/session";
import { audit, syncJoinedAt } from "../platform/request-actions";

const validOrganizationBrand = (brand:unknown):brand is StoredTeam['brand']=>brand==='ZHENYAN'||brand==='YEMEI';

const organizationName = (name:unknown)=>typeof name==='string'?name.trim():'';

const leaveDateError = (leaveDate:string,joinedAt:string) => {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(leaveDate)||!Number.isFinite(Date.parse(leaveDate))||new Date(leaveDate).toISOString().slice(0,10)!==leaveDate)return 'INVALID_LEAVE_DATE';
  const joinedDate=beijingMemberDate(joinedAt);
  if(joinedDate&&leaveDate<joinedDate)return 'LEAVE_BEFORE_JOINED';
};

const markMemberLeft = (member:StoredMember,leaveDate:string) => {
  const previous={active:member.active,employmentStatus:member.employmentStatus,leftAt:member.leftAt,tokenVersion:member.tokenVersion};
  member.active=false;
  member.employmentStatus='LEFT';
  member.leftAt=new Date(leaveDate+'T00:00:00+08:00').toISOString();
  member.tokenVersion=(member.tokenVersion??0)+1;
  return ()=>Object.assign(member,previous);
};

@Controller('api')
export class OrganizationController {
  constructor(private readonly crm: CrmGatewayClient) {}

  @Get('companies') companies() { return [company]; }

  @Get('teams') listTeams(@Headers('x-demo-user') id?: string) {
    const actor=currentUser(id);
    return isOperatingDepartment(actor)?store.teams.filter(team=>canAdminTeam(actor,team.id)):visibleTeams(actor,store.teams);
  }

  @Get('departments') listDepartments(@Headers('x-demo-user') id?:string) {
    const actor=currentUser(id);
    if(isOperatingDepartment(actor))return store.departments.filter(department=>actor.departmentAccess?.departmentIds.has(department.id));
    const ownDepartment=store.teams.find(team=>team.id===actor.teamId)?.departmentId;
    return store.departments.filter(department=>canViewDepartment(actor,department,store.teams)||department.id===ownDepartment);
  }

  @Get('departments/managed-teams') listManagedDepartmentTeams(@Headers('x-demo-user') id?:string) {
    return managedDepartmentTeams(accountUser(id),store.departments,store.teams);
  }

  @Get('members') listMembers(@Headers('x-demo-user') id?: string) {
    const user = currentUser(id);
    return (isOperatingDepartment(user)?store.members.filter(member=>canReadDepartmentMember(user,member)):
      isGlobalAdmin(user) ? store.members : isBrandScopedAdmin(user) ? store.members.filter((member)=>canAccessMemberScope(user,member)) : store.members.filter((m) => m.teamId === user.teamId)).map(publicMember);
  }

  @Get('admin/leave-requests') listLeaveRequests(@Headers('x-demo-user') id?:string,@Query('status') status?:string) {
    const actor=currentUser(id);if(actor.role==='OPERATOR'&&!actor.departmentAccess)return {error:'FORBIDDEN'};
    const visible=store.leaveRequests.filter(request=>isGlobalAdmin(actor)||canAdminTeam(actor,request.teamId)).filter(request=>!status||request.status===status);
    return visible.map((request)=>{const member=store.members.find(item=>item.id===request.memberId),requester=store.members.find(item=>item.id===request.requestedBy),reviewer=store.members.find(item=>item.id===request.reviewerId);return {...request,memberName:member?.name??'已删除成员',memberUsername:member?.username??'',requesterName:requester?.name??'未知发起人',reviewerName:reviewer?.name??null};});
  }

  @Post('admin/members/:id/leave-requests') async createLeaveRequest(@Headers('x-demo-user') id:string|undefined,@Param('id') memberId:string,@Body() body:any) {
    const actor=currentUser(id);if(!actor.departmentAccess&&(actor.role!=='MANAGER'||!actor.teamId))return {error:'FORBIDDEN'};
    const member=store.members.find(item=>item.id===memberId);if(!member?.teamId||member.role!=='OPERATOR'||!member.active||member.employmentStatus==='LEFT'||
       (actor.departmentAccess?!canAdminMember(actor,member):member.teamId!==actor.teamId))return {error:'OUTSIDE_TEAM'};
    const leaveDate=String(body?.leaveDate??'');
    const dateError=leaveDateError(leaveDate,member.joinedAt);
    if(dateError)return {error:dateError};
    if(store.leaveRequests.some(request=>request.memberId===member.id&&request.status==='PENDING'))return {error:'LEAVE_REQUEST_PENDING'};
    const request={id:randomUUID(),memberId:member.id,teamId:member.teamId,requestedBy:actor.id,leaveDate,status:'PENDING' as const,submittedAt:new Date().toISOString(),reviewerId:null,reviewedAt:null,reviewNote:null};
    store.leaveRequests.push(request);await store.save();await audit(id,'LEAVE_REQUEST_CREATE','LEAVE_REQUEST',request.id,{memberId:member.id,teamId:member.teamId,leaveDate});return request;
  }

  @Post('admin/members/:id/confirm-leave') async confirmMemberLeave(
    @Headers('x-demo-user') id:string|undefined,@Param('id') memberId:string,@Body() body:any,
  ) {
    const actor=currentUser(id);
    if(!isGlobalAdmin(actor))return {error:'FORBIDDEN'};
    if(body?.confirmed!==true)return {error:'LEAVE_CONFIRMATION_REQUIRED'};
    const member=store.members.find(item=>item.id===memberId);
    if(!member)return {error:'MEMBER_NOT_FOUND'};
    if(!member.teamId||!canAccessTeamScope(actor,member.teamId)||(member.role!=='OPERATOR'&&member.role!=='MANAGER'))return {error:'INVALID_LEAVE_MEMBER'};
    if(member.employmentStatus==='LEFT')return {error:'MEMBER_ALREADY_LEFT'};
    const leaveDate=String(body.leaveDate??'');
    const dateError=leaveDateError(leaveDate,member.joinedAt);
    if(dateError)return {error:dateError};
    if(leaveDate>shanghaiDate())return {error:'LEAVE_DATE_IN_FUTURE'};

    const pending=store.leaveRequests.find(item=>item.memberId===memberId&&item.status==='PENDING');
    if(pending&&pending.teamId!==member.teamId)return {error:'LEAVE_REQUEST_TEAM_CHANGED'};
    const now=new Date().toISOString();
    const request:StoredLeaveRequest=pending??{
      id:randomUUID(),memberId,teamId:member.teamId,requestedBy:actor.id,leaveDate,submittedAt:now,
      status:'PENDING',reviewerId:null,reviewedAt:null,reviewNote:null,
    };
    const previousRequest=pending?{...pending}:undefined;
    Object.assign(request,{leaveDate,status:'APPROVED',reviewerId:actor.id,reviewedAt:now,reviewNote:'总超管直接确认离职'});
    if(!pending)store.leaveRequests.unshift(request);
    const undoMemberChange=markMemberLeft(member,leaveDate);
    try {
      await store.save({requireRecoveryFile:false});
    } catch(error) {
      undoMemberChange();
      if(previousRequest)Object.assign(request,previousRequest);
      else store.leaveRequests.splice(store.leaveRequests.indexOf(request),1);
      throw error;
    }
    await audit(id,'LEAVE_REQUEST_DIRECT_APPROVE','LEAVE_REQUEST',request.id,{
      memberId,teamId:request.teamId,leaveDate,previousRequestedDate:previousRequest?.leaveDate,
    });
    return {...request,member:publicMember(member)};
  }

  @Post('admin/members/:id/reactivate') async reactivateMember(
    @Headers('x-demo-user') id:string|undefined,@Param('id') memberId:string,@Body() body:{confirmed?:boolean},
  ) {
    const actor=currentUser(id);
    if(!id||actor.id!==id||!isGlobalAdmin(actor))return {error:'FORBIDDEN'};
    if(body?.confirmed!==true)return {error:'REACTIVATION_CONFIRMATION_REQUIRED'};
    const member=store.members.find(item=>item.id===memberId);
    if(!member)return {error:'NOT_FOUND'};
    if(!canAccessTeamScope(actor,member.teamId)||(member.role!=='OPERATOR'&&member.role!=='MANAGER')){
      return {error:'INVALID_REACTIVATION_MEMBER'};
    }
    if(member.employmentStatus!=='LEFT')return {error:'MEMBER_NOT_LEFT'};
    const others=store.members.filter(item=>item.id!==memberId&&item.active&&item.employmentStatus!=='LEFT');
    if(member.role==='MANAGER'&&others.some(item=>item.role==='MANAGER'&&item.teamId===member.teamId)){
      return {error:'TEAM_MANAGER_EXISTS'};
    }
    if(member.crmEmployeeId&&others.some(item=>item.crmEmployeeId===member.crmEmployeeId)){
      return {error:'DUPLICATE_CRM_EMPLOYEE_ID'};
    }
    const previous={active:member.active,employmentStatus:member.employmentStatus,leftAt:member.leftAt,tokenVersion:member.tokenVersion};
    member.active=true;
    member.employmentStatus='IN_SERVICE';
    member.leftAt=null;
    member.tokenVersion=(member.tokenVersion??0)+1;
    try{
      await store.save({requireRecoveryFile:false});
    }catch(error){
      Object.assign(member,previous);
      throw error;
    }
    await audit(id,'MEMBER_REACTIVATE','MEMBER',member.id,{previousLeftAt:previous.leftAt,teamId:member.teamId,role:member.role});
    return publicMember(member);
  }

  @Patch('admin/leave-requests/:id') async reviewLeaveRequest(@Headers('x-demo-user') id:string|undefined,@Param('id') requestId:string,@Body() body:any) {
    const actor=currentUser(id);if(!isTeamAdmin(actor))return {error:'FORBIDDEN'};
    const request=store.leaveRequests.find(item=>item.id===requestId);if(!request)return {error:'NOT_FOUND'};if(request.status!=='PENDING')return {error:'LEAVE_REQUEST_ALREADY_REVIEWED'};
    if(!canAdminTeam(actor,request.teamId))return {error:'OUTSIDE_SCOPE'};
    const decision=String(body.decision??'');if(decision!=='APPROVE'&&decision!=='REJECT')return {error:'INVALID_LEAVE_DECISION'};
    const member=store.members.find(item=>item.id===request.memberId);
    if(actor.departmentAccess&&!canAdminMember(actor,member))return {error:'OUTSIDE_SCOPE'};
    if(decision==='APPROVE'&&(!member||member.teamId!==request.teamId||member.employmentStatus==='LEFT')) {
      return {error:!member?'MEMBER_NOT_FOUND':member.teamId!==request.teamId?'LEAVE_REQUEST_TEAM_CHANGED':'MEMBER_ALREADY_LEFT'};
    }
    const previousRequest={...request};
    request.status=decision==='APPROVE'?'APPROVED':'REJECTED';request.reviewerId=actor.id;request.reviewedAt=new Date().toISOString();request.reviewNote=String(body.reviewNote??'').trim().slice(0,500)||null;
    const undoMemberChange=decision==='APPROVE'&&member?markMemberLeft(member,request.leaveDate):undefined;
    try {
      await store.save({requireRecoveryFile:false});
    } catch(error) {
      Object.assign(request,previousRequest);
      undoMemberChange?.();
      throw error;
    }
    await audit(id,decision==='APPROVE'?'LEAVE_REQUEST_APPROVE':'LEAVE_REQUEST_REJECT','LEAVE_REQUEST',request.id,{memberId:request.memberId,teamId:request.teamId,leaveDate:request.leaveDate,reviewNote:request.reviewNote});
    return {...request,member:member?publicMember(member):null};
  }

  @Get('member-vacations') async memberVacations(@Headers('x-demo-user') id:string|undefined,@Query('startDate') startDate=shanghaiDate(),@Query('endDate') endDate=shiftDate(shanghaiDate(),30),@Query('teamId') requestedTeamId?:string) {
    const actor=currentUser(id);if(actor.role==='OPERATOR'&&!actor.departmentAccess)return {error:'FORBIDDEN'};if(!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(endDate)||startDate>endDate)return {error:'INVALID_DATE_RANGE'};
    const teamId=actor.departmentAccess?(requestedTeamId??departmentContext.getStore()?.teamId):actor.role==='MANAGER'?actor.teamId:requestedTeamId;
    if(teamId&&!canAdminTeam(actor,teamId))return {error:'OUTSIDE_SCOPE'};
    const rows=await store.memberVacations({teamId:teamId??undefined,teamIds:actor.departmentAccess?[...actor.departmentAccess.teamIds]:undefined,startDate,endDate});return rows.map(item=>{const member=store.members.find(value=>value.id===item.memberId);return {...item,memberName:member?.name??'已删除成员',memberUsername:member?.username??'—'};});
  }

  @Post('member-vacations') async createMemberVacation(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const actor=currentUser(id);if(actor.role==='OPERATOR'&&!actor.departmentAccess)return {error:'FORBIDDEN'};const member=store.members.find(item=>item.id===String(body.memberId));const startDate=String(body.startDate??''),endDate=String(body.endDate??'');
    if(!member||member.role!=='OPERATOR'||!member.active||member.employmentStatus==='LEFT'||!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(endDate)||startDate>endDate)return {error:'INVALID_VACATION'};
    if(!canAdminMember(actor,member))return {error:'OUTSIDE_SCOPE'};
    const item=await store.createMemberVacation({memberId:member.id,teamId:member.teamId!,startDate,endDate,note:String(body.note??'').trim().slice(0,200)||null,createdBy:actor.id});await audit(id,'MEMBER_VACATION_CREATE','MEMBER_VACATION',item.id,{memberId:member.id,teamId:member.teamId,startDate,endDate});return {...item,memberName:member.name,memberUsername:member.username};
  }

  @Delete('member-vacations/:id') async deleteMemberVacation(@Headers('x-demo-user') id:string|undefined,@Param('id') vacationId:string) {
    const actor=currentUser(id);if(actor.role==='OPERATOR'&&!actor.departmentAccess)return {error:'FORBIDDEN'};const item=(await store.memberVacations({})).find(value=>value.id===vacationId);if(!item)return {error:'NOT_FOUND'};if(!canAdminTeam(actor,item.teamId))return {error:'OUTSIDE_SCOPE'};await store.deleteMemberVacation(item.id);await audit(id,'MEMBER_VACATION_DELETE','MEMBER_VACATION',item.id,{memberId:item.memberId,teamId:item.teamId,startDate:item.startDate,endDate:item.endDate});return {success:true};
  }

  private async saveDepartment(actor:ReturnType<typeof currentUser>,body:Record<string,unknown>,department?:StoredDepartment) {
    const ownBrand=adminBrand(actor);
    const brand=department?.brand??body.brand??ownBrand;
    if(!validOrganizationBrand(brand))return {error:'INVALID_BRAND'};
    if((ownBrand&&ownBrand!==brand)||(body.brand!==undefined&&body.brand!==brand))return {error:'OUTSIDE_SCOPE'};
    const name=body.name===undefined?department?.name??'':organizationName(body.name);
    if(!name||name.length>80)return {error:'INVALID_DEPARTMENT_NAME'};
    if(store.departments.some(item=>item.id!==department?.id&&item.brand===brand&&item.name===name))return {error:'DUPLICATE_DEPARTMENT_NAME'};
    const headMemberId=body.headMemberId===undefined?department?.headMemberId??null:body.headMemberId;
    if(headMemberId!==null&&typeof headMemberId!=='string')return {error:'INVALID_DEPARTMENT_HEAD'};
    if(body.headMemberId!==undefined&&headMemberId!==null){
      const head=store.members.find(member=>member.id===headMemberId);
      if(!head||!belongsToDepartmentBrand(head,{brand},store.teams))return {error:'INVALID_DEPARTMENT_HEAD'};
    }
    const teamIds=body.teamIds;
    if(teamIds!==undefined&&(!Array.isArray(teamIds)||teamIds.some(id=>typeof id!=='string'||!store.teams.some(team=>team.id===id&&team.brand===brand))))return {error:'INVALID_DEPARTMENT_TEAMS'};

    const saved={id:department?.id??randomUUID(),name,brand,headMemberId};
    if(department)Object.assign(department,saved);
    else store.departments.push(saved);
    if(Array.isArray(teamIds)){
      const selected=new Set(teamIds);
      for(const team of store.teams){
        if(selected.has(team.id))team.departmentId=saved.id;
        else if(team.departmentId===saved.id)team.departmentId=null;
      }
    }
    await store.save();
    await audit(actor.id,department?'DEPARTMENT_UPDATE':'DEPARTMENT_CREATE','DEPARTMENT',saved.id,{name,brand,headMemberId,teamIds});
    return saved;
  }

  @Post('admin/departments') async createDepartment(@Headers('x-demo-user') id:string|undefined,@Body() body:Record<string,unknown>) {
    const actor=currentUser(id);
    if(!isAdmin(actor))return {error:'FORBIDDEN'};
    return this.saveDepartment(actor,body);
  }

  @Patch('admin/departments/:id') async updateDepartment(@Headers('x-demo-user') id:string|undefined,@Param('id') departmentId:string,@Body() body:Record<string,unknown>) {
    const actor=currentUser(id);
    if(!isAdmin(actor))return {error:'FORBIDDEN'};
    const department=store.departments.find(item=>item.id===departmentId);
    if(!department||!canViewDepartment(actor,department,store.teams))return {error:'NOT_FOUND'};
    return this.saveDepartment(actor,body,department);
  }

  @Post('admin/teams') async createTeam(@Headers('x-demo-user') id: string | undefined, @Body() body: any) {
    const actor=currentUser(id);if (!isTeamAdmin(actor)) return { error: 'FORBIDDEN' };
    const ownBrand=actor.departmentAccess?.brand??adminBrand(actor),brand=body.brand??ownBrand??'ZHENYAN';
    if(!validOrganizationBrand(brand))return {error:'INVALID_BRAND'};
    if(ownBrand&&brand!==ownBrand)return {error:'OUTSIDE_SCOPE'};
    const name=organizationName(body.name);
    if(!name||name.length>80)return {error:'INVALID_TEAM_NAME'};
    const departmentId=body.departmentId??null;
    if(actor.departmentAccess&&!actor.departmentAccess.departmentIds.has(departmentId))return {error:'OUTSIDE_SCOPE'};
    if(departmentId!==null&&!store.departments.some(item=>item.id===departmentId&&item.brand===brand))return {error:'INVALID_TEAM_DEPARTMENT'};
    const team:StoredTeam={id:`team-${randomUUID()}`,companyId:company.id,name,brand,departmentId};
    store.teams.push(team);
    await store.save(); await audit(id,'TEAM_CREATE','TEAM',team.id,{name,brand,departmentId}); return team;
  }

  @Patch('admin/teams/:id') async updateTeam(@Headers('x-demo-user') id: string | undefined, @Param('id') teamId: string, @Body() body: any) {
    const actor=currentUser(id);if (!isTeamAdmin(actor)) return { error: 'FORBIDDEN' };
    const team = store.teams.find((item) => item.id === teamId); if (!team) return { error: 'NOT_FOUND' };
    if(!canAdminTeam(actor,teamId))return {error:'OUTSIDE_SCOPE'};
    if((isBrandScopedAdmin(actor)||actor.departmentAccess)&&body.brand!==undefined)return {error:'BRAND_CHANGE_FORBIDDEN'};
    const name=body.name===undefined?team.name:organizationName(body.name);
    if(!name||name.length>80)return {error:'INVALID_TEAM_NAME'};
    const brand=body.brand===undefined?team.brand:body.brand;
    if(!validOrganizationBrand(brand))return {error:'INVALID_BRAND'};
    const departmentId=body.departmentId===undefined?(brand===team.brand?team.departmentId??null:null):body.departmentId;
    if(actor.departmentAccess&&(!departmentId||!actor.departmentAccess.departmentIds.has(departmentId)))return {error:'OUTSIDE_SCOPE'};
    if(departmentId!==null&&!store.departments.some(item=>item.id===departmentId&&item.brand===brand))return {error:'INVALID_TEAM_DEPARTMENT'};
    Object.assign(team,{name,brand,departmentId});
    await store.save(); await audit(id,'TEAM_UPDATE','TEAM',team.id,{name,brand,departmentId}); return team;
  }

  @Delete('admin/teams/:id') async deleteTeam(@Headers('x-demo-user') id:string|undefined,@Param('id') teamId:string) {
    const actor=currentUser(id);if(!isTeamAdmin(actor))return {error:'FORBIDDEN'};if(!canAdminTeam(actor,teamId))return {error:'OUTSIDE_SCOPE'};
    if(store.members.some((member)=>member.teamId===teamId))return {error:'TEAM_NOT_EMPTY'};
    const index=store.teams.findIndex((team)=>team.id===teamId);if(index<0)return {error:'NOT_FOUND'};
    const teamName=store.teams[index].name;store.teams.splice(index,1); for(let i=store.goals.length-1;i>=0;i--)if(store.goals[i].teamId===teamId)store.goals.splice(i,1); await store.save();await audit(id,'TEAM_DELETE','TEAM',teamId,{name:teamName});return {success:true};
  }

  @Post('admin/members') async createMember(@Headers('x-demo-user') id: string | undefined, @Body() body: any) {
    const actor=currentUser(id);const manager=actor.role==='MANAGER'&&!actor.departmentAccess;
    if(!isTeamAdmin(actor)&&!manager)return {error:'FORBIDDEN'};if(manager&&!actor.teamId)return {error:'MANAGER_TEAM_REQUIRED'};
    const username = normalizeUsername(body.username);
    if (!username || store.members.some((item) => normalizeUsername(item.username) === username)) return { error: 'INVALID_OR_DUPLICATE_USERNAME' };
    const initialPassword=String(body.initialPassword??''); if (initialPassword.length<8) return { error:'PASSWORD_TOO_SHORT' };
    const crmEmployeeId=body.crmEmployeeId ? String(body.crmEmployeeId).trim() : null;
    const role=(manager?'OPERATOR':body.role??'OPERATOR') as Role; const teamId=manager?actor.teamId:body.teamId??null;
    if((isBrandScopedAdmin(actor)||actor.departmentAccess)&&(!['OPERATOR','MANAGER'].includes(role)||!canAdminTeam(actor,teamId)))return {error:'OUTSIDE_SCOPE'};
    if(role==='MANAGER'&&!teamId)return {error:'MANAGER_TEAM_REQUIRED'};
    if(role==='MANAGER'&&store.members.some((item)=>item.active&&item.role==='MANAGER'&&item.teamId===teamId))return {error:'TEAM_MANAGER_EXISTS'};
    const previousBinding=crmEmployeeId ? store.members.find((item)=>item.crmEmployeeId===crmEmployeeId) : undefined;
    if(actor.departmentAccess&&previousBinding&&!canAdminMember(actor,previousBinding))return {error:'DUPLICATE_CRM_EMPLOYEE_ID'};
    if (previousBinding?.active) return { error:'DUPLICATE_CRM_EMPLOYEE_ID', memberName:previousBinding.name };
    if (previousBinding) previousBinding.crmEmployeeId=null;
    const joinedAt=/^\d{4}-\d{2}-\d{2}$/.test(String(body.joinedAt??''))?new Date(`${body.joinedAt}T00:00:00+08:00`).toISOString():new Date().toISOString();
    const employmentStatus:'IN_SERVICE'|'LEFT'=body.employmentStatus==='LEFT'?'LEFT':'IN_SERVICE';
    const member = { id: `member-${Date.now()}`, name: String(body.name ?? '').trim(), username, authSubject: null, crmEmployeeId, role, teamId, active: employmentStatus==='IN_SERVICE'&&body.active !== false, passwordHash:null, passwordSalt:null, mustChangePassword:false, tokenVersion:0,permissions:normalizedPermissions(role,body.permissions),joinedAt,joinedAtSource:'MANUAL',employmentStatus,leftAt:employmentStatus==='LEFT'?new Date().toISOString():null,managerAssignedAt:role==='MANAGER'?new Date().toISOString():null };
    setPassword(member,initialPassword,false); store.members.push(member);await store.save();if(crmEmployeeId)await syncJoinedAt(this.crm, [member]); await audit(id,'MEMBER_CREATE','MEMBER',member.id,{name:member.name,role:member.role,teamId:member.teamId,joinedAtSource:member.joinedAtSource}); return publicMember(member);
  }

  @Patch('admin/members/:id') async updateMember(@Headers('x-demo-user') id: string | undefined, @Param('id') memberId: string, @Body() body: any) {
    const actor=currentUser(id);
    const member = store.members.find((item) => item.id === memberId); if (!member) return { error: 'NOT_FOUND' };
    if(actor.role==='MANAGER'&&!actor.departmentAccess){
      if(!canManagerEditMember(actor,member))return {error:'FORBIDDEN'};
      if(Object.keys(body).some((key)=>!['name','username','crmEmployeeId'].includes(key)))return {error:'MANAGER_MEMBER_FIELD_FORBIDDEN'};
      const username=body.username===undefined?member.username:normalizeUsername(body.username);
      const crmEmployeeId=body.crmEmployeeId===undefined?member.crmEmployeeId:(body.crmEmployeeId?String(body.crmEmployeeId).trim():null);
      if(!String(body.name??member.name).trim()||!username||store.members.some((item)=>item.id!==memberId&&normalizeUsername(item.username)===username))return {error:'INVALID_OR_DUPLICATE_USERNAME'};
      if(crmEmployeeId&&store.members.some((item)=>item.id!==memberId&&item.active&&item.crmEmployeeId===crmEmployeeId))return {error:'DUPLICATE_CRM_EMPLOYEE_ID'};
      const securityChanged=username!==member.username;
      Object.assign(member,{name:body.name===undefined?member.name:String(body.name).trim(),username,crmEmployeeId});
      if(securityChanged)member.tokenVersion++;
      await store.save();if(crmEmployeeId)await syncJoinedAt(this.crm, [member]);await audit(id,'MEMBER_PROFILE_UPDATE','MEMBER',member.id,{name:member.name,username:member.username,crmEmployeeId:member.crmEmployeeId,editorRole:'MANAGER'});return publicMember(member);
    }
    if (!isTeamAdmin(actor)) return { error: 'FORBIDDEN' };
    if(actor.departmentAccess&&(!canAdminMember(actor,member)||body.role!==undefined&&!['OPERATOR','MANAGER'].includes(body.role)||body.teamId!==undefined&&!canAdminTeam(actor,body.teamId)))return {error:'OUTSIDE_SCOPE'};
    if(isBrandScopedAdmin(actor)&&(!canAccessMemberScope(actor,member)||body.role==='SUPER_ADMIN'||body.role==='ZHENYAN_ADMIN'||body.role==='YEMEI_ADMIN'||body.teamId!==undefined&&!canAccessTeamScope(actor,body.teamId)))return {error:'OUTSIDE_SCOPE'};
    if(member.role==='SUPER_ADMIN'&&(body.role&&body.role!=='SUPER_ADMIN'))return {error:'CANNOT_CHANGE_SUPER_ADMIN'};
    const username=body.username===undefined?member.username:normalizeUsername(body.username);
    const crmEmployeeId=body.crmEmployeeId===undefined?member.crmEmployeeId:(body.crmEmployeeId?String(body.crmEmployeeId).trim():null);
    const role=(body.role??member.role) as Role; const teamId=body.teamId===undefined?member.teamId:body.teamId;
    if(!username||store.members.some((item)=>item.id!==memberId&&normalizeUsername(item.username)===username))return {error:'INVALID_OR_DUPLICATE_USERNAME'};
    if(actor.departmentAccess&&crmEmployeeId&&crmEmployeeId!==member.crmEmployeeId&&
       store.members.some(item=>item.id!==memberId&&item.crmEmployeeId===crmEmployeeId&&!canAdminMember(actor,item)))return {error:'DUPLICATE_CRM_EMPLOYEE_ID'};
    if(crmEmployeeId&&store.members.some((item)=>item.id!==memberId&&item.active&&item.crmEmployeeId===crmEmployeeId))return {error:'DUPLICATE_CRM_EMPLOYEE_ID'};
    if(role==='MANAGER'&&!teamId)return {error:'MANAGER_TEAM_REQUIRED'};
    if(role==='MANAGER'&&store.members.some((item)=>item.id!==memberId&&item.active&&item.role==='MANAGER'&&item.teamId===teamId))return {error:'TEAM_MANAGER_EXISTS'};
    // Employment changes must go through the dedicated, audited actions.
    const employmentStatus=member.employmentStatus;
    if(body.employmentStatus!==undefined&&body.employmentStatus!==employmentStatus){
      return {error:employmentStatus==='LEFT'?'MEMBER_REACTIVATION_REQUIRED':'LEAVE_APPROVAL_REQUIRED'};
    }
    if(employmentStatus==='LEFT'&&body.active===true)return {error:'MEMBER_REACTIVATION_REQUIRED'};
    const nextActive=employmentStatus==='LEFT'?false:body.active??member.active;
    const securityChanged=username!==member.username||role!==member.role||teamId!==member.teamId||nextActive!==member.active;
    const joinedAt=body.joinedAt===undefined?member.joinedAt:/^\d{4}-\d{2}-\d{2}$/.test(String(body.joinedAt))?new Date(`${body.joinedAt}T00:00:00+08:00`).toISOString():member.joinedAt;
    const manualJoinedAtChanged=body.joinedAt!==undefined;const managerChanged=role==='MANAGER'&&(member.role!=='MANAGER'||teamId!==member.teamId);Object.assign(member,{name:body.name===undefined?member.name:String(body.name).trim(),username,crmEmployeeId,role,teamId,active:nextActive,permissions:['MANAGER','OPERATOR'].includes(role)?(body.permissions===undefined?member.permissions:updatedMemberPermissions(role,body.permissions,role===member.role?member.permissions:[])):[],joinedAt,joinedAtSource:manualJoinedAtChanged?'MANUAL':member.joinedAtSource,managerAssignedAt:role==='MANAGER'?(managerChanged?new Date().toISOString():member.managerAssignedAt??new Date().toISOString()):null,id:member.id});
    if(securityChanged)member.tokenVersion++;await store.save();if(crmEmployeeId)await syncJoinedAt(this.crm, [member]); await audit(id,'MEMBER_UPDATE','MEMBER',member.id,{name:member.name,role:member.role,teamId:member.teamId,active:member.active,employmentStatus:member.employmentStatus,leftAt:member.leftAt,joinedAtSource:member.joinedAtSource}); return publicMember(member);
  }

  @Post('admin/members/batch-permissions') async batchUpdateMemberPermissions(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const actor=currentUser(id);if(!isTeamAdmin(actor))return {error:'FORBIDDEN'};
    const role=String(body.role??'') as Role;
    if(role!=='MANAGER'&&role!=='OPERATOR')return {error:'INVALID_ROLE'};
    const memberIds=Array.isArray(body.memberIds)?[...new Set(body.memberIds.map(String))]:[];
    if(!memberIds.length)return {error:'MEMBERS_REQUIRED'};
    const members=store.members.filter(member=>memberIds.includes(member.id));
    if(members.length!==memberIds.length||members.some(member=>member.role!==role||!canAdminMember(actor,member)))return {error:'INVALID_BATCH_MEMBERS'};
    const permissions=normalizedPermissions(role,body.permissions);
    if(!hasRequiredHomeModule(role,permissions))return {error:'HOME_MODULE_REQUIRED'};
    for(const member of members)member.permissions=permissions;
    await store.save();
    await audit(id,'MEMBER_BATCH_PERMISSION_UPDATE','MEMBER_BATCH',role,{role,memberIds,permissions});
    return {updated:members.length,role,permissions};
  }

  @Delete('admin/members/:id') async deleteMember(@Headers('x-demo-user') id:string|undefined,@Param('id') memberId:string) {
    const actor=currentUser(id);if(!isTeamAdmin(actor))return {error:'FORBIDDEN'};if(memberId===actor.id)return {error:'CANNOT_DELETE_SELF'};
    const index=store.members.findIndex((member)=>member.id===memberId);if(index<0)return {error:'NOT_FOUND'};if(store.members[index].role==='SUPER_ADMIN')return {error:'CANNOT_DELETE_SUPER_ADMIN'};
    if(!canAdminMember(actor,store.members[index]))return {error:'OUTSIDE_SCOPE'};
    if(store.members[index].employmentStatus==='LEFT'||store.leaveRequests.some(request=>request.memberId===memberId&&request.status!=='REJECTED'))return {error:'LEAVE_HISTORY_REQUIRED'};
    if(actor.departmentAccess&&store.tasks.some(task=>(task.assigneeId===memberId||task.creatorId===memberId)&&!canAdminTeam(actor,task.teamId)))return {error:'OUTSIDE_SCOPE'};
    const memberName=store.members[index].name;store.members.splice(index,1);for(let i=store.goals.length-1;i>=0;i--)if(store.goals[i].userId===memberId)store.goals.splice(i,1);for(let i=store.tasks.length-1;i>=0;i--)if(store.tasks[i].assigneeId===memberId||store.tasks[i].creatorId===memberId)store.tasks.splice(i,1);await store.save();await audit(id,'MEMBER_DELETE','MEMBER',memberId,{name:memberName});return {success:true};
  }

  @Post('admin/members/:id/reset-password') async resetPassword(@Headers('x-demo-user') id:string|undefined,@Param('id') memberId:string,@Body() body:any) {
    const actor=currentUser(id);const member=store.members.find((item)=>item.id===memberId); const password=String(body.initialPassword??'');
    if (!member) return { error:'NOT_FOUND' };if(!isTeamAdmin(actor)&&!canManagerEditMember(actor,member))return {error:'FORBIDDEN'};if((isBrandScopedAdmin(actor)||actor.departmentAccess)&&!canAdminMember(actor,member))return {error:'OUTSIDE_SCOPE'}; if (password.length<8) return { error:'PASSWORD_TOO_SHORT' }; setPassword(member,password,false); await store.save(); await audit(id,'MEMBER_PASSWORD_RESET','MEMBER',member.id,{name:member.name,editorRole:actor.role}); return { success:true };
  }
}
