import {afterEach,describe,expect,it,vi} from 'vitest';
import {startRefreshLoop} from './refresh-schedule';

afterEach(()=>vi.useRealTimers());
describe('automatic refresh phases',()=>{
  const setup=(key='member:home')=>{
    vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-27T12:00:00Z'));
    let at=Date.now(),visible=true;const times:number[]=[];
    const refresh=vi.fn(async()=>{times.push(Date.now());at=Date.now();});
    const stop=startRefreshLoop({key,intervalMs:300000,lastCompletedAt:()=>at,refresh,visible:()=>visible});
    return {refresh,times,stop,setAt:(value:number)=>{at=value;},hide:()=>{visible=false;},show:()=>{visible=true;}};
  };
  it('keeps first load with the caller and spreads the first automatic refresh within five minutes',async()=>{
    const first=setup('a'),initial=Date.now();
    expect(first.refresh).not.toHaveBeenCalled();await vi.advanceTimersByTimeAsync(269999);expect(first.refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30001);expect(first.refresh).toHaveBeenCalledTimes(1);
    expect(first.times[0]-initial).toBeGreaterThanOrEqual(270000);expect(first.times[0]-initial).toBeLessThanOrEqual(300000);first.stop();
    const second=setup('b');await vi.advanceTimersByTimeAsync(300000);expect(second.times[0]).not.toBe(first.times[0]);second.stop();
  });
  it('uses the original interval after automatic completion and stops on navigation',async()=>{
    const state=setup();await vi.advanceTimersByTimeAsync(300000);expect(state.times).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(state.times[0]+300000-Date.now()-1);expect(state.times).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);expect(state.times[1]-state.times[0]).toBe(300000);
    state.stop();await vi.advanceTimersByTimeAsync(900000);expect(state.times).toHaveLength(2);
  });
  it('reschedules after manual completion and does not refresh hidden pages',async()=>{
    const state=setup();await vi.advanceTimersByTimeAsync(200000);state.setAt(Date.now());
    await vi.advanceTimersByTimeAsync(100000);expect(state.refresh).not.toHaveBeenCalled();
    state.hide();await vi.advanceTimersByTimeAsync(300000);expect(state.refresh).not.toHaveBeenCalled();
    state.show();await vi.advanceTimersByTimeAsync(30000);expect(state.refresh).toHaveBeenCalledTimes(1);state.stop();
  });
  it('never overlaps delayed refreshes and stops scheduling after an in-flight refresh completes',async()=>{
    vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-27T12:00:00Z'));let at=Date.now(),finish!:()=>void;
    const refresh=vi.fn(()=>new Promise<void>(resolve=>{finish=()=>{at=Date.now();resolve();};}));
    const stop=startRefreshLoop({key:'slow',intervalMs:300000,lastCompletedAt:()=>at,refresh,visible:()=>true});
    await vi.advanceTimersByTimeAsync(900000);expect(refresh).toHaveBeenCalledTimes(1);stop();finish();await vi.advanceTimersByTimeAsync(900000);expect(refresh).toHaveBeenCalledTimes(1);
  });
});
