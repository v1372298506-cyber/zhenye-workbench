import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {api} from '../../api';
import {readHomeMetric} from './read-home-metric';

vi.mock('../../api',()=>({api:vi.fn()}));
beforeEach(()=>{vi.useFakeTimers();vi.mocked(api).mockReset();});
afterEach(()=>vi.useRealTimers());

it('recovers once from a transient failure and leaves permanent scope problems alone',async()=>{
  const path='/metrics/summary';
  const confirmed={syncStatus:'SUCCESS',values:{gmv:123}};
  vi.mocked(api).mockRejectedValueOnce(new TypeError('Network failed')).mockResolvedValueOnce(confirmed);
  const load=readHomeMetric(path);
  await vi.advanceTimersByTimeAsync(800);
  expect(await load).toBe(confirmed);
  expect(vi.mocked(api)).toHaveBeenCalledTimes(2);
  expect(vi.mocked(api)).toHaveBeenCalledWith(path,{dataLoadFeedback:false});

  const unbound={syncStatus:'STALE',warning:'未绑定 CRM 员工 ID'};
  vi.mocked(api).mockReset().mockResolvedValue(unbound);
  expect(await readHomeMetric(path)).toBe(unbound);
  expect(vi.mocked(api)).toHaveBeenCalledTimes(1);

  vi.mocked(api).mockReset().mockRejectedValue(Object.assign(new Error('Rate limited'),{status:429}));
  await expect(readHomeMetric(path)).rejects.toThrow('Rate limited');
  expect(vi.mocked(api)).toHaveBeenCalledTimes(1);
});

it('keeps the readable rows when the retry returns less information',async()=>{
  const partial={rows:[{syncStatus:'SUCCESS',values:{gmv:222}},{syncStatus:'STALE',warning:'开放平台查询正在排队，请稍后重试。'}]};
  vi.mocked(api).mockResolvedValueOnce(partial).mockResolvedValueOnce({rows:[{syncStatus:'STALE'}]});
  const load=readHomeMetric('/metrics/member-progress');
  await vi.advanceTimersByTimeAsync(800);
  expect(await load).toBe(partial);
  expect(vi.mocked(api)).toHaveBeenCalledTimes(2);
});

it('shows confirmed daily results without repeating a read for pending history',async()=>{
  const result={rows:[{firstDispatchCustomers:0,history:[{warning:'开放平台查询超时'}]}]};
  vi.mocked(api).mockResolvedValue(result);
  const load=readHomeMetric<typeof result>('/metrics/yesterday-lead-completion',undefined,
    data=>data.rows.some(row=>row.firstDispatchCustomers!=null));
  await vi.advanceTimersByTimeAsync(800);
  expect(await load).toBe(result);
  expect(vi.mocked(api)).toHaveBeenCalledTimes(1);
});

it('limits concurrent home reads and removes an obsolete queued request',async()=>{
  let release!:(value:unknown)=>void;
  const pending=new Promise(resolve=>{release=resolve;});
  const obsolete=new AbortController();
  vi.mocked(api).mockImplementation(()=>pending as ReturnType<typeof api>);
  const first=readHomeMetric('/metrics/summary');
  const second=readHomeMetric('/metrics/brand-summary');
  const ignored=readHomeMetric('/metrics/yesterday-lead-completion',obsolete.signal);
  const expectedAbort=expect(ignored).rejects.toMatchObject({name:'AbortError'});
  const third=readHomeMetric('/metrics/personal-dashboard');
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.mocked(api)).toHaveBeenCalledTimes(2);
  obsolete.abort();
  await expectedAbort;
  release({syncStatus:'SUCCESS'});
  await Promise.all([first,second,third]);
  expect(vi.mocked(api).mock.calls.map(([path])=>path))
    .toEqual(['/metrics/summary','/metrics/brand-summary','/metrics/personal-dashboard']);
});
