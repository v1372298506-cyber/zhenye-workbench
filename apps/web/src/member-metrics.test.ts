import {it,expect} from 'vitest';
import {conversionMetrics,memberGoalState} from './member-metrics';
import {goalProgress} from './goal-progress';
it('evaluates only configured dispatch and deal targets',()=>{
 expect(memberGoalState([goalProgress(8,10,20),goalProgress(2000,undefined,20)])).toBe('ON_TRACK');
 expect(memberGoalState([goalProgress(undefined,10,20),goalProgress(2000,10000,20)])).toBe('UNAVAILABLE');
 expect(memberGoalState([goalProgress(0,undefined,20),goalProgress(0,undefined,20)])).toBe('UNSET');
});
it('uses cohort deals for conversion and order count for average order amount',()=>{
  expect(conversionMetrics({total_customers:20,valid_leads:15,dispatch_customers:10,first_dispatch_customers:8,deal_customers:12,dispatch_deal_customers:4,deal_orders:15,gmv:30000})).toEqual({validRate:75,dispatchRate:40,dealRate:40,orderValue:2000});
  expect(conversionMetrics({total_customers:0,dispatch_customers:0,deal_orders:0}).orderValue).toBeUndefined();
});

it('keeps cross-period dispatch counts out of the dispatch rate and preserves deal conversion',()=>{
  const values={total_customers:102,dispatch_customers:108,first_dispatch_customers:90,dispatch_deal_customers:3};
  expect(conversionMetrics(values).dispatchRate).toBeCloseTo(88.235294);
  expect(conversionMetrics(values).dealRate).toBeCloseTo(3/108*100);
  expect(conversionMetrics({total_customers:102,dispatch_customers:108,dispatch_rate:105.88}).dispatchRate).toBeUndefined();
});
it('uses the numerator and denominator from the same rate snapshot',()=>{
  expect(conversionMetrics({total_customers:100,rate_total_customers:102,first_dispatch_customers:68}).dispatchRate).toBeCloseTo(68/102*100);
  expect(conversionMetrics({total_customers:100,rate_total_customers:undefined,first_dispatch_customers:68} as any).dispatchRate).toBeUndefined();
});
