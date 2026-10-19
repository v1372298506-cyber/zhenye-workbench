import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {scheduleBrandSummary} from './load-brand-summary';
beforeEach(()=>vi.useFakeTimers());afterEach(()=>vi.useRealTimers());
it('only the last rapid filter change starts a brand query',async()=>{
  const old=vi.fn(),current=vi.fn().mockResolvedValue(2),apply=vi.fn();
  const dispose=scheduleBrandSummary(old,apply,vi.fn(),vi.fn());await vi.advanceTimersByTimeAsync(100);dispose();
  const finish=scheduleBrandSummary(current,apply,vi.fn(),vi.fn());await vi.advanceTimersByTimeAsync(220);
  expect(old).not.toHaveBeenCalled();expect(current).toHaveBeenCalledTimes(1);expect(apply).toHaveBeenCalledWith(2);finish();
});
it('ignores an old in-flight response and aborts its browser request',async()=>{
  let resolve!:(value:number)=>void,signal!:AbortSignal;const apply=vi.fn(),failed=vi.fn(),settled=vi.fn();
  const dispose=scheduleBrandSummary(next=>{signal=next;return new Promise<number>(yes=>{resolve=yes;});},apply,failed,settled);
  await vi.advanceTimersByTimeAsync(220);dispose();resolve(1);await vi.advanceTimersByTimeAsync(1);
  expect(signal.aborted).toBe(true);expect(apply).not.toHaveBeenCalled();expect(failed).not.toHaveBeenCalled();expect(settled).not.toHaveBeenCalled();
});
