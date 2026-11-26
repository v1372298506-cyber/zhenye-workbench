import {afterEach,expect,it,vi} from 'vitest';
import {CrmGatewayClient} from './crm-gateway';

afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
it('requests the same authorized sales detail with institution classification disabled only for sales analysis',async()=>{
  vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_URL','http://example.invalid');vi.stubEnv('CRM_GATEWAY_TOKEN','fixture');
  const fetcher=vi.fn().mockImplementation(async()=>new Response(JSON.stringify({gmv:100,deal_orders:1,dispatch_projects:[],deal_projects:[],organization_types:[]})));vi.stubGlobal('fetch',fetcher);
  const client=new CrmGatewayClient(),scope={startDate:'2026-10-01',endDate:'2026-10-10',brand:'YEMEI' as const,crmEmployeeIds:['9007199254740993'],bindingRequired:true};
  await client.salesAnalysis(scope);await client.deepDive(scope);
  expect(fetcher).toHaveBeenCalledTimes(2);
  const payloads=fetcher.mock.calls.map(([,init])=>JSON.parse(init.body));
  expect(payloads[0]).toEqual({date_from:scope.startDate,date_to:scope.endDate,brand:'YEMEI',crm_employee_ids:scope.crmEmployeeIds,include_organizations:false});
  expect(payloads[1]).not.toHaveProperty('include_organizations');
  expect(fetcher.mock.calls.every(([url])=>url==='http://example.invalid/v1/deep-dive')).toBe(true);
});
