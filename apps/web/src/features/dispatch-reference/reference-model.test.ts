import { expect, it } from 'vitest';
import { calculateReference, reliability, type Project } from './reference-model';
const project={parameters:{windows:[
  {month:1,rate:0.08,ticket:25000,repeatPerCustomer:300},
  {month:2,rate:0.04,ticket:15000,repeatPerCustomer:200},
]},backtest:{months:6,results:[{period:1,wape:0.4},{period:2,wape:0.5},{period:3,wape:0.4}]}} as Project;
it('computes two nonoverlapping money periods without adding repeat twice',()=>{
  const result=calculateReference(project,80)!;
  expect(result.windows[0].amount).toBe(160000);
  expect(result.windows[1].amount).toBe(48000);
  expect(result.total).toBe(208000);
  expect(result.repeatTotal).toBe(40000);
});
it('keeps empty/invalid input and unavailable parameters distinct from true zero',()=>{
  for(const n of [null,-1,1.5,NaN,Infinity,1000001])expect(calculateReference(project,n)).toBeNull();
  expect(calculateReference(project,0)?.total).toBe(0);
  expect(calculateReference(undefined,80)).toBeNull();
});
it('shows high variance or insufficient evidence rather than an accuracy guarantee',()=>{
  expect(reliability(project)).toContain('波动');
  expect(reliability({...project,backtest:{...project.backtest,months:1}})).toContain('不足');
});
