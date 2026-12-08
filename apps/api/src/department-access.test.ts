import {beforeEach,afterEach,describe,expect,it,vi} from 'vitest';
import {SignJWT} from 'jose';
import { AuthMiddleware } from './auth/auth-middleware';
import { createTestControllers } from './test-support/controllers';
import type {StoredDepartment,StoredTeam} from './store';

const store=vi.hoisted(()=>({
  teams:[] as StoredTeam[],
  departments:[] as StoredDepartment[],
  members:[] as Array<{id:string;name:string;username:string;role:string;teamId:string|null;active:boolean;tokenVersion:number;joinedAt:string;crmEmployeeId:string;employmentStatus:string}>,
  leaveRequests:[] as Array<{id:string;memberId:string;teamId:string;requestedBy:string;leaveDate:string;status:string}>,
  goals:[] as unknown[],
  dailyGoals:[] as unknown[],
  memberVacations:vi.fn(async()=>[]),
  dispatchWarningDays:vi.fn(async()=>[]),
  metrics:[{code:'valid_leads'}],
  dailyReports:[{id:'report-a',userId:'member-a'},{id:'report-b',userId:'member-b'}],
  updateDailyReport:vi.fn(async(id:string,data:object)=>({id,...data})),
  upsertManagementReview:vi.fn(async(input:object)=>input),
  save:vi.fn(),audit:vi.fn(),
}));
vi.mock('./store',()=>({WorkbenchStore:class{constructor(){return store;}}}));
vi.mock('./learning-library/create-storage',()=>({createLibraryStorage:()=>({})}));

const brand='ZHENYAN';
const secret='unit-test-department-auth-key';
const person=(id:string,role:string,teamId:string|null)=>({
  id,name:id,username:id,role,teamId,active:true,tokenVersion:0,joinedAt:'2024-01-01T00:00:00+08:00',
  crmEmployeeId:'crm-'+id,employmentStatus:'IN_SERVICE',
});
const batch={scope:'USER',month:'2026-11',targetIds:['member-b'],metricTargets:[{metricCode:'first_dispatch_customers',target:8}]};

beforeEach(()=>{
  vi.stubEnv('AUTH_MODE','local');
  vi.stubEnv('SESSION_SECRET',secret);
  store.teams=[
    {id:'a',companyId:'1',name:'甲组',brand,departmentId:'one'},
    {id:'b',companyId:'1',name:'乙组',brand,departmentId:'one'},
    {id:'outside',companyId:'1',name:'丙组',brand,departmentId:'two'},
    {id:'other-brand',companyId:'1',name:'丁组',brand:'YEMEI',departmentId:'other'},
  ];
  store.departments=[
    {id:'one',name:'一部',brand,headMemberId:'head'},
    {id:'two',name:'三部',brand,headMemberId:'head-three'},
    {id:'other',name:'其他部门',brand:'YEMEI',headMemberId:null},
  ];
  store.members=[
    person('global','SUPER_ADMIN',null),person('brand-admin','ZHENYAN_ADMIN',null),person('head','MANAGER','a'),
    person('ordinary','MANAGER','a'),person('member-a','OPERATOR','a'),person('member-b','OPERATOR','b'),
    person('head-three','MANAGER','outside'),person('member-three','OPERATOR','outside'),
    person('other-member','OPERATOR','other-brand'),
  ];
  store.goals=[];
  store.leaveRequests=[];
  vi.clearAllMocks();
});
afterEach(()=>vi.unstubAllEnvs());

async function scoped(id:string,teamId:string,operation:()=>unknown){
  const token=await new SignJWT({version:0}).setSubject(id).setProtectedHeader({alg:'HS256'}).sign(new TextEncoder().encode(secret));
  const req={path:'/api/me',headers:{authorization:`Bearer ${token}`,'x-workbench-department-team':teamId}};
  let result:unknown,status=200;
  const res={status(code:number){status=code;return this;},json(payload:unknown){result=payload;return this;}};
  await new AuthMiddleware().use(req as never,res as never,()=>{result=operation();});
  return {status,result:await result};
}

