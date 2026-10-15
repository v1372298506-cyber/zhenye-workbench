import {describe,expect,it,vi} from 'vitest';
import {loadIndependent,transientReads} from './loading';

const deferred=<T,>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(yes=>{resolve=yes;});return {promise,resolve};};
describe('independent scoped reads',()=>{
  it('renders a quick module before a slow module finishes and isolates failures',async()=>{
    const slow=deferred<string>(),applied:string[]=[],failed=vi.fn();
    const run=loadIndependent([{key:'slow',read:()=>slow.promise,apply:value=>applied.push(value)},{key:'fast',read:async()=>'fast',apply:value=>applied.push(value)},{key:'failed',read:async()=>{throw Error('temporary');},apply:()=>{},failed}],()=>true,2);
    await vi.waitFor(()=>expect(applied).toEqual(['fast']));
    expect(failed).toHaveBeenCalledTimes(1);
    slow.resolve('slow');await run;expect(applied).toEqual(['fast','slow']);
  });
  it('drops a stale response and never starts its queued requests after a date/identity change',async()=>{
    const first=deferred<number>(),apply=vi.fn(),queued=vi.fn();let current=true;
    const run=loadIndependent([{key:'first',read:()=>first.promise,apply},{key:'queued',read:queued,apply}],()=>current,1);
    current=false;first.resolve(4);await run;
    expect(apply).not.toHaveBeenCalled();expect(queued).not.toHaveBeenCalled();
  });
  it('shares pending reads only, including rejection cleanup and identity separation',async()=>{
    const pending=transientReads(),first=deferred<number>(),read=vi.fn(()=>first.promise);
    const a=pending('account-a',read),b=pending('account-a',read),other=pending('account-b',async()=>9);
    expect(a).toBe(b);expect(await other).toBe(9);
    first.resolve(2);expect(await a).toBe(2);expect(read).toHaveBeenCalledTimes(1);
    expect(await pending('account-a',async()=>3)).toBe(3);
    await expect(pending('failed',async()=>{throw Error('temporary');})).rejects.toThrow('temporary');
    expect(await pending('failed',async()=>5)).toBe(5);
  });
});
