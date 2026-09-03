import {it,expect} from 'vitest';
import {conversionMetrics,memberGoalState} from './member-metrics';
import {goalProgress} from './goal-progress';
it('requires leads and GMV, without requiring a dispatch target',()=>{
  const items=[goalProgress(20,100,20),goalProgress(8,undefined,20),goalProgress(2000,10000,20)];
  expect(memberGoalState(items)).toBe('ON_TRACK');
  expect(memberGoalState([items[0],items[1],goalProgress(0,10000,20)])).toBe('BEHIND');
  expect(memberGoalState([items[0],items[1],goalProgress(0,undefined,20)])).toBe('UNSET');
});
it('uses cohort deals for conversion and order count for average order amount',()=>{
  expect(conversionMetrics({total_customers:20,valid_leads:15,dispatch_customers:10,deal_customers:12,dispatch_deal_customers:4,deal_orders:15,gmv:30000})).toEqual({validRate:75,dispatchRate:50,dealRate:40,orderValue:2000});
  expect(conversionMetrics({total_customers:0,dispatch_customers:0,deal_orders:0}).orderValue).toBeUndefined();
});
