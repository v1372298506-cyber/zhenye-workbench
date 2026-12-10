import {beforeEach,afterEach,describe,expect,it,vi} from 'vitest';
const state=vi.hoisted(()=>({store:{} as any}));
vi.mock('./store',()=>({WorkbenchStore:class{constructor(){return state.store;}}}));
vi.mock('./learning-library/create-storage',()=>({createLibraryStorage:()=>({})}));
import { createTestControllers } from './test-support/controllers';
import {crmPriority} from './crm-priority';
import {customerQualityStars,customerQualityTotal,syncWarning} from './crm-gateway';
import {departmentContext} from './department-access';
const summary={syncStatus:'SUCCESS' as const,source:'CRM_GATEWAY' as const,syncedAt:'2026-10-27T00:00:00Z',month:'2026-10',values:{total_customers:2,valid_leads:2,dispatch_customers:1,deal_customers:1,gmv:30}};
beforeEach(()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-27T10:00:00+08:00'));vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('SESSION_SECRET','test-internal-only');
 state.store.departments=[];
 Object.assign(state.store,{members:[{id:'admin',role:'SUPER_ADMIN',active:true},{id:'manager',role:'MANAGER',active:true,teamId:'team',joinedAt:'2026-01-01T00:00:00+08:00'},{id:'operator',role:'OPERATOR',active:true,employmentStatus:'IN_SERVICE',teamId:'team',crmEmployeeId:'123',joinedAt:'2026-01-01T00:00:00+08:00',joinedAtSource:'CRM'}],teams:[{id:'team',brand:'ZHENYAN',name:'Team'}],dailyReports:[{id:'report',userId:'operator',date:'2026-10-26',privateMessages:20,updatedAt:'2026-10-27T08:00:00+08:00',accountDetails:[{account:'fixture',platform:'抖音',status:'NORMAL'}]}],dailyGoals:[],goals:[],tasks:[],learningModules:[],learningProgress:[]});
 const followUp={id:'follow',teamId:'team',memberId:'operator',dimension:'ACCOUNT_COUNT',baselineValue:0,targetValue:1,status:'YELLOW',submissionStatus:'PENDING',dueAt:new Date('2026-10-25T18:00:00+08:00')};
 Object.assign(state.store,{operatingAccounts:vi.fn(async()=>[{id:'account',userId:'operator',platform:'抖音',status:'NORMAL'}]),saveOperatingAccounts:vi.fn(),memberVacations:vi.fn(async()=>[]),dispatchWarningDays:vi.fn(async()=>[]),managementAlertRules:vi.fn(async()=>[{dimension:'ACCOUNT_COUNT',scopeType:'TEAM',scopeId:'team',benchmarkType:'FIXED',fixedValue:2,yellowRatio:.9,redRatio:.4,minimumSample:0,enabled:true,version:1}]),managementFollowUps:vi.fn(async()=>structuredClone([followUp])),managementAlertStates:vi.fn(async()=>[]),updateManagementFollowUp:vi.fn(async()=>({})),upsertManagementAlertState:vi.fn(async(value:any)=>value),upsertManagementAlertEvent:vi.fn(async()=>({})),effectivenessHistory:vi.fn(async()=>[]),upsertEffectivenessSnapshots:vi.fn(async()=>({})),save:vi.fn(async()=>({}))});
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();});
const controller=()=>createTestControllers({facts:vi.fn(async(_profile:string,scopes:any[])=>scopes.map(()=>structuredClone(summary))),customerSummaries:vi.fn(async(scopes:any[])=>scopes.map(()=>structuredClone(summary))),employees:vi.fn(async()=>[])});
describe('production GET write separation',()=>{
 it('reads only the personal dashboard metrics for the signed-in employee and preserves unknown values',async()=>{
  state.store.teams[0].brand='YEMEI';
  const snapshot={...summary,currentSnapshot:true,dataAsOf:'2026-10-27T09:57:00+08:00',
    values:{total_customers:3,valid_leads:2,dispatch_customers:0,first_dispatch_customers:0}};
  const facts=vi.fn(async()=>[snapshot]);
  const fullSummary=vi.fn(async()=>summary);
  const api=createTestControllers({facts,summary:fullSummary});
  expect(await api.personalDashboard('operator','2026-10-27')).toMatchObject({
   totalCustomers:3,validLeads:2,dispatchCustomers:0,firstDispatchCustomers:0,
   currentSnapshot:true,dataAsOf:snapshot.dataAsOf,
  });
  expect(facts).toHaveBeenCalledExactlyOnceWith('management',[{
   date:'2026-10-27',brand:'YEMEI',crmEmployeeIds:['123'],bindingRequired:true,allowCurrentSnapshot:true,
  }],1);
  expect(fullSummary).not.toHaveBeenCalled();
  facts.mockResolvedValueOnce([{...snapshot,values:{...snapshot.values,total_customers:NaN}}]);
  expect(await api.personalDashboard('operator','2026-10-26')).toMatchObject({
   totalCustomers:null,validLeads:null,dispatchCustomers:null,firstDispatchCustomers:null,conversionRate:null,
  });
  expect(facts.mock.calls).toHaveLength(2);
  expect(await api.personalDashboard('manager','2026-10-26')).toEqual({error:'FORBIDDEN'});
  expect(facts.mock.calls).toHaveLength(2);
 });
 it('filters learning library modules before limiting results and keeps the brand restriction',async()=>{
  Object.assign(state.store,{libraryResources:vi.fn(async()=>[]),
   libraryFavorites:vi.fn(async()=>[]),libraryRevisionsByIds:vi.fn(async()=>[])});
  const api=controller();
  expect(await api.libraryResourceList('operator',{category:['PRIVATE_MESSAGE','CONTENT_SHARING']})).toEqual({items:[],total:0});
  expect(state.store.libraryResources).toHaveBeenCalledWith(expect.objectContaining({
   brandScope:{in:['ZHENYAN','SHARED']},
   category:{in:['PRIVATE_MESSAGE','CONTENT_SHARING']},
  }),expect.objectContaining({take:300}));
  expect(await api.libraryResourceList('operator',{category:'CONSULTATION_FEEDBACK'})).toEqual({items:[],total:0});
  expect(state.store.libraryResources).toHaveBeenLastCalledWith(expect.objectContaining({
   category:{in:['CONSULTATION_FEEDBACK']},
  }),expect.anything());
 });
 it('restores a legacy account preview without inserting accounts or exposing evidence fields',async()=>{
  state.store.operatingAccounts.mockResolvedValue([]);const result=await controller().listOperatingAccounts('operator') as any[];
  expect(result).toEqual([{userId:'operator',account:'fixture',profileUrl:undefined,platform:'抖音',status:'NORMAL',privateMessages:0,contentCount:null}]);expect(state.store.saveOperatingAccounts).not.toHaveBeenCalled();expect(state.store.save).not.toHaveBeenCalled();
 });
 it('reads effectiveness without syncing employee profiles or writing snapshots; the existing internal POST still writes them',async()=>{
  const api=controller(),result=await api.effectiveness('manager','2026-10','2026-10-27') as any;
  expect(result.snapshotSaved).toBe(false);expect(result.teams).toHaveLength(1);expect((api as any).crm.employees).not.toHaveBeenCalled();expect(state.store.upsertEffectivenessSnapshots).not.toHaveBeenCalled();
  const snapshot=await api.effectivenessSnapshot('test-internal-only') as any;expect(snapshot.snapshotSaved).toBe(true);expect(state.store.upsertEffectivenessSnapshots).toHaveBeenCalledTimes(1);
 });
 it('runs scheduled snapshot reads as background work',async()=>{
  const api=controller(),priorities:string[]=[];
  (api as any).crm.facts.mockImplementation(async(_profile:string,scopes:any[])=>{priorities.push(crmPriority());return scopes.map(()=>structuredClone(summary));});
  expect((await api.effectivenessSnapshot('test-internal-only') as any).snapshotSaved).toBe(true);expect(priorities).toEqual(['background']);
 });
 it('does not query an inverted month-to-yesterday range on the first day',async()=>{
  vi.setSystemTime(new Date('2026-11-01T10:00:00+08:00'));const api=controller();
  const result=await api.effectivenessSnapshot('test-internal-only') as any;
  expect(result.error).toBe('CRM_DATA_UNAVAILABLE');expect(result.message).toContain('尚无完整自然日');
  expect((api as any).crm.facts).not.toHaveBeenCalled();expect((api as any).crm.employees).not.toHaveBeenCalled();expect(state.store.upsertEffectivenessSnapshots).not.toHaveBeenCalled();
 });
 it('saves only complete teams in a background snapshot while retaining the incomplete state',async()=>{
  state.store.teams.push({id:'bad-team',brand:'YEMEI',name:'Other team'});
  state.store.members.push({id:'bad-operator',role:'OPERATOR',active:true,employmentStatus:'IN_SERVICE',teamId:'bad-team',crmEmployeeId:'456',joinedAt:'2026-01-01T00:00:00+08:00',joinedAtSource:'CRM'});
  const api=controller();(api as any).crm.facts.mockImplementation(async(_profile:string,scopes:any[])=>scopes.map(scope=>scope.crmEmployeeIds.includes('456')?{...summary,syncStatus:'STALE',values:{},warning:'not available'}:structuredClone(summary)));
  const result=await api.effectivenessSnapshot('test-internal-only') as any;
  expect(result.snapshotSaved).toBe(false);expect(result.snapshotPartialSaved).toBe(true);expect(result.incompleteTeamCount).toBe(1);
  const snapshots=state.store.upsertEffectivenessSnapshots.mock.calls[0][0];expect(snapshots.length).toBeGreaterThan(0);expect(snapshots.every((item:any)=>item.teamId==='team')).toBe(true);
  expect(await api.effectiveness('admin','2026-10','2026-10-27')).toMatchObject({error:'CRM_DATA_UNAVAILABLE'});
 });
 it('computes a manager preview without writes, while explicit refresh preserves automatic approval and alert recording',async()=>{
  const api=controller(),result=await api.managerDashboard('manager','2026-10-26') as any;
  expect(result.rows).toHaveLength(1);expect(state.store.updateManagementFollowUp).not.toHaveBeenCalled();expect(state.store.upsertManagementAlertState).not.toHaveBeenCalled();expect(state.store.upsertManagementAlertEvent).not.toHaveBeenCalled();
  const refreshed=await api.refreshManagerDashboard('manager','2026-10-26') as any;expect(refreshed.rows).toHaveLength(1);expect(state.store.updateManagementFollowUp).toHaveBeenCalled();expect(state.store.upsertManagementAlertState).toHaveBeenCalled();expect(state.store.upsertManagementAlertEvent).toHaveBeenCalled();
 });
 it('manager rows expose first dispatch separately and preserve unknown first-dispatch data',async()=>{
  const api=controller();
  (api as any).crm.facts.mockImplementation(async(_profile:string,scopes:any[])=>scopes.map(()=>({...structuredClone(summary),values:{...summary.values,dispatch_customers:9,first_dispatch_customers:3}})));
  const result=await api.managerDashboard('manager','2026-10-26') as any;
  expect(result.rows[0]).toMatchObject({dispatchCustomers:9,firstDispatchCustomers:3});
  expect((api as any).crm.facts).toHaveBeenCalledWith('management',[{date:'2026-10-26',brand:'ZHENYAN',crmEmployeeIds:['123'],bindingRequired:true}],1);
  (api as any).crm.facts.mockImplementation(async(_profile:string,scopes:any[])=>scopes.map(()=>structuredClone(summary)));
  const missing=await api.managerDashboard('manager','2026-10-26') as any;
  expect(missing.rows[0]).toMatchObject({crmReadable:true,dispatchCustomers:1,firstDispatchCustomers:null});
 });
 it('does not turn incomplete facts into a ranking, snapshot or trend; real zero facts remain valid',async()=>{
  const api=controller();(api as any).crm.facts.mockImplementation(async(_profile:string,scopes:any[])=>scopes.map(()=>({...summary,syncStatus:'STALE',values:{}})));
  expect(await api.teamRanking('manager','2026-10-26')).toMatchObject({error:'CRM_DATA_UNAVAILABLE'});
  expect(await api.effectiveness('manager','2026-10','2026-10-27')).toMatchObject({error:'CRM_DATA_UNAVAILABLE'});expect(state.store.upsertEffectivenessSnapshots).not.toHaveBeenCalled();
  (api as any).crm.facts.mockImplementation(async(_profile:string,scopes:any[])=>scopes.map(()=>({...summary,values:{total_customers:0,valid_leads:0,dispatch_customers:0,deal_customers:0,gmv:0}})));
  const ranking=await api.teamRanking('manager','2026-10-26') as any;expect(ranking.rows[0].validLeads).toBe(0);
 });
});

