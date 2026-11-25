import {expect,it} from 'vitest';
import {dispatchRateFacts} from './dispatch-rate';

it('uses the first-dispatch cohort without changing actual dispatch customers',()=>{
  const row={total_customers:102,dispatch_customers:108,first_dispatch_customers:90,dispatch_rate_basis:'first-dispatched-v2'};
  expect(dispatchRateFacts(row)).toEqual({first_dispatch_customers:90,rate_total_customers:102,dispatch_rate:88.24});
  expect(row.dispatch_customers).toBe(108);
});
it('never falls back to an old count, a mismatched cohort or an invalid numerator',()=>{
  const base={total_customers:102,dispatch_customers:108,dispatch_rate_basis:'first-dispatched-v2'};
  for(const count of [undefined,null,-1,1.1,NaN])expect(dispatchRateFacts({...base,first_dispatch_customers:count})).toEqual({});
  expect(dispatchRateFacts({...base,first_dispatch_customers:90,dispatch_rate_basis:'old'})).toEqual({});
  expect(dispatchRateFacts({...base,total_customers:0,first_dispatch_customers:0})).toEqual({first_dispatch_customers:0,rate_total_customers:0});
});

it('includes first-time dispatches of old customers even when the ratio exceeds 100 percent',()=>{
  expect(dispatchRateFacts({total_customers:102,first_dispatch_customers:68,dispatch_rate_basis:'first-dispatched-v2'})).toEqual({first_dispatch_customers:68,rate_total_customers:102,dispatch_rate:66.67});
  expect(dispatchRateFacts({total_customers:10,first_dispatch_customers:12,dispatch_rate_basis:'first-dispatched-v2'}).dispatch_rate).toBe(120);
});

it('keeps unavailable funnel facts absent and accepts confirmed zero independently',async()=>{
  const {funnelFacts}=await import('./dispatch-rate');
  expect(funnelFacts({wechat_passed_customers:0,arrival_customers:null,wechat_pass_rate:0})).toEqual({wechat_passed_customers:0,wechat_pass_rate:0});
  expect(funnelFacts({arrival_customers:-1,wechat_pass_rate:NaN})).toEqual({});
});

it('uses the denominator returned with the numerator, keeping the main count unchanged',()=>{
  const row={total_customers:100,first_dispatch_customers:68,dispatch_rate_total_customers:102,dispatch_rate_basis:'first-dispatched-v2'};
  expect(dispatchRateFacts(row)).toEqual({first_dispatch_customers:68,rate_total_customers:102,dispatch_rate:66.67});
  expect(row.total_customers).toBe(100);
  expect(dispatchRateFacts({...row,dispatch_rate_total_customers:null})).toEqual({first_dispatch_customers:68});
});
