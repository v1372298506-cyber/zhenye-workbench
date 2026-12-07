import {BarChartOutlined, RightOutlined, StarFilled} from '@ant-design/icons';
import {Alert, Button, Card, Drawer, Flex, Pagination, Progress, Segmented, Select, Space, Typography} from 'antd';
import {useEffect, useRef, useState} from 'react';
import {api} from '../../api';
import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import './customer-quality.css';

type Level = 'team' | 'member';
type SortMetric = 'count' | 'share';
type StarSort = {star: number; direction: 'asc' | 'desc'};
type ComparisonTeam = {id: string; name: string; brand: 'ZHENYAN' | 'YEMEI'};
type QualityDistribution = {
  syncStatus: 'SUCCESS' | 'UNBOUND' | 'UNAVAILABLE';
  firstDispatchCustomers: number | null;
  stars: number[] | null;
};
type QualityResult = QualityDistribution & {drillDown: Level | null; comparisonTeams?: ComparisonTeam[]};
type QualityRow = QualityDistribution & {id: string; name: string; teamName?: string};
type QualityPage = {kind: Level; total: number; pageSize: number; rows: QualityRow[]};
type KnownDistribution = {firstDispatchCustomers: number; stars: number[]};
const starLevels = [1, 2, 3, 4];
const format = new Intl.NumberFormat('zh-CN');
const percent = new Intl.NumberFormat('zh-CN', {style: 'percent', maximumFractionDigits: 2});
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function distribution(value: QualityDistribution): KnownDistribution | undefined {
  const {syncStatus, firstDispatchCustomers, stars} = value;
  if (syncStatus === 'SUCCESS' && isCount(firstDispatchCustomers) && Array.isArray(stars) &&
      stars.length === 4 && stars.every(isCount) && stars.reduce((sum, count) => sum + count, 0) <= firstDispatchCustomers) {
    return {firstDispatchCustomers, stars};
  }
}

export function useCustomerQualitySummary(query: string, active: boolean, scopeKey: string) {
  const [response,setResponse] = useState<{key:string; value?:QualityResult; error:string}>();
  const [revision, setRevision] = useState(0);
  const appliedRefresh = useRef(0);
  const key = JSON.stringify([scopeKey,query]);
  useEffect(() => {
    if (!active || (response?.key===key && revision===appliedRefresh.current)) return;
    const controller = new AbortController();
    const params = new URLSearchParams(query);
    if (revision!==appliedRefresh.current) params.set('refresh', 'true');
    api<QualityResult>(`/metrics/customer-quality?${params}`, {signal:controller.signal}).then(value => {
      if (controller.signal.aborted) return;
      appliedRefresh.current=revision;
      const error=distribution(value)?'':value.syncStatus==='UNBOUND'
        ?'当前范围有成员未绑定 CRM 员工 ID。':'首次派单客户的星级数据待确认，请重试。';
      setResponse(previous=>({key,value:error&&value.syncStatus!=='UNBOUND'&&previous?.key===key&&previous.value?previous.value:value,error}));
    }).catch(() => {
      if (controller.signal.aborted) return;
      appliedRefresh.current=revision;
      setResponse(previous=>({key,value:previous?.key===key?previous.value:undefined,error:'暂时无法读取首次派单客户的星级，请重试。'}));
    });
    return () => controller.abort();
  }, [active,key,query,response,revision]);

  const value=response?.key===key?response.value:undefined;
  return {report:value?distribution(value):undefined,drillDown:value?.drillDown??null,
    comparisonTeams:value?.comparisonTeams??[],error:response?.key===key?response.error:'',
    loading:response?.key!==key||revision!==appliedRefresh.current,refresh:()=>setRevision(value=>value+1)};
}

