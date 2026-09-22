import { describe, expect, it } from 'vitest';
import { loadReferenceModel, validateReferenceModel, type Metrics, type ReferenceModel } from './model';
import { DispatchReferenceController } from './api';
import type { WorkbenchStore } from '../store';

const metrics = (): Metrics => ({ samples:100, buyers60:10, repeatBuyers60:3, repeatRate60:0.3,
  meanCycleDays:16, medianCycleDays:20, windows:[
    {month:1,buyers:8,amount:200000,rate:0.08,ticket:25000,perCustomer:2000,repeatAmount:30000,repeatPerCustomer:300},
    {month:2,buyers:4,amount:60000,rate:0.04,ticket:15000,perCustomer:600,repeatAmount:20000,repeatPerCustomer:200},
  ] });
const fixture = (): ReferenceModel => ({ schemaVersion:1,brand:'ZHENYAN',trainingStart:'2025-09-01',cutoffExclusive:'2026-09-01',
  generatedAt:'2026-09-22T01:00:00Z',modelVersion:'test',timeBasis:'create_time',repeatDefinition:'test',
  validation:{passed:true,unmappedSamples:0,backtestNote:'test'},projects:[
    {id:'parent:微整注射',name:'微整注射',parent:'微整注射',level:'PARENT',source:'SELF',sourceName:'微整注射',
      observed:metrics(),parameters:metrics(),backtest:{months:0,results:[1,2,3].map(period=>({period,wape:null,bias:null}))}},
  ] });

describe('fixed model validation', () => {
  it('validates exact amount/rate arithmetic including repeat', () => {
    expect(validateReferenceModel(fixture()).projects[0].parameters?.windows[1].amount).toBe(60000);
  });
  it('rejects corrupt data and incompatible brand instead of silently returning money', () => {
    for (const mutate of [
      (m:ReferenceModel) => { m.projects[0].parameters!.windows[0].ticket = 1; },
      (m:ReferenceModel) => { m.projects[0].observed.repeatBuyers60 = 20; },
      (m:ReferenceModel) => { m.validation.passed=false; },
      (m:ReferenceModel) => { m.trainingStart='2024-09-01'; },
    ]) { const m=fixture();mutate(m);expect(()=>validateReferenceModel(m)).toThrow(); }
    expect(()=>validateReferenceModel({...fixture(),brand:'YEMEI'})).toThrow();
    expect(()=>validateReferenceModel({...fixture(),projects:[...fixture().projects,...fixture().projects]})).toThrow();
  });
  it('missing model stays unavailable, not a zero forecast',()=>{
    expect(loadReferenceModel('/tmp/nonexistent-dispatch-reference-model.json')).toMatchObject({available:false,model:null});
  });
});

describe('reference endpoint access',()=>{
  const controller= new DispatchReferenceController({ members:[
    {id:'y',active:true,role:'OPERATOR',teamId:'yt',permissions:['DISPATCH_REFERENCE']},
    {id:'z',active:true,role:'OPERATOR',teamId:'zt',permissions:[]},
    {id:'inactive',active:false,role:'SUPER_ADMIN'},
    {id:'missing-team',active:true,role:'MANAGER',teamId:'missing',permissions:['DISPATCH_REFERENCE']},
    {id:'y-admin',active:true,role:'YEMEI_ADMIN',permissions:['DISPATCH_REFERENCE']},
    {id:'z-admin',active:true,role:'ZHENYAN_ADMIN'},
    {id:'super',active:true,role:'SUPER_ADMIN'},
    {id:'allowed',active:true,role:'OPERATOR',teamId:'zt',permissions:['DISPATCH_REFERENCE']},
  ], teams:[{id:'yt',brand:'YEMEI'},{id:'zt',brand:'ZHENYAN'}] } as unknown as WorkbenchStore);
  it('rejects missing and inactive identities',()=>{
    expect(controller.referenceModel()).toEqual({error:'UNAUTHENTICATED'});
    expect(controller.referenceModel('inactive')).toEqual({error:'UNAUTHENTICATED'});
  });
  it('rejects cross-brand and missing module permission',()=>{
    expect(controller.referenceModel('y')).toEqual({error:'NOT_FOUND'});
    expect(controller.referenceModel('z')).toEqual({error:'FORBIDDEN'});
    expect(controller.referenceModel('missing-team')).toEqual({error:'NOT_FOUND'});
    expect(controller.referenceModel('y-admin')).toEqual({error:'NOT_FOUND'});
  });
  it('allows only authorised scoped members and admins to read the snapshot',()=>{
    for(const id of ['allowed','z-admin','super']) expect(controller.referenceModel(id)).not.toHaveProperty('error');
  });
});
