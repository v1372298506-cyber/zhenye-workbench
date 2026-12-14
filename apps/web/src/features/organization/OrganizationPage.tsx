import { OrganizationEditor, type OrganizationEdit } from "./OrganizationEditor";
import { MemberPermissionFields, memberPermissionValues } from "./MemberPermissionFields";
import { ALL_TEAMS, UNASSIGNED_TEAMS, TeamDirectory, departmentChoices, teamsInDepartment, type DirectoryTab } from "./TeamDirectory";
import { useEffect, useMemo, useState } from "react";
import dayjs from "dayjs";
import { normalizeAccountUsername } from "../../account-username";
import { NewcomerTag } from "../../shared/components/NewcomerTag";
import { newcomerInfo } from "../../newcomer";
import { BoundedTable as Table } from "../../shared/components/BoundedTable";
import { CalendarOutlined, DownOutlined, EllipsisOutlined, PlusOutlined, SearchOutlined } from "@ant-design/icons";
import { Alert, Button, Card, DatePicker, Drawer, Dropdown, Empty, Flex, Form, Input, Modal, Segmented, Select, Space, Switch, Tag, Typography, message } from "antd";
import { api } from "../../api";
import { hasOnlyRetiredFeature, isAdminRole, isRetiredFeature, managerFeatureOptions, managerHomeModuleOptions, operatorFeatureOptions, operatorHomeModuleOptions, roleBrand } from "../../app/access";
import type { Role, Team, Department, User, BrandKey, LeaveRequest, MemberVacation } from "../../types";
import type { WorkspaceData } from "../../app/useWorkspace";
import { globalMemberRoleLabel, newMemberRoleOptions, roleLabel } from "./member-role-options";

const usernameFromName=async(name:string)=>{const source=name.trim();if(!source)return '';const {pinyin}=await import("pinyin-pro");return pinyin(source,{toneType:'none',type:'array',nonZh:'consecutive'}).join('').toLowerCase().replace(/[^a-z0-9_-]/g,'').slice(0,32);};

const leaveRecordTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