export function CustomerQualityRatings({query, compact=false, summary}: {
  query:string; compact?:boolean; summary:ReturnType<typeof useCustomerQualitySummary>;
}) {
  const {report,drillDown,comparisonTeams,error,loading,refresh}=summary;
  const [comparisonOpen, setComparisonOpen] = useState(false);
  return <Card className={compact?'customer-quality customer-quality--compact':'panel customer-quality'}
    size={compact?'small':'default'} title="首次派单客户星级占比"
    extra={<Space size={8} wrap>
      {drillDown && <Button size={compact?'small':'middle'} type="primary" icon={<BarChartOutlined/>}
        onClick={()=>setComparisonOpen(true)}>查看星级对比</Button>}
      <RefreshDataButton size={compact?'small':'middle'} loading={loading} onClick={refresh}>刷新星级</RefreshDataButton>
    </Space>}>
    <Space direction="vertical" size={14} style={{width: '100%'}} aria-busy={loading}>
      <Typography.Text type="secondary">各星级占比＝同一批首次派单客户中标为该星级的人数 ÷ 本期首次派单客户数。星级取 CRM 当前标记。</Typography.Text>
      {!loading && error && <Alert type={report ? 'warning' : 'error'} showIcon message={error}
        description={report ? '当前显示同一筛选范围上次成功加载的数据。' : undefined}/>}
      {loading && !report && <Typography.Text type="secondary" role="status">正在读取星级数据…</Typography.Text>}
      {report && <>
        <Flex gap={22} wrap="wrap" className="customer-quality-totals">
          <Typography.Text>本期首次派单 <strong>{format.format(report.firstDispatchCustomers)} 人</strong></Typography.Text>
          <Typography.Text>其中标为 1–4 星 <strong>{format.format(report.stars.reduce((sum,count)=>sum+count,0))} 人</strong></Typography.Text>
        </Flex>
        <div className="customer-quality-grid">
          {report.stars.map((count, index) => {
            const star = index + 1;
            const share = report.firstDispatchCustomers ? count / report.firstDispatchCustomers : null;
            const contents = <>
              <span className="customer-quality-rating">
                <strong><StarFilled aria-hidden/>{star} 星</strong>
                <span>{share === null ? '—' : percent.format(share)}</span>
              </span>
              <span className="customer-quality-count">{format.format(count)} 人</span>
              {share !== null && <Progress percent={share * 100} showInfo={false} strokeColor="#7455db"
                aria-label={`${star} 星客户占比`}/>}
            </>;
            return drillDown
              ? <button type="button" className="customer-quality-tile" key={star}
                title="查看星级对比" onClick={()=>setComparisonOpen(true)}>{contents}</button>
              : <div className="customer-quality-tile" key={star}>{contents}</div>;
          })}
        </div>
        {report.firstDispatchCustomers===0 && <Typography.Text type="secondary">所选范围暂无首次派单客户。</Typography.Text>}
      </>}
    </Space>
    {comparisonOpen && drillDown && <CustomerQualityBreakdown query={query} initialLevel={drillDown} comparisonTeams={comparisonTeams}
      onClose={()=>setComparisonOpen(false)}/>}
  </Card>;
}

