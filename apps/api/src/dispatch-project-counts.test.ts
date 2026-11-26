import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {CrmGatewayClient} from './crm-gateway';
beforeEach(()=>{vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_URL','http://fixture.invalid');vi.stubEnv('CRM_GATEWAY_TOKEN','fixture-only');});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
const scope={brand:'ZHENYAN' as const,startDate:'2026-11-01',endDate:'2026-11-24',crmEmployeeIds:['123'],bindingRequired:true};
it('uses only the counts operation and does not retain completed CRM results',async()=>{
  const fetch=vi.fn(async(url:any,init:any)=>{expect(url).toContain('/v1/dispatch-project-counts');expect(JSON.parse(init.body)).toMatchObject({crm_employee_ids:['123'],date_from:scope.startDate,date_to:scope.endDate});return {ok:true,json:async()=>({metric_source:'OPEN_PLATFORM_QUERY',dispatch_projects:[{project_id:'7',tenant_id:'1',name:'玻尿酸',dispatch_customers:9}]})};});
  vi.stubGlobal('fetch',fetch);const client=new CrmGatewayClient();
  expect((await client.dispatchProjectCounts(scope))[0].dispatch_customers).toBe(9);
  await client.dispatchProjectCounts(scope);expect(fetch).toHaveBeenCalledTimes(2);
});
it('rejects unknown counts and an unbound personal scope instead of returning a zero',async()=>{
  const fetch=vi.fn(async()=>({ok:true,json:async()=>({metric_source:'OPEN_PLATFORM_QUERY',dispatch_projects:[{project_id:'7',tenant_id:'1',name:'项目',dispatch_customers:null}]})}));vi.stubGlobal('fetch',fetch);
  const client=new CrmGatewayClient();await expect(client.dispatchProjectCounts(scope)).rejects.toThrow();
  await expect(client.dispatchProjectCounts({...scope,crmEmployeeIds:[]})).rejects.toThrow('待绑定');expect(fetch).toHaveBeenCalledTimes(1);
});
