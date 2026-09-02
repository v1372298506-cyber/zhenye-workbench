import { describe, expect, it } from 'vitest';
import { goalProgress, monthPace } from './goal-progress';

describe('monthly goal pacing', () => {
  it('counts inclusive Beijing calendar days and clamps past/future months', () => {
    expect(monthPace('2026-09', '2026-09-03')).toEqual({ days: 30, elapsed: 3, remaining: 27, percent: 10 });
    expect(monthPace('2026-08', '2026-09-03').percent).toBe(100);
    expect(monthPace('2026-10', '2026-09-03').percent).toBe(0);
    expect(monthPace('2028-02', '2028-02-29').days).toBe(29);
  });
  it('never treats missing targets or unavailable CRM data as falling behind', () => {
    expect(goalProgress(0, undefined, 50).state).toBe('UNSET');
    expect(goalProgress(0, 0, 50).state).toBe('UNSET');
    expect(goalProgress(undefined, 100, 50).state).toBe('UNAVAILABLE');
    expect(goalProgress(0, 100, 50, false).state).toBe('UNAVAILABLE');
  });
  it('uses exact values for completion and a disclosed five point pace tolerance', () => {
    expect(goalProgress(99.99, 100, 100).state).toBe('BEHIND');
    expect(goalProgress(120, 100, 50).state).toBe('DONE');
    expect(goalProgress(60, 100, 50).state).toBe('AHEAD');
    expect(goalProgress(48, 100, 50).state).toBe('ON_TRACK');
    expect(goalProgress(40, 100, 50).state).toBe('BEHIND');
    expect(goalProgress(0, 100, 0).state).toBe('NOT_STARTED');
  });
});
