import { describe,expect,it } from 'vitest';
import { alertLight } from './alert-status';

describe('alertLight',()=>{
  it('does not describe missing data as green',()=>expect(alertLight({followUpStatuses:[],alertLevels:[],dataComplete:false})).toBe('GRAY'));
  it('keeps red rule above a yellow follow-up',()=>expect(alertLight({followUpStatuses:['YELLOW'],alertLevels:['RED'],dataComplete:true})).toBe('RED'));
  it('keeps yellow above incomplete data',()=>expect(alertLight({followUpStatuses:[],alertLevels:['YELLOW'],dataComplete:false})).toBe('YELLOW'));
});