describe('acquisition direction city coverage', () => {
  it('allows global brand aggregates and the department head’s own teams only',async()=>{
    state.store.teams[0].departmentId='dept';
    state.store.teams.push({id:'team-2',brand:'ZHENYAN',departmentId:'dept'},{id:'outside',brand:'YEMEI',departmentId:'outside-dept'});
    state.store.departments=[{id:'dept',brand:'ZHENYAN',headMemberId:'manager'}];
    state.store.members.push({...state.store.members[2],id:'teammate',teamId:'team-2',crmEmployeeId:'222'});
    const api=controller();
    const read=vi.fn().mockResolvedValue([{name:'隆鼻',days:3,samples:2}]);
    Object.assign((api as any).crm,{dispatchProjectCycles:read});
    const period='2026-10';
    expect(await api.acquisitionDirection('operator',period,undefined,'BRAND','dispatch-cycle','ALL')).toEqual({error:'FORBIDDEN'});
    expect(await api.acquisitionDirection('manager',period,undefined,'DEPARTMENT','dispatch-cycle',undefined,'outside')).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.acquisitionDirection('admin',period,undefined,'BRAND','dispatch-cycle','YEMEI')).toMatchObject({
      syncStatus:'SUCCESS',directions:[{name:'其他',days:3,samples:2,details:[{name:'鼻部整形',days:3,samples:2}]}],
    });
    expect(read).toHaveBeenLastCalledWith({brand:'YEMEI',crmEmployeeIds:[],bindingRequired:false,startDate:'2026-10-01',endDate:'2026-10-26'});
    await api.acquisitionDirection('manager',period,undefined,'DEPARTMENT','dispatch-cycle',undefined,'team-2');
    expect(read).toHaveBeenLastCalledWith({brand:'ZHENYAN',crmEmployeeIds:['222'],bindingRequired:true,startDate:'2026-10-01',endDate:'2026-10-26'});
    await api.acquisitionDirection('manager',period,undefined,'DEPARTMENT','dispatch-cycle');
    expect(read).toHaveBeenLastCalledWith(expect.objectContaining({brand:'ZHENYAN',crmEmployeeIds:['123','222']}));
  });
  it.each([['ZHENYAN_ADMIN','ZHENYAN','YEMEI'],['YEMEI_ADMIN','YEMEI','ZHENYAN']] as const)(
    'keeps all three acquisition sections within the brand for %s',async(role,brand,otherBrand)=>{
      state.store.members.push({id:'brand-admin',role,active:true,teamId:null});
      const api=controller();
      const dispatchDistribution=vi.fn().mockResolvedValue({dispatch_projects:[],dispatch_customers:0,new_customer_dispatch_customers:0});
      const dispatchCities=vi.fn().mockResolvedValue({total_dispatch_customers:0,cities:[]});
      const dispatchProjectCycles=vi.fn().mockResolvedValue([]);
      Object.assign((api as any).crm,{dispatchDistribution,dispatchCities,dispatchProjectCycles});
      const expected={brand,crmEmployeeIds:[],bindingRequired:false,startDate:'2026-10-01',endDate:'2026-10-26'};
      for(const [section,read] of [[undefined,dispatchDistribution],['dispatch-city',dispatchCities],['dispatch-cycle',dispatchProjectCycles]] as const){
        const report=(requestedBrand?:string)=>api.acquisitionDirection('brand-admin','2026-10',undefined,'BRAND',section,requestedBrand);
        expect(await report(brand)).toMatchObject({syncStatus:'SUCCESS'});
        expect(await report()).toMatchObject({syncStatus:'SUCCESS'});
        expect(await report(otherBrand)).toEqual({error:'OUTSIDE_SCOPE'});
        expect(read.mock.calls).toEqual([[expected],[expected]]);
      }
    },
  );
  it('queries cities and projects for the same team or personal CRM scope', async () => {
    state.store.teams[0].brand = 'YEMEI';
    Object.assign(state.store.members[1], {crmEmployeeId:'234', employmentStatus:'IN_SERVICE'});
    state.store.members.push({...state.store.members[2], id:'another-operator', teamId:'other-team', crmEmployeeId:'789'});
    const api = controller();
    const dispatchDistribution = vi.fn().mockResolvedValue({dispatch_projects:[], new_customer_dispatch_customers:0});
    const dispatchCities = vi.fn().mockResolvedValue({
      total_dispatch_customers:3,
      cities:[
        {city_code:'110000', city_name:'北京市', unresolved:false, dispatch_customers:3},
        {city_code:'510100', city_name:'成都市', unresolved:false, dispatch_customers:1},
      ],
    });
    Object.assign((api as any).crm, {dispatchDistribution, dispatchCities});

    for (const [actor, scope, ids] of [['manager','TEAM',['234','123']], ['operator',undefined,['123']]] as const) {
      const cities = await api.acquisitionDirection(actor,'2026-10',undefined,scope,'dispatch-city');
      expect(cities).toMatchObject({
        section:'dispatch-city', asOf:'2026-10-26', syncStatus:'SUCCESS', totalDispatchCustomers:3, coverageCount:4,
        cities:[{cityName:'北京市', share:75}, {cityName:'成都市', share:25}],
      });
      const expected = {startDate:'2026-10-01', endDate:'2026-10-26', brand:'YEMEI', bindingRequired:true, crmEmployeeIds:ids};
      expect(dispatchCities).toHaveBeenLastCalledWith(expected);
      await api.acquisitionDirection(actor,'2026-10',undefined,scope);
      expect(dispatchDistribution).toHaveBeenLastCalledWith(expected);
    }
    expect(dispatchCities).toHaveBeenCalledTimes(2);
    expect(dispatchDistribution).toHaveBeenCalledTimes(2);
    expect(await api.acquisitionDirection('operator','2026-10','another-operator',undefined,'dispatch-city')).toEqual({error:'FORBIDDEN'});
    expect(await api.acquisitionDirection('operator','2026-10',undefined,'TEAM','dispatch-city')).toEqual({error:'FORBIDDEN'});
    expect(dispatchCities).toHaveBeenCalledTimes(2);
  });

  it('uses the selected cross-month dates for all sections and rejects incomplete or unsettled dates',async()=>{
    vi.setSystemTime(new Date('2026-11-01T10:00:00+08:00'));
    state.store.members.push({id:'brand-admin',role:'ZHENYAN_ADMIN',active:true});
    const api=controller();
    const dispatchDistribution=vi.fn().mockResolvedValue({dispatch_projects:[],dispatch_customers:0,new_customer_dispatch_customers:0});
    const dispatchCities=vi.fn().mockResolvedValue({total_dispatch_customers:0,cities:[]});
    const dispatchProjectCycles=vi.fn().mockResolvedValue([]);
    Object.assign((api as any).crm,{dispatchDistribution,dispatchCities,dispatchProjectCycles});
    const start='2026-09-28',end='2026-10-31';
    const expected={brand:'ZHENYAN',crmEmployeeIds:[],bindingRequired:false,startDate:start,endDate:end};
    for(const [section,read] of [[undefined,dispatchDistribution],['dispatch-city',dispatchCities],['dispatch-cycle',dispatchProjectCycles]] as const){
      const report=(startDate?:string,endDate?:string)=>api.acquisitionDirection('brand-admin','2026-11',undefined,'BRAND',section,'ZHENYAN',undefined,startDate,endDate);
      expect(await report(start,end)).toMatchObject({syncStatus:'SUCCESS'});
      expect(await report(start)).toEqual({error:'INVALID_DATE_RANGE'});
      expect(await report(undefined,end)).toEqual({error:'INVALID_DATE_RANGE'});
      expect(await report('2026-09-31',end)).toEqual({error:'INVALID_DATE_RANGE'});
      expect(await report(end,start)).toEqual({error:'INVALID_DATE_RANGE'});
      expect(await report(start,'2026-11-01')).toEqual({error:'INVALID_DATE_RANGE'});
      expect(read.mock.calls).toEqual([[expected]]);
    }
  });

  it('keeps separate cached results for two date ranges ending on the same day',async()=>{
    vi.stubEnv('CRM_GATEWAY_READ_MODE','legacy-mirror');
    const api=controller();
    const dispatchDistribution=vi.fn()
      .mockResolvedValueOnce({dispatch_projects:[],dispatch_customers:5,new_customer_dispatch_customers:1})
      .mockResolvedValueOnce({dispatch_projects:[],dispatch_customers:2,new_customer_dispatch_customers:1});
    Object.assign((api as any).crm,{dispatchDistribution});
    const report=(startDate:string)=>api.acquisitionDirection('operator','2026-10',undefined,undefined,undefined,undefined,undefined,startDate,'2026-10-25');
    expect(await report('2026-10-01')).toMatchObject({totalDispatchCustomers:5});
    expect(await report('2026-10-15')).toMatchObject({totalDispatchCustomers:2});
    expect(await report('2026-10-01')).toMatchObject({totalDispatchCustomers:5});
    expect(dispatchDistribution).toHaveBeenCalledTimes(2);
  });

  it('does not hide dispatch shares because of an unbound account archived on its manual start day',async()=>{
    const [,manager,operator]=state.store.members;
    manager.crmEmployeeId='234';
    state.store.members.push({...operator,id:'archive',active:false,employmentStatus:'LEFT',crmEmployeeId:null,
      joinedAtSource:'MANUAL',joinedAt:'2026-10-26T09:21:00+08:00',leftAt:'2026-10-26T09:21:00+08:00'});
    state.store.members.push({...operator,id:'former',active:false,employmentStatus:'LEFT',crmEmployeeId:'456',
      joinedAtSource:'CRM',leftAt:'2026-10-23T09:00:00+08:00'});
    const api=controller();
    const dispatchCities=vi.fn().mockResolvedValue({total_dispatch_customers:1,cities:[
      {city_code:'510100',city_name:'成都市',unresolved:false,dispatch_customers:1},
    ]});
    const dispatchProjectCounts=vi.fn().mockResolvedValue([{name:'再生',dispatch_customers:1}]);
    Object.assign((api as any).crm,{dispatchCities,dispatchProjectCounts});
    vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://example.invalid');vi.stubEnv('CRM_GATEWAY_TOKEN','fixture');
    const range=['2026-10-01','2026-10-26'] as const;
    const acquisition=()=>api.acquisitionDirection(manager.id,'2026-10',undefined,'TEAM','dispatch-city',undefined,undefined,...range);
    const report=(section:string)=>api.salesBoard(manager.id,'team',...range,'ZHENYAN',section);
    for(const result of [await acquisition(),await report('dispatch-city')]){
      expect(result).toMatchObject({syncStatus:'SUCCESS',cities:[{share:100}]});
    }
    expect(await report('dispatch-top')).toMatchObject({syncStatus:'SUCCESS',warning:undefined,projects:[{share:100}]});
    expect(dispatchCities).toHaveBeenLastCalledWith(expect.objectContaining({crmEmployeeIds:['234','123','456']}));
    state.store.members.push({...operator,id:'active-unbound',crmEmployeeId:null});
    expect(await acquisition()).toMatchObject({syncStatus:'PARTIAL',cities:[{share:null}]});
    state.store.members=state.store.members.filter((member:any)=>member.id!=='active-unbound');
    state.store.members.find((member:any)=>member.id==='archive').joinedAt='2026-10-20T09:21:00+08:00';
    expect(await report('dispatch-city')).toMatchObject({syncStatus:'PARTIAL',cities:[{share:null}]});
  });

  it('distinguishes a month without elapsed days from unbound members and CRM errors', async () => {
    const api = controller();
    const dispatchCities = vi.fn().mockRejectedValue(Error('upstream unavailable'));
    Object.assign((api as any).crm, {dispatchCities});
    vi.setSystemTime(new Date('2026-11-01T10:00:00+08:00'));
    expect(await api.acquisitionDirection('operator','2026-11',undefined,undefined,'dispatch-city'))
      .toMatchObject({syncStatus:'SUCCESS', cities:[], coverageCount:0});
    expect(dispatchCities).not.toHaveBeenCalled();
    expect(await api.acquisitionDirection('operator','2026-10',undefined,undefined,'dispatch-city'))
      .toEqual({error:'CRM_QUERY_FAILED'});
    state.store.members[2].crmEmployeeId = null;
    expect(await api.acquisitionDirection('operator','2026-10',undefined,undefined,'dispatch-city'))
      .toEqual({error:'CRM_BINDING_REQUIRED'});
    expect(dispatchCities).toHaveBeenCalledTimes(1);
  });
});

