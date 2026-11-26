import {expect,it} from 'vitest';
import {onboardingDispatchTarget,dailyDispatchGoal} from './onboarding-lead-target';
it('switches daily requirements on Beijing days 15 and 22 for every brand',()=>{
 const joined='2026-11-01T00:00:00+08:00';
 for(const [date,target] of [['2026-11-14',0],['2026-11-15',2],['2026-11-21',2],['2026-11-22',3],['2026-11-29',3],['2026-12-20',3]] as const)expect(onboardingDispatchTarget(joined,date).target).toBe(target);
});
it('never applies legacy lead targets, prefers exact dispatch dates to long-term',()=>{
 const goals=[{userId:'a',date:'2026-11-22',target:99},{userId:'a',date:'LONG_TERM',metricCode:'valid_leads',target:80},{userId:'a',date:'LONG_TERM',metricCode:'first_dispatch_customers',target:5},{userId:'a',date:'2026-11-22',metricCode:'first_dispatch_customers',target:6}];
 expect(dailyDispatchGoal(goals,'a','2026-11-22')?.target).toBe(6);
 expect(dailyDispatchGoal(goals,'a','2026-11-23')?.target).toBe(5);
 expect(dailyDispatchGoal(goals.slice(0,2),'a','2026-11-22')).toBeUndefined();
});
