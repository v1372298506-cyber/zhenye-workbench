import {useEffect, useRef, useState} from 'react';
import {Button} from 'antd';
import {api} from '../../api';
import './weekly-dispatch-cities.css';

export type DispatchCityRow = {
    cityCode: string | null;
    cityName: string;
    unresolved: boolean;
    dispatchCustomers: number;
    share: number | null;
};
export type DispatchCityReport = {
  cities: DispatchCityRow[];
  totalDispatchCustomers: number | null;
  coverageCount: number;
  syncStatus: 'SUCCESS' | 'PARTIAL';
  warning?: string;
};

const format = new Intl.NumberFormat('zh-CN');
const initialCityLimit = 8;
export const displayCityShare = (share: number | null) => share === null ? '—' : `${share.toFixed(2)}%`;

export function DispatchCityTable({cities}: {cities: DispatchCityRow[]}) {
  return <table className="dispatch-city-table">
    <thead><tr><th scope="col">城市</th><th scope="col">派单客户</th><th scope="col">占比</th></tr></thead>
    <tbody>{cities.map(city => <tr key={city.cityCode ?? 'unresolved'}>
      <th scope="row">{city.cityName}</th>
      <td>{format.format(city.dispatchCustomers)} 人</td>
      <td className="weekly-city-share">{displayCityShare(city.share)}</td>
    </tr>)}</tbody>
  </table>;
}

export function WeeklyDispatchCities({query, active, refreshKey}: {
  query: string;
  active: boolean;
  refreshKey?: string;
}) {
  const [revision, setRevision] = useState(0);
  const [expandedKey, setExpandedKey] = useState('');
  const [settled, setSettled] = useState<{key: string; report?: DispatchCityReport; error?: string}>();
  const completed = useRef<{key: string; report: DispatchCityReport} | undefined>(undefined);
  const key = JSON.stringify([query, refreshKey, revision]);
  const current = settled?.key === key ? settled : undefined;

  useEffect(() => {
    if (!active) return;
    if (completed.current?.key === key) {
      setSettled(completed.current);
      return;
    }
    setSettled(undefined);
    const controller = new AbortController();
    api<DispatchCityReport>(`/metrics/sales-board?section=dispatch-city&${query}`, {signal: controller.signal})
      .then(report => {
        if (controller.signal.aborted) return;
        if (!['SUCCESS', 'PARTIAL'].includes(report.syncStatus) || !Array.isArray(report.cities)) throw Error('unavailable');
        completed.current = {key, report};
        setSettled(completed.current);
      })
      .catch(cause => {
        if (controller.signal.aborted) return;
        setSettled({key, error: cause instanceof Error && cause.message === 'CRM_BINDING_REQUIRED'
          ? '当前范围还没有绑定 CRM 员工 ID。' : '派单地区暂时无法读取，请重试。'});
      });
    return () => controller.abort();
  }, [active, key, query]);

  const report = current?.report;
  const busy = active && !current;
  const expanded = expandedKey === key;
  const resolvedCities = report?.cities.filter(city => !city.unresolved) ?? [];
  const visibleCities = expanded ? report?.cities ?? [] : [
    ...resolvedCities.slice(0, initialCityLimit),
    ...(report?.cities.filter(city => city.unresolved) ?? []),
  ];
  return <section className="weekly-dispatch-cities" aria-label="派单地区" aria-busy={busy}>
    <div className="weekly-top-five-heading">
      <div>
        <h4>派单地区</h4>
        <span>同城按客户去重，跨城市分别计入。占比按覆盖人次计算，含城市待确认。</span>
      </div>
      <Button size="small" loading={busy} disabled={!active} onClick={() => setRevision(value => value + 1)}>刷新地区</Button>
    </div>
    {report ? <>
      <dl className="weekly-city-totals">
        <div><dt>派单去重客户</dt><dd>{report.totalDispatchCustomers === null ? '—' : `${format.format(report.totalDispatchCustomers)} 人`}</dd></div>
        <div><dt>城市覆盖合计</dt><dd>{report.syncStatus === 'PARTIAL' && !report.cities.length ? '—' : `${format.format(report.coverageCount)} 人次`}</dd></div>
      </dl>
      {report.warning && <p className="weekly-top-five-warning" role="status">{report.warning}</p>}
      {visibleCities.length > 0 ? <>
        <DispatchCityTable cities={visibleCities}/>
        {resolvedCities.length > initialCityLimit && <Button type="link" aria-expanded={expanded}
          onClick={() => setExpandedKey(expanded ? '' : key)}>
          {expanded ? '收起城市' : `展开全部 ${report.cities.length} 项`}
        </Button>}
      </> : <p className="weekly-top-five-empty">{report.syncStatus === 'SUCCESS' ? '所选期间暂无派单。' : '所选期间的派单地区待确认。'}</p>}
    </> : <p className={current?.error ? 'weekly-top-five-error' : 'weekly-top-five-empty'} role="status">
      {current?.error ?? (busy ? '正在加载派单地区…' : '等待查询派单地区…')}
    </p>}
  </section>;
}