describe('department organization',()=>{
  it('validates the full move before changing any existing group and preserves group IDs on rename',async()=>{
    const api=createTestControllers();
    expect(await api.createDepartment('brand-admin',{name:'新部门',teamIds:['a','other-brand']})).toEqual({error:'INVALID_DEPARTMENT_TEAMS'});
    expect(await api.updateTeam('brand-admin','a',{departmentId:'other'})).toEqual({error:'INVALID_TEAM_DEPARTMENT'});
    expect(await api.createDepartment('brand-admin',{name:'新部门',headMemberId:'other-member'})).toEqual({error:'INVALID_DEPARTMENT_HEAD'});
    expect(store.save).not.toHaveBeenCalled();
    const saved=await api.createDepartment('brand-admin',{name:'新部门',headMemberId:'head',teamIds:['a','b']});
    expect(saved).toMatchObject({name:'新部门',brand,headMemberId:'head'});
    const id='id' in saved?saved.id:undefined;
    expect(id).toBeTruthy();
    expect(await api.updateTeam('brand-admin','a',{name:' 甲组新版 '})).toMatchObject({id:'a',name:'甲组新版',departmentId:id});
    expect(store.members.find(member=>member.id==='member-a')?.teamId).toBe('a');
    expect(await api.updateTeam('global','a',{brand:'YEMEI'})).toMatchObject({brand:'YEMEI',departmentId:null});
  });

  it('delegates daily review with real identity and isolates the selected group',async()=>{
    const api=createTestControllers();
    expect(api.listManagedDepartmentTeams('head').map(team=>team.id)).toEqual(['a','b']);
    expect(api.listManagedDepartmentTeams('ordinary')).toEqual([]);
    expect((await scoped('head','b',async()=>{
      expect(api.me('head')).toMatchObject({id:'head',role:'MANAGER',teamId:'b',departmentTeamId:'b',departmentAdmin:true});
      expect(api.listMembers('head').map(member=>member.id)).toEqual(['member-b']);
      expect(await api.reviewDailyReport('head','report-a',{status:'APPROVED'})).toEqual({error:'OUTSIDE_TEAM'});
      await api.reviewDailyReport('head','report-b',{status:'APPROVED'});
      expect(store.updateDailyReport).toHaveBeenCalledWith('report-b',expect.objectContaining({reviewerId:'head'}));
      expect(await api.createGoal('head',batch)).toMatchObject({created:1});
      expect(await api.createGoal('head',{...batch,scope:'TEAM',targetIds:['b']})).toMatchObject({created:1});
      return 'ok';
    })).result).toBe('ok');
    expect(api.me('head').teamId).toBe('a');
  });

  it('administers only assigned departments and protects role assignments and booked CRM IDs',async()=>{
    const api=createTestControllers();
    expect(api.listTeams('head').map(team=>team.id)).toEqual(['a','b']);
    expect(api.listTeams('head-three').map(team=>team.id)).toEqual(['outside']);
    expect(api.listMembers('head').map(member=>member.id)).not.toContain('member-three');
    expect(api.listMembers('head-three').map(member=>member.id)).toEqual(['head-three','member-three']);
    expect(api.me('ordinary')).toMatchObject({departmentAdmin:false});
    expect(await api.createTeam('head',{name:'组织外小组',departmentId:'two'})).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.updateTeam('head','outside',{name:'不允许'})).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.updateTeam('head','b',{departmentId:'two'})).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.updateDepartment('head','one',{headMemberId:'ordinary'})).toEqual({error:'FORBIDDEN'});
    expect(await api.updateMember('head','member-b',{role:'ZHENYAN_ADMIN'})).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.updateMember('head','member-b',{teamId:'outside'})).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.updateMember('head','head',{active:false})).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.updateMember('head','member-b',{crmEmployeeId:'crm-member-three'})).toEqual({error:'DUPLICATE_CRM_EMPLOYEE_ID'});
    expect(store.save).not.toHaveBeenCalled();
    expect(await api.updateMember('head','member-b',{active:false})).toMatchObject({active:false});
    expect(await api.createTeam('head',{name:'新小组',departmentId:'one'})).toMatchObject({departmentId:'one',brand});
    expect(await api.createGoal('ordinary',{...batch,scope:'TEAM',targetIds:['a']})).toMatchObject({error:'TEAM_GOAL_ADMIN_REQUIRED'});
    expect(await api.createGoal('head-three',{...batch,scope:'TEAM',targetIds:['b']})).toMatchObject({error:'OUTSIDE_SCOPE'});
  });

  it('defaults yesterday completion to the managed department even when another team context is selected',async()=>{
    const api=createTestControllers();
    const facts=vi.fn(async(_profile:string,scopes:Array<{crmEmployeeIds:string[]}>)=>
      scopes.map(()=>({syncStatus:'SUCCESS',values:{first_dispatch_customers:3}})));
    (api as any).crm.facts=facts;
    await scoped('head','b',async()=>{
      expect(api.me('head')).toMatchObject({teamId:'b',ownManagerTeamId:'a'});
      const defaults=await api.yesterdayLeadCompletion('head');
      expect(defaults).toMatchObject({summary:{memberCount:4,completed:4}});
      expect([...new Set(facts.mock.lastCall?.[1].flatMap(item=>item.crmEmployeeIds))].sort())
        .toEqual(['crm-head','crm-member-a','crm-member-b','crm-ordinary']);
      const detail='rows' in defaults?defaults.rows:undefined;
      expect(detail).toEqual(expect.arrayContaining([expect.objectContaining({memberId:'member-b',teamName:'乙组'})]));
      expect(await api.yesterdayLeadCompletion('head','OWN_TEAM')).toMatchObject({summary:{memberCount:3,completed:3}});
      expect(await api.yesterdayLeadCompletion('head','ACTIVE_TEAM')).toMatchObject({summary:{memberCount:1,completed:1}});
    });
    expect(await api.yesterdayLeadCompletion('ordinary')).toMatchObject({summary:{memberCount:1}});
    expect(await api.yesterdayLeadCompletion('ordinary','DEPARTMENT')).toEqual({error:'FORBIDDEN'});
    expect(await api.yesterdayLeadCompletion('member-a')).toEqual({error:'FORBIDDEN'});
    expect(await api.yesterdayLeadCompletion('head','outside')).toEqual({error:'INVALID_SCOPE'});
  });

  it('allows a department-only operator to read the department without exposing an own-team scope',async()=>{
    store.members.find(member=>member.id==='head')!.role='OPERATOR';
    const api=createTestControllers();
    const facts=vi.fn(async(_profile:string,scopes:unknown[])=>scopes.map(()=>({syncStatus:'STALE',values:{}})));
    (api as any).crm.facts=facts;
    expect(api.me('head')).toMatchObject({departmentAdmin:true,ownManagerTeamId:null});
    expect(await api.yesterdayLeadCompletion('head')).toMatchObject({summary:{memberCount:4,unavailable:4}});
    expect(await api.yesterdayLeadCompletion('head','OWN_TEAM')).toEqual({error:'FORBIDDEN'});
  });

  it('sends only assigned employees to CRM for department-wide totals and filters',async()=>{
    const api=createTestControllers();
    const summary=vi.fn(async()=>({values:{},syncStatus:'SUCCESS'}));
    (api as any).crm.summary=summary;
    const dates=['2026-10-01','2026-10-10'] as const;
    await api.dataCenter('head','ALL',...dates,undefined,undefined,'true');
    expect(summary).toHaveBeenCalledWith(expect.objectContaining({
      brand,bindingRequired:true,crmEmployeeIds:['crm-head','crm-ordinary','crm-member-a','crm-member-b'],
    }),8);
    await api.dataCenter('head-three','ZHENYAN',...dates,undefined,undefined,'true');
    expect(summary).toHaveBeenLastCalledWith(expect.objectContaining({brand,bindingRequired:true,crmEmployeeIds:['crm-head-three','crm-member-three']}),8);
    expect(await api.dataCenter('head','ZHENYAN',...dates,'outside',undefined,'true')).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.dataCenter('head','ALL',...dates,undefined,'member-three','true')).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.dataCenter('head','YEMEI',...dates,undefined,undefined,'true')).toEqual({error:'OUTSIDE_SCOPE'});
    expect(summary).toHaveBeenCalledTimes(2);
  });

  it('uses the selected department for brand admin reports, goals and all report sections',async()=>{
    const api=createTestControllers();
    const crm=(api as any).crm;
    const summary=vi.fn(async()=>({values:{},syncStatus:'SUCCESS'}));
    crm.summary=summary;
    crm.dispatchCycleSummaries=vi.fn(async()=>[{days:5,samples:2}]);
    crm.dealFilingBreakdowns=vi.fn(async()=>[{sameMonthFiledGmv:800}]);
    crm.dispatchQuality=vi.fn(async()=>[]);
    crm.dispatchCities=vi.fn(async()=>({cities:[],total_dispatch_customers:0}));
    crm.dispatchDistribution=vi.fn(async()=>({dispatch_projects:[]}));
    crm.historicalValueSummaries=vi.fn(async()=>[]);
    crm.facts=vi.fn(async()=>[{syncStatus:'SUCCESS',values:{deal_customers:2,deal_orders:2,gmv:800}}]);
    store.goals=['a','b','outside'].map((teamId,index)=>({
      scope:'TEAM',month:'2026-10',teamId,metricCode:'gmv',target:[100,200,900][index],
    }));
    vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://unit.test');vi.stubEnv('CRM_GATEWAY_TOKEN','fixture-token');
    const dates=['2026-10-01','2026-10-10'] as const;
    const scope=expect.objectContaining({brand,bindingRequired:true,crmEmployeeIds:['crm-head','crm-ordinary','crm-member-a','crm-member-b']});
    expect(await api.weeklyReport('brand-admin','ALL',...dates,undefined,'week',undefined,undefined,undefined,'one'))
      .toMatchObject({brand,departmentId:'one',goals:{gmv:300}});
    expect(summary).toHaveBeenLastCalledWith(scope,8);
    await api.dataCenter('global','ALL',...dates,'b',undefined,'true',undefined,undefined,'one');
    expect(summary).toHaveBeenLastCalledWith(expect.objectContaining({brand,bindingRequired:true,crmEmployeeIds:['crm-member-b']}),8);
    expect(await api.weeklyReportCycle('head','ALL',...dates,undefined,undefined,'one')).toMatchObject({days:5,samples:2});
    expect(crm.dispatchCycleSummaries).toHaveBeenCalledWith([scope]);
    expect(await api.weeklyReportDealBreakdown('brand-admin','ALL',...dates,undefined,undefined,'one')).toMatchObject({sameMonthFiledGmv:800});
    expect(crm.dealFilingBreakdowns).toHaveBeenCalledWith([scope]);
    await api.customerQuality('brand-admin','ALL',...dates,undefined,undefined,'summary',undefined,undefined,undefined,undefined,undefined,undefined,undefined,'one');
    expect(crm.dispatchQuality).toHaveBeenCalledWith([scope],false);
    await api.salesBoard('global','',...dates,'ALL','summary',undefined,'one');
    expect(crm.facts).toHaveBeenCalledWith('sales_core',[scope],4);
    expect(await api.salesBoard('global','',...dates,'ALL','dispatch-city',undefined,'one')).toMatchObject({brand,syncStatus:'SUCCESS'});
    expect(crm.dispatchCities).toHaveBeenCalledWith(scope);
    expect(await api.weeklyReportProjects('head','ALL',...dates,undefined,'false','one')).toMatchObject({brand,projectSyncStatus:'SUCCESS'});
    expect(crm.dispatchDistribution).toHaveBeenCalledWith(scope);
    await api.historicalDispatchValue('global','2026-11',undefined,undefined,undefined,'ALL','one');
    expect(crm.historicalValueSummaries.mock.lastCall[0].flatMap((item:any)=>item.crmEmployeeIds))
      .toEqual(['crm-head','crm-ordinary','crm-member-a','crm-member-b']);
  });

  it('rejects department escalation and out-of-department detail requests',async()=>{
    const api=createTestControllers();
    const summary=vi.fn(async()=>({values:{},syncStatus:'SUCCESS'}));
    (api as any).crm.summary=summary;
    const dates=['2026-10-01','2026-10-10'] as const;
    const read=(actor:string,departmentId:string,requestedBrand='ALL',teamId?:string,userId?:string)=>
      api.dataCenter(actor,requestedBrand,...dates,teamId,userId,'true',undefined,undefined,departmentId);
    expect(await read('brand-admin','other')).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await read('head','two')).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await read('ordinary','one')).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await read('member-a','one')).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await read('global','missing')).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await read('global','one','YEMEI')).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await read('global','one','ALL','outside')).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await read('global','one','ALL',undefined,'member-three')).toEqual({error:'OUTSIDE_SCOPE'});
    expect((await scoped('head','b',()=>read('head','one'))).result).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.memberComparison('global','ALL',...dates,'history','member-three','member','','one')).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.memberComparison('global','ALL',...dates,'cities','','team','outside','one')).toEqual({error:'OUTSIDE_SCOPE'});
    expect(summary).not.toHaveBeenCalled();
  });

  it('allows department-scoped leave approval with a traceable reviewer',async()=>{
    const api=createTestControllers();
    store.leaveRequests=[
      {id:'leave-b',memberId:'member-b',teamId:'b',requestedBy:'ordinary',leaveDate:'2026-10-12',status:'PENDING'},
      {id:'leave-three',memberId:'member-three',teamId:'outside',requestedBy:'head-three',leaveDate:'2026-10-12',status:'PENDING'},
    ];
    expect(api.listLeaveRequests('head')).toMatchObject([{id:'leave-b'}]);
    expect(await api.reviewLeaveRequest('head','leave-three',{decision:'APPROVE'})).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.reviewLeaveRequest('ordinary','leave-b',{decision:'APPROVE'})).toEqual({error:'FORBIDDEN'});
    expect(await api.reviewLeaveRequest('head','leave-b',{decision:'APPROVE'})).toMatchObject({status:'APPROVED',reviewerId:'head',member:{active:false}});
    expect(store.members.find(member=>member.id==='member-b')).toMatchObject({employmentStatus:'LEFT',active:false,tokenVersion:1});
    expect(await api.confirmMemberLeave('head','member-a',{confirmed:true,leaveDate:'2026-10-12'})).toEqual({error:'FORBIDDEN'});
  });

  it('rejects ordinary group leaders, other departments and stale scope after reassignment',async()=>{
    const denied={status:403,result:{error:'DEPARTMENT_TEAM_FORBIDDEN'}};
    const operation=vi.fn();
    expect(await scoped('ordinary','b',operation)).toEqual(denied);
    expect(await scoped('head','outside',operation)).toEqual(denied);
    expect(await scoped('head','other-brand',operation)).toEqual(denied);
    store.teams[1].departmentId='two';
    expect(await scoped('head','b',operation)).toEqual(denied);
    expect(operation).not.toHaveBeenCalled();
  });

  it('keeps the same department head’s daily reviews separate for each group',async()=>{
    const api=createTestControllers();
    const review={issueSummary:'问题',actions:'已跟进',tomorrowPlan:'复查'};
    await scoped('head','a',()=>api.saveManagementReview('head',review));
    await scoped('head','b',()=>api.saveManagementReview('head',review));
    const saved=store.upsertManagementReview.mock.calls.map(([record])=>record as {id:string;date:string;teamId:string;managerId:string});
    expect(saved.map(item=>[item.teamId,item.managerId])).toEqual([['a','head'],['b','head']]);
    expect(saved[0].date).toBe(saved[1].date);
    expect(saved[0].id).not.toBe(saved[1].id);
  });
});
