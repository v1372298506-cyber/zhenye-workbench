import {describe,expect,it} from 'vitest';
import {reportWriteError} from './report-date-policy';

describe('daily report date policy',()=>{
  it('allows an earlier date in the current month',()=>expect(reportWriteError('2026-09-06','2026-09-01')).toBeNull());
  it('rejects previous months and future dates',()=>{expect(reportWriteError('2026-09-06','2026-08-31')).toBe('ONLY_CURRENT_MONTH_ALLOWED');expect(reportWriteError('2026-09-06','2026-09-07')).toBe('ONLY_CURRENT_MONTH_ALLOWED');});
  it('locks approved historical reports',()=>expect(reportWriteError('2026-09-06','2026-09-01','APPROVED')).toBe('APPROVED_REPORT_LOCKED'));
});
