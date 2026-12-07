import {it,expect} from 'vitest';
import {comparisonMetrics} from './member-comparison';
it('keeps real zero, missing fields and unavailable summaries distinct',()=>{
 const base={syncStatus:'SUCCESS',values:{total_customers:0,valid_leads:0,dispatch_customers:0,gmv:0,deal_customers:0,deal_orders:0}} as any;
 expect(comparisonMetrics(base,0)).toMatchObject({totalCustomers:0,gmv:0,firstDispatchCustomers:null,wechatPassRate:null,arrivalCustomers:null,averageOrderValue:null,actualDispatchCustomers:0});
 expect(comparisonMetrics({...base,syncStatus:'STALE'},5).totalCustomers).toBeNull();
 expect(comparisonMetrics({...base,warning:'source unavailable'},5).gmv).toBeNull();
});

it('exposes the actual dispatch denominator and leaves period value to the filing breakdown',()=>{
 const values={gmv:122531,dispatch_customers:117,first_dispatch_customers:90,deal_customers:7};
 const summary={syncStatus:'SUCCESS',values} as any;
 const comparison=comparisonMetrics(summary,0);
 expect(comparison).toMatchObject({gmv:122531,firstDispatchCustomers:90,actualDispatchCustomers:117});
 expect(comparison).not.toHaveProperty('periodDispatchValue');
});
