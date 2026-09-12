import { describe,it,expect } from 'vitest';
import { newcomerStatus, onboardingLeadTarget } from './onboarding-lead-target';

describe('onboarding lead target',()=>{
  const joinedAt='2026-09-01T00:00:00.000Z';
  it('keeps the first seven Beijing calendar days requirement-free',()=>{
    expect(onboardingLeadTarget(joinedAt,'2026-09-07')).toMatchObject({dayNumber:7,target:0,stage:'FIRST_WEEK'});
  });
  it('requires two valid leads on days eight through fourteen',()=>{
    expect(onboardingLeadTarget(joinedAt,'2026-09-08')).toMatchObject({dayNumber:8,target:2,stage:'SECOND_WEEK'});
    expect(onboardingLeadTarget(joinedAt,'2026-09-14')).toMatchObject({dayNumber:14,target:2,stage:'SECOND_WEEK'});
  });
  it('requires four valid leads from the third week onward',()=>{
    expect(onboardingLeadTarget(joinedAt,'2026-09-15')).toMatchObject({dayNumber:15,target:4,stage:'STEADY'});
  });
  it('keeps a visible newcomer identity through the first thirty days',()=>{
    expect(newcomerStatus(joinedAt,'2026-09-30')).toMatchObject({isNewcomer:true,dayNumber:30,label:'新人 · 成长期'});
    expect(newcomerStatus(joinedAt,'2026-10-01')).toMatchObject({isNewcomer:false,dayNumber:31});
  });
});
