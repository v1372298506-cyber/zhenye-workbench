import { describe,expect,it } from 'vitest';
import { alertLight,nextTrendState } from './alert-status';

describe('alertLight',()=>{
  it('does not describe missing data as green',()=>expect(alertLight({followUpStatuses:[],alertLevels:[],dataComplete:false})).toBe('GRAY'));
  it('shows an active follow-up as yellow while it is not overdue',()=>expect(alertLight({followUpStatuses:['YELLOW'],alertLevels:['RED'],dataComplete:true})).toBe('YELLOW'));
  it('keeps yellow above incomplete data',()=>expect(alertLight({followUpStatuses:[],alertLevels:['YELLOW'],dataComplete:false})).toBe('YELLOW'));
});
describe('nextTrendState',()=>{
  it('observes once, warns twice and turns red three times',()=>{const first=nextTrendState(undefined,{date:'2026-09-01',abnormal:true,severe:false});const second=nextTrendState({...first,sourceDate:'2026-09-01'},{date:'2026-09-02',abnormal:true,severe:false});const third=nextTrendState({...second,sourceDate:'2026-09-02'},{date:'2026-09-03',abnormal:true,severe:false});expect([first.status,second.status,third.status]).toEqual(['OBSERVING','YELLOW','RED']);});
  it('requires two healthy days to recover',()=>{const first=nextTrendState({status:'RED',sourceDate:'2026-09-01',consecutiveAbnormal:3,consecutiveRecovery:0},{date:'2026-09-02',abnormal:false,severe:false});const second=nextTrendState({...first,sourceDate:'2026-09-02'},{date:'2026-09-03',abnormal:false,severe:false});expect([first.status,second.status]).toEqual(['RECOVERING','GREEN']);});
  it('makes a severe miss red immediately',()=>expect(nextTrendState(undefined,{date:'2026-09-01',abnormal:true,severe:true}).status).toBe('RED'));
});