export function TeamPage({ data }: { data: WorkspaceData }) {
  const [open, setOpen] = useState(false);
  const [organizationEdit,setOrganizationEdit]=useState<OrganizationEdit>();
  const [departments,setDepartments]=useState<Department[]>();
  const [departmentError,setDepartmentError]=useState(false);
  const [resetting, setResetting] = useState<User>();
  const [editing, setEditing] = useState<User>();
  const [batchRole,setBatchRole]=useState<'MANAGER'|'OPERATOR'>();
  const [batchMemberIds,setBatchMemberIds]=useState<string[]>([]);
  const [batchSaving,setBatchSaving]=useState(false);
  const [deletingMember, setDeletingMember] = useState<User>();
  const [deletingTeam, setDeletingTeam] = useState<Team>();
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [usernameAutoFill,setUsernameAutoFill]=useState(true);
  const [memberQuery,setMemberQuery]=useState('');
  const [detailMemberId,setDetailMemberId]=useState<string>();
  const [reactivationId,setReactivationId]=useState<string>();
  const [reactivating,setReactivating]=useState(false);
  const [memberRoleFilter,setMemberRoleFilter]=useState<'ALL'|'MANAGER'|'OPERATOR'>('ALL');
  const [memberEmploymentFilter,setMemberEmploymentFilter]=useState<'IN_SERVICE'|'LEFT'|'ALL'>('IN_SERVICE');
  const [memberBrandFilter,setMemberBrandFilter]=useState<BrandKey>('ALL');
  const [memberTeamFilter,setMemberTeamFilter]=useState('ALL');
  const [directoryTab,setDirectoryTab]=useState<DirectoryTab>('TEAMS');
  const [departmentFilter,setDepartmentFilter]=useState(ALL_TEAMS);
  const [leaveRequests,setLeaveRequests]=useState<LeaveRequest[]>([]);
  const [leaveRequesting,setLeaveRequesting]=useState<User>();
  const [directLeaveDate,setDirectLeaveDate]=useState<string>();
  const [leaveApprovalOpen,setLeaveApprovalOpen]=useState(false);
  const [leaveSaving,setLeaveSaving]=useState(false);
  const [vacationOpen,setVacationOpen]=useState(false);
  const [vacationLoading,setVacationLoading]=useState(false);
  const [vacationSaving,setVacationSaving]=useState(false);
  const [vacations,setVacations]=useState<MemberVacation[]>([]);
  const [vacationMemberId,setVacationMemberId]=useState<string>();
  const [vacationDays,setVacationDays]=useState<string[]>([]);
  const [vacationNote,setVacationNote]=useState('');
  const [vacationWeekOffset,setVacationWeekOffset]=useState(0);
  const [form] = Form.useForm();
  const [resetForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const [batchForm] = Form.useForm();
  const [leaveForm] = Form.useForm();
  const [msg, ctx] = message.useMessage();
  const resetPermissions=(target:typeof form,role:Role)=>{
    target.setFieldsValue(memberPermissionValues(role));
  };
  const newMemberBrand=roleBrand(Form.useWatch('role',form));
  const isGlobalAdmin=data.user?.role==='SUPER_ADMIN';
  const memberRoleLabel=isGlobalAdmin?globalMemberRoleLabel:roleLabel;
  const canEditDepartments=isAdminRole(data.user?.role);
  const departmentAdmin=!!data.user?.departmentAdmin;
  const canEditOrganization=canEditDepartments||departmentAdmin;
  const groupManager=data.user?.role==='MANAGER'&&!departmentAdmin;
  const departmentHeads=new Set((departments??[]).map(department=>department.headMemberId));
  const loadDepartments=async(signal?:AbortSignal)=>{
    try{
      const result=await api<Department[]>('/departments',{signal});
      if(!signal?.aborted){setDepartments(result);setDepartmentError(false);}
    }catch{if(!signal?.aborted)setDepartmentError(true);}
  };
  useEffect(()=>{
    const controller=new AbortController();
    void loadDepartments(controller.signal);
    return()=>controller.abort();
  },[data.user?.id,data.user?.teamId,data.user?.role]);
  const beijingDay=(value?:string|null)=>dayjs(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(value?new Date(value):new Date()));
  const employmentDays=(member:User)=>Math.max(1,beijingDay(member.employmentStatus==='LEFT'&&member.leftAt?member.leftAt:null).diff(beijingDay(member.joinedAt),'day')+1);
  const loadLeaveRequests=async()=>{if(data.user?.role==='OPERATOR'&&!departmentAdmin)return;try{setLeaveRequests(await api<LeaveRequest[]>('/admin/leave-requests'));}catch{setLeaveRequests([]);}};
  const loadVacations=async()=>{if(data.user?.role==='OPERATOR'&&!departmentAdmin)return;setVacationLoading(true);try{setVacations(await api<MemberVacation[]>('/member-vacations?startDate='+beijingDay().subtract(7,'day').format('YYYY-MM-DD')+'&endDate='+beijingDay().add(30,'day').format('YYYY-MM-DD')));}catch{setVacations([]);}finally{setVacationLoading(false);}};
  useEffect(()=>{void loadLeaveRequests();},[data.user?.id,data.lastUpdated]);
  useEffect(()=>{void loadVacations();},[data.user?.id,data.lastUpdated]);
  const create = async () => {
    setSaving(true);
    try {
      const v = await form.validateFields();
      if(v.joinedAt?.format)v.joinedAt=v.joinedAt.format('YYYY-MM-DD');
      if(v.role==='MANAGER'||v.role==='OPERATOR')v.permissions=[...(v.pagePermissions??[]),...(v.homeModules??[])];
      if(roleBrand(v.role))v.teamId=null;
      delete v.pagePermissions;delete v.homeModules;
      await api("/admin/members", {
        method: "POST",
        body: JSON.stringify(v),
      });
      await data.refreshDirectory();
      msg.success("成员已创建");
      setOpen(false);
      setUsernameAutoFill(true);
      form.resetFields();
    } catch (error) {
      const code=error instanceof Error ? error.message : '';
      msg.error(code.includes('DUPLICATE_CRM_EMPLOYEE_ID') ? 'CRM员工ID已被其他正常账号绑定' : code.includes('INVALID_OR_DUPLICATE_USERNAME') ? '登录账号已存在' : '保存失败，请检查填写内容');
    } finally { setSaving(false); }
  };
  const toggle = async (m: User) => {
    try {
      await api(`/admin/members/${m.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: !m.active }),
      });
    } catch (error) {
      msg.error(error instanceof Error&&error.message==='MEMBER_REACTIVATION_REQUIRED'
        ? '该成员已离职，请刷新成员列表，由总超管办理恢复在职。'
        : '登录状态更新失败，请刷新成员列表后重试。');
      return;
    }
    msg.success(m.active ? "成员已停用" : "成员已启用");
    await data.refreshDirectory();
  };
  const reactivateMember=async()=>{
    const member=reactivationTarget;
    if(!member||reactivating)return;
    setReactivating(true);
    try{
      await api(`/admin/members/${member.id}/reactivate`,{
        method:'POST',body:JSON.stringify({confirmed:true}),
      });
      setReactivationId(undefined);
      setDetailMemberId(undefined);
      try{
        await data.refreshDirectory();
        msg.success(`${member.name} 已恢复在职并启用账号`);
      }catch{
        msg.warning(`${member.name} 已恢复在职并启用账号，成员列表暂未更新，请刷新页面。`);
      }
    }catch(error){
      const code=error instanceof Error?error.message:'';
      msg.error(({
        DUPLICATE_CRM_EMPLOYEE_ID:'该 CRM 员工 ID 已绑定其他在职账号，请核对后再恢复。',
        TEAM_MANAGER_EXISTS:'该小组已有在职组长，请先编辑成员的身份或所属小组。',
        MEMBER_NOT_LEFT:'该成员已在职，请刷新成员列表。',
        INVALID_REACTIVATION_MEMBER:'请先核对成员身份和所属小组。',
        FORBIDDEN:'仅总超管可恢复已离职成员。',
      } as Record<string,string>)[code]??'未能确认恢复结果，请刷新成员列表后查看。');
    }finally{setReactivating(false);}
  };
  const resetPassword = async () => {
    try {
      const values = await resetForm.validateFields();
      await api(`/admin/members/${resetting!.id}/reset-password`, { method: "POST", body: JSON.stringify(values) });
      msg.success("密码已重置，成员可直接使用新密码登录");
      setResetting(undefined); resetForm.resetFields();
    } catch (error) {
      msg.error(error instanceof Error&&error.message.includes('FORBIDDEN')?'只能重置本组业务专员的密码':'密码重置失败，请检查密码后重试');
    }
  };
  const submitLeaveRequest=async()=>{
    if(!leaveRequesting)return;
    try{const values=await leaveForm.validateFields();setLeaveSaving(true);await api(`/admin/members/${leaveRequesting.id}/leave-requests`,{method:'POST',body:JSON.stringify({leaveDate:values.leaveDate.format('YYYY-MM-DD')})});await loadLeaveRequests();msg.success('离职申请已提交，待超管审批后才会正式离职');setLeaveRequesting(undefined);leaveForm.resetFields();}
    catch(error){const code=error instanceof Error?error.message:'';msg.error(code.includes('LEAVE_REQUEST_PENDING')?'该成员已有待审批离职申请':code.includes('INVALID_LEAVE_DATE')?'请填写有效的离职日期':'离职申请提交失败，请稍后重试');}
    finally{setLeaveSaving(false);}
  };
  const confirmDirectLeave=async()=>{
    if(!leaveRequesting||!directLeaveDate||!isGlobalAdmin||leaveSaving)return;
    const member=leaveRequesting;
    setLeaveSaving(true);
    try {
      await api(`/admin/members/${member.id}/confirm-leave`,{
        method:'POST',body:JSON.stringify({leaveDate:directLeaveDate,confirmed:true}),
      });
      setLeaveRequesting(undefined);
      setDirectLeaveDate(undefined);
      leaveForm.resetFields();
      const [directory]=await Promise.allSettled([data.refreshDirectory(),loadLeaveRequests()]);
      if(directory.status==='rejected')msg.warning('已确认离职，成员列表暂未更新，请刷新页面。');
      else msg.success(`${member.name} 已离职，账号已停用。`);
    } catch(error) {
      const code=error instanceof Error?error.message:'';
      msg.error(({
        MEMBER_ALREADY_LEFT:'该成员已经离职，请刷新成员列表。',
        LEAVE_REQUEST_TEAM_CHANGED:'成员已换组，请先驳回旧小组的离职申请。',
        LEAVE_BEFORE_JOINED:'离职日期不能早于入职日期。',
        LEAVE_DATE_IN_FUTURE:'立即离职的日期不能晚于今天。',
      } as Record<string,string>)[code]??'离职未确认，请核对成员状态后重试。');
    } finally {
      setLeaveSaving(false);
    }
  };
  const reviewLeaveRequest=async(request:LeaveRequest,decision:'APPROVE'|'REJECT')=>{
    try{setLeaveSaving(true);await api(`/admin/leave-requests/${request.id}`,{method:'PATCH',body:JSON.stringify({decision})});await Promise.all([data.refreshDirectory(),loadLeaveRequests()]);msg.success(decision==='APPROVE'?`${request.memberName} 已正式离职，账号已停用`:`已驳回 ${request.memberName} 的离职申请`);}
    catch{msg.error('审批处理失败，请稍后重试');}
    finally{setLeaveSaving(false);}
  };
  const saveVacation=async()=>{if(!vacationMemberId){msg.info('请先选择休假成员');return;}if(!vacationDays.length){msg.info('请选择本周休假日期');return;}try{setVacationSaving(true);const dates=[...vacationDays].sort();const ranges=dates.reduce<Array<[string,string]>>((result,date)=>{const previous=result.at(-1);if(previous&&dayjs(previous[1]).add(1,'day').format('YYYY-MM-DD')===date){previous[1]=date;}else result.push([date,date]);return result;},[]);await Promise.all(ranges.map(([startDate,endDate])=>api('/member-vacations',{method:'POST',body:JSON.stringify({memberId:vacationMemberId,startDate,endDate,note:vacationNote.trim()})})));msg.success(`已为该成员排班 ${dates.length} 天；休假日不会计入未完成与未提交`);setVacationDays([]);setVacationNote('');await loadVacations();}catch(error){msg.error(error instanceof Error&&error.message.includes('INVALID_VACATION')?'请检查成员和休假日期':'休假排班保存失败，请稍后重试');}finally{setVacationSaving(false);}};
  const removeVacation=async(item:MemberVacation)=>{try{setVacationSaving(true);await api(`/member-vacations/${item.id}`,{method:'DELETE'});msg.success('休假排班已删除');await loadVacations();}catch{msg.error('删除失败，请稍后重试');}finally{setVacationSaving(false);}};
  const openEdit = (member: User) => {
    setEditing(member);
    editForm.setFieldsValue({
      name:member.name,username:member.username,crmEmployeeId:member.crmEmployeeId??undefined,
      role:member.role,teamId:member.teamId??undefined,joinedAt:dayjs(member.joinedAt),
      ...memberPermissionValues(member.role,member.permissions),
    });
  };
  const saveEdit = async () => {
    if (!editing) return;
    try {
      const values = await editForm.validateFields();
      const isManager=groupManager;
      if(!isManager){
        if(values.joinedAt?.format)values.joinedAt=values.joinedAt.format('YYYY-MM-DD');
        if(values.role==='MANAGER'||values.role==='OPERATOR')values.permissions=[...(values.pagePermissions??[]),...(values.homeModules??[])];
        delete values.pagePermissions;delete values.homeModules;
      }
      const payload=isManager?{name:values.name,username:values.username,crmEmployeeId:values.crmEmployeeId||null}:values;
      await api(`/admin/members/${editing.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      await data.refreshDirectory();
      msg.success("成员资料已更新");
      setEditing(undefined);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      msg.error(code.includes("TEAM_MANAGER_EXISTS") ? "该团队已经有组长，每个团队只能设置一名组长" : code.includes("MANAGER_TEAM_REQUIRED") ? "组长必须选择所属团队" : code.includes("DUPLICATE_CRM_EMPLOYEE_ID") ? "CRM员工ID已被其他正常账号绑定" : code.includes("DUPLICATE_USERNAME") ? "登录账号已存在" : code.includes('FORBIDDEN') ? '只能修改本组业务专员的资料' : "资料修改失败，请检查填写内容");
    }
  };
  const confirmDeleteMember = async () => {
    if (!deletingMember) return;
    setDeleteLoading(true);
    try {
      await api(`/admin/members/${deletingMember.id}`, { method: "DELETE" });
      await data.refreshDirectory();
      msg.success(`成员“${deletingMember.name}”已删除`);
      setDeletingMember(undefined);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      msg.error(code==='LEAVE_HISTORY_REQUIRED'?"离职人员和待审批申请需要保留记录。":code.includes("CANNOT_DELETE")?"超级管理员账号不能删除":"成员删除失败，请稍后重试");
    } finally { setDeleteLoading(false); }
  };
  const confirmDeleteTeam = async () => {
    if (!deletingTeam) return;
    setDeleteLoading(true);
    try {
      await api(`/admin/teams/${deletingTeam.id}`, { method: "DELETE" });
      await data.refreshDirectory();
      msg.success(`团队“${deletingTeam.name}”已删除`);
      setDeletingTeam(undefined);
    } catch (error) {
      msg.error(error instanceof Error && error.message.includes("TEAM_NOT_EMPTY") ? "团队内还有成员，请先转移或删除成员" : "团队删除失败，请稍后重试");
    } finally { setDeleteLoading(false); }
  };
  const teamName = (id: string | null) =>
    data.teams.find((t) => t.id === id)?.name ?? "全公司";
  const memberTeamName=(member:User)=>!member.teamId&&roleBrand(member.role)?'品牌范围':teamName(member.teamId);
  const scopedTeams=groupManager?data.teams.filter((team)=>team.id===data.user?.teamId):data.teams;
  const scopedMembers=groupManager?data.members.filter((member)=>member.teamId===data.user?.teamId):data.members;
  const vacationMembers=scopedMembers.filter(member=>member.active&&member.employmentStatus==='IN_SERVICE'&&member.role==='OPERATOR');
  const vacationWeekStart=useMemo(()=>{const today=beijingDay();const fromMonday=today.day()===0?6:today.day()-1;return today.subtract(fromMonday,'day').add(vacationWeekOffset*7,'day');},[vacationWeekOffset]);
  const vacationWeekDays=useMemo(()=>Array.from({length:7},(_,index)=>vacationWeekStart.add(index,'day')), [vacationWeekStart]);
  const isVacationScheduled=(memberId:string,date:string)=>vacations.some(item=>item.memberId===memberId&&item.startDate<=date&&item.endDate>=date);
  const toggleVacationDay=(date:string)=>setVacationDays(days=>days.includes(date)?days.filter(item=>item!==date):[...days,date]);
  const departmentOptions=departmentChoices(scopedTeams,departments,canEditOrganization);
  const departmentId=departmentOptions.some(choice=>choice.id===departmentFilter)?departmentFilter:ALL_TEAMS;
  const selectedDepartment=departments?.find(department=>department.id===departmentId);
  const departmentTeams=teamsInDepartment(scopedTeams,departmentId);
  const departmentTeamIds=new Set(departmentTeams.map(team=>team.id));
  const visibleTeamOptions=departmentTeams.filter(team=>memberBrandFilter==='ALL'||(team.brand??'ZHENYAN')===memberBrandFilter);
  const selectedMemberTeam=visibleTeamOptions.some(team=>team.id===memberTeamFilter)?memberTeamFilter:ALL_TEAMS;
  const keyword=memberQuery.trim().toLowerCase();
  const matchingMembers=scopedMembers.filter(member=>{
    const team=scopedTeams.find(item=>item.id===member.teamId);
    const brand=roleBrand(member.role)??team?.brand??'ZHENYAN';
    return (departmentId===ALL_TEAMS||!!member.teamId&&departmentTeamIds.has(member.teamId))
      &&(memberEmploymentFilter==='ALL'||member.employmentStatus===memberEmploymentFilter)
      &&(memberBrandFilter==='ALL'||brand===memberBrandFilter)
      &&(selectedMemberTeam===ALL_TEAMS||member.teamId===selectedMemberTeam)
      &&(!keyword||`${member.name} ${member.username} ${member.crmEmployeeId??''}`.toLowerCase().includes(keyword));
  });
  const visibleMembers=matchingMembers.filter(member=>memberRoleFilter==='ALL'||member.role===memberRoleFilter);
  const roleCounts={MANAGER:matchingMembers.filter(member=>member.role==='MANAGER').length,OPERATOR:matchingMembers.filter(member=>member.role==='OPERATOR').length};
  const selectDepartment=(id:string)=>{
    setDepartmentFilter(id);
    setMemberBrandFilter('ALL');
    setMemberTeamFilter(ALL_TEAMS);
    setDetailMemberId(undefined);
  };
  const viewTeamMembers=(team:Team)=>{
    selectDepartment(team.departmentId??UNASSIGNED_TEAMS);
    setMemberTeamFilter(team.id);
    setMemberQuery('');
    setMemberRoleFilter('ALL');
    setMemberEmploymentFilter('IN_SERVICE');
    setDirectoryTab('MEMBERS');
  };
  const openBatchPermissions=(role:'MANAGER'|'OPERATOR')=>{const targets=visibleMembers.filter(member=>member.role===role&&(!departmentAdmin||!departmentHeads.has(member.id)));if(!targets.length){msg.info(`当前筛选条件下没有可配置的${role==='MANAGER'?'组长':'组员'}`);return;}const featureOptions=role==='MANAGER'?managerFeatureOptions:operatorFeatureOptions;const homeOptions=role==='MANAGER'?managerHomeModuleOptions:operatorHomeModuleOptions;batchForm.setFieldsValue({pagePermissions:featureOptions.map(item=>item.value),homeModules:homeOptions.map(item=>item.value)});setBatchMemberIds(targets.map(member=>member.id));setBatchRole(role);};
  const saveBatchPermissions=async()=>{if(!batchRole||!batchMemberIds.length)return;try{const values=await batchForm.validateFields();setBatchSaving(true);const result=await api<{updated:number}>('/admin/members/batch-permissions',{method:'POST',body:JSON.stringify({role:batchRole,memberIds:batchMemberIds,permissions:[...(values.pagePermissions??[]),...(values.homeModules??[])]})});await data.refreshDirectory();msg.success(`已批量更新 ${result.updated} 名${batchRole==='MANAGER'?'组长':'组员'}的模块配置`);setBatchRole(undefined);setBatchMemberIds([]);}catch(error){const code=error instanceof Error?error.message:'';msg.error(code.includes('HOME_MODULE_REQUIRED')?'请至少保留一个首页模块':'批量保存失败，请稍后重试');}finally{setBatchSaving(false);}};
  const canEditMember=(member:User)=>canEditDepartments||(departmentAdmin?
    !!departments&&scopedMembers.includes(member)&&!departmentHeads.has(member.id):
    groupManager&&member.teamId===data.user?.teamId&&member.role==='OPERATOR');
  const canRequestLeave=(member:User)=>(departmentAdmin?canEditMember(member):groupManager&&member.teamId===data.user?.teamId)&&member.role==='OPERATOR'&&member.active&&member.employmentStatus==='IN_SERVICE';
  const pendingLeaveFor=(memberId:string)=>leaveRequests.find(request=>request.memberId===memberId&&request.status==='PENDING');
  const canDirectLeave=(member:User)=>isGlobalAdmin&&!!member.teamId&&
    (member.role==='MANAGER'||member.role==='OPERATOR')&&member.employmentStatus==='IN_SERVICE';
  const canReactivate=(member:User)=>isGlobalAdmin&&member.employmentStatus==='LEFT'&&
    (member.role==='MANAGER'||member.role==='OPERATOR');
  const openReactivation=(member:User)=>{
    if(!scopedTeams.some(team=>team.id===member.teamId)){
      msg.info('请先设置所属小组，保存后再恢复在职。');
      openEdit(member);
      return;
    }
    setReactivationId(member.id);
  };
  const reactivationTarget=scopedMembers.find(member=>member.id===reactivationId&&canReactivate(member));
  const openLeaveForm=(member:User)=>{
    const pending=pendingLeaveFor(member.id);
    setDirectLeaveDate(undefined);
    leaveForm.setFieldsValue({leaveDate:pending?dayjs(pending.leaveDate):beijingDay()});
    setLeaveRequesting(member);
  };
  const pendingLeaveRequests=leaveRequests.filter(request=>request.status==='PENDING');
  const memberModuleSummary=(member:User)=>{if(member.role==='SUPER_ADMIN')return <Typography.Text type="secondary">全局权限</Typography.Text>;const featureOptions=member.role==='MANAGER'?managerFeatureOptions:operatorFeatureOptions;const homeOptions=member.role==='MANAGER'?managerHomeModuleOptions:operatorHomeModuleOptions;const hasConfigured=member.permissions?.length>0;const features=hasConfigured?member.permissions.filter(item=>!item.startsWith('HOME_')&&item!=='DAILY_REPORTS'&&!isRetiredFeature(item)):featureOptions.map(item=>item.value);const homes=hasConfigured?member.permissions.filter(item=>item.startsWith('HOME_')):homeOptions.map(item=>item.value);return <Space size={4} wrap><Tag color={hasConfigured?'purple':'default'}>{hasConfigured?'已配置':'默认配置'}</Tag><Typography.Text type="secondary">功能 {features.length} · 首页 {homes.length}</Typography.Text></Space>;};
  const detailMember=scopedMembers.find(member=>member.id===detailMemberId);
  const detailLeave=detailMember?.employmentStatus==='LEFT'&&detailMember.leftAt?leaveRequests.find(request=>
    request.memberId===detailMember.id&&request.status==='APPROVED'&&request.leaveDate===beijingDay(detailMember.leftAt).format('YYYY-MM-DD')):undefined;
  const currentMonth=beijingDay().format('YYYY-MM');
  return (
    <div className="page team-management-page">
      {ctx}
      <Flex className="team-page-header" justify="space-between" align="center" wrap="wrap" gap={12}>
        <Typography.Title level={2}>团队管理</Typography.Title>
        {(data.user?.role !== "OPERATOR"||departmentAdmin) && (
          <Space wrap size={8}>
            {canEditOrganization&&<Button className="team-page-secondary" danger={pendingLeaveRequests.length>0}
              onClick={()=>setLeaveApprovalOpen(true)}>离职审批{pendingLeaveRequests.length?` (${pendingLeaveRequests.length})`:''}</Button>}
            <Button className="team-page-secondary" icon={<CalendarOutlined/>} onClick={()=>{setVacationOpen(true);setVacationMemberId(undefined);setVacationDays([]);setVacationNote('');setVacationWeekOffset(0);void loadVacations();}}>休假排班</Button>
            <Button type="primary" icon={<PlusOutlined/>} onClick={()=>{setUsernameAutoFill(true);resetPermissions(form,'OPERATOR');form.setFieldsValue({name:'',username:'',role:'OPERATOR',teamId:groupManager?data.user?.teamId:departmentAdmin&&scopedTeams.length===1?scopedTeams[0].id:undefined,active:true,employmentStatus:'IN_SERVICE'});setOpen(true);}}>
              新增成员
            </Button>
          </Space>
        )}
      </Flex>
      {departmentError&&<Alert type="warning" showIcon message="部门列表暂时无法读取" action={<Button onClick={()=>void loadDepartments()}>重试</Button>}/>}
      {organizationEdit&&data.user&&departments&&<OrganizationEditor edit={organizationEdit} user={data.user}
        teams={scopedTeams} members={scopedMembers} departments={departments} onClose={()=>setOrganizationEdit(undefined)}
        onSaved={async()=>{
          const results=await Promise.allSettled([data.refreshDirectory(),loadDepartments()]);
          if(results[0].status==='rejected')msg.warning('已保存，团队列表暂未更新，请刷新页面。');
          else msg.success('已保存');
        }}/>}
      <TeamDirectory choices={departmentOptions} departmentId={departmentId} department={selectedDepartment}
        headName={scopedMembers.find(member=>member.id===selectedDepartment?.headMemberId&&member.active&&member.employmentStatus!=='LEFT')?.name}
        teams={departmentTeams} members={scopedMembers} month={currentMonth} tab={directoryTab}
        onTabChange={setDirectoryTab} onDepartmentChange={selectDepartment} showBrands={isGlobalAdmin}
        onCreateDepartment={canEditDepartments&&departments?()=>setOrganizationEdit({kind:'DEPARTMENT'}):undefined}
        onCreateTeam={canEditOrganization&&departments?()=>setOrganizationEdit({kind:'TEAM'}):undefined}
        onEditDepartment={canEditDepartments&&selectedDepartment?()=>setOrganizationEdit({kind:'DEPARTMENT',department:selectedDepartment}):undefined}
        onEditTeam={canEditOrganization&&departments?team=>setOrganizationEdit({kind:'TEAM',team}):undefined}
        onDeleteTeam={canEditOrganization?setDeletingTeam:undefined} onViewMembers={viewTeamMembers}
        memberTeamId={selectedMemberTeam===ALL_TEAMS?undefined:selectedMemberTeam}
        membersPanel={<div className="team-member-directory">
          <div className="team-directory-member-controls">
            <Input aria-label="搜索成员" allowClear prefix={<SearchOutlined/>} value={memberQuery}
              onChange={event=>setMemberQuery(event.target.value)} placeholder="姓名 / 登录账号 / CRM ID"/>
            <div className="team-directory-member-filters">
              {isGlobalAdmin&&!selectedDepartment&&<Select aria-label="筛选品牌" value={memberBrandFilter}
                onChange={value=>{setMemberBrandFilter(value);setMemberTeamFilter(ALL_TEAMS);}}
                options={[{label:'全部品牌',value:'ALL'},{label:'帧颜',value:'ZHENYAN'},{label:'野美',value:'YEMEI'}]}/>}
              <Select aria-label="筛选小组" value={selectedMemberTeam} onChange={setMemberTeamFilter}
                options={[{label:'全部小组',value:ALL_TEAMS},...visibleTeamOptions.map(team=>({label:team.name,value:team.id}))]}/>
              <Select aria-label="筛选在职状态" value={memberEmploymentFilter} onChange={setMemberEmploymentFilter}
                options={[{label:'在职成员',value:'IN_SERVICE'},{label:'已离职成员',value:'LEFT'},{label:'全部状态',value:'ALL'}]}/>
            </div>
          </div>
          <div className="team-directory-member-actions">
            <Segmented size="small" aria-label="筛选成员身份" value={memberRoleFilter}
              onChange={value=>setMemberRoleFilter(value as 'ALL'|'MANAGER'|'OPERATOR')}
              options={[{label:`全部 ${matchingMembers.length}`,value:'ALL'},{label:`组长 ${roleCounts.MANAGER}`,value:'MANAGER'},{label:`组员 ${roleCounts.OPERATOR}`,value:'OPERATOR'}]}/>
            {canEditOrganization&&<Dropdown trigger={['click']} menu={{items:[
              {key:'MANAGER',label:'批量设置组长模块'},
              {key:'OPERATOR',label:'批量设置组员模块'},
            ],onClick:({key})=>openBatchPermissions(key as 'MANAGER'|'OPERATOR')}}>
              <Button size="small" className="team-directory-batch">批量设置模块 <DownOutlined/></Button>
            </Dropdown>}
          </div>
          <Table
            className="team-directory-table team-directory-members-table"
            size="small"
            rowKey="id"
            dataSource={visibleMembers}
            pagination={{pageSize:12,showSizeChanger:true,showTotal:total=>`共 ${total} 人`}}
            locale={{emptyText:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选条件下暂无成员"/>}}
            columns={[
              {title:'成员',dataIndex:'name',render:(_:string,member:User)=><div className="team-directory-name">
                <span className="team-directory-member-avatar" aria-hidden="true">{Array.from(member.name)[0]}</span>
                <div className="team-directory-row-info">
                  <div className="team-directory-member-identity">
                    <Button type="text" className="team-directory-team-link" onClick={()=>setDetailMemberId(member.id)}>{member.name}</Button>
                    <NewcomerTag value={newcomerInfo(member.joinedAt)}/>
                    {canReactivate(member)&&<Button size="small" type="link" aria-label={`恢复${member.name}在职并启用账号`}
                      onClick={()=>openReactivation(member)}>恢复在职</Button>}
                  </div>
                  <div className="team-member-account" title={member.username}>{member.username}</div>
                  <div className="team-directory-mobile-stats">
                    <span>{memberRoleLabel[member.role]}</span><span>{memberTeamName(member)}</span>
                    <span>{member.employmentStatus==='LEFT'?(member.leftAt?`离职 ${beijingDay(member.leftAt).format('YYYY-MM-DD')}`:'离职'):'在职'}</span>
                    <span>{member.active?'登录正常':'登录停用'}</span>
                    {pendingLeaveFor(member.id)&&<span>离职待审批</span>}
                  </div>
                </div>
              </div>},
              {title:'身份',dataIndex:'role',className:'team-directory-wide-column',render:(role:Role)=><span className="team-directory-role">{memberRoleLabel[role]}</span>},
              {title:'团队',dataIndex:'teamId',className:'team-directory-wide-column',render:(_:string|null,member:User)=>memberTeamName(member)},
              {title:'在职状态',dataIndex:'employmentStatus',className:'team-directory-wide-column',render:(value:string,member:User)=><Space size={4} wrap>
                <Tag color={value==='LEFT'?'default':'green'}>{value==='LEFT'?'离职':'在职'}</Tag>
                {value==='LEFT'&&member.leftAt&&<Typography.Text type="secondary">{beijingDay(member.leftAt).format('YYYY-MM-DD')}</Typography.Text>}
                {pendingLeaveFor(member.id)&&<Tag color="gold">离职待审批</Tag>}
              </Space>},
              {title:'登录状态',dataIndex:'active',className:'team-directory-wide-column',render:(active:boolean)=><span className={`team-directory-login ${active?'is-active':'is-inactive'}`}>{active?'正常':'停用'}</span>},
              {title:'操作',className:'team-directory-actions-column',align:'right' as const,render:(_:unknown,member:User)=><Space size={4}>
                {canEditMember(member)&&<Button size="small" type="text" onClick={()=>openEdit(member)}>编辑</Button>}
                <Button size="small" type="text" icon={<EllipsisOutlined/>} aria-label={`${member.name}更多操作`} onClick={()=>setDetailMemberId(member.id)}/>
              </Space>},
            ]}
          />
        </div>}/>
      <Drawer title={detailMember?`${detailMember.name} · 成员资料`:'成员资料'} open={!!detailMemberId} onClose={()=>setDetailMemberId(undefined)} width={480}>
        {detailMember&&<div className="team-member-detail">
          <dl><dt>登录账号</dt><dd>{detailMember.username}</dd><dt>CRM 员工 ID</dt><dd>{detailMember.crmEmployeeId||'待绑定 CRM 员工 ID'}</dd><dt>身份 / 团队</dt><dd>{memberRoleLabel[detailMember.role]} · {memberTeamName(detailMember)}</dd><dt>模块配置</dt><dd>{memberModuleSummary(detailMember)}</dd><dt>入职时间</dt><dd>{dayjs(detailMember.joinedAt).format('YYYY年M月D日')} · {detailMember.joinedAtSource==='CRM'?'CRM自动同步':'手工维护'}</dd><dt>在职天数</dt><dd>第 {employmentDays(detailMember)} 天{detailMember.employmentStatus==='LEFT'?'（截至离职）':''}</dd><dt>在职状态</dt><dd>{detailMember.employmentStatus==='LEFT'?`离职${detailMember.leftAt?` · ${dayjs(detailMember.leftAt).format('YYYY年M月D日')}`:''}`:'在职'}{pendingLeaveFor(detailMember.id)&&<Tag color="gold">离职待审批 · {dayjs(pendingLeaveFor(detailMember.id)!.leaveDate).format('M月D日')}</Tag>}</dd><dt>登录状态</dt><dd>{detailMember.active?'正常':'停用'}</dd></dl>
          <Space wrap>
            {canEditMember(detailMember)&&<><Button onClick={()=>openEdit(detailMember)}>编辑资料</Button><Button onClick={()=>setResetting(detailMember)}>重置密码</Button></>}
            {canRequestLeave(detailMember)&&<Button danger disabled={!!pendingLeaveFor(detailMember.id)}
              onClick={()=>openLeaveForm(detailMember)}>{pendingLeaveFor(detailMember.id)?'离职待审批':'申请离职'}</Button>}
            {canDirectLeave(detailMember)&&<Button danger onClick={()=>openLeaveForm(detailMember)}>办理离职</Button>}
            {canReactivate(detailMember)&&<Button type="primary" onClick={()=>openReactivation(detailMember)}>恢复在职并启用</Button>}
            {canEditOrganization&&canEditMember(detailMember)&&detailMember.employmentStatus!=='LEFT'&&<Button danger={detailMember.active}
              disabled={detailMember.id==='u-admin'} onClick={()=>void toggle(detailMember)}>{detailMember.active?'停用':'启用'}</Button>}
          </Space>
          {detailMember.employmentStatus==='LEFT'&&<dl aria-label="离职记录">
            <dt>离职日期</dt><dd>{detailMember.leftAt?beijingDay(detailMember.leftAt).format('YYYY年M月D日'):'待确认'}</dd>
            {detailLeave&&<><dt>操作人</dt><dd>{detailLeave.reviewerName??'—'}</dd>
              <dt>操作时间</dt><dd>{detailLeave.reviewedAt?leaveRecordTime.format(new Date(detailLeave.reviewedAt)):'—'}</dd></>}
          </dl>}
          {canEditOrganization&&canEditMember(detailMember)&&detailMember.id!==data.user?.id&&detailMember.role!=='SUPER_ADMIN'&&detailMember.employmentStatus!=='LEFT'
            &&<div className="team-member-danger"><Button danger type="link" onClick={()=>setDeletingMember(detailMember)}>删除成员</Button></div>}
        </div>}
      </Drawer>
      <Modal title="恢复在职并启用账号" open={!!reactivationTarget} onOk={reactivateMember}
        okText="确认恢复并启用" cancelText="取消" confirmLoading={reactivating}
        onCancel={()=>{if(!reactivating)setReactivationId(undefined);}} cancelButtonProps={{disabled:reactivating}}>
        {reactivationTarget&&<>
          <Typography.Paragraph>
            <strong>{reactivationTarget.name}（{reactivationTarget.username}）</strong>
            {' · '}{memberTeamName(reactivationTarget)} · {memberRoleLabel[reactivationTarget.role]}
          </Typography.Paragraph>
          <Typography.Paragraph>确认后，该成员将恢复在职，可用原账号重新登录。原入职日期和离职审批记录都会保留。</Typography.Paragraph>
          {departmentHeads.has(reactivationTarget.id)&&<Alert type="warning" showIcon message="该成员仍登记为部门负责人，恢复后可能重新获得部门管理权限。"/>}
        </>}
      </Modal>
      <Modal
        title="新增成员"
        open={open}
        onCancel={() => {setOpen(false);setUsernameAutoFill(true);}}
        onOk={create}
        okText="保存"
        confirmLoading={saving}
        cancelButtonProps={{disabled:saving}}
      >
        <Form form={form} layout="vertical">
          <Form.Item
            label="成员姓名"
            name="name"
            rules={[{ required: true }]}
          >
            <Input onChange={event=>{const name=event.target.value;if(usernameAutoFill)void usernameFromName(name).then(username=>{if(usernameAutoFill&&form.getFieldValue('name')===name)form.setFieldValue('username',username);});}} />
          </Form.Item>
              <Form.Item
                label="登录账号"
                name="username"
                extra={usernameAutoFill?'按成员姓名自动生成；可直接修改登录账号；空格会自动忽略':'已手动修改；修改姓名不会覆盖登录账号；空格会自动忽略'}
                rules={[{ required: true, message: "请输入登录账号" }]}
              >
                <Input placeholder="例如 lifei" onChange={event=>{setUsernameAutoFill(false);const username=normalizeAccountUsername(event.target.value);if(username!==event.target.value)form.setFieldValue('username',username);}} />
              </Form.Item>
              <Form.Item label="CRM员工ID" name="crmEmployeeId" extra="绑定后自动读取CRM员工账号创建时间作为入职日期">
                <Input placeholder="例如 1836329200961851392" />
              </Form.Item>
              <Form.Item label="备用入职日期" name="joinedAt" initialValue={dayjs()} rules={[{required:true,message:'请选择入职日期'}]} extra="仅在CRM员工ID不存在或暂时无法读取时使用；CRM时间优先"><DatePicker format="YYYY年M月D日" style={{width:'100%'}}/></Form.Item>
              <Form.Item name="employmentStatus" initialValue="IN_SERVICE" hidden><Input/></Form.Item>
              <Form.Item label="初始密码" name="initialPassword" rules={[{ required: true, min: 8, message: "初始密码至少 8 位" }]} extra="员工可直接使用此密码登录">
                <Input.Password />
              </Form.Item>
              <Form.Item label="身份" name="role" initialValue="OPERATOR"
                extra={newMemberBrand?'按所选身份管理整个品牌。':undefined}>
                <Select disabled={groupManager}
                  options={newMemberRoleOptions(data.user?.role,departmentAdmin)} onChange={role=>resetPermissions(form,role as Role)}
                />
              </Form.Item>
              <Form.Item noStyle shouldUpdate={(previous,current)=>previous.role!==current.role}>{({getFieldValue})=>{
                const role=getFieldValue('role');
                return canEditOrganization&&(role==='MANAGER'||role==='OPERATOR')?<MemberPermissionFields role={role}/>:null;
              }}</Form.Item>
              <Form.Item label="所属团队" name="teamId" hidden={!!newMemberBrand} rules={departmentAdmin?[{required:true,message:"请选择所属团队"}]:undefined}>
                <Select disabled={groupManager}
                  allowClear
                  options={scopedTeams.map((t) => ({
                    label: t.name,
                    value: t.id,
                  }))}
                />
              </Form.Item>
              {groupManager&&<Typography.Paragraph type="secondary">组长只能创建业务专员，新账号将自动加入“{teamName(data.user?.teamId??null)}”。</Typography.Paragraph>}
              <Form.Item
                label="立即启用"
                name="active"
                initialValue
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
        </Form>
      </Modal>
      <Modal title={`重置密码·${resetting?.name ?? ""}`} open={!!resetting} onCancel={() => setResetting(undefined)} onOk={resetPassword} okText="确认重置">
        <Typography.Paragraph type="secondary">{groupManager?'仅可重置本组业务专员的密码。':'重置后成员可直接使用新密码登录。'}</Typography.Paragraph><Form form={resetForm} layout="vertical"><Form.Item label="新的初始密码" name="initialPassword" rules={[{ required: true, min: 8, message: "密码至少 8 位" }]}><Input.Password /></Form.Item></Form>
      </Modal>
      <Modal title={`编辑成员·${editing?.name ?? ""}`} open={!!editing} onCancel={() => setEditing(undefined)} onOk={saveEdit} okText="保存修改" width={620}>
        <Form form={editForm} layout="vertical">
          <Form.Item label="成员姓名" name="name" rules={[{required:true,message:"请输入成员姓名"}]}><Input /></Form.Item>
          <Form.Item label="登录账号" name="username" extra="空格、换行会自动忽略" rules={[{required:true,message:"请输入登录账号"}]}><Input onChange={event=>{const username=normalizeAccountUsername(event.target.value);if(username!==event.target.value)editForm.setFieldValue('username',username);}} /></Form.Item>
          <Form.Item label="CRM员工ID" name="crmEmployeeId" extra="保存后优先同步CRM账号创建时间"><Input /></Form.Item>
          {groupManager?<Typography.Text type="secondary">组长仅可修改本组业务专员的姓名、登录账号与 CRM 员工 ID；入职日期、在职状态、身份和团队由超管统一维护。</Typography.Text>:<><Form.Item label="备用入职日期" name="joinedAt" rules={[{required:true,message:'请选择入职日期'}]} extra={editing?.joinedAtSource==='CRM'?'当前入职时间来自CRM；修改后如CRM员工ID有效，仍会以CRM时间为准。':'当前为手工维护时间'}><DatePicker format="YYYY年M月D日" style={{width:'100%'}}/></Form.Item>
          <Form.Item label="在职状态"><Input value={editing?.employmentStatus==='LEFT'?'已离职':'在职'} disabled /></Form.Item>
          <Typography.Paragraph type="secondary">{editing?.employmentStatus==='LEFT'
            ? '保存资料不会启用账号。需要恢复在职时，请由总超管在成员详情中操作。'
            : '请到成员详情办理离职或提交审批。离职日期应与企业微信一致。'}</Typography.Paragraph>
          <Form.Item label="身份" name="role" rules={[{required:true}]}><Select options={[{label:"业务专员",value:"OPERATOR"},{label:"组长",value:"MANAGER"}]} onChange={role=>editing&&role===editing.role?editForm.setFieldsValue(memberPermissionValues(editing.role,editing.permissions)):resetPermissions(editForm,role as Role)} /></Form.Item>
          <Form.Item label="所属团队" name="teamId" rules={[{required:true,message:"请选择所属团队"}]}><Select options={data.teams.map((team)=>({label:team.name,value:team.id}))} /></Form.Item>
          <Form.Item noStyle shouldUpdate={(previous,current)=>previous.role!==current.role}>{({getFieldValue})=>{
            const role=getFieldValue('role');
            return (role==='MANAGER'||role==='OPERATOR')?<MemberPermissionFields role={role} allowEmptyFeatures={role===editing?.role&&hasOnlyRetiredFeature(editing?.permissions)}/>:null;
          }}</Form.Item>
          <Typography.Text type="secondary">每个团队只能有一名组长。修改身份或团队后，该成员需要重新登录。</Typography.Text></>}
        </Form>
      </Modal>
      <Modal title={`${isGlobalAdmin?'办理离职':'申请离职'} · ${leaveRequesting?.name??''}`}
        open={!!leaveRequesting} onCancel={()=>{if(!leaveSaving){setLeaveRequesting(undefined);setDirectLeaveDate(undefined);leaveForm.resetFields();}}}
        onOk={()=>{
          if(!isGlobalAdmin){void submitLeaveRequest();return;}
          if(directLeaveDate){void confirmDirectLeave();return;}
          void leaveForm.validateFields().then(values=>setDirectLeaveDate(values.leaveDate.format('YYYY-MM-DD'))).catch(()=>{});
        }}
        okText={isGlobalAdmin?(directLeaveDate?'确认离职并停用账号':'下一步'):'提交超管审批'}
        okButtonProps={{danger:!!directLeaveDate}} confirmLoading={leaveSaving} cancelButtonProps={{disabled:leaveSaving}}>
        {directLeaveDate&&<Alert showIcon type="warning" message={`确认 ${leaveRequesting?.name??''} 于 ${directLeaveDate} 离职`}
          description="确认后账号会立即停用，工作台保留人员资料、离职日期和操作记录。"
          action={<Button size="small" disabled={leaveSaving} onClick={()=>setDirectLeaveDate(undefined)}>返回修改</Button>}/>}
        <div hidden={!!directLeaveDate}>
          <Typography.Paragraph type="secondary">{isGlobalAdmin?'请填写与企业微信一致的离职日期，再核对一次成员和日期。':'请填写与企业微信一致的离职日期。超管批准后，工作台会停用账号。'}</Typography.Paragraph>
          <Form form={leaveForm} layout="vertical">
            <Form.Item label="企业微信离职日期" name="leaveDate" rules={[{required:true,message:'请选择离职日期'}]}>
              <DatePicker format="YYYY年M月D日" style={{width:'100%'}} disabledDate={value=>
                (!!leaveRequesting&&value.format('YYYY-MM-DD')<beijingDay(leaveRequesting.joinedAt).format('YYYY-MM-DD'))
                ||(isGlobalAdmin&&value.format('YYYY-MM-DD')>beijingDay().format('YYYY-MM-DD'))}/>
            </Form.Item>
          </Form>
        </div>
      </Modal>
      <Modal title={`离职审批${pendingLeaveRequests.length?` · ${pendingLeaveRequests.length} 项待处理`:''}`} open={leaveApprovalOpen} onCancel={()=>setLeaveApprovalOpen(false)} footer={<Button onClick={()=>setLeaveApprovalOpen(false)}>关闭</Button>} width={760}>
        <Typography.Paragraph type="secondary">审批通过后，系统会按申请中的企业微信离职日期确认离职、停止账号登录；该成员在该月已经产生的客资与成交保留在组长实际进度，个人目标不纳入团队目标合计。</Typography.Paragraph>
        <Table rowKey="id" size="small" dataSource={leaveRequests} pagination={{pageSize:6,hideOnSinglePage:true}} locale={{emptyText:'当前没有离职申请'}} scroll={{x:700}} columns={[
          {title:'成员',dataIndex:'memberName',width:120,render:(value:string,row:LeaveRequest)=><div><b>{value}</b><br/><Typography.Text type="secondary">{row.memberUsername}</Typography.Text></div>},
          {title:'小组',dataIndex:'teamId',width:120,render:teamName},
          {title:'离职日期',dataIndex:'leaveDate',width:120,render:(value:string)=>dayjs(value).format('YYYY年M月D日')},
          {title:'发起人',dataIndex:'requesterName',width:110},
          {title:'审批状态',dataIndex:'status',width:110,render:(value:LeaveRequest['status'])=><Tag color={value==='APPROVED'?'green':value==='REJECTED'?'default':'gold'}>{value==='PENDING'?'待审批':value==='APPROVED'?'已批准':'已驳回'}</Tag>},
          {title:'操作',width:180,render:(_:unknown,row:LeaveRequest)=>row.status==='PENDING'?<Space><Button size="small" loading={leaveSaving} onClick={()=>void reviewLeaveRequest(row,'REJECT')}>驳回</Button><Button size="small" type="primary" danger loading={leaveSaving} onClick={()=>void reviewLeaveRequest(row,'APPROVE')}>批准离职</Button></Space>:<div>{row.reviewerName??'—'}{row.reviewedAt&&<div><Typography.Text type="secondary">{leaveRecordTime.format(new Date(row.reviewedAt))}</Typography.Text></div>}</div>},
        ]}/>
      </Modal>
      <Modal title="组员休假排班" open={vacationOpen} onCancel={()=>{if(!vacationSaving)setVacationOpen(false);}} footer={<Button onClick={()=>setVacationOpen(false)}>关闭</Button>} width={860}>
        <Typography.Paragraph type="secondary">先点选成员，再点本周休假日期即可完成排班。休假日不进入昨日派单未完成、连续未完成和日报未提交统计；CRM 实际产出仍完整保留。</Typography.Paragraph>
        <section className="vacation-quick-schedule" aria-label="快捷休假排班">
          <div className="vacation-section-head"><div><b>1. 选择休假成员</b><span>仅展示当前在职组员</span></div>{vacationMemberId&&<Tag color="purple">已选择 {vacationMembers.find(member=>member.id===vacationMemberId)?.name}</Tag>}</div>
          <div className="vacation-member-grid">{vacationMembers.map(member=><button key={member.id} type="button" className={vacationMemberId===member.id?'selected':''} aria-pressed={vacationMemberId===member.id} onClick={()=>{setVacationMemberId(member.id);setVacationDays([]);}}><b>{member.name}</b><span>{member.username}</span></button>)}</div>
          {!vacationMembers.length&&<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无可排班的在职组员"/>}
          <div className="vacation-section-head vacation-day-head"><div><b>2. 选择休假日期</b><span>{vacationDays.length?`已选 ${vacationDays.length} 天，可连续或分散选择`:'点击日期即可选择，可连续多选'}</span></div><Space size={4}><Button size="small" onClick={()=>setVacationWeekOffset(offset=>offset-1)}>上一周</Button><Button size="small" onClick={()=>setVacationWeekOffset(0)}>本周</Button><Button size="small" onClick={()=>setVacationWeekOffset(offset=>offset+1)}>下一周</Button></Space></div>
          <div className="vacation-week-caption">{vacationWeekStart.format('YYYY年M月D日')} — {vacationWeekStart.add(6,'day').format('M月D日')}</div>
          <div className="vacation-day-grid">{vacationWeekDays.map(day=>{const date=day.format('YYYY-MM-DD');const scheduled=!!vacationMemberId&&isVacationScheduled(vacationMemberId,date);const selected=vacationDays.includes(date);return <button key={date} type="button" disabled={!vacationMemberId||scheduled} className={`${selected?'selected ':''}${scheduled?'scheduled':''}`} onClick={()=>toggleVacationDay(date)}><span>{['周一','周二','周三','周四','周五','周六','周日'][day.day()===0?6:day.day()-1]}</span><b>{day.format('M/D')}</b><small>{scheduled?'已排班':selected?'已选择':'可休假'}</small></button>;})}</div>
          <div className="vacation-note-row"><Input value={vacationNote} onChange={event=>setVacationNote(event.target.value)} maxLength={200} placeholder="说明（可选），例如：年假、调休、培训"/><Button type="primary" loading={vacationSaving} disabled={!vacationMemberId||!vacationDays.length} onClick={()=>void saveVacation()}>保存 {vacationDays.length?`${vacationDays.length} 天`:'休假排班'}</Button></div>
        </section>
        <Card size="small" style={{marginTop:18}} title="近 7 天与未来 30 天排班"><Table size="small" loading={vacationLoading} rowKey="id" dataSource={vacations} pagination={{pageSize:6,hideOnSinglePage:true}} locale={{emptyText:'暂无已排休假'}} columns={[{title:'成员',dataIndex:'memberName',render:(name:string,row:MemberVacation)=><div><b>{name}</b><br/><Typography.Text type="secondary">{row.memberUsername}</Typography.Text></div>},{title:'休假日期',render:(_:unknown,row:MemberVacation)=>`${dayjs(row.startDate).format('M月D日')}—${dayjs(row.endDate).format('M月D日')}`},{title:'说明',dataIndex:'note',render:(value:string|null)=>value??'—'},{title:'操作',render:(_:unknown,row:MemberVacation)=><Button danger type="link" loading={vacationSaving} onClick={()=>void removeVacation(row)}>删除</Button>}]}/></Card>
      </Modal>
      <Modal title={batchRole=== 'MANAGER'?'批量设置组长模块':'批量设置组员模块'} open={!!batchRole} onCancel={()=>{if(!batchSaving){setBatchRole(undefined);setBatchMemberIds([]);}}} onOk={()=>void saveBatchPermissions()} okText="覆盖并保存" width={620} confirmLoading={batchSaving} cancelButtonProps={{disabled:batchSaving}}>
        <Typography.Paragraph type="secondary">将覆盖当前筛选条件下的 <b>{batchMemberIds.length}</b> 名{batchRole==='MANAGER'?'组长':'组员'}配置。工作台首页与每日数据填报／核验是固定核心模块，其余功能可独立开关；学习入口与首页学习卡需分别勾选。</Typography.Paragraph>
        <Form form={batchForm} layout="vertical">
          {batchRole&&<MemberPermissionFields role={batchRole}/>}
        </Form>
      </Modal>
      <Modal title={`删除成员“${deletingMember?.name ?? ""}”？`} open={!!deletingMember} okText="确认删除" okButtonProps={{ danger: true, loading: deleteLoading }} cancelText="取消" onCancel={() => !deleteLoading && setDeletingMember(undefined)} onOk={confirmDeleteMember}>
        删除后，该成员的个人目标和相关任务也会删除，绑定的 CRM 员工ID将被释放。此操作不可撤销。
      </Modal>
      <Modal title={`删除团队“${deletingTeam?.name ?? ""}”？`} open={!!deletingTeam} okText="确认删除" okButtonProps={{ danger: true, loading: deleteLoading }} cancelText="取消" onCancel={() => !deleteLoading && setDeletingTeam(undefined)} onOk={confirmDeleteTeam}>
        仅空团队可以删除；团队内仍有成员时，系统会阻止删除并给出提示。
      </Modal>
    </div>
  );
}
