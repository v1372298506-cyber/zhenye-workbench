import { expect, it } from 'vitest';
import { buyerSignal, calculateReference, reliability, reliabilityProfile, type Project } from './reference-model';
const project={source:'SELF',observed:{samples:500,buyers60:50},parameters:{samples:500,buyers60:50,windows:[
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
  expect(reliability({...project,backtest:{months:6,results:[{period:1,wape:.6,bias:0},{period:2,wape:.6,bias:0},{period:3,wape:.6,bias:0}]}})).toContain('方向');
  expect(reliability({...project,backtest:{...project.backtest,months:1}})).toContain('方向');
});
it('uses three evidence tiers and does not give child fallback a false amount prediction',()=>{
  const observed={...project.observed, samples:500, buyers60:50};
  expect(reliabilityProfile({...project,observed,source:'SELF',backtest:{months:6,results:[{period:1,wape:.6,bias:0},{period:2,wape:.6,bias:0},{period:3,wape:.6,bias:0}]}})).toMatchObject({tier:'DIRECTIONAL'});
  expect(reliabilityProfile({...project,observed,source:'SELF',backtest:{months:6,results:[{period:1,wape:.2,bias:0},{period:2,wape:.2,bias:0},{period:3,wape:.2,bias:0}]}})).toMatchObject({tier:'REFERENCE'});
  expect(reliabilityProfile({...project,observed,source:'PARENT'})).toMatchObject({tier:'INSUFFICIENT'});
});
it('turns a low-volume amount into a readable buyer signal',()=>{
  const signal=buyerSignal({...project,parameters:{...project.parameters!,samples:100,buyers60:2,windows:[
    {month:1,buyers:1,amount:30000,ticket:30000,rate:.01,perCustomer:300,repeatAmount:0,repeatPerCustomer:0},
    {month:2,buyers:1,amount:50000,ticket:50000,rate:.01,perCustomer:500,repeatAmount:0,repeatPerCustomer:0},
  ]}},10)!;
  expect(signal.expectedBuyers60).toBe(.2);
  expect(signal.customersForOneBuyer).toBe(50);
  expect(signal.ticketLow).toBe(30000);
  expect(signal.ticketHigh).toBe(50000);
});
