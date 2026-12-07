import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import {useEffect, useRef, useState} from 'react';
import {api} from '../../api';
import './weekly-dispatch-top-five.css';
import './weekly-dispatch-cities.css';

export type DispatchCityRow = {
    cityCode: string | null;
    cityName: string;
    unresolved: boolean;
    dispatchCustomers: number;
    share: number | null;
};
export type DispatchCityReport = {
  asOf?: string;
  cities: DispatchCityRow[];
  totalDispatchCustomers: number | null;
  coverageCount: number;
  syncStatus: 'SUCCESS' | 'PARTIAL';
  warning?: string;
};

const format = new Intl.NumberFormat('zh-CN');
export const dispatchCityTopFiveTitle = '派单地区 TOP5';
export const topDispatchCities = (cities: DispatchCityRow[]) =>
  cities.filter(city => !city.unresolved && city.dispatchCustomers > 0).slice(0, 5);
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
  return <DispatchCitiesTopFive requestPath={`/metrics/sales-board?section=dispatch-city&${query}`} active={active} refreshKey={refreshKey}/>;
}

export function DispatchCitiesTopFive({requestPath, active, refreshKey}: {
  requestPath: string;
  active: boolean;
  refreshKey?: string;
}) {
  const [revision, setRevision] = useState(0);
  const [settled, setSettled] = useState<{key: string; report?: DispatchCityReport; error?: string}>();
  const bypass = useRef({revision:0,refreshKey});
  const completed = useRef<{key: string; report: DispatchCityReport} | undefined>(undefined);
  const key = JSON.stringify([requestPath, refreshKey, revision]);
  const current = settled?.key === key ? settled : undefined;

  useEffect(() => {
    if (!active) return;
    if (completed.current?.key === key) {
      setSettled(completed.current);
      return;
    }
    setSettled(undefined);
    const controller = new AbortController();
    const force=bypass.current.revision!==revision||bypass.current.refreshKey!==refreshKey;
    bypass.current={revision,refreshKey};
    api<DispatchCityReport>(requestPath, {signal:controller.signal,dispatchCityView:force?'refresh':'reuse'})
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
  }, [active, key, requestPath]);

  const report = current?.report;
  const busy = active && !current;
  const topCities = report ? topDispatchCities(report.cities) : [];
  return <section className="weekly-dispatch-top-five" aria-label={dispatchCityTopFiveTitle} aria-busy={busy}>
    <div className="weekly-top-five-heading">
      <div>
        <h4>{dispatchCityTopFiveTitle}</h4>
        <span>{report?.asOf && `截至 ${report.asOf} · `}按本期派单客户数排序 · 占同期全部城市覆盖人次（含城市待确认）</span>
      </div>
      <RefreshDataButton size="small" loading={busy} disabled={!active} onClick={() => setRevision(value => value + 1)}>刷新地区</RefreshDataButton>
    </div>
    {report ? <>
      <dl className="weekly-city-totals">
        <div><dt>派单去重客户</dt><dd>{report.totalDispatchCustomers === null ? '—' : `${format.format(report.totalDispatchCustomers)} 人`}</dd></div>
        <div><dt>城市覆盖合计</dt><dd>{report.syncStatus === 'PARTIAL' && !report.cities.length ? '—' : `${format.format(report.coverageCount)} 人次`}</dd></div>
      </dl>
      {report.warning && <p className="weekly-top-five-warning" role="status">{report.warning}</p>}
      {topCities.length ? <ol aria-label="城市排名">{topCities.map((city,index) => <li key={city.cityCode}>
        <span className="weekly-project-rank">{index+1}</span>
        <div><strong title={city.cityName}>{city.cityName}</strong>
          <span><b>{format.format(city.dispatchCustomers)}</b> 人 · {displayCityShare(city.share)}</span></div>
      </li>)}</ol> : <p className="weekly-top-five-empty">
        {report.syncStatus==='SUCCESS' && !report.cities.length ? '所选期间暂无派单。' : '所选期间暂无已确认的派单城市。'}
      </p>}
    </> : <p className={current?.error ? 'weekly-top-five-error' : 'weekly-top-five-empty'} role="status">
      {current?.error ?? (busy ? '正在加载派单地区…' : '等待查询派单地区…')}
    </p>}
  </section>;
}