describe('data center scoped weekly and sales views',()=>{
 beforeEach(()=>{
  vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://example.invalid');vi.stubEnv('CRM_GATEWAY_TOKEN','fixture');
  state.store.brandGoals=[];
  state.store.teams.push({id:'other-team',brand:'YEMEI',name:'Other'});
  state.store.members.push({id:'other-user',role:'OPERATOR',active:true,employmentStatus:'IN_SERVICE',teamId:'other-team',crmEmployeeId:'456',joinedAt:'2026-01-01T00:00:00+08:00'});
  state.store.goals.push({scope:'TEAM',teamId:'team',month:'2026-10',metricCode:'gmv',target:999},{scope:'USER',userId:'operator',month:'2026-10',metricCode:'gmv',target:100});
 });
 it('sums every department team goal including the head’s team and follows the selected scope',async()=>{
  state.store.teams[0].departmentId='dept';
  state.store.teams.push(
    {id:'sibling',brand:'ZHENYAN',departmentId:'dept'},
    {id:'outside',brand:'ZHENYAN',departmentId:'other-dept'},
    {id:'unconfigured',brand:'ZHENYAN',departmentId:'dept'},
  );
  state.store.departments=[{id:'dept',brand:'ZHENYAN',headMemberId:'manager'}];
  state.store.members.push({...state.store.members[2],id:'other-operator',teamId:'unconfigured',crmEmployeeId:'789'});
  for(const [month,teamId,gmv,dispatch] of [
    ['2026-09','team',900,30],['2026-09','sibling',600,60],
    ['2026-10','sibling',551,31],['2026-10','outside',5000,500],
  ] as const){
    state.store.goals.push({scope:'TEAM',month,teamId,metricCode:'gmv',target:gmv},
      {scope:'TEAM',month,teamId,metricCode:'first_dispatch_customers',target:dispatch});
  }
  state.store.goals.push(
    {scope:'TEAM',month:'2026-10',teamId:'team',metricCode:'first_dispatch_customers',target:31},
    {scope:'USER',month:'2026-10',userId:'other-operator',metricCode:'gmv',target:400},
  );
  state.store.brandGoals.push({month:'2026-10',brand:'ZHENYAN',metricCode:'gmv',target:10000});
  const api=controller();
  (api as any).crm.summary=vi.fn(async()=>structuredClone(summary));
  const report=(teamId?:string,section='week',userId?:string)=>api.weeklyReport('manager','ALL','2026-09-30','2026-10-06',teamId,section,userId);
  expect(await report()).toMatchObject({
    teamId:null,goals:{gmv:1550,firstDispatchCustomers:62},periodGoals:{gmv:350,firstDispatchCustomers:15},
  });
  expect(await report(undefined,'month')).toMatchObject({goals:{gmv:1550,firstDispatchCustomers:62}});
  expect(await report('team')).toMatchObject({teamId:'team',goals:{gmv:999,firstDispatchCustomers:31}});
  expect(await departmentContext.run({actorId:'manager',teamId:'team'},()=>report()))
    .toMatchObject({teamId:'team',goals:{gmv:999,firstDispatchCustomers:31}});
  expect(await report('unconfigured')).toMatchObject({goals:{gmv:0,firstDispatchCustomers:0}});
  expect(await report('unconfigured','week','other-operator')).toMatchObject({goals:{gmv:400}});
  expect(await report('outside')).toEqual({error:'OUTSIDE_SCOPE'});
 });
 it('weekly member filter uses that member CRM ID, report workload and personal target',async()=>{
  const api=controller();(api as any).crm.summary=vi.fn(async()=>structuredClone(summary));
  const result=await api.weeklyReport('manager','ALL','2026-10-20','2026-10-26',undefined,'week','operator') as any;
  expect((api as any).crm.summary.mock.calls[0][0]).toMatchObject({crmEmployeeIds:['123'],bindingRequired:true});
  expect(result.goals.gmv).toBe(100);expect(result.week.privateMessages).toBe(20);expect(result.week.memberCount).toBe(1);
 });
 it('reads the weekly cycle for the exact selected dates and permitted user',async()=>{
  const api=controller();
  const read=vi.fn().mockResolvedValue([{days:0,samples:4}]);
  (api as any).crm.dispatchCycleSummaries=read;
  expect(await api.weeklyReportCycle('manager','ALL','2026-10-20','2026-10-26',undefined,'operator'))
    .toEqual({syncStatus:'SUCCESS',days:0,samples:4});
  expect(read).toHaveBeenCalledExactlyOnceWith([{
    startDate:'2026-10-20',endDate:'2026-10-26',brand:'ZHENYAN',crmEmployeeIds:['123'],bindingRequired:true,
  }]);
  expect(await api.weeklyReportCycle('manager','ALL','2026-10-20','2026-10-26',undefined,'other-user')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.weeklyReportCycle('operator','ALL','2026-10-20','2026-10-30')).toEqual({error:'INVALID_DATE_RANGE'});
  expect(read).toHaveBeenCalledTimes(1);
 });
 it('shares first-dispatch stars across permitted scopes and denies drilldown outside them',async()=>{
  const api=controller(),read=vi.fn();
  state.store.members[1].name='组长';state.store.members[2].name='组员';
  (api as any).crm.dispatchQuality=read;
  const values=Object.fromEntries([...customerQualityStars,customerQualityTotal].map((field,index)=>[field,[1,2,3,4,20][index]]));
  read.mockResolvedValue([{...summary,values}]);
  const start='2026-10-20',end='2026-10-26';
  expect(await api.customerQuality('manager','ALL',start,end,undefined,'operator'))
    .toEqual({syncStatus:'SUCCESS',firstDispatchCustomers:20,stars:[1,2,3,4],drillDown:null});
  const scope={startDate:start,endDate:end,brand:'ZHENYAN',crmEmployeeIds:['123'],bindingRequired:true};
  expect(read).toHaveBeenCalledExactlyOnceWith([scope],false);
  expect(await api.customerQuality('manager','YEMEI',start,end)).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.customerQuality('manager','ALL',start,end,'outside')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.customerQuality('operator','ALL',start,end,undefined,undefined,'breakdown','1','false','member')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.customerQuality('manager','ALL',start,end,undefined,undefined,'breakdown','1','false','team')).toEqual({error:'OUTSIDE_SCOPE'});
  const breakdown=await api.customerQuality('manager','ALL',start,end,'team',undefined,'breakdown','1','true');
  expect(breakdown).toMatchObject({kind:'member',rows:expect.arrayContaining([
    expect.objectContaining({id:'operator',firstDispatchCustomers:20,stars:[1,2,3,4]}),
    expect.objectContaining({id:'manager',syncStatus:'UNBOUND',stars:null}),
  ])});
  expect(read).toHaveBeenLastCalledWith([scope],true);
  expect(read).toHaveBeenCalledTimes(2);

  state.store.teams[0].departmentId='dep';
  state.store.teams.push({id:'sibling',name:'同部门小组',brand:'ZHENYAN',departmentId:'dep'});
  state.store.departments=[{id:'dep',brand:'ZHENYAN',headMemberId:'manager'}];
  state.store.members.push({id:'brand-admin',role:'YEMEI_ADMIN',active:true});
  const queryTeams=(actor:string)=>api.customerQuality(actor,'ALL',start,end,undefined,undefined,'breakdown');
  const visibleIds=(report:Awaited<ReturnType<typeof queryTeams>>)=>'rows' in report?report.rows?.map(row=>row.id).sort():[];
  expect(visibleIds(await queryTeams('manager'))).toEqual(['sibling','team']);
  expect(visibleIds(await queryTeams('brand-admin'))).toEqual(['other-team']);
  expect(await api.customerQuality('brand-admin','ALL',start,end)).toMatchObject({
    comparisonTeams:[{id:'other-team',name:'Other',brand:'YEMEI'}],
  });
  expect(await api.customerQuality('manager','ALL',start,end)).toMatchObject({
    comparisonTeams:expect.arrayContaining([{id:'sibling',name:'同部门小组',brand:'ZHENYAN'}]),
  });
  expect(await api.customerQuality('manager','ALL',start,end,'other-team',undefined,'breakdown','1','false','member','2'))
    .toEqual({error:'OUTSIDE_SCOPE'});
  expect(visibleIds(await queryTeams('admin'))).toEqual(['other-team','sibling','team']);
  state.store.members.find((member:{id:string})=>member.id==='other-user').name='野美组员';
  state.store.members.push({...state.store.members[2],id:'department-member',name:'同部门组员',teamId:'sibling',crmEmployeeId:'789'});
  read.mockImplementation(async(scopes)=>scopes.map(()=>({...summary,values})));
  const queryPeople=(actor:string)=>api.customerQuality(actor,'ALL',start,end,undefined,undefined,'breakdown','1','false','member');
  expect(visibleIds(await queryPeople('manager'))).toEqual(['department-member','manager','operator']);
  expect(visibleIds(await queryPeople('brand-admin'))).toEqual(['other-user']);
  expect(await queryPeople('admin')).toMatchObject({kind:'member',rows:expect.arrayContaining([
    expect.objectContaining({id:'department-member',teamName:'同部门小组',stars:[1,2,3,4]}),
    expect.objectContaining({id:'other-user',teamName:'Other'}),
  ])});
  expect(await api.customerQuality('manager','ALL',start,end,'other-team',undefined,'breakdown')).toEqual({error:'OUTSIDE_SCOPE'});
 });
 it('keeps confirmed zero distinct from unknown and conflicting star counts',async()=>{
  const api=controller();
  const stars=(counts:number[])=>Object.fromEntries(customerQualityStars.map((field,index)=>[field,counts[index]]));
  const zero={...summary,values:{...stars([0,0,0,0]),[customerQualityTotal]:0}};
  const conflict={...summary,values:{...stars([2,0,0,0]),[customerQualityTotal]:1}};
  const read=vi.fn().mockResolvedValueOnce([zero]).mockResolvedValueOnce([undefined]).mockResolvedValueOnce([conflict]);
  (api as any).crm.dispatchQuality=read;
  const params=['manager','ALL','2026-10-20','2026-10-26',undefined,'operator'] as const;
  expect(await api.customerQuality(...params))
    .toEqual({syncStatus:'SUCCESS',drillDown:null,firstDispatchCustomers:0,stars:[0,0,0,0]});
  const unknown={syncStatus:'UNAVAILABLE',drillDown:null,firstDispatchCustomers:null,stars:null};
  expect(await api.customerQuality(...params)).toEqual(unknown);
  expect(await api.customerQuality(...params)).toEqual(unknown);
 });
 it('loads only a page by default and sorts all permitted star counts or shares before pagination',async()=>{
  const api=controller(),read=vi.fn();
  (api as any).crm.dispatchQuality=read;
  const baseline=state.store.members[2];
  state.store.members=[state.store.members[0],...Array.from({length:13},(_,index)=>({
    ...baseline,id:`member-${String(index+1).padStart(2,'0')}`,name:`成员${String(index+1).padStart(2,'0')}`,
    crmEmployeeId:index===12?null:String(100+index+1),
  })),{...baseline,id:'outside',name:'外组成员',teamId:'other-team',crmEmployeeId:'999'}];
  read.mockImplementation(async(scopes: Array<{crmEmployeeIds:string[]}>)=>scopes.map(({crmEmployeeIds:[id]})=>{
    const count=Number(id)-100;
    return {...summary,values:{...Object.fromEntries(customerQualityStars.map((field,index)=>[field,index===0?count:0])),
      [customerQualityTotal]:count*count+1}};
  }));
  const start='2026-10-20',end='2026-10-26';
  const query=(page:string,star='',sort='count',direction='desc')=>
    api.customerQuality('admin','ZHENYAN',start,end,'team',undefined,'breakdown',page,'false','member',star,sort,direction);
  const ids=(result:Awaited<ReturnType<typeof query>>)=>'rows' in result?result.rows?.map(row=>row.id):[];
  expect(ids(await query('1'))?.[0]).toBe('member-01');
  expect(read.mock.lastCall?.[0]).toHaveLength(10);
  expect(ids(await query('1','1'))?.[0]).toBe('member-12');
  expect(read.mock.lastCall?.[0]).toHaveLength(12);
  expect(ids(await query('2','1'))).toEqual(['member-02','member-01','member-13']);
  expect(ids(await query('1','1','share'))?.[0]).toBe('member-01');
  expect(ids(await query('2','1','count','asc'))).toEqual(['member-11','member-12','member-13']);
  const full=await api.customerQuality('admin','ZHENYAN',start,end,'team',undefined,'breakdown','1','false','member','','count','desc','true');
  expect(full).toMatchObject({kind:'member',page:1,pageSize:10,total:13});
  expect('rows' in full?full.rows?.map(row=>row.id):[]).toEqual(
    Array.from({length:13},(_,index)=>`member-${String(index+1).padStart(2,'0')}`));
  expect(read.mock.lastCall?.[0]).toHaveLength(12);
  expect(await query('1','5')).toEqual({error:'INVALID_SCOPE'});
 });
 it('reads same-month filed deal amounts for the exact selected interval and allowed scope',async()=>{
  const api=controller(),read=vi.fn().mockResolvedValue([{sameMonthFiledGmv:0,otherMonthFiledGmv:998}]);
  (api as any).crm.dealFilingBreakdowns=read;
  const start='2026-09-29',end='2026-10-26';
  expect(await api.weeklyReportDealBreakdown('manager','ALL',start,end,undefined,'operator'))
    .toEqual({syncStatus:'SUCCESS',sameMonthFiledGmv:0});
  expect(read).toHaveBeenLastCalledWith([{startDate:start,endDate:end,brand:'ZHENYAN',crmEmployeeIds:['123'],bindingRequired:true}]);
  expect(await api.weeklyReportDealBreakdown('manager','ALL',start,end,undefined,'other-user')).toEqual({error:'OUTSIDE_SCOPE'});
  read.mockResolvedValue([{sameMonthFiledGmv:null,otherMonthFiledGmv:null}]);
  expect(await api.weeklyReportDealBreakdown('admin','ALL',start,end)).toEqual({syncStatus:'UNAVAILABLE',sameMonthFiledGmv:null});
  expect(read).toHaveBeenLastCalledWith([{startDate:start,endDate:end,brand:'ALL',crmEmployeeIds:[],bindingRequired:false}]);
  state.store.members[2].crmEmployeeId=null;
  expect(await api.weeklyReportDealBreakdown('operator','ALL',start,end)).toEqual({syncStatus:'UNBOUND',sameMonthFiledGmv:null});
  expect(read).toHaveBeenCalledTimes(2);
 });
 it('shares the weekly CRM summary with the matching monthly range and omits other month data',async()=>{
  const api=controller();const read=vi.fn(async()=>structuredClone(summary));
  (api as any).crm.summary=read;
  const exact=await api.weeklyReport('manager','ALL','2026-10-01','2026-10-26',undefined,'week','operator','true');
  expect(exact).toMatchObject({summary,monthData:{gmv:30,syncStatus:'SUCCESS'}});
  expect(read).toHaveBeenCalledExactlyOnceWith({startDate:'2026-10-01',endDate:'2026-10-26',brand:'ZHENYAN',bindingRequired:true,crmEmployeeIds:['123']},8);
  read.mockClear();
  const short=await api.weeklyReport('manager','ALL','2026-10-20','2026-10-26',undefined,'week','operator','true');
  expect(short).toMatchObject({summary,monthData:undefined});
  expect(read).toHaveBeenCalledTimes(1);
 });
 it('enforces team and brand boundaries for both views and prevents operator impersonation',async()=>{
  const api=controller();(api as any).crm.summary=vi.fn(async()=>structuredClone(summary));
  state.store.members.push({id:'brand-admin',role:'YEMEI_ADMIN',active:true});
  expect(await api.weeklyReport('manager','ALL','2026-10-20','2026-10-26',undefined,'week','other-user')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.salesBoard('manager','team','2026-10-20','2026-10-26','ALL','summary','other-user')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.weeklyReport('brand-admin','ZHENYAN','2026-10-20','2026-10-26',undefined,'week','operator')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.salesBoard('brand-admin','','2026-10-20','2026-10-26','ZHENYAN','summary','operator')).toEqual({error:'OUTSIDE_SCOPE'});
  await api.weeklyReport('operator','ALL','2026-10-20','2026-10-26',undefined,'week','other-user');
  expect((api as any).crm.summary.mock.calls[0][0]).toMatchObject({crmEmployeeIds:['123'],bindingRequired:true});
 });
 it('sales and monthly scope agree for a selected person and global scope remains brand-wide',async()=>{
  const api=controller();(api as any).crm.summary=vi.fn(async()=>structuredClone(summary));
  (api as any).crm.facts=vi.fn(async(_profile:string,scopes:any[])=>scopes.map(()=>({...structuredClone(summary),values:{deal_customers:1,deal_orders:1,gmv:30}})));
  await api.weeklyReport('admin','ZHENYAN','2026-10-20','2026-10-26',undefined,'month','operator');
  await api.salesBoard('admin','','2026-10-20','2026-10-26','ZHENYAN','summary','operator');
  expect((api as any).crm.summary.mock.calls[0][0]).toMatchObject({crmEmployeeIds:['123'],bindingRequired:true});
  expect((api as any).crm.facts.mock.calls[0][1][0]).toMatchObject({brand:'ZHENYAN',crmEmployeeIds:['123'],bindingRequired:true});
  await api.salesBoard('admin','','2026-10-20','2026-10-26','ZHENYAN','summary');
  expect((api as any).crm.facts.mock.calls[1][1][0]).toMatchObject({brand:'ZHENYAN',crmEmployeeIds:[],bindingRequired:false});
 });
 it('member contributions request only sales facts and keep unavailable member values null',async()=>{
  const api=controller();(api as any).crm.summaries=vi.fn();
  (api as any).crm.facts=vi.fn(async(profile:string,scopes:any[])=>{expect(profile).toBe('sales_core');return scopes.map((scope,index)=>({...summary,syncStatus:index%2?'STALE':'SUCCESS',warning:index%2?'unavailable':undefined,values:index%2?{}:{gmv:30,deal_orders:1,deal_customers:1}}));});
  const result=await api.salesBoard('manager','team','2026-10-20','2026-10-26','ALL','members') as any;
  expect((api as any).crm.summaries).not.toHaveBeenCalled();
  const bound=result.members.find((member:any)=>member.id==='operator');expect(bound.current).toEqual({gmv:30,deal_orders:1,deal_customers:1});expect(bound.previous).toBeNull();expect(bound.previousStatus).toBe('UNAVAILABLE');
  expect((api as any).crm.facts.mock.calls[0][1].every((scope:any)=>scope.brand==='ZHENYAN'&&scope.bindingRequired&&(!scope.crmEmployeeIds.length||scope.crmEmployeeIds[0]==='123'))).toBe(true);
 });
 it('does not broaden an unbound member into team or brand sales data',async()=>{
  state.store.members.find((member:any)=>member.id==='operator').crmEmployeeId=null;
  const api=controller();(api as any).crm.summary=vi.fn(async()=>({...summary,syncStatus:'STALE',warning:'待绑定',values:{}}));
  const week=await api.weeklyReport('admin','ZHENYAN','2026-10-20','2026-10-26',undefined,'week','operator') as any;
  expect((api as any).crm.summary.mock.calls[0][0]).toMatchObject({crmEmployeeIds:[],bindingRequired:true});expect(week.syncStatus).toBe('STALE');
  expect(await api.salesBoard('admin','','2026-10-20','2026-10-26','ZHENYAN','summary','operator')).toEqual({error:'CRM_BINDING_REQUIRED'});
  expect((api as any).crm.facts).not.toHaveBeenCalled();
 });
});

