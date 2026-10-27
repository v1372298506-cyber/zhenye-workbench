import { describe, expect, it } from 'vitest';
import { historicalDispatchCacheId, historicalDispatchCustomerValue, historicalValueAverage } from './historical-dispatch-value';

describe('historical dispatch customer value', () => {
  it('uses historical deal amount divided by deduplicated dispatch customers', () => {
    expect(historicalDispatchCustomerValue(90805, 100)).toBe(908.05);
  });

  it('does not manufacture a value when the historical dispatch denominator is zero', () => {
    expect(historicalDispatchCustomerValue(5000, 0)).toBeNull();
  });

  it('keeps cache entries isolated by member, CRM binding and closed cutoff', () => {
    const base = { memberId: 'member-a', crmEmployeeId: 'crm-a', brand: 'ZHENYAN', startDate: '2025-01-01', endDate: '2026-08-31' };
    expect(historicalDispatchCacheId(base)).not.toBe(historicalDispatchCacheId({ ...base, endDate: '2026-09-30' }));
    expect(historicalDispatchCacheId(base)).not.toBe(historicalDispatchCacheId({ ...base, crmEmployeeId: 'crm-b' }));
  });
  it('computes the existing arithmetic mean of individual values and preserves partial samples',()=>{
    const values=[{startDate:'2024-01-01',endDate:'2026-09-30',syncStatus:'SUCCESS',dispatchCustomerValue:100},{startDate:'2025-03-01',endDate:'2026-09-30',syncStatus:'SUCCESS',dispatchCustomerValue:1000},{startDate:'2026-08-01',endDate:'2026-09-30',syncStatus:'STALE',warning:'待确认',dispatchCustomerValue:null}];
    expect(historicalValueAverage(values,'2026-09-30')).toMatchObject({startDate:'2024-01-01',endDate:'2026-09-30',memberCount:3,sampleCount:2,dispatchCustomerValue:550,syncStatus:'STALE'});
    expect(historicalValueAverage(values.slice(0,2),'2026-09-30')).toMatchObject({sampleCount:2,dispatchCustomerValue:550,syncStatus:'SUCCESS',warning:null});
  });
  it('keeps zero denominators and empty historical populations unpriced',()=>{
    expect(historicalValueAverage([{startDate:'2026-10-01',endDate:'2026-09-30',syncStatus:'SUCCESS',dispatchCustomerValue:null}],'2026-09-30')).toMatchObject({memberCount:1,sampleCount:0,dispatchCustomerValue:null});
    expect(historicalValueAverage([],'2026-09-30')).toMatchObject({memberCount:0,sampleCount:0,dispatchCustomerValue:null});
  });
});
