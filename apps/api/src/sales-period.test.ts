import {expect,it} from 'vitest';
import {salesPeriod} from './sales-period';
it('compares partial months to the same elapsed dates and full months to full months',()=>{
  expect(salesPeriod('2026-09-01','2026-09-03','2026-09-03').previousEnd).toBe('2026-08-03');
  expect(salesPeriod('2026-02-01','2026-02-28','2026-09-03').previousEnd).toBe('2026-01-31');
  expect(salesPeriod('2026-03-30','2026-03-31','2026-09-03').previousStart).toBe('2026-02-28');
  expect(()=>salesPeriod('2026-02-30','2026-03-01','2026-09-03')).toThrow();
  expect(()=>salesPeriod('2026-09-01','2026-09-04','2026-09-03')).toThrow();
});