it('keeps the rate-only progress query inside the manager team and gives it reference priority',async()=>{
  const api=controller();
  const capture=(api as any).crm.facts;
  capture.mockImplementation(async(profile:string,scopes:any[])=>{
    expect(profile).toBe('member_progress_rate');
    expect(crmPriority()).toBe('reference');
    expect(scopes.map(scope=>scope.crmEmployeeIds)).toEqual([[],['123']]);
    expect(scopes.every(scope=>scope.brand==='ZHENYAN'&&scope.startDate==='2026-10-24'&&scope.endDate==='2026-10-26')).toBe(true);
    return [{...summary,values:{}},{...summary,values:{first_dispatch_customers:1,rate_total_customers:2}}];
  });
  const result=await api.memberProgress('manager','outside','2026-10-24','2026-10-26','true','rate');
  expect(result).toMatchObject({section:'rate',teamId:'team',rows:[{memberId:'manager',bound:false,values:{}},{memberId:'operator',values:{first_dispatch_customers:1,rate_total_customers:2}}]});
});

it('keeps the selected month and marks the last confirmed day when current progress fails validation',async()=>{
  const unavailable={...summary,syncStatus:'STALE',warning:syncWarning('OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE'),values:{}};
  const facts=vi.fn().mockResolvedValueOnce([unavailable]).mockResolvedValueOnce([summary]);
  const api=createTestControllers({facts});
  const result=await api.memberProgress('operator','team','2026-10-01','2026-10-31','false');
  expect(result).toMatchObject({startDate:'2026-10-01',endDate:'2026-10-31',confirmedThrough:'2026-10-26',rows:[
    {memberId:'operator',syncStatus:'SUCCESS',values:summary.values},
  ]});
  expect(facts.mock.calls).toEqual(['2026-10-31','2026-10-26'].map(endDate=>[
    'member_progress_core',[{startDate:'2026-10-01',endDate,brand:'ZHENYAN',crmEmployeeIds:['123'],bindingRequired:true}],4,
  ]));
  facts.mockClear().mockResolvedValueOnce([unavailable]);
  expect(await api.memberProgress('operator','team','2026-10-27','2026-10-27','false')).not.toHaveProperty('confirmedThrough');
  expect(facts).toHaveBeenCalledTimes(1);
});

describe('daily dispatch target integration',()=>{
 it('ignores historical lead targets and compares first dispatch, not valid leads or repeat dispatch',async()=>{
  state.store.dailyGoals=[{id:'old',date:'LONG_TERM',userId:'operator',target:99}];
  const api=controller();(api as any).crm.facts.mockImplementation(async(profile:string,scopes:any[])=>{expect(profile).toBe('dispatch_goal');return scopes.map(()=>({...summary,values:{first_dispatch_customers:2}}));});
  expect((api.listDailyGoals('operator','2026-10-26') as any[])[0]).toMatchObject({target:3,metricCode:'first_dispatch_customers'});
  const result=await api.yesterdayLeadCompletion('manager') as any;
  expect(result.rows[0]).toMatchObject({target:3,validLeads:null,firstDispatchCustomers:2,status:'BELOW_TARGET',missing:1});
  const guidance=await api.dailyGuidance('operator') as any;
  expect(guidance).toMatchObject({todayActual:2,requiredToday:3,remainingToday:1});
  expect(state.store.dailyGoals[0].target).toBe(99);
 });
 it('loads yesterday and earlier dates independently with the same team scope',async()=>{
  const api=controller();
  const read=(api as any).crm.facts;
  read.mockImplementation(async(_profile:string,scopes:Array<{date:string}>)=>
   scopes.map(()=>({...summary,values:{first_dispatch_customers:1}})));

  const daily=await api.yesterdayLeadCompletion('manager',undefined,'yesterday') as any;
  const history=await api.yesterdayLeadCompletion('manager',undefined,'history') as any;

  expect(daily.rows[0]).toMatchObject({memberId:'operator',status:'BELOW_TARGET',consecutiveMissedDays:null});
  expect(history.historyRows[0]).toMatchObject({memberId:'operator',consecutiveMissedDays:4});
  expect(read.mock.calls.map(([,scopes]:any)=>scopes.map((scope:any)=>scope.date)))
   .toEqual([['2026-10-26'],['2026-10-25','2026-10-24','2026-10-23']]);
  expect(await api.yesterdayLeadCompletion('operator',undefined,'history')).toEqual({error:'FORBIDDEN'});
 });
 it('uses confirmed warning counts after checking membership and binding, and refreshes on demand',async()=>{
  const api=controller(),read=(api as any).crm.facts;
  read.mockImplementation(async(_profile:string,scopes:any[])=>scopes.map(()=>({...summary,values:{first_dispatch_customers:1}})));
  state.store.dispatchWarningDays.mockResolvedValue([{
    teamId:'team',sourceDate:'2026-10-26',rows:[{
      memberId:'operator',sourceEmployeeId:'123',sourceBrand:'ZHENYAN',
      history:[
        {date:'2026-10-26',validLeads:0,reliable:true,target:99},
        {date:'2026-10-25',validLeads:2,reliable:true,target:99},
        {date:'2026-10-24',validLeads:0,reliable:false,target:99},
      ],
    }],
  }]);
  const report=await api.yesterdayLeadCompletion('manager') as any;
  expect(report.rows[0]).toMatchObject({firstDispatchCustomers:0,target:3});
  expect(read.mock.calls.map(([,scopes]:any)=>scopes.map((scope:any)=>scope.date))).toEqual([['2026-10-24','2026-10-23']]);
  expect((await api.yesterdayLeadCompletion('manager',undefined,'yesterday','true') as any).rows[0].firstDispatchCustomers).toBe(1);
  state.store.members.find((member:any)=>member.id==='operator').crmEmployeeId='456';
  expect((await api.yesterdayLeadCompletion('manager',undefined,'yesterday') as any).rows[0].firstDispatchCustomers).toBe(1);
 });
 it('keeps yesterday confirmed when the separate history read expires',async()=>{
  const api=controller();
  const read=(api as any).crm.facts;
  read.mockImplementationOnce(async(_profile:string,scopes:Array<{date:string}>)=>{
   expect(scopes.map(scope=>scope.date)).toEqual(['2026-10-26']);
   return [{...summary,values:{first_dispatch_customers:0}}];
  }).mockRejectedValueOnce(new Error('CRM history request expired'));

  const result=await api.yesterdayLeadCompletion('manager') as any;

  expect(read).toHaveBeenCalledTimes(2);
  expect(result.summary).toMatchObject({belowTarget:1,unavailable:0});
  expect(result.rows[0]).toMatchObject({firstDispatchCustomers:0,status:'BELOW_TARGET',consecutiveMissedDays:null});
 });
 it('keeps missing first-dispatch data unknown and out of missed-day counts',async()=>{
  const result=await controller().yesterdayLeadCompletion('manager') as any;
  expect(result.rows[0]).toMatchObject({firstDispatchCustomers:null,status:'UNAVAILABLE',consecutiveMissedDays:null});
  expect(result.summary.belowTarget).toBe(0);
 });
});

