import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {CrmGatewayClient} from './crm-gateway';
import {runQueryRequest} from './query-lifecycle';
beforeEach(()=>{vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','fixture-only');});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();vi.unstubAllGlobals();});
const source={total_customers:10,valid_customers:8,dispatch_customers:7,deal_customers:3,deal_amount:120,dispatch_deal_customers:2};
const scope={date:'2026-10-26',brand:'ZHENYAN' as const,crmEmployeeIds:['123'],bindingRequired:true};
describe('consumer-specific necessary facts',()=>{
 it('daily goals request first dispatch only and preserve a confirmed zero',async()=>{
  const fetch=vi.fn(async(_url:any,init:any)=>{
   const body=JSON.parse(init.body);expect(body.queries[0].measures).toEqual(['first_dispatch_customers']);
   return {ok:true,json:async()=>({results:[{rows:[{first_dispatch_customers:0,metric_source:'OPEN_PLATFORM_QUERY'}]}]})};
  });vi.stubGlobal('fetch',fetch);
  const [result]=await new CrmGatewayClient().facts('dispatch_goal',[scope]);
  expect(result.syncStatus).toBe('SUCCESS');expect(result.values).toEqual({first_dispatch_customers:0});
 });
 it('checks the latest day for every member before sending older scopes',async()=>{
  const days=['2026-10-23','2026-10-24','2026-10-25','2026-10-26'];
  const scopes=Array.from({length:30},(_,index)=>days.map(date=>({...scope,date,crmEmployeeIds:[String(index+1)]}))).flat();
  const batches:string[][]=[];
  vi.stubGlobal('fetch',vi.fn(async(_url:string,init:{body:string})=>{
   const body=JSON.parse(init.body) as {queries:Array<{filters:Array<{field:string;value:string}>}>};
   const dates=body.queries.map(query=>query.filters.find(filter=>filter.field==='date')!.value);
   batches.push(dates);
   return {ok:true,json:async()=>({results:dates.map(date=>({rows:[{first_dispatch_customers:Number(date.slice(-2))}]}))})};
  }));

  const rows=await new CrmGatewayClient().facts('dispatch_goal',scopes);

  expect(batches.map(batch=>batch.length)).toEqual([100,20]);
  expect(batches[0].slice(0,30)).toEqual(Array(30).fill(days[3]));
  expect(rows.map(row=>row.values.first_dispatch_customers)).toEqual(scopes.map(item=>Number(item.date.slice(-2))));
 });
 it('requests only the matched dispatch facts and leaves a missing denominator unknown',async()=>{
  const row={first_dispatch_customers:12,dispatch_rate_basis:'first-dispatched-v2',dispatch_rate_total_customers:20,total_customers:40,deal_amount:400};
  const fetch=vi.fn(async(_url:string,options:{body:string})=>{
   const request=JSON.parse(options.body);
   expect(request.queries[0].measures).toEqual(['first_dispatch_customers','dispatch_rate_total_customers']);
   return {ok:true,json:async()=>({results:[
    {rows:[row]}, {rows:[{...row,first_dispatch_customers:0,dispatch_rate_total_customers:null}]},
   ]})};
  });
  vi.stubGlobal('fetch',fetch);
  const [complete,partial]=await new CrmGatewayClient().facts('member_progress_rate',[scope,{...scope,crmEmployeeIds:['124']}]);
  expect(fetch.mock.calls[0][0]).toBe('http://gateway.test/v1/facts-batch/member_progress_rate');
  expect(complete.values).toEqual({first_dispatch_customers:12,rate_total_customers:20,dispatch_rate:60});
  expect(partial.values).toEqual({first_dispatch_customers:0});
 });
 it('daily goals do not substitute actual dispatch or valid leads for missing first dispatch',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({results:[{rows:[source]}]})})));
  const [result]=await new CrmGatewayClient().facts('dispatch_goal',[scope]);
  expect(result.syncStatus).toBe('STALE');expect(result.values).toEqual({});
 });
 it.each([
  ['customer_count',['total_customers'],['total_customers']],
  ['management',['total_customers','valid_customers','dispatch_customers'],['total_customers','valid_leads','dispatch_customers']],
  ['performance',['valid_customers','dispatch_customers','deal_amount'],['valid_leads','dispatch_customers','gmv']],
  ['ranking',['total_customers','valid_customers','dispatch_customers','deal_customers','deal_amount'],['total_customers','valid_leads','dispatch_customers','deal_customers','gmv']],
  ['trend',['total_customers','valid_customers','dispatch_customers','deal_customers','deal_amount','dispatch_deal_customers'],['total_customers','valid_leads','dispatch_customers','deal_customers','gmv','dispatch_deal_customers']],
 ] as const)('%s requests only its contracted fields without invented zeros',async(profile,fields,output)=>{
  const fetch=vi.fn(async()=>({ok:true,json:async()=>({results:[{rows:[source]}]})}));vi.stubGlobal('fetch',fetch);
  const [result]=await new CrmGatewayClient().facts(profile,[scope]);
  expect(JSON.parse(String((fetch.mock.calls[0] as any)[1].body)).queries[0].measures.sort()).toEqual([...fields].sort());
  expect(Object.keys(result.values).sort()).toEqual([...output].sort());expect(result.syncStatus).toBe('SUCCESS');
 });
 it('a missing requested customer count is unknown rather than zero',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({results:[{rows:[{valid_customers:0}]}]})})));
  const [result]=await new CrmGatewayClient().customerSummaries([scope]);expect(result.syncStatus).toBe('STALE');expect(result.values).toEqual({});
 });
 it('coalesces 200 simultaneous individual requests into bounded transports without leaking sibling results',async()=>{
  vi.useFakeTimers();const fetch=vi.fn(async(_url:any,init:any)=>{
   const body=JSON.parse(init.body);return {ok:true,json:async()=>({results:body.queries.map((query:any)=>({rows:[{total_customers:Number(query.filters.find((value:any)=>value.field==='crm_employee_ids').value)}]}))})};
  });vi.stubGlobal('fetch',fetch);const client=new CrmGatewayClient();
  const pending=Array.from({length:200},(_,index)=>runQueryRequest({signal:new AbortController().signal,deadline:Date.now()+50000},()=>client.customerSummaries([{...scope,crmEmployeeIds:[String(index+1)]}])));
  await vi.advanceTimersByTimeAsync(20);const results=await Promise.all(pending);
  expect(fetch).toHaveBeenCalledTimes(2);expect(results.map(rows=>rows[0].values.total_customers)).toEqual(Array.from({length:200},(_,index)=>index+1));
  expect(fetch.mock.calls.map(([,init])=>JSON.parse(init.body).queries.length)).toEqual([100,100]);
 });
 it('management retains validated lifetime first dispatch independently of actual dispatch',async()=>{
  const row={...source,first_dispatch_customers:2,dispatch_rate_basis:'first-dispatched-v2'};
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({results:[{rows:[row]}]})})));
  const [result]=await new CrmGatewayClient().facts('management',[scope]);
  expect(result.values).toMatchObject({dispatch_customers:7,first_dispatch_customers:2,dispatch_rate:20});
 });
 it('weekly projections retain first dispatch, funnel fields, and same-snapshot freshness',async()=>{
  const row={...source,deal_orders:4,first_dispatch_customers:2,dispatch_rate_basis:'first-dispatched-v2',dispatch_rate_total_customers:10,
   wechat_pass_rate:40,arrival_customers:0,current_snapshot:true,data_as_of:'2026-10-27T09:57:00+08:00'};
  const fetch=vi.fn(async(_url:string,_options:{body:string})=>({ok:true,json:async()=>({results:[{rows:[row]}]})}));
  vi.stubGlobal('fetch',fetch);
  const crm=new CrmGatewayClient();
  const [report]=await crm.facts('weekly_report',[{...scope,allowCurrentSnapshot:true}]);
  const [month]=await crm.facts('weekly_month',[scope]);
  expect(report).toMatchObject({currentSnapshot:true,dataAsOf:row.data_as_of,
   values:{total_customers:10,dispatch_rate:20,first_dispatch_customers:2,wechat_pass_rate:40,arrival_customers:0}});
  expect(report.values).not.toHaveProperty('dispatch_organizations');
  expect(JSON.parse(fetch.mock.calls[0][1].body).queries[0]).toMatchObject({allow_current_snapshot:true});
  expect(JSON.parse(fetch.mock.calls[1][1].body).queries[0].measures).toEqual(['deal_amount']);
  expect(month.values).toMatchObject({gmv:source.deal_amount,first_dispatch_customers:2});
  expect(month.values).not.toHaveProperty('arrival_customers');
 });
 it('missing first dispatch preserves management customer counts without inventing the dispatch value',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({results:[{rows:[source]}]})})));
  const [result]=await new CrmGatewayClient().facts('management',[scope]);
  expect(result.syncStatus).toBe('SUCCESS');
  expect(result.values.total_customers).toBe(10);
  expect(result.values.first_dispatch_customers).toBeUndefined();
 });

});
