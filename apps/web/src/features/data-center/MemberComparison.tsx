import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import {useEffect,useMemo,useState} from 'react';
import {Alert,Button,Modal,Select} from 'antd';
import dayjs from 'dayjs';
import {api} from '../../api';
import {comparisonColumns,teamComparisonColumns,compareMemberRows,displayComparisonValue,type ComparisonData,type ComparisonRow,type DispatchProjectRank} from './member-comparison';
import {comparisonPageSize as pageSize,createComparisonDetailQueue,useComparisonCache,useComparisonDetails} from './useComparisonDetails';
import {DispatchCityTable,dispatchCityTopFiveTitle,displayCityShare,topDispatchCities,type DispatchCityReport} from './WeeklyDispatchCities';
import {periodDispatchCustomerValue} from './weekly-metrics';
import {dealCycleHint,dealCycleStatus,validDealCycle,type DealCycle} from './deal-cycle';
import './member-comparison.css';

type History = {
  memberId?: string;
  teamId?: string;
  startDate: string;
  endDate: string;
  syncStatus: string;
  warning?: string | null;
  dispatchCustomerValue: number | null;
};

type MemberProjects = {
  memberId?: string;
  teamId?: string;
  projects: DispatchProjectRank[] | null;
  status: 'SUCCESS' | 'UNBOUND' | 'UNAVAILABLE';
};
type ComparisonCities = {
  memberId?: string;
  teamId?: string;
  cityReport: DispatchCityReport | null;
  status: 'LOADED' | 'UNBOUND' | 'UNAVAILABLE';
};
const validCities = ({cityReport,status}: ComparisonCities) => status === 'LOADED'
  ? !!cityReport && ['SUCCESS','PARTIAL'].includes(cityReport.syncStatus) && Array.isArray(cityReport.cities)
  : (status === 'UNBOUND' || status === 'UNAVAILABLE') && cityReport === null;

const validHistory = ({dispatchCustomerValue:value}: History) =>
  value === null || typeof value === 'number' && Number.isFinite(value) && value >= 0;

const validProjects = ({projects,status}: MemberProjects) => status !== 'SUCCESS' ? (status === 'UNBOUND' || status === 'UNAVAILABLE') && projects === null
  : Array.isArray(projects) && projects.length <= 5 && projects.every(project =>
    project && typeof project.id === 'string' && typeof project.name === 'string'
    && Number.isSafeInteger(project.dispatchCustomers) && project.dispatchCustomers > 0
    && Number.isFinite(project.share) && project.share >= 0 && project.share <= 100);

type DealBreakdown = {
  memberId?: string;
  teamId?: string;
  sameMonthFiledGmv: number | null;
  otherMonthFiledGmv: number | null;
};
type TeamCycle = DealCycle & {teamId:string};

type DealBreakdownKey = 'sameMonthFiledGmv' | 'otherMonthFiledGmv' | 'periodDispatchValue';
const isDealBreakdownKey = (key:string): key is DealBreakdownKey =>
  key === 'sameMonthFiledGmv' || key === 'otherMonthFiledGmv' || key === 'periodDispatchValue';
const validAmount = (value:unknown) => {
  if (typeof value !== 'number' || value < 0) return false;
  const cents = Math.round(value * 100);
  return Number.isSafeInteger(cents) && Math.abs(value * 100 - cents) < 0.00001;
};
const validDealBreakdown = ({sameMonthFiledGmv,otherMonthFiledGmv}:DealBreakdown) =>
  (sameMonthFiledGmv === null && otherMonthFiledGmv === null) || (validAmount(sameMonthFiledGmv) && validAmount(otherMonthFiledGmv));