describe('dispatch warning reports and inbox',()=>{
 const operator=(id:string,teamId:string,crmEmployeeId:string,joined='2026-01-01')=>({
  id,name:id,username:id,role:'OPERATOR',teamId,active:true,employmentStatus:'IN_SERVICE',crmEmployeeId,joinedAt:joined+'T00:00:00+08:00',
 });
 const prepare=()=>{
  vi.stubEnv('CRM_GATEWAY_MODE','gateway');
  state.store.teams=[
   {id:'team',brand:'ZHENYAN',name:'甲组',departmentId:'dept-a'},
   {id:'team-2',brand:'ZHENYAN',name:'乙组',departmentId:'dept-a'},
   {id:'outside',brand:'YEMEI',name:'野美组',departmentId:'dept-b'},
  ];
  state.store.departments=[{id:'dept-a',brand:'ZHENYAN',headMemberId:'head',name:'一部'},{id:'dept-b',brand:'YEMEI',headMemberId:null,name:'二部'}];
  state.store.members.push(
   {...operator('head','team','124'),joinedAt:'2026-10-27T00:00:00+08:00'},
   operator('two-days','team','456'),operator('edge-seven','team','457','2026-10-20'),
   operator('under-seven','team','458','2026-10-21'),operator('pending','team','459'),
   operator('other-team','team-2','460'),operator('other-brand','outside','461'),
   {id:'brand-admin',role:'ZHENYAN_ADMIN',active:true},
  );
  const saved=new Map<string,any>();
  state.store.leaveRequests=[];
  state.store.managementFollowUps.mockResolvedValue([]);
  state.store.dispatchWarningDays=vi.fn(async(date:string,teamIds:string[])=>teamIds
   .map(teamId=>saved.get(date+':'+teamId)).filter(Boolean));
  state.store.saveDispatchWarningDays=vi.fn(async(days:any[])=>days.forEach(day=>saved.set(day.sourceDate+':'+day.teamId,day)));
  const viewed=new Map<string,Set<string>>();
  state.store.viewedDispatchWarnings=vi.fn(async(actorId:string,ids:string[])=>
   new Set(ids.filter(id=>viewed.get(actorId)?.has(id))));
  state.store.markDispatchWarningViewed=vi.fn(async(actor:{id:string},id:string)=>{
   const receipts=viewed.get(actor.id)??new Set<string>();
   receipts.add(id);
   viewed.set(actor.id,receipts);
  });
  const api=controller();
  const read=(api as any).crm.facts;
  read.mockImplementation(async(_profile:string,scopes:any[])=>{
   expect(crmPriority()).toBe('background');
   return scopes.map(scope=>{
    const id=scope.crmEmployeeIds[0];
    if(id==='459')return {...summary,syncStatus:'STALE',values:{}};
    const count=scope.startDate?id==='457'?7:id==='456'?8:6:id==='456'&&scope.date<='2026-10-24'?3:1;
    return {...summary,values:{first_dispatch_customers:count}};
   });
  });
  return {api,read};
 };

 it('uses a seven-day range once per eligible member, counts seven, and keeps an unknown member out',async()=>{
  const {api,read}=prepare();
  await api.refreshDispatchWarnings();
  const report=await api.dispatchWarnings('manager') as any;
  expect(report).toMatchObject({date:'2026-10-26',startDate:'2026-10-20',pendingMembers:1,pendingTeams:0});
  expect(report.rows.find((row:any)=>row.memberId==='edge-seven')).toMatchObject({sevenDayCount:7,kinds:['LOW_7']});
  expect(report.rows.find((row:any)=>row.memberId==='two-days')).toMatchObject({missedDays:2,kinds:['YESTERDAY','MISSED_2']});
  expect(report.rows.find((row:any)=>row.memberId==='operator')).toMatchObject({missedDays:4,kinds:['YESTERDAY','MISSED_3','LOW_7']});
  expect(report.rows.map((row:any)=>row.memberId)).not.toContain('under-seven');
  expect(report.rows.map((row:any)=>row.memberId)).not.toContain('pending');
  const windows=read.mock.calls.flatMap(([,scopes]:any)=>scopes).filter((scope:any)=>scope.startDate);
  expect(windows.filter((scope:any)=>scope.crmEmployeeIds[0]==='457')).toMatchObject([{startDate:'2026-10-20',endDate:'2026-10-26'}]);
  expect(windows.some((scope:any)=>scope.crmEmployeeIds[0]==='458')).toBe(false);
  const count=read.mock.calls.length;
  await api.refreshDispatchWarnings();
  expect(read).toHaveBeenCalledTimes(count);
  await api.refreshDispatchWarnings(true);
  expect(read).toHaveBeenCalledTimes(count+1);
  expect(read.mock.calls.at(-1)[1].every((scope:any)=>scope.brand==='ZHENYAN'&&
   !scope.crmEmployeeIds.includes('460'))).toBe(true);
 });

 it('sends large background warning queries in sequential batches and preserves result order',async()=>{
  const {api,read}=prepare();
  state.store.members.push(...Array.from({length:25},(_,index)=>operator('extra-'+index,'team',String(500+index))));
  const dispatch=new Map<string,number>();
  let inFlight=0,peak=0;
  read.mockImplementation(async(_profile:string,scopes:any[])=>{
   peak=Math.max(peak,++inFlight);
   await Promise.resolve();
   const results=scopes.map(scope=>{
    const id=scope.crmEmployeeIds[0],rolling=!!scope.startDate;
    const count=rolling?(Number(id)%2?6:12):3;
    if(rolling)dispatch.set(id,count);
    return {...summary,values:{first_dispatch_customers:count}};
   });
   inFlight--;
   return results;
  });
  await api.refreshDispatchWarnings();
  expect(peak).toBe(1);
  expect(read.mock.calls[0][1]).toHaveLength(32);
  const scopeOrder=read.mock.calls.flatMap(([,scopes]:any)=>scopes.filter((scope:any)=>scope.brand==='ZHENYAN').map((scope:any)=>
   scope.date==='2026-10-26'?0:scope.startDate?1:2));
  expect(scopeOrder).toEqual([...scopeOrder].sort());
  expect(scopeOrder).toContain(2);
  expect(read.mock.calls.every(([,scopes]:any)=>scopes.length<=32)).toBe(true);
  const report=await api.dispatchWarnings('manager') as any;
  expect(report.pendingMembers).toBe(0);
  expect(report.rows.filter((row:any)=>row.memberId.startsWith('extra-')).map((row:any)=>row.memberId).sort())
   .toEqual(Array.from({length:25},(_,index)=>index).filter(index=>dispatch.get(String(500+index))===6).map(index=>'extra-'+index).sort());
 });

 it('adds a monthly completion mark only for confirmed individual first-dispatch goals as of the alert date',async()=>{
  const {api,read}=prepare();
  const base={month:'2026-10',scope:'USER',metricCode:'first_dispatch_customers',target:20};
  state.store.goals=[
   {...base,userId:'operator'},{...base,userId:'two-days'},
   {...base,userId:'edge-seven',metricCode:'valid_leads'},{...base,scope:'TEAM',teamId:'team'},
  ];
  const original=read.getMockImplementation();
  read.mockImplementation(async(profile:string,scopes:any[])=>scopes[0]?.startDate==='2026-10-01'
   ?scopes.map(scope=>scope.crmEmployeeIds[0]==='123'?{...summary,values:{first_dispatch_customers:20}}:{...summary,syncStatus:'STALE',values:{first_dispatch_customers:30}})
   :original(profile,scopes));
  await api.refreshDispatchWarnings();
  expect(read.mock.calls.flatMap(([,scopes]:any)=>scopes).filter((scope:any)=>scope.startDate==='2026-10-01')).toEqual([
   {startDate:'2026-10-01',endDate:'2026-10-26',brand:'ZHENYAN',crmEmployeeIds:['123'],bindingRequired:true},
   {startDate:'2026-10-01',endDate:'2026-10-26',brand:'ZHENYAN',crmEmployeeIds:['456'],bindingRequired:true},
  ]);
  const report=await api.dispatchWarnings('manager') as any;
  expect(report.rows.find((row:any)=>row.memberId==='operator')).toMatchObject({
   monthlyDispatchGoal:{actual:20,target:20},kinds:['YESTERDAY','MISSED_3','LOW_7'],
  });
  expect(report.rows.filter((row:any)=>row.monthlyDispatchGoal)).toHaveLength(1);
  state.store.goals[0].target=21;
  read.mockClear();
  expect((await api.dispatchWarnings('operator') as any).rows[0].monthlyDispatchGoal).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
 });

 it('updates an existing warning snapshot when a rest day is added or cancelled',async()=>{
  const {api,read}=prepare();
  const rest=(memberId:string,date:string)=>({memberId,startDate:date,endDate:date});
  state.store.memberVacations.mockResolvedValue([rest('two-days','2026-10-26')]);
  await api.refreshDispatchWarnings();
  expect((await api.dispatchWarnings('manager') as any).rows.map((row:any)=>row.memberId)).not.toContain('two-days');
  read.mockClear();
  state.store.memberVacations.mockResolvedValue([rest('operator','2026-10-26'),rest('two-days','2026-10-25')]);
  const report=await api.dispatchWarnings('manager') as any;
  expect(report.rows.find((row:any)=>row.memberId==='operator')).toMatchObject({
   onLeave:true,belowTarget:false,missedDays:0,yesterday:1,kinds:['LOW_7'],
  });
  expect(report.rows.find((row:any)=>row.memberId==='two-days')).toMatchObject({
   onLeave:false,missedDays:1,kinds:['YESTERDAY'],
  });
  const notices=(await api.notifications('operator')).items.filter(item=>item.kind==='DISPATCH_WARNING');
  expect(notices.map(item=>item.actionPath)).toEqual(['/dispatch-warnings?kind=LOW_7']);
  expect(read).not.toHaveBeenCalled();
  read.mockImplementationOnce(async(_profile:string,scopes:any[])=>scopes.map(()=>({...summary,values:{first_dispatch_customers:1}})));
  const completion=await api.yesterdayLeadCompletion('manager') as any;
  expect(completion.rows.find((row:any)=>row.memberId==='operator')).toMatchObject({status:'ON_LEAVE',firstDispatchCustomers:1});
 });

 it('omits former members from existing warning snapshots and inbox counts',async()=>{
  const {api,read}=prepare();
  await api.refreshDispatchWarnings();
  const previouslyVisible=(await api.dispatchWarnings('manager') as any).rows;
  expect(previouslyVisible.map((row:any)=>row.memberId)).toEqual(expect.arrayContaining(['operator','two-days','edge-seven']));
  expect(previouslyVisible.find((row:any)=>row.memberId==='edge-seven').tenure).toMatchObject({dayNumber:8,isNewcomer:true});
  const getMember=(id:string)=>state.store.members.find((member:any)=>member.id===id);
  Object.assign(getMember('operator'),{employmentStatus:'LEFT',active:false,leftAt:'2026-10-27T00:00:00+08:00'});
  Object.assign(getMember('two-days'),{employmentStatus:undefined,active:false});
  getMember('edge-seven').active=false;
  read.mockClear();

  const report=await api.dispatchWarnings('manager') as any;
  expect(report.rows.map((row:any)=>row.memberId)).toEqual(['edge-seven']);
  const notices=(await api.notifications('manager')).items.filter(item=>item.kind==='DISPATCH_WARNING');
  expect(notices).toHaveLength(1);
  expect(notices[0]).toMatchObject({actionPath:'/dispatch-warnings?teamId=team&kind=LOW_7'});
  expect(notices[0].detail).toContain('1 人');
  expect(read).not.toHaveBeenCalled();
 });

 it('shows an operator only their own rows, pending state and inbox notices',async()=>{
  const {api,read}=prepare();
  const before=await api.dispatchWarnings('operator');
  expect(before).toMatchObject({rows:[],teams:[],pendingMembers:1,pendingTeams:0});
  await api.refreshDispatchWarnings();
  read.mockClear();
  const personal=await api.dispatchWarnings('operator') as any;
  expect(personal).toMatchObject({teams:[],pendingMembers:0,pendingTeams:0});
  expect(personal.rows.map((row:any)=>row.memberId)).toEqual(['operator']);
  expect(personal.rows[0].tenure).toMatchObject({dayNumber:300,isNewcomer:false});
  expect(await api.dispatchWarnings('operator','team')).toEqual(personal);
  expect(await api.dispatchWarnings('operator','team-2')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.dispatchWarnings('operator','outside')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.dispatchWarnings('pending')).toMatchObject({rows:[],teams:[],pendingMembers:1,pendingTeams:0});
  const notices=async (id:string)=>(await api.notifications(id)).items.filter(item=>item.kind==='DISPATCH_WARNING');
  expect((await notices('operator')).map(item=>item.actionPath).sort()).toEqual([
   '/dispatch-warnings?kind=LOW_7','/dispatch-warnings?kind=MISSED_3',
  ]);
  expect((await notices('edge-seven')).map(item=>item.actionPath)).toEqual(['/dispatch-warnings?kind=LOW_7']);
  expect(await notices('under-seven')).toEqual([]);
  expect(await notices('pending')).toEqual([]);
  expect(read).not.toHaveBeenCalled();
 });

 it('hides a viewed warning for the current account and lets a newly eligible day remind again',async()=>{
  const {api,read}=prepare();
  const all=(actor:string)=>(api.notifications(actor)).then(result=>result.items.filter(item=>item.kind==='DISPATCH_WARNING'));
  await api.refreshDispatchWarnings();
  const operator=(await all('operator')).find(item=>item.actionPath.endsWith('LOW_7'))!;
  const manager=(await all('manager')).find(item=>item.actionPath.endsWith('LOW_7'))!;
  expect(await api.viewDispatchWarning('manager',{id:operator.id})).toEqual({error:'NOT_FOUND'});
  expect(await api.viewDispatchWarning('manager',{id:manager.id})).toEqual({viewed:true});
  expect(await api.viewDispatchWarning('manager',{id:manager.id})).toEqual({viewed:true});
  expect((await all('manager')).map(item=>item.id)).not.toContain(manager.id);
  expect((await all('head')).map(item=>item.id)).toContain(manager.id);
  expect((await all('operator')).map(item=>item.id)).toContain(operator.id);
  expect((await api.dispatchWarnings('manager') as any).rows.some((row:any)=>row.kinds.includes('LOW_7'))).toBe(true);

  vi.setSystemTime(new Date('2026-10-28T10:00:00+08:00'));
  await api.refreshDispatchWarnings();
  expect((await all('manager')).find(item=>item.actionPath===manager.actionPath)?.id).toBe(
   manager.id.replace('2026-10-26','2026-10-27'));
  vi.setSystemTime(new Date('2026-10-29T10:00:00+08:00'));
  read.mockImplementation(async(_profile:string,scopes:any[])=>scopes.map(scope=>({
   ...summary,values:{first_dispatch_customers:scope.startDate?12:4},
  })));
  await api.refreshDispatchWarnings();
  expect(await all('manager')).toEqual([]);
 });

 it('restricts management lists by assignment and retains scoped manager notices',async()=>{
  const {api,read}=prepare();
  await api.refreshDispatchWarnings();
  const count=read.mock.calls.length;
  expect(await api.dispatchWarnings('head','outside')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.dispatchWarnings('manager','team-2')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.dispatchWarnings('brand-admin','outside')).toEqual({error:'OUTSIDE_SCOPE'});
  for(const actor of ['head','brand-admin']){
   const report=await api.dispatchWarnings(actor) as any;
   expect(report.teams.map((team:any)=>team.id)).toEqual(['team','team-2']);
  }
  expect((await api.dispatchWarnings('admin') as any).teams.map((team:any)=>team.id)).toEqual(['team','team-2','outside']);
  const notices=async(actor:string)=>(await api.notifications(actor)).items.filter(item=>item.kind==='DISPATCH_WARNING');
  expect((await notices('manager')).map(item=>item.actionPath).sort()).toEqual([
   '/dispatch-warnings?teamId=team&kind=LOW_7','/dispatch-warnings?teamId=team&kind=MISSED_2','/dispatch-warnings?teamId=team&kind=MISSED_3',
  ]);
  expect((await notices('brand-admin')).some(item=>item.actionPath.includes('teamId=team-2'))).toBe(true);
  expect((await notices('brand-admin')).every(item=>!item.actionPath.includes('outside'))).toBe(true);
  expect(await notices('admin')).toEqual([]);
  expect((await notices('head')).some(item=>item.actionPath.includes('teamId=team-2'))).toBe(true);
  expect((await notices('head')).every(item=>!item.actionPath.includes('outside'))).toBe(true);
  expect(read).toHaveBeenCalledTimes(count);
 });

 it('intersects brand, department and team before reading warning snapshots',async()=>{
  const {api}=prepare();
  state.store.departments.push({id:'dept-c',brand:'ZHENYAN',headMemberId:null,name:'三部'});
  state.store.teams.push({id:'team-3',brand:'ZHENYAN',name:'丙组',departmentId:'dept-c'});
  state.store.members.push(operator('other-department','team-3','462'));
  await api.refreshDispatchWarnings();
  const readSnapshots=state.store.dispatchWarningDays;
  readSnapshots.mockClear();

  const brandReport=await api.dispatchWarnings('admin',undefined,'YEMEI');
  expect(brandReport).toMatchObject({rows:[{memberId:'other-brand'}],pendingMembers:0,pendingTeams:0});
  expect(readSnapshots).toHaveBeenLastCalledWith('2026-10-26',['outside']);
  const departmentReport=await api.dispatchWarnings('admin',undefined,'ZHENYAN','dept-a');
  expect(departmentReport).toMatchObject({
   teams:expect.arrayContaining([{id:'team-3',name:'丙组',brand:'ZHENYAN',departmentId:'dept-c'}]),
   departments:expect.arrayContaining([{id:'dept-b',name:'二部',brand:'YEMEI'}]),
   pendingMembers:1,pendingTeams:0,
  });
  expect(readSnapshots).toHaveBeenLastCalledWith('2026-10-26',['team','team-2']);
  expect(await api.dispatchWarnings('admin','team-2','ZHENYAN','dept-a')).toMatchObject({rows:[{memberId:'other-team'}]});
  expect(readSnapshots).toHaveBeenLastCalledWith('2026-10-26',['team-2']);
  expect(await api.dispatchWarnings('head',undefined,'ALL','dept-a')).toMatchObject({departments:[{id:'dept-a',name:'一部',brand:'ZHENYAN'}]});
  readSnapshots.mockClear();
  expect(await api.dispatchWarnings('head',undefined,'ALL','dept-c')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.dispatchWarnings('brand-admin',undefined,'YEMEI')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.dispatchWarnings('admin','outside','ZHENYAN','dept-a')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.dispatchWarnings('operator',undefined,'ZHENYAN')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(readSnapshots).not.toHaveBeenCalled();

  Object.assign(state.store.members.find((member:any)=>member.id==='head'),{role:'MANAGER',teamId:'team-3'});
  const ownTeamReport=await api.dispatchWarnings('head','team-3') as any;
  expect(ownTeamReport.rows).toMatchObject([{memberId:'other-department'}]);
  expect(ownTeamReport.departments.map((department:any)=>department.id)).toEqual(['dept-a']);
  expect(await api.dispatchWarnings('head',undefined,'ALL','dept-c')).toEqual({error:'OUTSIDE_SCOPE'});
 });

 it('assesses only the requesting member and counts the rest day inside the two-workday window',async()=>{
  const {api,read}=prepare();
  const member=state.store.members.find((item:any)=>item.id==='operator');
  member.joinedAt='2026-10-13T00:00:00+08:00';
  state.store.memberVacations.mockResolvedValue([{memberId:'operator',startDate:'2026-10-25',endDate:'2026-10-25'}]);
  const scope={startDate:'2026-10-24',endDate:'2026-10-26',brand:'ZHENYAN',crmEmployeeIds:['123'],bindingRequired:true};
  read.mockResolvedValue([{...summary,values:{first_dispatch_customers:3}}]);
  const quality=vi.spyOn(api.crm,'dispatchQuality').mockResolvedValue([{...summary,
    values:{[customerQualityTotal]:3,...Object.fromEntries(customerQualityStars.map((field,index)=>[field,[0,0,2,1][index]]))},
  }]);
  const report=()=>api.dispatchWarnings('operator',undefined,'ALL',undefined,'overtime');
  expect(await report()).toMatchObject({section:'overtime',total:1,teams:[],rows:[{
    memberId:'operator',dayNumber:15,target:4,period:{startDate:scope.startDate,endDate:scope.endDate,workdays:['2026-10-24','2026-10-26']},
    firstDispatchCustomers:3,highStarCustomers:3,status:'EXEMPT',
  }]});
  expect(read).toHaveBeenCalledExactlyOnceWith('dispatch_goal',[scope]);
  expect(quality).toHaveBeenCalledExactlyOnceWith([scope]);

  member.joinedAt='2026-10-06T00:00:00+08:00';
  read.mockResolvedValue([{...summary,values:{first_dispatch_customers:5}}]);
  quality.mockResolvedValue([undefined]);
  expect(await report()).toMatchObject({rows:[{dayNumber:22,target:5,highStarCustomers:null,status:'EXEMPT'}]});
  read.mockResolvedValue([{...summary,values:{first_dispatch_customers:4}}]);
  expect(await report()).toMatchObject({rows:[{dayNumber:22,target:5,status:'PENDING'}]});
  quality.mockResolvedValue([{...summary,
    values:{[customerQualityTotal]:4,...Object.fromEntries(customerQualityStars.map((field,index)=>[field,[1,1,2,0][index]]))},
  }]);
  expect(await report()).toMatchObject({rows:[{firstDispatchCustomers:4,highStarCustomers:2,status:'BELOW_THRESHOLD'}]});

  read.mockClear();quality.mockClear();
  expect(await api.dispatchWarnings('operator','team-2','ALL',undefined,'overtime')).toEqual({error:'OUTSIDE_SCOPE'});
  member.joinedAt='2026-10-14T00:00:00+08:00';
  expect(await report()).toMatchObject({rows:[{dayNumber:14,target:null,status:'NOT_REQUIRED'}]});
  state.store.memberVacations.mockResolvedValue([{memberId:'operator',startDate:'2026-10-27',endDate:'2026-10-27'}]);
  expect(await report()).toMatchObject({rows:[{status:'ON_LEAVE',period:null}]});
  expect(read).not.toHaveBeenCalled();
  expect(quality).not.toHaveBeenCalled();
 });

 it('filters the whole permitted overtime roster before paginating and keeps pending decisions separate',async()=>{
  const {api,read}=prepare();
  const exempt=Array.from({length:11},(_,index)=>operator(`a-${String(index).padStart(2,'0')}`,'team',String(100+index)));
  state.store.members=[state.store.members.find((member:any)=>member.id==='manager'),...exempt,
    operator('z-overtime','team','300'),operator('z-pending','team','301'),operator('z-outside','outside','302')];
  read.mockImplementation(async(_profile:string,scopes:any[])=>scopes.map(scope=>({...summary,
    values:{first_dispatch_customers:Number(scope.crmEmployeeIds[0])<200?5:4},
  })));
  const quality=vi.spyOn(api.crm,'dispatchQuality').mockImplementation(async scopes=>scopes.map(scope=>{
    const id=scope.crmEmployeeIds?.[0];
    if(id==='301')return undefined;
    return {...summary,values:{[customerQualityTotal]:id==='300'?4:5,
      ...Object.fromEntries(customerQualityStars.map((field,index)=>[field,index===2?2:0])),
    }};
  }));
  const query=(status:string,page='1')=>api.dispatchWarnings('manager','team','ZHENYAN','dept-a','overtime',page,status);
  const needs=await query('BELOW_THRESHOLD');
  expect(needs).toMatchObject({page:1,total:1,pendingCount:1,rows:[{memberId:'z-overtime',status:'BELOW_THRESHOLD'}]});
  expect(quality.mock.calls[0][0].map(scope=>scope.crmEmployeeIds?.[0])).toEqual(['300','301']);
  expect(read.mock.calls[0][1]).toHaveLength(13);
  expect(await query('EXEMPT','2')).toMatchObject({page:2,total:11,pendingCount:1,rows:[{memberId:'a-10',status:'EXEMPT',highStarCustomers:2}]});
  expect(await query('PENDING')).toMatchObject({total:1,rows:[{memberId:'z-pending',status:'PENDING'}]});
  expect(await query('ON_LEAVE')).toEqual({error:'INVALID_SCOPE'});
 });
});

describe('weekly dispatch queries',()=>{
 beforeEach(()=>{vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://fixture.invalid');vi.stubEnv('CRM_GATEWAY_TOKEN','fixture-only');state.store.teams.push({id:'other-team',brand:'YEMEI',name:'Other'});state.store.members.push({id:'other-user',role:'OPERATOR',active:true,teamId:'other-team',crmEmployeeId:'456',joinedAt:'2026-01-01T00:00:00+08:00'});});
 it('ranks actual-dispatch project customers and requests neither deals nor the full board',async()=>{
  const api=controller();(api as any).crm.dispatchProjectCounts=vi.fn(async()=>[5,40,10,0,12,20,11].map((n,i)=>({tenant_id:'1',project_id:String(i+1),name:`项目${i+1}`,dispatch_customers:n})));
  (api as any).crm.salesAnalysis=vi.fn();
  const result=await api.salesBoard('manager','team','2026-10-20','2026-10-26','ALL','dispatch-top','operator') as any;
  expect(result.projects.map((row:any)=>row.dispatchCustomers)).toEqual([40,20,12,11,10]);
  expect((api as any).crm.dispatchProjectCounts).toHaveBeenCalledWith({brand:'ZHENYAN',bindingRequired:true,startDate:'2026-10-20',endDate:'2026-10-26',crmEmployeeIds:['123']});
  expect((api as any).crm.salesAnalysis).not.toHaveBeenCalled();
 });
 it('ranks the count-only legacy shape without a tenant and preserves stable row identity',async()=>{
  const api=controller();(api as any).crm.dispatchProjectCounts=vi.fn(async()=>[2,1].map(id=>({tenant_id:null,project_id:String(id),name:'同名项目',dispatch_customers:3})));
  const result=await api.salesBoard('manager','team','2026-10-20','2026-10-26','ALL','dispatch-top','operator') as any;
  expect(result.syncStatus).toBe('SUCCESS');
  expect(result.projects.map((row:any)=>row.id)).toEqual(['null:1','null:2']);
 });
 it('enforces personal, team and brand scope for the added section',async()=>{
  const api=controller();(api as any).crm.dispatchProjectCounts=vi.fn(async()=>[]);
  expect(await api.salesBoard('manager','team','2026-10-20','2026-10-26','ALL','dispatch-top','other-user')).toEqual({error:'OUTSIDE_SCOPE'});
  state.store.members.push({id:'brand-admin',role:'YEMEI_ADMIN',active:true});
  expect(await api.salesBoard('brand-admin','','2026-10-20','2026-10-26','ZHENYAN','dispatch-top','operator')).toEqual({error:'OUTSIDE_SCOPE'});
  await api.salesBoard('operator','team','2026-10-20','2026-10-26','ALL','dispatch-top','other-user');
  expect((api as any).crm.dispatchProjectCounts).toHaveBeenCalledTimes(1);
  expect((api as any).crm.dispatchProjectCounts.mock.calls[0][0].crmEmployeeIds).toEqual(['123']);
  await api.salesBoard('admin','','2026-10-20','2026-10-26','ALL','dispatch-top');
  expect((api as any).crm.dispatchProjectCounts.mock.calls[1][0]).toMatchObject({brand:'ALL',bindingRequired:false,crmEmployeeIds:[]});
 });
 it('does not broaden an unbound member or disguise a failed ranking as empty',async()=>{
  const api=controller();(api as any).crm.dispatchProjectCounts=vi.fn(async()=>{throw Error('unavailable');});
  expect(await api.salesBoard('manager','team','2026-10-20','2026-10-26','ALL','dispatch-top','operator')).toEqual({error:'CRM_QUERY_FAILED'});
  state.store.members.find((row:any)=>row.id==='operator').crmEmployeeId=null;
  expect(await api.salesBoard('manager','team','2026-10-20','2026-10-26','ALL','dispatch-top','operator')).toEqual({error:'CRM_BINDING_REQUIRED'});
  expect((api as any).crm.dispatchProjectCounts).toHaveBeenCalledTimes(1);
 });
 it('scopes city coverage to the selected employee and keeps independent totals distinct',async()=>{
  const api=controller();
  const read=vi.fn(async()=>({total_dispatch_customers:2,cities:[
    {city_code:'510100',city_name:'成都市',unresolved:false,dispatch_customers:1},
    {city_code:null,city_name:'城市待确认',unresolved:true,dispatch_customers:1},
    {city_code:'110000',city_name:'北京市',unresolved:false,dispatch_customers:1},
  ]}));
  (api as any).crm.dispatchCities=read;
  const city=(actor:string,member?:string)=>api.salesBoard(actor,'team','2026-10-20','2026-10-26','ALL','dispatch-city',member);
  expect(await city('manager','other-user')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(read).not.toHaveBeenCalled();
  expect(await city('manager','operator')).toMatchObject({
    coverageCount:3,totalDispatchCustomers:2,syncStatus:'SUCCESS',
    cities:[{cityName:'北京市',share:33.34},{cityName:'成都市',share:33.33},{cityName:'城市待确认',share:33.33}],
  });
  expect(read).toHaveBeenCalledWith({brand:'ZHENYAN',bindingRequired:true,startDate:'2026-10-20',endDate:'2026-10-26',crmEmployeeIds:['123']});
  expect(await city('manager')).toMatchObject({coverageCount:3,totalDispatchCustomers:2,syncStatus:'PARTIAL',
    cities:[{share:null},{share:null},{share:null}]});
 });
});

describe('weekly historical value reuses the existing goal-board calculation',()=>{
 beforeEach(()=>{
  state.store.teams.push({id:'other-team',brand:'YEMEI',name:'Other'});
  state.store.members.push({id:'other-user',role:'OPERATOR',active:true,teamId:'other-team',crmEmployeeId:'456',joinedAt:'2026-02-03T00:00:00+08:00'});
  state.store.members.find((member:any)=>member.id==='manager').crmEmployeeId='122';
 });
 const reader=()=>{const api=controller();(api as any).crm.historicalValueSummaries=vi.fn(async(scopes:any[])=>scopes.map(scope=>({...summary,values:scope.crmEmployeeIds.includes('122')?{gmv:900,dispatch_customers:3}:{gmv:100,dispatch_customers:1}})));return api;};
 it('retains the mean of personal historical values and the prior-month cutoff in one batch',async()=>{
  const api=reader();const result=await api.historicalDispatchValue('manager','2026-10',undefined,'team',undefined,'ZHENYAN') as any;
  expect(result).toMatchObject({dispatchCustomerValue:200,endDate:'2026-09-30',memberCount:2,sampleCount:2,syncStatus:'SUCCESS'});
  expect((api as any).crm.historicalValueSummaries).toHaveBeenCalledTimes(1);
  const scopes=(api as any).crm.historicalValueSummaries.mock.calls[0][0];expect(scopes).toHaveLength(2);
  expect(scopes.every((scope:any)=>scope.startDate==='2026-01-01'&&scope.endDate==='2026-09-30'&&scope.brand==='ZHENYAN')).toBe(true);
  expect((api as any).crm.employees).not.toHaveBeenCalled();expect(state.store.save).not.toHaveBeenCalled();
 });
 it('honors personal, team and brand selection without allowing impersonation',async()=>{
  const api=reader();
  const person=await api.historicalDispatchValue('manager','2026-10',undefined,'team','operator','ZHENYAN') as any;expect(person.dispatchCustomerValue).toBe(100);
  expect(await api.historicalDispatchValue('manager','2026-10',undefined,'team','other-user','ZHENYAN')).toEqual({error:'OUTSIDE_SCOPE'});
  state.store.members.push({id:'brand-admin',role:'YEMEI_ADMIN',active:true,teamId:null});
  expect(await api.historicalDispatchValue('brand-admin','2026-10',undefined,undefined,undefined,'ZHENYAN')).toEqual({error:'OUTSIDE_SCOPE'});
  await api.historicalDispatchValue('operator','2026-10',undefined,'team','other-user','ZHENYAN');
  expect((api as any).crm.historicalValueSummaries.mock.calls.at(-1)[0][0].crmEmployeeIds).toEqual(['123']);
  await api.historicalDispatchValue('admin','2026-10',undefined,undefined,undefined,'YEMEI');
  expect((api as any).crm.historicalValueSummaries.mock.calls.at(-1)[0].map((scope:any)=>scope.crmEmployeeIds)).toEqual([['456']]);
 });
 it('does not change the legacy team-goal request without the new filters',async()=>{
  const api=reader();const old=await api.historicalDispatchValue('manager','2026-10',undefined,'team') as any;
  const added=await api.historicalDispatchValue('manager','2026-10',undefined,'team',undefined,'ZHENYAN') as any;
  expect(added).toEqual(old);
 });
});

describe('member comparison batches and organization access',()=>{
 beforeEach(()=>{
  state.store.teams=[{id:'team',name:'A组',brand:'ZHENYAN',departmentId:'dept-a'},{id:'team-2',name:'B组',brand:'ZHENYAN',departmentId:'dept-a'},{id:'team-3',name:'C组',brand:'ZHENYAN',departmentId:'dept-b'},{id:'team-y',name:'Y组',brand:'YEMEI',departmentId:'dept-y'}];
  state.store.departments=[{id:'dept-a',name:'一部',brand:'ZHENYAN',headMemberId:'head'},{id:'dept-b',name:'二部',brand:'ZHENYAN',headMemberId:null},{id:'dept-y',name:'野美一部',brand:'YEMEI',headMemberId:null}];
  state.store.members.push(...[{id:'head',role:'MANAGER',teamId:'team'},{id:'operator-2',role:'OPERATOR',teamId:'team-2',crmEmployeeId:'222'},{id:'operator-3',role:'OPERATOR',teamId:'team-3',crmEmployeeId:'333'},{id:'operator-y',role:'OPERATOR',teamId:'team-y',crmEmployeeId:'444'},{id:'brand-admin',role:'ZHENYAN_ADMIN',teamId:null}].map(member=>({...member,active:true,joinedAt:'2026-01-01T00:00:00+08:00'})));
 });
 const setup=()=>{const api=controller();(api as any).crm.summaries=vi.fn();(api as any).crm.facts=vi.fn(async(_profile:string,scopes:any[])=>scopes.map(()=>({...structuredClone(summary),metricSource:'OPEN_PLATFORM_QUERY',values:{...summary.values,first_dispatch_customers:3,dispatch_rate:150,wechat_pass_rate:50,arrival_customers:2,deal_orders:2}})));return api;};
 it.each([['operator',['operator']],['manager',['manager','operator','head']],['head',['manager','operator','head','operator-2']],['brand-admin',['manager','operator','head','operator-2','operator-3']],['admin',['manager','operator','head','operator-2','operator-3','operator-y']]])('limits %s to its exact organization scope',async(id,expected)=>{
  const api=setup(),result=await api.memberComparison(id,'ALL','2026-10-20','2026-10-26') as any;
  expect(result.rows.map((row:any)=>row.id).sort()).toEqual([...expected].sort());
  expect((api as any).crm.facts).toHaveBeenCalledTimes(1);
  expect((api as any).crm.facts.mock.calls[0][0]).toBe('comparison');
  const scopes=(api as any).crm.facts.mock.calls[0][1];expect(scopes.every((scope:any)=>scope.bindingRequired&&scope.crmEmployeeIds.length===1&&scope.startDate==='2026-10-20'&&scope.endDate==='2026-10-26')).toBe(true);
  expect((api as any).crm.summaries).not.toHaveBeenCalled();expect((api as any).crm.employees).not.toHaveBeenCalled();expect(state.store.save).not.toHaveBeenCalled();
 });
 it.each([
  ['head',['team','team-2']],
  ['brand-admin',['team','team-2','team-3']],
  ['admin',['team','team-2','team-3','team-y']],
 ])('allows %s to compare only the teams they manage',async(id,expected)=>{
  const api=setup();
  const result=await api.memberComparison(id,'ALL','2026-10-20','2026-10-26','performance','','team') as any;
  expect(result.rows.map((row:any)=>row.id)).toEqual(expected);
  expect(result.teams.map((row:any)=>row.id)).toEqual(expected);
  expect((api as any).crm.facts.mock.calls[0][1]).toHaveLength(expected.length);
 });
 it('batches city coverage only for member and team rows the actor may see',async()=>{
  const api=setup();
  const read=vi.fn(async(scopes:any[])=>scopes.map(()=>({
    cities:[{city_code:'110000',city_name:'北京市',unresolved:false,dispatch_customers:2}],
    total_dispatch_customers:null,
  })));
  (api as any).crm.dispatchCitiesBatch=read;
  const city=(actor:string,group:string,ids:string)=>api.memberComparison(
    actor,'ALL','2026-10-20','2026-10-26','cities',group==='member'?ids:'',group,group==='team'?ids:'');
  expect(await city('manager','member','operator,operator-2')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await city('head','team','team,team-3')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await city('brand-admin','team','team-y')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(read).not.toHaveBeenCalled();
  expect(await city('head','team','team,team-2')).toMatchObject({values:[
    {teamId:'team',status:'LOADED',cityReport:{syncStatus:'PARTIAL',cities:[{share:null}]}},
    {teamId:'team-2',status:'LOADED',cityReport:{syncStatus:'SUCCESS',totalDispatchCustomers:null,cities:[{share:100}]}},
  ]});
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0][0].map(scope=>scope.crmEmployeeIds)).toEqual([['123'],['222']]);
 });
 it('queries the selected teams as independent cycle scopes without silently dropping unbound employees',async()=>{
  const api=setup();
  const read=vi.fn().mockResolvedValue([{days:null,samples:0}]);
  (api as any).crm.dispatchCycleSummaries=read;
  const cycle=(actor:string,ids:string)=>api.memberComparison(actor,'ALL','2026-10-20','2026-10-26','cycle','','team',ids);
  expect(await cycle('head','team-y')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await cycle('head','team,team-2')).toMatchObject({values:[
    {teamId:'team',syncStatus:'UNBOUND',days:null,samples:null},
    {teamId:'team-2',syncStatus:'SUCCESS',days:null,samples:0},
  ]});
  expect(read).toHaveBeenCalledExactlyOnceWith([{
    startDate:'2026-10-20',endDate:'2026-10-26',brand:'ZHENYAN',crmEmployeeIds:['222'],bindingRequired:true,
  }]);
 });
 it('rejects basic roles and team details outside the actor’s department or brand',async()=>{
  const api=setup();
  const ranking=vi.fn();
  (api as any).crm.dispatchProjectCountsBatch=ranking;
  expect(await api.memberComparison('operator','ALL','2026-10-20','2026-10-26','performance','','team')).toEqual({error:'FORBIDDEN'});
  expect(await api.memberComparison('manager','ALL','2026-10-20','2026-10-26','performance','','team')).toEqual({error:'FORBIDDEN'});
  expect(await api.memberComparison('head','ALL','2026-10-20','2026-10-26','projects','','team','team,team-3')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.memberComparison('brand-admin','ALL','2026-10-20','2026-10-26','history','','team','team-y')).toEqual({error:'OUTSIDE_SCOPE'});
  expect((api as any).crm.summaries).not.toHaveBeenCalled();
  expect(ranking).not.toHaveBeenCalled();
 });
 it('uses one CRM scope per team with deduplicated bindings for metrics and TOP5',async()=>{
  state.store.members.push(
    {id:'duplicate-binding',role:'OPERATOR',teamId:'team',active:true,crmEmployeeId:'123',joinedAt:'2026-01-01T00:00:00+08:00'},
    {id:'another-binding',role:'OPERATOR',teamId:'team',active:true,crmEmployeeId:'654',joinedAt:'2026-01-01T00:00:00+08:00'},
  );
  const api=setup();
  const ranking=vi.fn(async(scopes:any[])=>scopes.map(()=>[{tenant_id:null,project_id:'1',name:'再生',dispatch_customers:20}]));
  (api as any).crm.dispatchProjectCountsBatch=ranking;
  const result=await api.memberComparison('head','ZHENYAN','2026-10-20','2026-10-26','performance','','team') as any;
  const scope={brand:'ZHENYAN',startDate:'2026-10-20',endDate:'2026-10-26',bindingRequired:true,crmEmployeeIds:['123','654']};
  expect((api as any).crm.facts.mock.calls[0][1]).toEqual([scope,{...scope,crmEmployeeIds:['222']}]);
  expect(result.rows[0]).toMatchObject({id:'team',firstDispatchCustomers:3,dispatchRate:150,actualDispatchCustomers:1});
  const projects=await api.memberComparison('head','ZHENYAN','2026-10-20','2026-10-26','projects','','team','team,team-2') as any;
  expect(ranking).toHaveBeenCalledExactlyOnceWith([scope,{...scope,crmEmployeeIds:['222']}]);
  expect(projects.values[0]).toMatchObject({teamId:'team',status:'SUCCESS',projects:[{name:'再生',dispatchCustomers:20,share:100}]});
 });
 it('returns the existing historical mean per team from one authorized member batch',async()=>{
  state.store.members.push({id:'a-team-operator',role:'OPERATOR',teamId:'team',active:true,crmEmployeeId:'654',joinedAt:'2026-01-01T00:00:00+08:00'});
  const api=setup();
  (api as any).crm.historicalValueSummaries=vi.fn(async(scopes:any[])=>scopes.map(scope=>({...summary,values:
   scope.crmEmployeeIds.includes('123')?{dispatch_customers:2,gmv:40}:scope.crmEmployeeIds.includes('654')?{dispatch_customers:8,gmv:480}:{dispatch_customers:4,gmv:100},
  })));
  const result=await api.memberComparison('head','ALL','2026-10-20','2026-10-26','history','','team','team,team-2') as any;
  expect(result.endDate).toBe('2026-09-30');
  expect(result.values).toMatchObject([{teamId:'team',dispatchCustomerValue:40,sampleCount:2},{teamId:'team-2',dispatchCustomerValue:25,sampleCount:1}]);
  expect((api as any).crm.historicalValueSummaries).toHaveBeenCalledTimes(1);
  expect((api as any).crm.historicalValueSummaries.mock.calls[0][0]).toHaveLength(3);
  expect((api as any).crm.summaries).not.toHaveBeenCalled();
 });
 it('batch-reads deal breakdown only for authorized member and team scopes',async()=>{
  const api=setup();
  const read=vi.fn(async(scopes:any[])=>scopes.map(()=>({sameMonthFiledGmv:125.5,otherMonthFiledGmv:45})));
  (api as any).crm.dealFilingBreakdowns=read;
  const period=['2026-10-20','2026-10-26'] as const;
  expect(await api.memberComparison('head','ALL',...period,'deal-breakdown','','team','team,team-3')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.memberComparison('operator','ALL',...period,'deal-breakdown','operator-2')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(read).not.toHaveBeenCalled();
  expect(await api.memberComparison('head','ALL',...period,'deal-breakdown','operator,manager')).toMatchObject({values:[
   {memberId:'manager',sameMonthFiledGmv:null,otherMonthFiledGmv:null},
   {memberId:'operator',sameMonthFiledGmv:125.5,otherMonthFiledGmv:45},
  ]});
  expect(await api.memberComparison('head','ALL',...period,'deal-breakdown','','team','team,team-2')).toMatchObject({values:[
   {teamId:'team',sameMonthFiledGmv:125.5,otherMonthFiledGmv:45},
   {teamId:'team-2',sameMonthFiledGmv:125.5,otherMonthFiledGmv:45},
  ]});
  expect(read.mock.calls.map(([scopes])=>scopes.map(scope=>scope.crmEmployeeIds))).toEqual([[['123']],[['123'],['222']]]);
  expect((api as any).crm.summaries).not.toHaveBeenCalled();
 });
 it('keeps unbound data unknown, does not cap rates, and reuses the weekly order denominator',async()=>{
  const result=await setup().memberComparison('manager','ZHENYAN','2026-10-20','2026-10-26') as any;
  expect(result.rows.find((row:any)=>row.id==='manager')).toMatchObject({totalCustomers:null,firstDispatchCustomers:null,warning:'待绑定 CRM 员工 ID'});
  expect(result.rows.find((row:any)=>row.id==='operator')).toMatchObject({firstDispatchCustomers:3,dispatchRate:150,acquisitionRate:10,averageOrderValue:15,actualDispatchCustomers:1,arrivalRate:200,arrivalDealRate:50});
 });
 it('rejects cross-brand and invalid dates before reading, and validates all history member IDs',async()=>{
  const api=setup();expect(await api.memberComparison('brand-admin','YEMEI','2026-10-20','2026-10-26')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.memberComparison('admin','ALL','2026-10-32','2026-10-33')).toEqual({error:'INVALID_DATE_RANGE'});
  expect(await api.memberComparison('operator','ALL','2026-10-20','2026-10-26','history','operator-2')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.memberComparison('head','ALL','2026-10-20','2026-10-26','history','operator-3')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(await api.memberComparison('admin','ALL','2026-10-20','2026-10-26','history',Array.from({length:11},(_,i)=>String(i)).join(','))).toEqual({error:'INVALID_SCOPE'});
  expect((api as any).crm.summaries).not.toHaveBeenCalled();
 });
 it('loads at most the requested page of history as a batch with the unchanged hire-date cutoff',async()=>{
  const api=setup();(api as any).crm.historicalValueSummaries=vi.fn(async(scopes:any[])=>scopes.map(()=>({...summary,values:{dispatch_customers:2,gmv:40}})));
  const result=await api.memberComparison('head','ALL','2026-10-20','2026-10-26','history','operator,operator-2') as any;
  expect(result.endDate).toBe('2026-09-30');expect(result.values.map((value:any)=>value.memberId).sort()).toEqual(['operator','operator-2']);
  expect(result.values.every((value:any)=>value.startDate==='2026-01-01'&&value.dispatchCustomerValue===20)).toBe(true);
  expect((api as any).crm.historicalValueSummaries).toHaveBeenCalledTimes(1);expect((api as any).crm.historicalValueSummaries.mock.calls[0][0]).toHaveLength(2);
  expect((api as any).crm.summaries).not.toHaveBeenCalled();
 });
});


describe('member comparison project ranking',()=>{
 it('authorizes every requested member before reading and distinguishes an unbound member',async()=>{
  const api=controller();
  const counts=vi.fn(async(scopes:any[]):Promise<Array<Array<{tenant_id:null;project_id:string|null;name:string;dispatch_customers:number}>|null>>=>scopes.map(()=>[25,20,15,10,9,7,14].map((count,i)=>({
   tenant_id:null,project_id:i===6?null:String(i+1),name:i===6?'未标记项目':`项目${i+1}`,dispatch_customers:count,
  }))));
  (api as any).crm.dispatchProjectCountsBatch=counts;
  state.store.members.push({id:'other-team-user',role:'OPERATOR',active:true,teamId:'other-team',crmEmployeeId:'88',joinedAt:'2026-01-01T00:00:00+08:00'});
  expect(await api.memberComparison('manager','ZHENYAN','2026-10-20','2026-10-26','projects','operator,other-team-user')).toEqual({error:'OUTSIDE_SCOPE'});
  expect(counts).not.toHaveBeenCalled();
  const result=await api.memberComparison('manager','ZHENYAN','2026-10-20','2026-10-26','projects','operator,manager') as any;
  expect(result.values.find((row:any)=>row.memberId==='manager')).toEqual({memberId:'manager',status:'UNBOUND',projects:null});
  const projects=result.values.find((row:any)=>row.memberId==='operator').projects;
  expect(projects.map((row:any)=>[row.dispatchCustomers,row.share])).toEqual([[25,25],[20,20],[15,15],[14,14],[10,10]]);
  expect(counts).toHaveBeenCalledWith([{startDate:'2026-10-20',endDate:'2026-10-26',brand:'ZHENYAN',crmEmployeeIds:['123'],bindingRequired:true}]);
  expect(counts).toHaveBeenCalledTimes(1);
  counts.mockResolvedValueOnce([null]);
  const failure=await api.memberComparison('manager','ZHENYAN','2026-10-20','2026-10-26','projects','operator') as any;
  expect(failure.values).toEqual([{memberId:'operator',status:'UNAVAILABLE',projects:null}]);
 });
});
