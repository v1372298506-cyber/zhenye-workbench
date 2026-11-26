import {it,expect} from 'vitest';
import {comparisonMetrics} from './member-comparison';
it('keeps real zero, missing fields and unavailable summaries distinct',()=>{
 const base={syncStatus:'SUCCESS',values:{total_customers:0,valid_leads:0,dispatch_customers:0,gmv:0,deal_customers:0,deal_orders:0}} as any;
 expect(comparisonMetrics(base,0)).toMatchObject({totalCustomers:0,gmv:0,firstDispatchCustomers:null,wechatPassRate:null,arrivalCustomers:null,averageOrderValue:null,periodDispatchValue:null});
 expect(comparisonMetrics({...base,syncStatus:'STALE'},5).totalCustomers).toBeNull();
 expect(comparisonMetrics({...base,warning:'source unavailable'},5).gmv).toBeNull();
});
