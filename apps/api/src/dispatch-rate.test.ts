import {expect,it} from 'vitest';
import {dispatchRateFacts} from './dispatch-rate';

it('uses the first-dispatch cohort without changing actual dispatch customers',()=>{
  const row={total_customers:102,dispatch_customers:108,filed_first_dispatch_customers:90,dispatch_rate_basis:'filed-and-first-dispatched-v1'};
  expect(dispatchRateFacts(row)).toEqual({filed_first_dispatch_customers:90,dispatch_rate:88.24});
  expect(row.dispatch_customers).toBe(108);
});
it('never falls back to an old count, a mismatched cohort or an invalid numerator',()=>{
  const base={total_customers:102,dispatch_customers:108,dispatch_rate_basis:'filed-and-first-dispatched-v1'};
  for(const count of [undefined,null,-1,103,1.1,NaN])expect(dispatchRateFacts({...base,filed_first_dispatch_customers:count})).toEqual({});
  expect(dispatchRateFacts({...base,filed_first_dispatch_customers:90,dispatch_rate_basis:'old'})).toEqual({});
  expect(dispatchRateFacts({...base,total_customers:0,filed_first_dispatch_customers:0})).toEqual({filed_first_dispatch_customers:0});
});
