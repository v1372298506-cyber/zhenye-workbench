import {useEffect,useMemo,useState} from 'react';
import {Alert,Button,Select} from 'antd';
import dayjs from 'dayjs';
import {api} from '../../api';
import {comparisonColumns,compareMemberRows,displayComparisonValue,type ComparisonData,type DispatchProjectRank} from './member-comparison';
import {useComparisonDetails} from './useComparisonDetails';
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

const validHistory = ({dispatchCustomerValue:value}: History) =>
  value === null || typeof value === 'number' && Number.isFinite(value) && value >= 0;

const validProjects = ({projects,status}: MemberProjects) => status !== 'SUCCESS' ? (status === 'UNBOUND' || status === 'UNAVAILABLE') && projects === null
  : Array.isArray(projects) && projects.length <= 5 && projects.every(project =>
    project && typeof project.id === 'string' && typeof project.name === 'string'
    && Number.isSafeInteger(project.dispatchCustomers) && project.dispatchCustomers > 0
    && Number.isFinite(project.share) && project.share >= 0 && project.share <= 100);

const pageSize = 10; // The detail endpoint accepts at most 10 member IDs per request.
const emptyRows: ComparisonData['rows'] = [];
const emptyTeams: ComparisonData['teams'] = [];

export function MemberComparison({brand,startDate,endDate,active,canCompareTeams=false}: {
  brand:string; startDate:string; endDate:string; active:boolean; canCompareTeams?:boolean;
}) {
  const [mode,setMode] = useState<'member' | 'team'>('member');
  const groupBy = canCompareTeams ? mode : 'member';
  const byTeam = groupBy === 'team';
  const entityName = byTeam ? '团队' : '成员';
  const baseQuery = new URLSearchParams({brand,startDate,endDate}).toString();
  const scope = byTeam ? `${baseQuery}&groupBy=team` : baseQuery;
  const [loaded,setLoaded] = useState<{scope:string; data:ComparisonData}>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [revision,setRevision] = useState(0);
  const [department,setDepartment] = useState('');
  const [team,setTeam] = useState('');
  const [selectedTeams,setSelectedTeams] = useState<string[]>([]);
  const [search,setSearch] = useState('');
  const [page,setPage] = useState(1);
  const [sort,setSort] = useState({key:'firstDispatchCustomers',descending:true});
  const current = loaded?.scope === scope ? loaded.data : undefined;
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
    if (current) {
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
        setLoaded({scope,data});
      } catch {
        if (!controller.signal.aborted) setError(`${entityName}数据暂时无法读取，请重试。`);
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [active,scope,revision,current,entityName]);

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
  const sorted = useMemo(() => compareMemberRows(filtered,sort.key,sort.descending), [filtered,sort]);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page,pages);
  const visible = sorted.slice((currentPage - 1) * pageSize,currentPage * pageSize);
  const ids = visible.map(row => row.id).sort().join(',');
  const history = useComparisonDetails('history',scope,ids,active,revision,groupBy,validHistory);
  const projects = useComparisonDetails('projects',scope,ids,active,revision,groupBy,validProjects);
  const retryableProjects = visible.filter(row =>
    projects.values?.[row.id]?.status === 'UNAVAILABLE'
  ).map(row => row.id);

  if (!active) return null;

  const changeMode = (next:typeof groupBy) => {
    if (next === groupBy) return;
    setMode(next);
    setSearch('');
    setError('');
    setPage(1);
  };
  const changeSort = (key: string) => {
    setSort(previous => ({key,descending:previous.key === key ? !previous.descending : true}));
    setPage(1);
  };
  const refresh = () => {
    setLoaded(undefined);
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
      <Button loading={busy} onClick={refresh}>刷新对比</Button>
    </div>
    <div className="comparison-toolbar">
      <div className="comparison-filters">
        {departments.length > 1 && <select aria-label="对比部门" value={department} onChange={event => {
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
          {comparisonColumns.filter(column => column.key !== 'historyValue').map(column =>
            <option key={column.key} value={column.key}>{column.label}</option>)}
        </select>
        <Button size="small" onClick={() => changeSort(sort.key)}>{sort.descending ? '降序 ↓' : '升序 ↑'}</Button>
      </div>
    </div>
    <div className="comparison-caption">{startDate} 至 {endDate} · 历史价值截至 {cutoff} · 「—」表示暂无数据{byTeam && ' · 历史价值按可计算成员取平均'}</div>
    {error && <Alert type="error" message={error} showIcon/>}
    {history.error && <Alert type="warning" message="本页历史价值暂时无法读取" action={
      <Button size="small" onClick={() => history.retry()}>重试历史价值</Button>
    }/>}
    {(projects.error || retryableProjects.length > 0) && <Alert type="warning" message="部分派单项目暂时无法读取" action={
      <Button size="small" onClick={() => projects.retry(retryableProjects)}>重试派单项目</Button>
    }/>}
    {busy && !current && <div className="comparison-empty" role="status">正在读取{entityName}数据…</div>}

    {visible.length > 0 && <table className="comparison-table" role="table" aria-label={`${entityName}全部经营指标`}>
      <thead role="rowgroup"><tr role="row">
        <th scope="col" role="columnheader" className="comparison-name">{byTeam ? '团队 / 部门' : '成员 / 小组'}</th>
        {comparisonColumns.map(column => <th key={column.key} scope="col" role="columnheader"
          className={column.emphasis ? 'comparison-dispatch' : undefined}
          aria-sort={sort.key === column.key ? (sort.descending ? 'descending' : 'ascending') : undefined}
          title={column.hint}>
          {column.key === 'historyValue' ? <span>{column.label}<small>{column.unit}</small></span> :
            <button type="button" onClick={() => changeSort(column.key)}>{column.label}
              <small>{column.unit}<span aria-hidden="true" className="comparison-sort-icon">
                {sort.key === column.key ? (sort.descending ? '↓' : '↑') : '↕'}
              </span></small>
            </button>}
        </th>)}
        <th scope="col" role="columnheader" className="comparison-projects" title={`项目人数 ÷ 该${entityName}同期全部实际派单客户数`}>
          派单项目 TOP5<small>人数 · 占比</small>
        </th>
      </tr></thead>
      <tbody role="rowgroup">{visible.map(row => {
        const group = teamById.get(row.teamId);
        const historicalValue = history.values?.[row.id];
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
          {comparisonColumns.map(column => {
            const historical = column.key === 'historyValue';
            const value = historical ? historicalValue?.dispatchCustomerValue : row[column.key];
            const waiting = historical && !historicalValue && history.loading;
            const hint = historical && historicalValue ? (historicalValue.warning ?? `${historicalValue.startDate} 至 ${historicalValue.endDate}`) : column.hint;
            return <td key={column.key} role="cell" className={column.emphasis ? 'comparison-dispatch' : undefined}
              title={hint ?? (value == null ? row.warning ?? '该项数据待确认' : undefined)}>
              <span className="comparison-cell-label">{column.label}</span>
              <strong>{waiting ? '读取中' : displayComparisonValue(value)}{column.unit === '%' && typeof value === 'number' ? '%' : ''}</strong>
              <span className="comparison-cell-unit">{column.unit !== '%' && typeof value === 'number' ? column.unit : ''}</span>
              {historical && historicalValue?.warning && historicalValue.syncStatus !== 'SUCCESS' && <small className="comparison-cell-warning">{value == null ? '待确认' : '部分待确认'}</small>}
            </td>;
          })}
          <td role="cell" className="comparison-projects">
            <span className="comparison-cell-label">派单项目 TOP5</span>
            <MemberProjectList result={projects.values?.[row.id]} loading={projects.loading} byTeam={byTeam}/>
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
