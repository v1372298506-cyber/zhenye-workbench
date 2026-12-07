import {RightOutlined, StarFilled} from '@ant-design/icons';
import {Alert, Button, Card, Drawer, Flex, Pagination, Progress, Space, Typography} from 'antd';
import {useEffect, useState} from 'react';
import {api} from '../../api';
import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import './customer-quality.css';

type Level = 'team' | 'member';
type QualityDistribution = {
  syncStatus: 'SUCCESS' | 'UNBOUND' | 'UNAVAILABLE';
  firstDispatchCustomers: number | null;
  stars: number[] | null;
};
type QualityResult = QualityDistribution & {drillDown: Level | null};
type QualityRow = QualityDistribution & {id: string; name: string};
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

export function CustomerQualityRatings({query, compact=false}: {query: string; compact?: boolean}) {
  const [revision, setRevision] = useState(0);
  const [settled, setSettled] = useState(-1);
  const [report, setReport] = useState<KnownDistribution>();
  const [drillDown, setDrillDown] = useState<Level | null>(null);
  const [selectedStar, setSelectedStar] = useState<number>();
  const [error, setError] = useState('');
  const loading = settled !== revision;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(query);
    if (revision) params.set('refresh', 'true');
    api<QualityResult>(`/metrics/customer-quality?${params}`, {signal: controller.signal}).then(result => {
      if (controller.signal.aborted) return;
      setDrillDown(result.drillDown);
      const data = distribution(result);
      if (data) {
        setReport(data);
        setError('');
      } else if (result.syncStatus === 'UNBOUND') {
        setReport(undefined);
        setError('当前范围有成员未绑定 CRM 员工 ID。');
      } else {
        setError('首次派单客户的星级数据待确认，请重试。');
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError('暂时无法读取首次派单客户的星级，请重试。');
    }).finally(() => {
      if (!controller.signal.aborted) setSettled(revision);
    });
    return () => controller.abort();
  }, [query, revision]);

  return <Card className={compact?'customer-quality customer-quality--compact':'panel customer-quality'}
    size={compact?'small':'default'} title="首次派单客户星级占比"
    extra={<RefreshDataButton size={compact?'small':'middle'} loading={loading} onClick={() => setRevision(value => value + 1)}>刷新星级</RefreshDataButton>}>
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
              {drillDown && <span className="customer-quality-link">查看{drillDown==='team'?'团队':'成员'} <RightOutlined aria-hidden/></span>}
            </>;
            return drillDown
              ? <button type="button" className="customer-quality-tile" key={star} onClick={()=>setSelectedStar(star)}>{contents}</button>
              : <div className="customer-quality-tile" key={star}>{contents}</div>;
          })}
        </div>
        {report.firstDispatchCustomers===0 && <Typography.Text type="secondary">所选范围暂无首次派单客户。</Typography.Text>}
      </>}
      {!loading && !report && drillDown && <Button onClick={()=>setSelectedStar(1)}>查看{drillDown==='team'?'团队':'成员'}星级</Button>}
    </Space>
    {selectedStar!==undefined && drillDown && <CustomerQualityBreakdown query={query} initialLevel={drillDown}
      initialStar={selectedStar} onClose={()=>setSelectedStar(undefined)}/>}
  </Card>;
}

function CustomerQualityBreakdown({query, initialLevel, initialStar, onClose}: {
  query: string; initialLevel: Level; initialStar: number; onClose: () => void;
}) {
  const [star, setStar] = useState(initialStar);
  const [team, setTeam] = useState<QualityRow>();
  const [teamPage, setTeamPage] = useState(1);
  const [memberPage, setMemberPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [response, setResponse] = useState<{key: string; value?: QualityPage}>();
  const level = team?'member':initialLevel;
  const page = level==='team'?teamPage:memberPage;
  const params = new URLSearchParams(query);
  params.set('section','breakdown');
  params.set('page',String(page));
  if(team) params.set('teamId',team.id);
  const requestKey=params.toString();
  const key=`${requestKey}:${revision}`;
  const busy=response?.key!==key;
  const data=busy?undefined:response?.value;

  useEffect(()=>{
    const controller=new AbortController();
    const urlQuery=new URLSearchParams(requestKey);
    if(revision)urlQuery.set('refresh','true');
    api<QualityPage>(`/metrics/customer-quality?${urlQuery}`,{signal:controller.signal}).then(value=>{
      if(!controller.signal.aborted)setResponse({key,value:value.kind===level&&Array.isArray(value.rows)?value:undefined});
    }).catch(()=>{
      if(!controller.signal.aborted)setResponse({key});
    });
    return ()=>controller.abort();
  },[key,level,requestKey,revision]);

  return <Drawer open width={620} onClose={onClose}
    title={team?`${team.name} · 成员星级占比`:`${level==='team'?'团队':'成员'}星级占比`}
    extra={<RefreshDataButton size="small" loading={busy} onClick={()=>setRevision(value=>value+1)}>刷新明细</RefreshDataButton>}>
    <Space direction="vertical" size={16} style={{width:'100%'}} aria-busy={busy}>
      {team && <Button type="link" onClick={()=>{setTeam(undefined);setRevision(0);}}>返回团队</Button>}
      <Space wrap>
        {starLevels.map(value=><Button key={value} type={star===value?'primary':'default'} aria-pressed={star===value} onClick={()=>setStar(value)}>{value} 星</Button>)}
      </Space>
      {busy?<Typography.Text type="secondary" role="status">正在加载{level==='team'?'团队':'成员'}占比…</Typography.Text>
        :!data?<Alert type="error" showIcon message="暂时无法读取星级明细，请重试。"/>
        :data.rows.length===0?<Typography.Text type="secondary">所选范围暂无可查看的{level==='team'?'团队':'成员'}。</Typography.Text>
        :<div className="customer-quality-table">
          <table>
            <thead><tr><th scope="col">{level==='team'?'团队':'成员'}</th><th scope="col">首次派单</th><th scope="col">{star} 星客户</th><th scope="col">{star} 星占比</th></tr></thead>
            <tbody>{data.rows.map(row=>{
              const counts=distribution(row);
              const count=counts?.stars[star-1];
              return <tr key={row.id}>
                <th scope="row">{level==='team'
                  ?<Button type="link" onClick={()=>{setTeam(row);setMemberPage(1);setRevision(0);}}>{row.name}</Button>:row.name}</th>
                {counts?<><td>{format.format(counts.firstDispatchCustomers)} 人</td><td>{format.format(count!)} 人</td>
                  <td>{counts.firstDispatchCustomers?percent.format(count!/counts.firstDispatchCustomers):'—'}</td></>
                  :<td colSpan={3} className="customer-quality-row-status">{row.syncStatus==='UNBOUND'?'有成员待绑定 CRM':'CRM 数据待确认'}</td>}
              </tr>;
            })}</tbody>
          </table>
        </div>}
      {data && data.total>data.pageSize && <Pagination current={page} pageSize={data.pageSize} total={data.total}
        showSizeChanger={false} onChange={value=>{(level==='team'?setTeamPage:setMemberPage)(value);setRevision(0);}}/>}
    </Space>
  </Drawer>;
}
