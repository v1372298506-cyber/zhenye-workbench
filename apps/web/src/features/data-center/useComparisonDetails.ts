import {useEffect,useRef,useState} from 'react';
import {api} from '../../api';

export const comparisonPageSize = 10;

export function useComparisonDetails<T extends {memberId?:string;teamId?:string}>(
  section: 'history' | 'projects' | 'deal-breakdown',
  query: string,
  ids: string,
  active: boolean,
  refresh: number,
  groupBy: 'member' | 'team',
  isValid: (value:T) => boolean,
) {
  const scope = JSON.stringify([section,query,refresh,groupBy]);
  const [results,setResults] = useState<{scope:string; values:Record<string,T>}>();
  const [pending,setPending] = useState('');
  const [failure,setFailure] = useState('');
  const [revision,setRevision] = useState(0);
  const cache = useRef(results);
  cache.current = results;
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
          const data = await api<{values:T[]}>(`/metrics/member-comparison?${params}`,{signal:controller.signal});
          if (controller.signal.aborted) return;
          if (!Array.isArray(data.values) || data.values.length !== batch.length
            || data.values.some(value => !value || !isValid(value))) throw Error('invalid comparison details');
          const byId = new Map(data.values.map(value => [groupBy === 'team' ? value.teamId : value.memberId,value]));
          if (batch.some(id => !byId.has(id))) throw Error('invalid comparison scope');
          setResults(previous => ({
            scope,
            values:{...(previous?.scope === scope ? previous.values : {}),...Object.fromEntries(byId)},
          }));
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
  },[active,section,scope,query,ids,request,groupBy,isValid]);

  return {
    values:results?.scope === scope ? results.values : undefined,
    loading:!!ids && pending === request,
    error:!!ids && failure === request,
    retry:(failedIds?: string[]) => {
      if (failedIds?.length) {
        setResults(previous => {
          if (previous?.scope !== scope) return previous;
          const values = {...previous.values};
          for (const id of failedIds) delete values[id];
          return {scope,values};
        });
      }
      setRevision(value => value + 1);
    },
  };
}
