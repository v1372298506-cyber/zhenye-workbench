import {describe,expect,it} from 'vitest';
import {crmPriority,crmRoutePriority,withCrmPriority} from './crm-priority';

describe('CRM request priority',()=>{
  it('keeps concurrent and nested async contexts isolated',async()=>{
    const [reference,background]=await Promise.all([
      withCrmPriority('reference',async()=>{await Promise.resolve();return [crmPriority(),withCrmPriority('interactive',()=>crmPriority()),crmPriority()];}),
      withCrmPriority('background',async()=>{await Promise.resolve();return crmPriority();}),
    ]);
    expect(reference).toEqual(['reference','interactive','reference']);expect(background).toBe('background');expect(crmPriority()).toBe('interactive');
  });
  it('classifies optional analysis without demoting the personal page',()=>{
    expect(crmRoutePriority('/api/metrics/effectiveness')).toBe('reference');
    expect(crmRoutePriority('/metrics/brand-summary')).toBe('reference');
    expect(crmRoutePriority('/api/metrics/personal-dashboard')).toBe('interactive');
    expect(crmRoutePriority('/api/metrics/historical-dispatch-value')).toBe('interactive');
  });
});