const agreesWithTotal = (row:ComparisonRow, value?:DealBreakdown) => {
  if (!value || value.sameMonthFiledGmv === null || value.otherMonthFiledGmv === null || typeof row.gmv !== 'number') return true;
  return Math.round(row.gmv * 100) === Math.round(value.sameMonthFiledGmv * 100) + Math.round(value.otherMonthFiledGmv * 100);
};
const dealMetricValue = (row:ComparisonRow, value:DealBreakdown|undefined, key:DealBreakdownKey):number|null => {
  if (!value || !agreesWithTotal(row,value)) return null;
  return key === 'periodDispatchValue'
    ? periodDispatchCustomerValue(value.sameMonthFiledGmv,row.actualDispatchCustomers)
    : value[key];
};
const rowIds = (rows:ComparisonRow[]) => rows.map(row => row.id).sort().join(',');
const emptyRows: ComparisonData['rows'] = [];
const emptyTeams: ComparisonData['teams'] = [];

export function MemberComparison({brand,departmentId,startDate,endDate,active,canCompareTeams=false}: {
  brand:string; departmentId?:string; startDate:string; endDate:string; active:boolean; canCompareTeams?:boolean;
}) {
  const [mode,setMode] = useState<'member' | 'team'>('member');
  const groupBy = canCompareTeams ? mode : 'member';
  const byTeam = groupBy === 'team';
  const columns = byTeam ? teamComparisonColumns : comparisonColumns;
  const entityName = byTeam ? '团队' : '成员';
  const baseQuery = new URLSearchParams({brand,startDate,endDate,...(departmentId?{departmentId}:{})}).toString();
  const scope = byTeam ? `${baseQuery}&groupBy=team` : baseQuery;
  const [loaded,setLoaded] = useState<{scope:string; revision:number; data:ComparisonData}>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [revision,setRevision] = useState(0);
  const [department,setDepartment] = useState('');
  const [team,setTeam] = useState('');
  const [selectedTeams,setSelectedTeams] = useState<string[]>([]);
  const [search,setSearch] = useState('');
  const [page,setPage] = useState(1);
  const [sort,setSort] = useState({key:'firstDispatchCustomers',descending:true});
  const [cityDetails,setCityDetails] = useState<{scope:string; memberId:string}>();
  const current = loaded?.scope === scope ? loaded.data : undefined;
  const settled = loaded?.scope === scope && loaded.revision === revision;
  const detailRevision = loaded?.scope === scope ? loaded.revision : revision;
  const enqueue = useMemo(createComparisonDetailQueue,[]);
  const rows = current?.rows ?? emptyRows;
  const teams = current?.teams ?? emptyTeams;

  useEffect(() => {
    setDepartment('');
    setTeam('');
    setSelectedTeams([]);
    setSearch('');
    setPage(1);
  }, [baseQuery]);

  useEffect(() => {
    if (!active) return;
    if (settled) {
      setBusy(false);
      return;
    }
    const controller = new AbortController();
    setBusy(true);
    setError('');
    const timer = window.setTimeout(async () => {
      try {
        const data = await api<ComparisonData>(`/metrics/member-comparison?${scope}`, {signal:controller.signal});
        if (controller.signal.aborted) return;
        if (!Array.isArray(data.rows) || !Array.isArray(data.teams) || new Set(data.rows.map(row => row.id)).size !== data.rows.length) {
          throw Error('invalid comparison response');
        }
        if (current && data.rows.length && data.rows.every(row => row.syncStatus === 'STALE')) {
          setError('本次刷新暂未取得经营数据，表格仍显示上次读取的结果。');
          return;
        }
        setLoaded({scope,revision,data});
      } catch {
        if (!controller.signal.aborted) setError(current ? '本次刷新失败，表格仍显示上次读取的结果。' : `${entityName}数据暂时无法读取，请重试。`);
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [active,scope,revision,current,settled,entityName]);

  const teamById = useMemo(() => new Map(teams.map(item => [item.id,item])), [teams]);
  const departments = [...new Map(teams.map(item => [item.departmentId ?? 'unassigned',item.departmentName])).entries()];
  const availableTeams = teams.filter(item => !department || (item.departmentId ?? 'unassigned') === department);
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter(row => {
      const item = teamById.get(row.teamId);
      return (!department || (item?.departmentId ?? 'unassigned') === department)
        && (byTeam ? !selectedTeams.length || selectedTeams.includes(row.teamId) : !team || row.teamId === team)
        && (!term || `${row.name} ${row.username ?? ''}`.toLowerCase().includes(term));
    });
  }, [rows,teamById,department,team,selectedTeams,search,byTeam]);
  const sortHistory = sort.key === 'historyValue';
  const breakdownSortKey = isDealBreakdownKey(sort.key) ? sort.key : undefined;
  const sortBreakdown = !!breakdownSortKey;
  const sortCycle = byTeam && sort.key === 'dealCycleDays';
  const sortByDetail = sortHistory || sortBreakdown || sortCycle;
  const preliminary = useMemo(() => compareMemberRows(filtered,sortByDetail ? 'firstDispatchCustomers' : sort.key,sortByDetail || sort.descending), [filtered,sort,sortByDetail]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page,pages);
  const offset = (currentPage - 1) * pageSize;
  const allIds = sortByDetail ? rowIds(filtered) : '';
  const historyCache=useComparisonCache<History>();
  const breakdownCache=useComparisonCache<DealBreakdown>();
  const cycleCache=useComparisonCache<TeamCycle>();
  const allHistory = useComparisonDetails('history',scope,sortHistory ? allIds : '',active,detailRevision,groupBy,validHistory,enqueue,historyCache);
  const allBreakdown = useComparisonDetails('deal-breakdown',scope,sortBreakdown ? allIds : '',active,detailRevision,groupBy,validDealBreakdown,enqueue,breakdownCache);
  const allCycles = useComparisonDetails('cycle',scope,sortCycle ? allIds : '',active,detailRevision,groupBy,validDealCycle,enqueue,cycleCache);
  const sortDetails = sortHistory ? allHistory : sortCycle ? allCycles : allBreakdown;
  const detailsReady = !sortByDetail || filtered.every(row => Object.hasOwn(sortDetails.values ?? {},row.id));
  const sorted = sortByDetail && detailsReady ? compareMemberRows(filtered.map(row => {
    const breakdown = allBreakdown.values?.[row.id];
    const value = breakdownSortKey ? dealMetricValue(row,breakdown,breakdownSortKey)
      : sortCycle ? allCycles.values?.[row.id]?.days : allHistory.values?.[row.id]?.dispatchCustomerValue;
    return {...row,[sort.key]:value};
  }),sort.key,sort.descending) : preliminary;
  const visible = sorted.slice(offset,offset + pageSize);
  // Existing detail values stay visible while sorting. New detail requests
  // wait for the final page so they never read a provisional set of rows.
  const ids = detailsReady ? rowIds(visible) : '';
  const cities = useComparisonDetails('cities',scope,ids,active,detailRevision,groupBy,validCities,enqueue);
  const projects = useComparisonDetails('projects',scope,ids,active,detailRevision,groupBy,validProjects,enqueue);
  const breakdown = useComparisonDetails('deal-breakdown',scope,sortBreakdown ? '' : ids,active,detailRevision,groupBy,validDealBreakdown,enqueue,breakdownCache);
  const history = useComparisonDetails('history',scope,sortHistory ? '' : ids,active,detailRevision,groupBy,validHistory,enqueue,historyCache);
  const pageCycles = useComparisonDetails('cycle',scope,byTeam&&!sortCycle ? ids : '',active,detailRevision,groupBy,validDealCycle,enqueue,cycleCache);
  const incompleteRows = filtered.filter(row => row.warning).length;
  const historyRead = sortHistory ? allHistory : history;
  const breakdownRead = sortBreakdown ? allBreakdown : breakdown;
  const cycleRead = sortCycle ? allCycles : pageCycles;
  const historyValues = historyRead.values;
  const breakdownValues = breakdownRead.values;
  const incompleteCycles = (sortCycle?filtered:visible).filter(row=>cycleRead.values?.[row.id]?.syncStatus==='UNAVAILABLE').map(row=>row.id);
  const incompleteAmounts = visible.filter(row => breakdownValues?.[row.id]?.sameMonthFiledGmv === null).map(row => row.id);
  const retryableProjects = visible.filter(row =>
    projects.values?.[row.id]?.status === 'UNAVAILABLE'
  ).map(row => row.id);
  const retryableCities = visible.filter(row => {
    const item=cities.values?.[row.id];
    return item?.status==='UNAVAILABLE'||item?.cityReport?.syncStatus==='PARTIAL';
  }).map(row=>row.id);
  const detailRow = cityDetails?.scope === scope ? visible.find(row => row.id === cityDetails.memberId) : undefined;
  const detailCities = detailRow ? cities.values?.[detailRow.id]?.cityReport : undefined;

  if (!active) return null;

  const changeMode = (next:typeof groupBy) => {
    if (next === groupBy) return;
    setMode(next);
    if(next==='member'&&sortCycle)setSort({key:'firstDispatchCustomers',descending:true});
    setSearch('');
    setError('');
    setPage(1);
  };
  const changeSort = (key: string) => {
    setSort(previous => ({key,descending:previous.key === key ? !previous.descending : true}));
    setPage(1);
  };
  const refresh = () => {
    setRevision(value => value + 1);
  };
  const cutoff = dayjs(`${endDate.slice(0,7)}-01`).subtract(1,'day').format('YYYY/MM/DD');

  return <section className="panel member-comparison" aria-label={`${entityName}数据对比`}>
    <div className="comparison-heading">
      <div className="comparison-heading-main">
        <h3>{entityName}对比 <small>{filtered.length} {byTeam ? '个团队' : '人'}</small></h3>
        {canCompareTeams && <div className="comparison-mode" role="group" aria-label="对比维度">
          <button type="button" aria-pressed={!byTeam} onClick={() => changeMode('member')}>按成员</button>
          <button type="button" aria-pressed={byTeam} onClick={() => changeMode('team')}>按团队</button>
        </div>}
      </div>
      <RefreshDataButton loading={busy} onClick={refresh}>刷新对比</RefreshDataButton>
    </div>
    <div className="comparison-toolbar">
      <div className="comparison-filters">
        {!departmentId && departments.length > 1 && <select aria-label="对比部门" value={department} onChange={event => {
          setDepartment(event.target.value);
          setTeam('');
          setSelectedTeams([]);
          setPage(1);
        }}>
          <option value="">全部可见部门</option>
          {departments.map(([id,name]) => <option key={id} value={id}>{name}</option>)}
        </select>}
        {!byTeam && teams.length > 1 && <select aria-label="对比小组" value={team} onChange={event => {
          setTeam(event.target.value);
          setPage(1);
        }}>
          <option value="">全部可见小组</option>
          {availableTeams.map(item =>
            <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>}
        {byTeam && availableTeams.length > 1 && <Select<string[]> mode="multiple" allowClear
          className="comparison-team-select" aria-label="选择对比团队" placeholder="全部可见团队"
          maxTagCount="responsive" optionFilterProp="label" value={selectedTeams}
          options={availableTeams.map(item => ({value:item.id,label:item.name}))}
          onChange={ids => {
            setSelectedTeams(ids);
            setPage(1);
          }}/>}
        <input type="search" aria-label={`搜索对比${entityName}`} placeholder={byTeam ? '搜索团队名称' : '搜索姓名或账号'} value={search} onChange={event => {
          setSearch(event.target.value);
          setPage(1);
        }}/>
      </div>
      <div className="comparison-sort-controls">
        <select aria-label="排序指标" value={sort.key} onChange={event => changeSort(event.target.value)}>
          {columns.map(column =>
            <option key={column.key} value={column.key}>{column.label}</option>)}
        </select>
        <Button size="small" aria-label={sort.descending ? '切换到升序' : '切换到降序'} onClick={() => changeSort(sort.key)}>{sort.descending ? '降序 ↓' : '升序 ↑'}</Button>
      </div>
    </div>
    <div className="comparison-caption">{startDate} 至 {endDate} · 当月派单价值＝当月建档成交金额 ÷ 实际派单去重人数 · 历史价值截至 {cutoff} · 「—」表示暂无数据{byTeam && ' · 历史价值按可计算成员取平均'}</div>
    {error && <Alert type="error" message={error} showIcon/>}
    {incompleteRows > 0 && <Alert type="warning" showIcon
      message={`${incompleteRows} ${byTeam ? '个团队' : '位成员'}的经营数据待确认`}
      description="将鼠标移到对应行的「待确认」可查看原因。"/>}
    {sortByDetail && !detailsReady && <div className="comparison-caption" role="status">
      {sortDetails.error ? '排序所需数据尚未完整读取，暂按首次派单降序展示。' : '正在读取筛选范围内的数据，完成后更新排序。'}
    </div>}
    {historyRead.error && <Alert type="warning" message="部分历史价值暂时无法读取" action={
      <Button size="small" onClick={() => historyRead.retry()}>重试历史价值</Button>
    }/>}
    {(breakdownRead.error || incompleteAmounts.length > 0) && <Alert type="warning" message="部分成交金额拆分待确认" action={
      <Button size="small" onClick={() => breakdownRead.retry(incompleteAmounts)}>重试金额拆分</Button>
    }/>}
    {(projects.error || retryableProjects.length > 0) && <Alert type="warning" message="部分派单项目暂时无法读取" action={
      <Button size="small" onClick={() => projects.retry(retryableProjects)}>重试派单项目</Button>
    }/>}
    {(cities.error || retryableCities.length > 0) && <Alert type="warning" message="部分派单地区数据待确认" action={
      <Button size="small" onClick={() => cities.retry(retryableCities)}>重试派单地区</Button>
    }/>}
    {byTeam&&(cycleRead.error||incompleteCycles.length>0)&&<Alert type="warning" message="部分平均成交周期待确认" action={
      <Button size="small" onClick={()=>cycleRead.retry(incompleteCycles)}>重试成交周期</Button>
    }/>}
    {busy && !current && <div className="comparison-empty" role="status">正在读取{entityName}数据…</div>}

    {visible.length > 0 && <table className="comparison-table" role="table" aria-label={`${entityName}全部经营指标`}>
      <thead role="rowgroup"><tr role="row">
        <th scope="col" role="columnheader" className="comparison-name">{byTeam ? '团队 / 部门' : '成员 / 小组'}</th>
        {columns.map(column => <th key={column.key} scope="col" role="columnheader"
          className={column.emphasis ? 'comparison-dispatch' : undefined}
          aria-sort={detailsReady && sort.key === column.key ? (sort.descending ? 'descending' : 'ascending') : undefined}
          title={column.key==='dealCycleDays'?dealCycleHint:column.hint}>
          <button type="button" onClick={() => changeSort(column.key)}>{column.label}
              <small>{column.unit}<span aria-hidden="true" className="comparison-sort-icon">
                {sort.key === column.key ? (sort.descending ? '↓' : '↑') : '↕'}
              </span></small>
            </button>
        </th>)}
        <th scope="col" role="columnheader" className="comparison-projects">
          <div className="comparison-dispatch-pair">
            <div title={`项目人数 ÷ 该${entityName}同期全部实际派单客户数`}>派单项目 TOP5<small>人数 · 占比</small></div>
            <div title="城市人数 ÷ 含城市待确认的城市覆盖人次">{dispatchCityTopFiveTitle}<small>人数 · 占比</small></div>
          </div>
        </th>
      </tr></thead>
      <tbody role="rowgroup">{visible.map(row => {
        const group = teamById.get(row.teamId);
        const historicalValue = historyValues?.[row.id];
        const dealBreakdown = breakdownValues?.[row.id];
        const totalChanged = !agreesWithTotal(row,dealBreakdown);
        return <tr key={row.id} role="row">
          <th scope="row" role="rowheader" className="comparison-name">
            <b>{row.name}</b>
            {row.role === 'MANAGER' && <i>组长</i>}
            <small>{byTeam
              ? `${group?.brand === 'ZHENYAN' ? '帧颜 · ' : group?.brand === 'YEMEI' ? '野美 · ' : ''}${group?.departmentName ?? '未分配部门'} · ${row.memberCount ?? 0} 人`
              : group?.name ?? '未分组'}</small>
            {row.coverageNote && <em title={`当前数据覆盖已绑定员工。${row.coverageNote}`}>{row.coverageNote}</em>}
            {row.warning && <em title={row.warning}>待确认</em>}
          </th>
          {columns.map(column => {
            if(column.key==='dealCycleDays'){
              const cycle=cycleRead.values?.[row.id];
              return <td key={column.key} role="cell" title={dealCycleHint}>
                <span className="comparison-cell-label">{column.label}</span>
                <strong>{!cycle&&cycleRead.loading?'读取中':displayComparisonValue(cycle?.days)}</strong>
                {cycle?.days!=null&&<span className="comparison-cell-unit">天</span>}
                {cycle&&<small className="comparison-cell-warning">{dealCycleStatus(cycle)}</small>}
              </td>;
            }
            const historical = column.key === 'historyValue';
            const dealKey = isDealBreakdownKey(column.key) ? column.key : null;
            const value = historical ? historicalValue?.dispatchCustomerValue
              : dealKey ? dealMetricValue(row,dealBreakdown,dealKey) : row[column.key];
            const waiting = historical ? !historicalValue && historyRead.loading : !!dealKey && !dealBreakdown && breakdownRead.loading;
            const valueHint = dealKey === 'periodDispatchValue' && value != null
              ? `当月建档成交 ${displayComparisonValue(dealBreakdown?.sameMonthFiledGmv)} 元 ÷ 实际派单 ${displayComparisonValue(row.actualDispatchCustomers)} 人`
              : column.hint;
            const hint = historical && historicalValue ? (historicalValue.warning ?? `${historicalValue.startDate} 至 ${historicalValue.endDate}`) : valueHint;
            return <td key={column.key} role="cell" className={column.emphasis ? 'comparison-dispatch' : undefined}
              title={hint ?? (value == null ? row.warning ?? '该项数据待确认' : undefined)}>
              <span className="comparison-cell-label">{column.label}</span>
              <strong>{waiting ? '读取中' : displayComparisonValue(value)}{column.unit === '%' && typeof value === 'number' ? '%' : ''}</strong>
              <span className="comparison-cell-unit">{column.unit !== '%' && typeof value === 'number' ? column.unit : ''}</span>
              {dealKey && totalChanged && <small className="comparison-cell-warning">金额已变动，请刷新对比</small>}
              {historical && historicalValue?.warning && historicalValue.syncStatus !== 'SUCCESS' && <small className="comparison-cell-warning">{value == null ? '待确认' : '部分待确认'}</small>}
            </td>;
          })}
          <td role="cell" className="comparison-projects">
            <div className="comparison-dispatch-pair">
              <div>
                <span className="comparison-cell-label">派单项目 TOP5</span>
                <MemberProjectList result={projects.values?.[row.id]} loading={projects.loading} byTeam={byTeam}/>
              </div>
              <div>
                <span className="comparison-cell-label">{dispatchCityTopFiveTitle}</span>
                <ComparisonCityList result={cities.values?.[row.id]} loading={cities.loading} byTeam={byTeam}
                  onOpen={() => setCityDetails({scope,memberId:row.id})}/>
              </div>
            </div>
          </td>
        </tr>;
      })}</tbody>
    </table>}

    {!busy && !visible.length && <div className="comparison-empty">{error ? '暂时没有可展示的数据' : `当前筛选下暂无${entityName}`}</div>}
    <footer className="comparison-footer">
      <span>{current ? `更新于 ${dayjs(current.updatedAt).format('HH:mm:ss')} · ` : ''}每页 {pageSize} {byTeam ? '个团队' : '人'}</span>
      {pages > 1 && <div>
        <Button size="small" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>上一页</Button>
        <span>{currentPage} / {pages}</span>
        <Button size="small" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>下一页</Button>
      </div>}
    </footer>
    {detailRow && detailCities && <Modal open title={`${detailRow.name} · 派单地区`} footer={null} onCancel={() => setCityDetails(undefined)}>
      <p className="comparison-city-note">同城按客户去重，跨城市分别计入。占比含城市待确认。</p>
      {detailCities.warning && <p role="status" className="weekly-top-five-warning">{detailCities.warning}</p>}
      <div className="comparison-city-detail"><DispatchCityTable cities={detailCities.cities}/></div>
    </Modal>}
  </section>;
}

function MemberProjectList({result,loading,byTeam}: {result?:MemberProjects; loading:boolean; byTeam:boolean}) {
  if (!result) return <span className="comparison-project-status">{loading ? '读取中' : '—'}</span>;
  if (!result.projects) return <span className="comparison-project-status">{result.status === 'UNBOUND' ? (byTeam ? '团队暂无 CRM 绑定' : '待绑定 CRM 员工 ID') : '派单项目待确认'}</span>;
  if (!result.projects.length) return <span className="comparison-project-status">本期无派单项目</span>;
  return <ol className="comparison-project-list">
    {result.projects.map((project,index) => <li key={project.id}>
      <span className="comparison-project-rank">{index + 1}</span>
      <span className="comparison-project-name" title={project.name}>{project.name}</span>
      <span className="comparison-project-count">{displayComparisonValue(project.dispatchCustomers)} 人</span>
      <strong>{displayComparisonValue(project.share)}%</strong>
    </li>)}
  </ol>;
}

function ComparisonCityList({result,loading,byTeam,onOpen}: {
  result?:ComparisonCities; loading:boolean; byTeam:boolean; onOpen:()=>void;
}) {
  if (!result) return <span className="comparison-project-status">{loading ? '读取中' : '—'}</span>;
  const report = result.cityReport;
  if (!report) return <span className="comparison-project-status">{result.status==='UNBOUND'
    ? (byTeam?'团队暂无 CRM 绑定':'待绑定 CRM 员工 ID') : '派单地区待确认'}</span>;
  if (!report.cities.length) return <span className="comparison-project-status">{report.syncStatus==='SUCCESS'?'本期无派单地区':'派单地区待确认'}</span>;
  const topCities = topDispatchCities(report.cities);
  const hasMore = report.cities.length > topCities.length;
  return <>
    {topCities.length ? <ol className="comparison-project-list comparison-city-list" title={report.warning}>
      {topCities.map((city,index) => <li key={city.cityCode}>
        <span className="comparison-project-rank">{index + 1}</span>
        <span className="comparison-project-name" title={city.cityName}>{city.cityName}</span>
        <span className="comparison-project-count">{displayComparisonValue(city.dispatchCustomers)} 人</span>
        <strong>{displayCityShare(city.share)}</strong>
      </li>)}
    </ol> : <span className="comparison-project-status">本期城市待确认</span>}
    {hasMore && <button className="comparison-city-more" type="button" onClick={onOpen}>查看全部</button>}
  </>;
}