function CustomerQualityBreakdown({query, initialLevel, comparisonTeams, onClose}: {
  query: string; initialLevel: Level; comparisonTeams: ComparisonTeam[]; onClose: () => void;
}) {
  const [level, setLevel] = useState(initialLevel);
  const [teamId, setTeamId] = useState<string>();
  const [sort, setSort] = useState<StarSort>();
  const [sortMetric, setSortMetric] = useState<SortMetric>('count');
  const [teamPage, setTeamPage] = useState(1);
  const [memberPage, setMemberPage] = useState(1);
  const [revision,setRevision]=useState(0);
  const refreshRequested=useRef<string|undefined>(undefined);
  const comparisons=useRef(new Map<string,QualityPage>());
  const [response,setResponse]=useState<{key:string; value?:QualityPage}>();
  const page=level==='team'?teamPage:memberPage;
  const params=new URLSearchParams(query);
  params.set('section','breakdown');
  params.set('groupBy',level);
  const memberTeamId=teamId??params.get('teamId')??(initialLevel==='member'?comparisonTeams[0]?.id:undefined);
  if(level==='member'&&memberTeamId)params.set('teamId',memberTeamId);
  const scope=params.toString();
  const full=!!sort;
  const requestKey=`${scope}&${full?'full=true':`page=${page}`}`;
  const fullKey=`${scope}&full=true`;
  const key=`${requestKey}:${revision}`;
  const cached=comparisons.current.get(fullKey)??comparisons.current.get(requestKey);
  const loaded=refreshRequested.current===scope?undefined:cached??(response?.key===key?response.value:undefined);
  const busy=!loaded&&response?.key!==key;
  let data=loaded;
  if(loaded&&loaded.rows.length===loaded.total){
    const rows=[...loaded.rows];
    if(sort){
      const sortValue=(row:QualityRow)=>{
        const counts=distribution(row);
        if(!counts)return null;
        const count=counts.stars[sort.star-1];
        return sortMetric==='count'?count:counts.firstDispatchCustomers?count/counts.firstDispatchCustomers:null;
      };
      rows.sort((left,right)=>{
        const a=sortValue(left),b=sortValue(right);
        return a===null||b===null?Number(a===null)-Number(b===null):(sort.direction==='asc'?1:-1)*(a-b);
      });
    }
    data={...loaded,rows:rows.slice((page-1)*loaded.pageSize,page*loaded.pageSize)};
  }

  useEffect(()=>{
    if(refreshRequested.current!==scope&&(comparisons.current.has(fullKey)||comparisons.current.has(requestKey)))return;
    const controller=new AbortController();
    const refresh=refreshRequested.current===scope;
    const urlQuery=new URLSearchParams(requestKey);
    if(refresh)urlQuery.set('refresh','true');
    const applied=()=>{
      if(refreshRequested.current===scope)refreshRequested.current=undefined;
    };
    api<QualityPage>(`/metrics/customer-quality?${urlQuery}`,{signal:controller.signal}).then(value=>{
      if(controller.signal.aborted)return;
      applied();
      const valid=value.kind===level&&Array.isArray(value.rows)&&(!full||value.rows.length===value.total);
      if(valid){
        if(comparisons.current.size>=40)comparisons.current.delete(comparisons.current.keys().next().value!);
        comparisons.current.set(requestKey,value);
      }
      setResponse({key,value:valid?value:undefined});
    }).catch(()=>{
      if(controller.signal.aborted)return;
      applied();
      setResponse({key});
    });
    return ()=>controller.abort();
  },[key,level,requestKey,full,fullKey,scope]);

  const refresh=()=>{
    for(const cachedKey of comparisons.current.keys()){
      if(cachedKey.startsWith(`${scope}&`))comparisons.current.delete(cachedKey);
    }
    refreshRequested.current=scope;
    setRevision(value=>value+1);
  };
  const resetPage=()=> (level==='team'?setTeamPage:setMemberPage)(1);
  const selectMemberTeam=(nextTeamId?:string)=>{
    setTeamId(nextTeamId);
    setMemberPage(1);
  };

  const switchLevel = (next: Level) => {
    setLevel(next);
    setSort(undefined);
    selectMemberTeam();
  };

  const orderByStar = (star: number) => {
    setSort(previous=>({star,direction:previous?.star===star&&previous.direction==='desc'?'asc':'desc'}));
    resetPage();
  };

  return <Drawer open width="min(1020px, 100vw)" rootClassName="customer-quality-comparison" onClose={onClose}
    title="首次派单客户星级对比"
    extra={<RefreshDataButton size="small" loading={busy} onClick={refresh}>刷新对比</RefreshDataButton>}>
    <Space direction="vertical" size={16} style={{width:'100%'}} aria-busy={busy}>
      {initialLevel==='team' && <Segmented aria-label="对比方式" value={level} onChange={switchLevel}
        options={[{label:'团队对比',value:'team'},{label:'个人对比',value:'member'}]}/>}
      <Flex align="center" gap={12} wrap="wrap">
        {level==='member' && comparisonTeams.length>0 && <Select<string> aria-label="筛选小组" placeholder="全部可见小组"
          className="customer-quality-team-filter" value={memberTeamId} disabled={initialLevel==='member'}
          allowClear={initialLevel==='team'} showSearch optionFilterProp="label" onChange={selectMemberTeam}
          options={comparisonTeams.map(({id,name})=>({label:name,value:id}))}/>}
        <Segmented<SortMetric> aria-label="星级排序依据" size="small" value={sortMetric} onChange={metric=>{setSortMetric(metric);if(sort)resetPage();}}
          options={[{label:'按人数',value:'count'},{label:'按占比',value:'share'}]}/>
      </Flex>
      {initialLevel==='team' && level==='member' && teamId &&
        <Button type="link" size="small" onClick={()=>selectMemberTeam()}>查看全部个人</Button>}
      <Typography.Text type="secondary">各星级占比按该行的首次派单人数计算。</Typography.Text>
      {busy?<Typography.Text type="secondary" role="status">正在加载{level==='team'?'团队':'个人'}对比…</Typography.Text>
        :!data?<Alert type="error" showIcon message="暂时无法读取星级对比，请重试。"/>
        :data.rows.length===0?<Typography.Text type="secondary">所选范围暂无可查看的{level==='team'?'团队':'成员'}。</Typography.Text>
        :<div className="customer-quality-table">
          <table aria-label={level==='team'?'团队星级对比':'个人星级对比'}>
            <thead><tr>
              <th scope="col">{level==='team'?'团队':'成员'}</th>
              <th scope="col">首次派单</th>
              {starLevels.map(star=>{
                const order=sort?.star===star?sort.direction:undefined;
                return <th scope="col" key={star} aria-sort={order==='asc'?'ascending':order==='desc'?'descending':undefined}>
                  <button type="button" className="customer-quality-sort" onClick={()=>orderByStar(star)}
                    aria-label={`按 ${star} 星客户${sortMetric==='count'?'人数':'占比'}${order==='desc'?'升序':'降序'}排序`}>
                    <StarFilled aria-hidden/> {star} 星 <span aria-hidden>{order==='asc'?'↑':order==='desc'?'↓':'↕'}</span>
                  </button>
                </th>;
              })}
            </tr></thead>
            <tbody>{data.rows.map(row=>{
              const counts=distribution(row);
              return <tr key={row.id}>
                <th scope="row">{level==='team'
                  ?<Button type="link" onClick={()=>{setLevel('member');setSort(undefined);selectMemberTeam(row.id);}}>
                    {row.name}<RightOutlined aria-hidden/>
                  </Button>
                  :<><span>{row.name}</span>{!memberTeamId && row.teamName &&
                    <span className="customer-quality-team-name">{row.teamName}</span>}</>}</th>
                {counts?<><td className="customer-quality-denominator">{format.format(counts.firstDispatchCustomers)} 人</td>
                  {counts.stars.map((count,index)=>{
                    const share=counts.firstDispatchCustomers?count/counts.firstDispatchCustomers:null;
                    return <td className="customer-quality-star-cell" key={index}>
                      <strong>{share===null?'—':percent.format(share)}</strong>
                      <span>{format.format(count)} 人</span>
                      {share!==null && <span className="customer-quality-meter" aria-hidden>
                        <span style={{width:`${share*100}%`}}/>
                      </span>}
                    </td>;
                  })}</>
                  :<td colSpan={5} className="customer-quality-row-status">{row.syncStatus==='UNBOUND'?'有成员待绑定 CRM':'CRM 数据待确认'}</td>}
              </tr>;
            })}</tbody>
          </table>
        </div>}
      {data && data.total>data.pageSize && <Pagination current={page} pageSize={data.pageSize} total={data.total}
        showSizeChanger={false} onChange={value=>(level==='team'?setTeamPage:setMemberPage)(value)}/>}
    </Space>
  </Drawer>;
}
