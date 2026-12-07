import {useEffect,useRef,useState,type RefObject} from 'react';
import {api} from '../../api';

export const comparisonPageSize = 10;

// The gateway reserves two lanes for these detail reads. Work in that order
// and discard queued requests when the user changes scope or leaves the tab.
export function createComparisonDetailQueue() {
  const waiting: Array<() => void> = [];
  let running = 0;
  return function enqueue<T>(read: () => Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise<T>((resolve,reject) => {
      const cancel = () => {
        const index = waiting.indexOf(start);
        if (index >= 0) waiting.splice(index,1);
        reject(signal.reason);
      };
      const start = () => {
        signal.removeEventListener('abort',cancel);
        if (signal.aborted) {
          reject(signal.reason);
          waiting.shift()?.();
          return;
        }
        running++;
        void Promise.resolve().then(() => {
          signal.throwIfAborted();
          return read();
        }).then(resolve,reject).finally(() => {
          running--;
          waiting.shift()?.();
        });
      };
      if (signal.aborted) reject(signal.reason);
      else if (running < 2) start();
      else {
        waiting.push(start);
        signal.addEventListener('abort',cancel,{once:true});
      }
    });
  };
}

type ComparisonCache<T> = RefObject<{scope:string; values:Record<string,T>} | undefined>;
export const useComparisonCache = <T,>(): ComparisonCache<T> => useRef(undefined);

export function useComparisonDetails<T extends {memberId?:string;teamId?:string}>(
  section: 'history' | 'projects' | 'cities' | 'deal-breakdown' | 'cycle',
  query: string,
  ids: string,
  active: boolean,
  refresh: number,
  groupBy: 'member' | 'team',
  isValid: (value:T) => boolean,
  enqueue: ReturnType<typeof createComparisonDetailQueue>,
  shared?: ComparisonCache<T>,
) {
  const scope = JSON.stringify([section,query,refresh,groupBy]);
  const local = useComparisonCache<T>();
  const cache = shared ?? local;
  const [,refreshView] = useState(0);
  const [pending,setPending] = useState('');
  const [failure,setFailure] = useState('');
  const [revision,setRevision] = useState(0);
  const request = JSON.stringify([scope,ids,revision]);

  useEffect(() => {
    if (!active || !ids) return;
    const known = cache.current?.scope === scope ? cache.current.values : {};
    const missing = ids.split(',').filter(id => !Object.hasOwn(known,id));
    if (!missing.length) return;

    const controller = new AbortController();
    setPending(request);
    setFailure('');
    // Search and sorting may change the current page several times in succession.
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams(query);
        params.set('section',section);
        for (let offset = 0; offset < missing.length; offset += comparisonPageSize) {
          const batch = missing.slice(offset,offset + comparisonPageSize);
          params.set(groupBy === 'team' ? 'teamIds' : 'memberIds',batch.join(','));
          const path = `/metrics/member-comparison?${params}`;
          const data = await enqueue(() => api<{values:T[]}>(path,{signal:controller.signal}),controller.signal);
          if (controller.signal.aborted) return;
          if (!Array.isArray(data.values) || data.values.length !== batch.length
            || data.values.some(value => !value || !isValid(value))) throw Error('invalid comparison details');
          const byId = new Map(data.values.map(value => [groupBy === 'team' ? value.teamId : value.memberId,value]));
          if (batch.some(id => !byId.has(id))) throw Error('invalid comparison scope');
          const previous=cache.current;
          cache.current={scope,values:{...(previous?.scope === scope ? previous.values : {}),...Object.fromEntries(byId)}};
          refreshView(value=>value+1);
        }
      } catch {
        if (!controller.signal.aborted) setFailure(request);
      } finally {
        if (!controller.signal.aborted) setPending('');
      }
    },220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  },[active,cache,section,scope,query,ids,request,groupBy,isValid,enqueue]);

  return {
    values:cache.current?.scope === scope ? cache.current.values : undefined,
    loading:!!ids && pending === request,
    error:!!ids && failure === request,
    retry:(failedIds?: string[]) => {
      if (failedIds?.length && cache.current?.scope === scope) {
        const values={...cache.current.values};
        for (const id of failedIds) delete values[id];
        cache.current={scope,values};
      }
      setRevision(value => value + 1);
    },
  };
}
