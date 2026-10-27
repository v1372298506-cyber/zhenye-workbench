import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {CrmGatewayClient} from './crm-gateway';
import {withCrmPriority} from './crm-priority';

describe('valid-leads-only reads preserve the original scope',()=>{
  beforeEach(()=>{
    vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');
    vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','test-token');
  });
  afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
  const scope={date:'2026-10-13',brand:'YEMEI' as const,crmEmployeeIds:['2'],bindingRequired:true};
  const response=(value:unknown=4)=>({ok:true,json:async()=>({results:[{rows:[{valid_customers:value,metric_source:'OPEN_PLATFORM_QUERY'}]}]})});

  it('sends only valid_customers with identical date, brand, employee and priority',async()=>{
    const fetch=vi.fn().mockResolvedValue(response());vi.stubGlobal('fetch',fetch);
    const [value]=await withCrmPriority('reference',()=>new CrmGatewayClient().leadSummaries([scope]));
    expect(fetch).toHaveBeenCalledTimes(1);expect(fetch.mock.calls[0][0]).toBe('http://gateway.test/v1/lead-summary-batch');
    const options=fetch.mock.calls[0][1];expect(options.headers['x-workbench-query-priority']).toBe('reference');
    expect(JSON.parse(options.body).queries[0]).toEqual({version:'1.0',dimensions:[],limit:1,measures:['valid_customers'],filters:[
      {field:'date',op:'eq',value:'2026-10-13'},{field:'crm_employee_ids',op:'eq',value:'2'},{field:'brand',op:'eq',value:'YEMEI'},
    ]});
    expect(value).toMatchObject({syncStatus:'SUCCESS',cacheTtlSeconds:0,values:{valid_leads:4}});
    expect(Object.keys(value.values)).toEqual(['valid_leads']);
  });
  it('does not send an empty binding as a brand-wide query',async()=>{
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    const [value]=await new CrmGatewayClient().leadSummaries([{...scope,crmEmployeeIds:[]}]);
    expect(fetch).not.toHaveBeenCalled();expect(value.syncStatus).toBe('STALE');expect(value.values).toEqual({});expect(value.warning).toContain('绑定');
  });
  it.each([null,true,-1,1.5,'4',NaN])('rejects missing or invalid counts rather than filling zero: %s',async count=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response(count)));
    const [value]=await new CrmGatewayClient().leadSummaries([scope]);expect(value.syncStatus).toBe('STALE');expect(value.values).toEqual({});
  });
  it('does not treat an absent field as zero',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({results:[{rows:[{}]}]})}));
    const [value]=await new CrmGatewayClient().leadSummaries([scope]);expect(value.syncStatus).toBe('STALE');expect(value.values).toEqual({});
  });
  it('shares equivalent pending lead scopes, retains caller labels and forgets completed results',async()=>{
    let resolve!:(value:unknown)=>void;
    const fetch=vi.fn().mockImplementation(()=>new Promise(yes=>{resolve=yes;}));vi.stubGlobal('fetch',fetch);
    const client=new CrmGatewayClient(),one=client.leadSummaries([scope]),two=client.leadSummaries([{...scope,date:undefined,startDate:scope.date,endDate:scope.date}]);
    for(let n=0;n<6;n++)await Promise.resolve();expect(fetch).toHaveBeenCalledTimes(1);resolve(response());
    const [a,b]=await Promise.all([one,two]);expect(a[0].month).toBe(scope.date);expect(b[0].month).toBe(`${scope.date}~${scope.date}`);
    fetch.mockResolvedValue(response(6));expect((await client.leadSummaries([scope]))[0].values.valid_leads).toBe(6);expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('never lets a lead-only response satisfy a normal full summary',async()=>{
    const fetch=vi.fn().mockImplementation(async(path:string)=>path.includes('lead-summary-batch')?response():{ok:true,json:async()=>({rows:[{total_customers:8,valid_customers:4,dispatch_customers:3,deal_amount:500}]})});vi.stubGlobal('fetch',fetch);
    const client=new CrmGatewayClient();const [lead,full]=await Promise.all([client.leadSummaries([scope]),client.summary(scope)]);
    expect(fetch).toHaveBeenCalledTimes(2);expect(lead[0].values).toEqual({valid_leads:4});expect(full.values.gmv).toBe(500);
  });
  it('does not automatically retry expensive failures',async()=>{
    const fetch=vi.fn().mockResolvedValue({ok:false,status:503,json:async()=>({detail:'OPEN_PLATFORM_SEARCH_QUERY_BUDGET'})});vi.stubGlobal('fetch',fetch);
    const [value]=await new CrmGatewayClient().leadSummaries([scope]);expect(fetch).toHaveBeenCalledTimes(1);expect(value.syncStatus).toBe('STALE');expect(value.values).toEqual({});
  });
  it('splits at the existing 100-scope limit and returns each original member in order',async()=>{
    const fetch=vi.fn().mockImplementation(async(_url,options)=>({ok:true,json:async()=>({results:JSON.parse(options.body).queries.map((query:any)=>({rows:[{valid_customers:Number(query.filters.find((filter:any)=>filter.field==='crm_employee_ids').value)}]}))})}));vi.stubGlobal('fetch',fetch);
    const scopes=Array.from({length:101},(_,n)=>({...scope,crmEmployeeIds:[String(n+1)]}));
    const result=await new CrmGatewayClient().leadSummaries(scopes);
    expect(fetch).toHaveBeenCalledTimes(2);expect(fetch.mock.calls.map(([,options])=>JSON.parse(options.body).queries.length)).toEqual([100,1]);
    expect(result.map(value=>value.values.valid_leads)).toEqual(Array.from({length:101},(_,n)=>n+1));
  });
  it('only switches the completion read and preserves its targets, vacations and date window',()=>{
    const code=readFileSync('src/main.ts','utf8').split("@Get('metrics/yesterday-lead-completion')")[1].split("@Get('metrics/admin-yesterday-briefing')")[0];
    expect(code).toContain('this.crm.leadSummaries');expect(code).not.toContain('this.crm.summaries');
    expect(code).toContain('[0,1,2,3]');expect(code).toContain("member.role==='OPERATOR'");expect(code).toContain('onboardingLeadTarget(member.joinedAt,historyDate)');expect(code).not.toContain('store.dailyGoals');expect(code).toContain('onLeave(member.id,historyDate)');
  });
});
