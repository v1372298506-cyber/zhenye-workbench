import {describe,expect,it} from 'vitest';
import {reportWriteError} from './report-date-policy';

describe('daily report date policy',()=>{
  it('allows an earlier date in the current month',()=>expect(reportWriteError('2026-09-06','2026-09-01')).toBeNull());
  it('requires a past date, while allowing yesterday across a month boundary',()=>{expect(reportWriteError('2026-09-06','2026-09-06')).toBe('YESTERDAY_OR_EARLIER_REQUIRED');expect(reportWriteError('2026-09-06','2026-08-31')).toBe('YESTERDAY_OR_EARLIER_REQUIRED');expect(reportWriteError('2026-09-06','2026-09-07')).toBe('YESTERDAY_OR_EARLIER_REQUIRED');expect(reportWriteError('2026-10-01','2026-09-30')).toBeNull();});
  it('locks approved historical reports',()=>expect(reportWriteError('2026-09-06','2026-09-01','APPROVED')).toBe('APPROVED_REPORT_LOCKED'));
});
