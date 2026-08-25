import { describe, expect, it } from 'vitest';
import { buildGatewayQuery, CrmGatewayClient } from './crm-gateway';

describe('CRM gateway adapter', () => {
  it('uses only whitelisted semantic measures', () => {
    expect(buildGatewayQuery({ month:'2026-08', crmEmployeeIds:['1836329200961851392'] })).toEqual({
      version:'1.0', dimensions:[],
      measures:['total_customers','valid_customers','dispatch_customers','deal_customers','deal_amount'],
      filters:[{field:'month',op:'eq',value:'2026-08'},{field:'crm_employee_ids',op:'eq',value:'1836329200961851392'}],
      limit:1,
    });
  });
  it('returns deterministic mock metrics without credentials', async () => {
    process.env.CRM_GATEWAY_MODE='mock';
    const result=await new CrmGatewayClient().summary({month:'2026-08'},2);
    expect(result.values).toEqual({valid_leads:116,deal_customers:14,gmv:105360});
    expect(result.syncStatus).toBe('MOCK');
  });
});
