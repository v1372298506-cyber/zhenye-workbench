import { describe, expect, it } from 'vitest';
import { historicalDispatchCacheId, historicalDispatchCustomerValue } from './historical-dispatch-value';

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
});
