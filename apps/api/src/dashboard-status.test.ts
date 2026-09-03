import { describe,it,expect } from 'vitest';
import { teamConversion,memberLight,followUpAchieved } from './dashboard-status';

describe('manager dashboard status',()=>{
  it('excludes unreported customers from the conversion denominator and numerator',()=>{
    const reported={privateMessages:100,totalCustomers:6,reportUpdatedAt:'2026-09-02',syncStatus:'SUCCESS'};
    expect(teamConversion([reported,...[8,7,5].map(totalCustomers=>({...reported,privateMessages:0,totalCustomers,reportUpdatedAt:null}))])).toEqual({rate:6,count:1});
    expect(teamConversion([reported,{...reported,privateMessages:50,totalCustomers:10}]).rate).toBe(10.67);
    expect(teamConversion([{...reported,syncStatus:'STALE'}])).toEqual({rate:0,count:0});
  });
  it('keeps completed follow-ups green despite improvement suggestions, but prioritizes unfinished goals',()=>{
    expect(memberLight([{status:'GREEN'}],true)).toBe('GREEN');
    expect(memberLight([{status:'GREEN'},{status:'YELLOW'}],false)).toBe('YELLOW');
    expect(memberLight([{status:'GREEN'},{status:'RED'}],false)).toBe('RED');
    expect(memberLight([],true)).toBe('YELLOW');
  });
  it('preserves completed goals on later days and does not approve using unavailable data',()=>{
    const goal={status:'YELLOW',resolvedAt:null,submissionStatus:null,targetValue:3};
    expect(followUpAchieved(goal,100,true)).toBe(true);
    expect(followUpAchieved(goal,100,false)).toBe(false);
    expect(followUpAchieved({...goal,status:'GREEN',resolvedAt:'2026-09-03'},0,false)).toBe(true);
    expect(followUpAchieved({...goal,submissionStatus:'REJECTED'},100,true)).toBe(false);
  });
});
