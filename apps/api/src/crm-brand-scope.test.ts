import { describe, expect, it } from 'vitest';
import { brandForMember, brandForMembers, brandForTeam } from './crm-brand-scope';

const teams=[{id:'zhenyan-team',brand:'ZHENYAN'},{id:'yemei-team',brand:'YEMEI'}];

describe('CRM brand scope',()=>{
  it('keeps a YEMEI member inside YEMEI CRM channels',()=>{
    expect(brandForMember(teams,{teamId:'yemei-team'})).toBe('YEMEI');
    expect(brandForTeam(teams,'zhenyan-team')).toBe('ZHENYAN');
  });
  it('uses ALL only for a deliberate cross-brand aggregate',()=>{
    expect(brandForMembers(teams,[{teamId:'yemei-team'}])).toBe('YEMEI');
    expect(brandForMembers(teams,[{teamId:'zhenyan-team'},{teamId:'yemei-team'}])).toBe('ALL');
  });
});
