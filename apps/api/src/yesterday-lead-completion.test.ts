import { describe,it,expect } from 'vitest';
import { yesterdayLeadCompletion } from './yesterday-lead-completion';

const day=(date:string,validLeads:number|null,reliable=true,target=4)=>({date,validLeads,reliable,target});

describe('yesterday lead completion',()=>{
  it('marks a member complete once yesterday reaches the unified target',()=>{
    expect(yesterdayLeadCompletion([day('2026-09-10',4),day('2026-09-09',0)])).toEqual({status:'COMPLETED',missing:0,consecutiveMissedDays:0});
  });
  it('counts consecutive reliable below-target days from yesterday backwards',()=>{
    expect(yesterdayLeadCompletion([day('2026-09-10',3),day('2026-09-09',2),day('2026-09-08',0),day('2026-09-07',4)])).toEqual({status:'BELOW_TARGET',missing:1,consecutiveMissedDays:3});
  });
  it('does not treat a CRM-unavailable prior day as an uncompleted day',()=>{
    expect(yesterdayLeadCompletion([day('2026-09-10',1),day('2026-09-09',null,false)])).toEqual({status:'BELOW_TARGET',missing:3,consecutiveMissedDays:null});
  });
  it('does not create a missing streak during the first-week adaptation period',()=>{
    expect(yesterdayLeadCompletion([day('2026-09-10',0,true,0)])).toEqual({status:'NOT_REQUIRED',missing:0,consecutiveMissedDays:0});
  });
  it('marks an arranged vacation as on leave and excludes it from a missing streak',()=>{
    expect(yesterdayLeadCompletion([{...day('2026-09-10',0),onLeave:true}])).toEqual({status:'ON_LEAVE',missing:0,consecutiveMissedDays:0});
    expect(yesterdayLeadCompletion([day('2026-09-10',1),{...day('2026-09-09',0),onLeave:true}])).toEqual({status:'BELOW_TARGET',missing:3,consecutiveMissedDays:1});
  });
});
