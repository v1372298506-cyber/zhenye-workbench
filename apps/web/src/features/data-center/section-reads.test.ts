import {describe,expect,it,vi} from 'vitest';
import {SectionReads} from './section-reads';
const deferred=<T>()=>{let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const callbacks=()=>({start:vi.fn(),apply:vi.fn(),failed:vi.fn(),settled:vi.fn()});
describe('independent data-center modules',()=>{
  it('publishes week while month is still pending',async()=>{
    const reads=new SectionReads(),slow=deferred<number>(),month=callbacks(),week=callbacks();
    const monthly=reads.run('month',()=>slow.promise,month);await reads.run('week',async()=>7,week);
    expect(week.apply).toHaveBeenCalledWith(7);expect(month.apply).not.toHaveBeenCalled();expect(month.settled).not.toHaveBeenCalled();
    slow.resolve(18);await monthly;expect(month.apply).toHaveBeenCalledWith(18);
  });
  it('retrying projects never cancels or restarts sibling reads',async()=>{
    const reads=new SectionReads(),slow=deferred<number>(),week=callbacks(),project=callbacks();let signal!:AbortSignal;
    const pending=reads.run('week',next=>{signal=next;return slow.promise;},week);
    await reads.run('projects',async()=>{throw Error('temporary');},project);
    await reads.run('projects',async()=>3,project);
    expect(signal.aborted).toBe(false);expect(week.start).toHaveBeenCalledTimes(1);expect(project.start).toHaveBeenCalledTimes(2);expect(project.failed).toHaveBeenCalledTimes(1);expect(project.apply).toHaveBeenCalledWith(3);
    slow.resolve(7);await pending;
  });
  it('double clicking one pending module does not submit twice',async()=>{
    const reads=new SectionReads(),slow=deferred<number>(),read=vi.fn(()=>slow.promise),callback=callbacks();
    const first=reads.run('projects',read,callback),second=reads.run('projects',read,callback);
    expect(first).toBe(second);slow.resolve(1);await first;expect(read).toHaveBeenCalledTimes(1);expect(callback.start).toHaveBeenCalledTimes(1);
  });
  it('discards previous-scope responses even when the transport ignores abort',async()=>{
    const reads=new SectionReads(),old=deferred<number>(),previous=callbacks(),next=callbacks();let signal!:AbortSignal;
    const pending=reads.run('summary',value=>{signal=value;return old.promise;},previous);await Promise.resolve();
    reads.reset();await reads.run('summary',async()=>9,next);old.resolve(1);await pending;
    expect(signal.aborted).toBe(true);expect(previous.apply).not.toHaveBeenCalled();expect(previous.settled).not.toHaveBeenCalled();expect(next.apply).toHaveBeenCalledExactlyOnceWith(9);
  });
  it('does not start queued work after a scope is invalidated',async()=>{
    const reads=new SectionReads(),read=vi.fn(),callback=callbacks();const pending=reads.run('rows',read,callback);reads.reset();await pending;
    expect(read).not.toHaveBeenCalled();expect(callback.apply).not.toHaveBeenCalled();expect(callback.failed).not.toHaveBeenCalled();
  });
});
