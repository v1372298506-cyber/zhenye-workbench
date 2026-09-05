import {describe,expect,it} from 'vitest';
import {calculateDailyGuidance} from './daily-guidance';

describe('daily guidance',()=>{
  it('spreads the target remaining before today across remaining calendar days',()=>expect(calculateDailyGuidance(100,44,4,'2026-09-06')).toEqual({suggestedToday:3,remainingToday:0,remainingOperatingDays:25}));
  it('shows the gap when today is below the recommendation',()=>expect(calculateDailyGuidance(100,41,1,'2026-09-06')).toEqual({suggestedToday:3,remainingToday:2,remainingOperatingDays:25}));
  it('does not invent a recommendation without a target',()=>expect(calculateDailyGuidance(0,10,2,'2026-09-06').suggestedToday).toBe(0));
});
