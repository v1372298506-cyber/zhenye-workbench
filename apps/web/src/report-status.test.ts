import {describe,expect,it} from 'vitest';
import {submissionTiming} from './report-status';

describe('report submission timing',()=>{
  it('allows the next Beijing calendar day for yesterday reporting',()=>expect(submissionTiming('2026-09-01T15:59:59.000Z','2026-09-01')).toBe('ON_TIME'));
  it('marks submission after the following Beijing day as late',()=>expect(submissionTiming('2026-09-02T16:00:00.000Z','2026-09-01')).toBe('LATE'));
});
