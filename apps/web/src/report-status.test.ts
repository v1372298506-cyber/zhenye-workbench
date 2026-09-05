import {describe,expect,it} from 'vitest';
import {submissionTiming} from './report-status';

describe('report submission timing',()=>{
  it('uses Beijing date for on-time submission',()=>expect(submissionTiming('2026-09-01T15:59:59.000Z','2026-09-01')).toBe('ON_TIME'));
  it('marks submission after the data date as late',()=>expect(submissionTiming('2026-09-01T16:00:00.000Z','2026-09-01')).toBe('LATE'));
});
