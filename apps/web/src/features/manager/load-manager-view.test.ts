import {describe,expect,it,vi} from 'vitest';
import {api} from '../../api';
import {loadManagerView} from './load-manager-view';
vi.mock('../../api',()=>({api:vi.fn()}));
describe('manager independent records and assessment',()=>{
  it('publishes records before delayed assessments and requests an equal date once',async()=>{
    let finish!:(value:unknown)=>void;const slow=new Promise(yes=>{finish=yes;}),records=vi.fn(),dashboard=vi.fn(),failed=vi.fn();
    vi.mocked(api).mockImplementation(path=>path.includes('/records')?Promise.resolve({recordsOnly:true}) as any:slow as any);
    const run=loadManagerView(['2026-10-14','2026-10-14'],()=>true,{records,dashboard,failed});
    await vi.waitFor(()=>expect(records).toHaveBeenCalledTimes(1));expect(dashboard).not.toHaveBeenCalled();
    expect(vi.mocked(api).mock.calls).toHaveLength(2);
    expect(vi.mocked(api).mock.calls[1]).toEqual(['/metrics/manager-dashboard?date=2026-10-14',{dataLoadFeedback:false}]);
    finish({rows:[]});await run;expect(dashboard).toHaveBeenCalledTimes(1);
  });
  it('keeps records visible on assessment failure and ignores obsolete date results',async()=>{
    const records=vi.fn(),dashboard=vi.fn(),failed=vi.fn();
    vi.mocked(api).mockReset().mockImplementation(path=>path.includes('/records')?Promise.resolve({recordsOnly:true}) as any:Promise.reject(Error('temporary')));
    await loadManagerView(['2026-10-14'],()=>true,{records,dashboard,failed});expect(records).toHaveBeenCalledTimes(1);expect(failed).toHaveBeenCalledTimes(1);expect(dashboard).not.toHaveBeenCalled();
    records.mockClear();failed.mockClear();await loadManagerView(['2026-10-13'],()=>false,{records,dashboard,failed});expect(records).not.toHaveBeenCalled();expect(failed).not.toHaveBeenCalled();
  });
});
