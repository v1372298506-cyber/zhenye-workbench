import {expect,it} from 'vitest';
import {dispatchRateFacts} from './dispatch-rate';

it('uses the first-dispatch cohort without changing actual dispatch customers',()=>{
  const row={total_customers:102,dispatch_customers:108,first_dispatch_customers:90,dispatch_rate_basis:'first-dispatched-v2'};
  expect(dispatchRateFacts(row)).toEqual({first_dispatch_customers:90,dispatch_rate:88.24});
  expect(row.dispatch_customers).toBe(108);
});
it('never falls back to an old count, a mismatched cohort or an invalid numerator',()=>{
  const base={total_customers:102,dispatch_customers:108,dispatch_rate_basis:'first-dispatched-v2'};
  for(const count of [undefined,null,-1,1.1,NaN])expect(dispatchRateFacts({...base,first_dispatch_customers:count})).toEqual({});
  expect(dispatchRateFacts({...base,first_dispatch_customers:90,dispatch_rate_basis:'old'})).toEqual({});
  expect(dispatchRateFacts({...base,total_customers:0,first_dispatch_customers:0})).toEqual({first_dispatch_customers:0});
});

it('includes first-time dispatches of old customers even when the ratio exceeds 100 percent',()=>{
  expect(dispatchRateFacts({total_customers:102,first_dispatch_customers:68,dispatch_rate_basis:'first-dispatched-v2'})).toEqual({first_dispatch_customers:68,dispatch_rate:66.67});
  expect(dispatchRateFacts({total_customers:10,first_dispatch_customers:12,dispatch_rate_basis:'first-dispatched-v2'}).dispatch_rate).toBe(120);
});
