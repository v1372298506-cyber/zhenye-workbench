import { describe, expect, it } from 'vitest';
import { newcomerInfo } from './newcomer';

describe('newcomerInfo',()=>{
  it('uses Beijing calendar days and labels the whole first month as newcomer period',()=>{
    expect(newcomerInfo('2026-09-01T00:00:00.000Z','2026-09-08')).toMatchObject({isNewcomer:true,dayNumber:8,label:'新人 · 第二周'});
    expect(newcomerInfo('2026-09-01T00:00:00.000Z','2026-10-01')).toMatchObject({isNewcomer:false,dayNumber:31});
  });
});
