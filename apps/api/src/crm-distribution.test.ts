import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {CrmGatewayClient} from './crm-gateway';
import {readWeeklyReportProjects} from './data-center/weekly-query';

beforeEach(()=>{vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','fixture');});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
const scope={date:'2026-10-13',brand:'YEMEI' as const,crmEmployeeIds:['9007199254740993123'],bindingRequired:true};
const value={dispatch_customers:3,new_customer_dispatch_customers:1,dispatch_projects:[{name:'未标记项目',dispatch_customers:1,share:33.33},{name:'微整注射',dispatch_customers:2,share:66.67}]};

it('uses the count-only route with exact scope and never retains completed CRM results',async()=>{
  const fetch=vi.fn().mockResolvedValue({ok:true,json:async()=>value});vi.stubGlobal('fetch',fetch);
  const client=new CrmGatewayClient();expect(await client.dispatchDistribution(scope)).toMatchObject(value);await client.dispatchDistribution(scope);
  expect(fetch).toHaveBeenCalledTimes(2);expect(fetch.mock.calls[0][0]).toBe('http://gateway.test/v1/dispatch-distribution');
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({date:scope.date,brand:'YEMEI',crm_employee_ids:scope.crmEmployeeIds});
  expect((client as any).cache.size).toBe(0);
});
it('rejects unbound scope before network and inconsistent denominators without clamping',async()=>{
  const fetch=vi.fn().mockResolvedValue({ok:true,json:async()=>({...value,new_customer_dispatch_customers:9})});vi.stubGlobal('fetch',fetch);
  await expect(new CrmGatewayClient().dispatchDistribution({...scope,crmEmployeeIds:[]})).rejects.toThrow('待绑定');expect(fetch).not.toHaveBeenCalled();
  await expect(new CrmGatewayClient().dispatchDistribution(scope)).rejects.toThrow('缺少必需字段');expect(fetch).toHaveBeenCalledTimes(1);
});
it('does not retry source failure or turn a warning into zero projects',async()=>{
  const fetch=vi.fn().mockResolvedValue({ok:false,status:503,json:async()=>({detail:'OPEN_PLATFORM_QUERY_STATS_SOURCE_CONFLICT'})});vi.stubGlobal('fetch',fetch);
  await expect(new CrmGatewayClient().dispatchDistribution(scope)).rejects.toThrow('冲突');expect(fetch).toHaveBeenCalledTimes(1);
});
it('wires acquisition direction to the count-only route',()=>{
  const code=readFileSync('src/data-center/data-center.controller.ts','utf8');
  const direction=code.split("@Get('metrics/acquisition-direction')")[1].split(/\n  private /)[0];
  expect(direction).not.toContain('this.crm.deepDive');
  expect(direction.match(/this\.crm\.dispatchDistribution/g)).toHaveLength(1);
});
it('does not read project outcomes for a report preview',async()=>{
  const dispatchDistribution=vi.fn().mockResolvedValue(value),dispatchProjects=vi.fn();
  const {brand,crmEmployeeIds,bindingRequired}=scope;
  const startDate='2026-10-13',endDate='2026-10-19';
  const result=await readWeeklyReportProjects({
    brand,scope:{brand,crmEmployeeIds,bindingRequired},startDate,endDate,unboundOperatorCount:0,includeOutcomes:'false',
  },{dispatchDistribution,dispatchProjects});
  expect(dispatchDistribution).toHaveBeenCalledExactlyOnceWith({startDate,endDate,brand,crmEmployeeIds,bindingRequired});
  expect(dispatchProjects).not.toHaveBeenCalled();
  expect(result).toMatchObject({outcomesPending:true,dealOrders:null,averageOrderValue:null,projects:expect.arrayContaining([
    expect.objectContaining({dealCustomers:null,dealOrders:null,gmv:null,cycleDays:null,cycleSamples:null}),
  ])});
});
