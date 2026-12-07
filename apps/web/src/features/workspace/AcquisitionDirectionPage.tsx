import {useEffect, useState} from 'react';
import {Alert, Card, Col, DatePicker, Empty, List, Row, Segmented, Select, Skeleton, Space, Typography} from 'antd';
import {RightOutlined} from '@ant-design/icons';
import dayjs, {type Dayjs} from 'dayjs';
import {Link} from 'react-router-dom';
import {api} from '../../api';
import {roleBrand} from '../../app/access';
import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import type {User} from '../../types';
import {DispatchCitiesTopFive} from '../data-center/WeeklyDispatchCities';
import {dealCycleHint} from '../data-center/deal-cycle';

import './workspace-directions.css';

type ProjectShare = {name:string; dispatchCustomers:number; share:number};
type DirectionItem = ProjectShare & {children?: Array<ProjectShare & {id:string}>};
type NamedCycle = {name:string;days:number|null;samples:number|null};
type DirectionCycleResult = {
  directions: Array<NamedCycle & {details:NamedCycle[]}>;
  warning?:string;
};
type Brand = 'ALL'|'ZHENYAN'|'YEMEI';
type ManagedTeam = {id:string;name:string;departmentName:string};
const brandNames:Record<Brand,string>={ALL:'全部品牌',ZHENYAN:'帧颜',YEMEI:'野美'};
type DirectionResult = {
  syncStatus: 'SUCCESS' | 'STALE';
  directions: (DirectionItem & {details: DirectionItem[]})[];
};

const dispatchShare = (item:ProjectShare) => `${item.dispatchCustomers.toLocaleString()} 人 · ${item.share}%`;

function CycleSummary({cycle,busy}: {cycle?:NamedCycle;busy:boolean}) {
  const value=busy?'读取中':cycle?.days!=null?`${cycle.days.toLocaleString('zh-CN',{maximumFractionDigits:2})} 天`
    :cycle?.samples===0?'暂无有效样本':'待确认';
  return <small className="acquisition-project-cycle" title={dealCycleHint}>平均成交周期 {value}
    {cycle?.days!=null&&cycle.samples!=null&&` · ${cycle.samples} 单`}</small>;
}

function DirectionProject({item,cycle,busy}: {item: DirectionItem;cycle?:NamedCycle;busy:boolean}) {
  const metrics=<span className="acquisition-project-metrics">
    <span>{dispatchShare(item)}</span><CycleSummary cycle={cycle} busy={busy}/>
  </span>;
  if (!item.children?.length) return <div className="acquisition-project-line">
    <span>{item.name}</span>{metrics}
  </div>;
  return <details className="acquisition-project">
    <summary className="acquisition-project-line">
      <span><RightOutlined aria-hidden="true"/> {item.name}</span>{metrics}
    </summary>
    <div className="acquisition-project-children">
      <p>子项目 · 占本期全部派单人数</p>
      <ul aria-label={`${item.name}子项目`}>
        {item.children.map(child=><li className="acquisition-project-line" key={child.id}>
          <span>{child.name}</span><strong>{dispatchShare(child)}</strong>
        </li>)}
      </ul>
    </div>
  </details>;
}

export function AcquisitionDirectionPage({user, teamBrand}: {user: User; teamBrand?:Brand}) {
  const today=dayjs(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));
  const yesterday=today.subtract(1,'day');
  const [range,setRange]=useState<[Dayjs,Dayjs]>(()=>[yesterday.startOf('month'),yesterday]);
  const isCurrentMonth=range.every(date=>date.isSame(today,'month'));
  const lastMonth=today.subtract(1,'month');
  const [result, setResult] = useState<DirectionResult>();
  const [loading, setLoading] = useState(true);
  const [cycles,setCycles] = useState<DirectionCycleResult>();
  const [cycleLoading,setCycleLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [brand,setBrand]=useState<Brand>('ALL');
  const [teamId,setTeamId]=useState<string>();
  const [managedTeams,setManagedTeams]=useState<ManagedTeam[]>();
  const [teamListError,setTeamListError]=useState(false);
  const globalAdmin=user.role==='SUPER_ADMIN';
  const fixedBrand=roleBrand(user.role);
  const selectedBrand=globalAdmin?brand:fixedBrand;
  const departmentHead=!selectedBrand&&!!user.departmentAdmin;
  const team = user.role === 'MANAGER';
  const query = new URLSearchParams({startDate:range[0].format('YYYY-MM-DD'),endDate:range[1].format('YYYY-MM-DD')});
  if(selectedBrand){query.set('scope','BRAND');query.set('brand',selectedBrand);}
  else if(departmentHead){
    query.set('scope','DEPARTMENT');
    if(teamId)query.set('teamId',teamId);
  }else if (team) query.set('scope','TEAM');
  const requestPath = `/metrics/acquisition-direction?${query}`;
  // The report and acquisition routes authorize the same groups in these
  // contexts. Personal and entered-team contexts keep the original route.
  const reportBrand=selectedBrand??(!user.departmentTeamId
    ? departmentHead?user.departmentBrand:team?teamBrand:undefined
    : undefined);
  const reportTeam=departmentHead?teamId:team&&!selectedBrand?user.teamId:undefined;
  const cityPath=reportBrand
    ? `/metrics/sales-board?${new URLSearchParams({section:'dispatch-city',brand:reportBrand,
      startDate:range[0].format('YYYY-MM-DD'),endDate:range[1].format('YYYY-MM-DD'),
      ...(reportTeam?{teamId:reportTeam}:{})})}`
    : `${requestPath}&section=dispatch-city`;
  const scopeLabel=selectedBrand?brandNames[selectedBrand]:departmentHead
    ? managedTeams?.find(item=>item.id===teamId)?.name??'所辖部门'
    : team?'本组':'个人';

  useEffect(()=>{
    if(!departmentHead)return;
    const request=new AbortController();
    setTeamListError(false);
    void api<ManagedTeam[]>('/departments/managed-teams',{signal:request.signal})
      .then(items=>{
        if(request.signal.aborted)return;
        setManagedTeams(items);
        setTeamId(value=>items.some(item=>item.id===value)?value:undefined);
      })
      .catch(()=>{if(!request.signal.aborted)setTeamListError(true);});
    return ()=>request.abort();
  },[departmentHead,user.id,retry]);

  useEffect(()=>{
    const request = new AbortController();
    setLoading(true);
    setResult(undefined);
    void api<DirectionResult>(requestPath, {signal:request.signal})
      .then(value=>{if (!request.signal.aborted) setResult(value);})
      .catch(()=>{})
      .finally(()=>{if (!request.signal.aborted) setLoading(false);});
    return ()=>request.abort();
  },[requestPath, retry, user.id, user.teamId]);

  useEffect(()=>{
    const request=new AbortController();
    setCycles(undefined);
    setCycleLoading(true);
    void api<DirectionCycleResult>(`${requestPath}&section=dispatch-cycle`,{signal:request.signal})
      .then(value=>{if(!request.signal.aborted&&Array.isArray(value.directions))setCycles(value);})
      .catch(()=>{})
      .finally(()=>{if(!request.signal.aborted)setCycleLoading(false);});
    return ()=>request.abort();
  },[requestPath,retry,user.id,user.teamId]);

  const ready = result?.syncStatus === 'SUCCESS';
  const hasDispatch = ready && result.directions.some(group=>group.dispatchCustomers>0);
  return <main className="page">
    <Space direction="vertical" size={12} style={{marginBottom:18}}>
      <Link to="/">返回工作台</Link>
      <Typography.Title level={2} style={{margin:0}}>{isCurrentMonth?'本月获客方向':'获客方向'}</Typography.Title>
      <Space wrap>
        {globalAdmin&&<Segmented<Brand> aria-label="获客方向品牌" value={brand} onChange={setBrand}
          options={(Object.keys(brandNames) as Brand[]).map(value=>({value,label:brandNames[value]}))}/>}
        {departmentHead&&<Select aria-label="获客方向小组" value={teamId??''} onChange={value=>setTeamId(value||undefined)}
          style={{minWidth:180}} loading={!managedTeams&&!teamListError}
          options={[{value:'',label:'所辖部门汇总'},...(managedTeams??[]).map(item=>({value:item.id,label:`${item.name} · ${item.departmentName}`}))]}/>}
        <DatePicker.RangePicker
          allowClear={false} id={{start:'acquisition-start-date',end:'acquisition-end-date'}}
          value={range} placeholder={['开始日期','结束日期']} format="YYYY-MM-DD" disabledDate={date=>date.isAfter(yesterday,'day')}
          presets={[
            {label:'最近 7 天',value:[yesterday.subtract(6,'day'),yesterday]},
            {label:'上月',value:[lastMonth.startOf('month'),lastMonth.endOf('month')]},
          ]}
          onChange={dates=>{if(dates?.[0]&&dates[1])setRange([dates[0],dates[1]]);}}
        />
        <Typography.Text type="secondary">{scopeLabel}派单数据</Typography.Text>
        <RefreshDataButton loading={loading||cycleLoading} onClick={()=>setRetry(value=>value+1)}>刷新方向</RefreshDataButton>
      </Space>
    </Space>
    {teamListError&&<Alert showIcon type="warning" message="小组列表暂时无法读取，请刷新方向。"/>}
    {loading?<Skeleton active/>:!ready?<Alert showIcon type="warning" message="获客方向待确认" description="暂时无法读取 CRM 派单项目，请稍后刷新。"/>:!hasDispatch?<Empty description="所选期间暂无派单项目"/>:
      <>{cycles?.warning&&<Typography.Paragraph type="secondary">{cycles.warning}</Typography.Paragraph>}
      <Row gutter={[16,16]}>{result.directions.map(group=>{
        const cycle=cycles?.directions.find(entry=>entry.name===group.name);
        return <Col xs={24} lg={8} key={group.name}>
        <Card title={group.name} extra={<span className="acquisition-project-metrics">
          <strong>{dispatchShare(group)}</strong><CycleSummary cycle={cycle} busy={cycleLoading}/>
        </span>}>
          <List size="small" dataSource={group.details} locale={{emptyText:'暂无派单项目'}}
            renderItem={item=><List.Item key={item.name}>
              <DirectionProject item={item} cycle={cycle?.details.find(entry=>entry.name===item.name)} busy={cycleLoading}/>
            </List.Item>}/>
        </Card>
      </Col>;
      })}</Row></>}
    <DispatchCitiesTopFive active requestPath={cityPath} refreshKey={JSON.stringify([user.id,user.teamId,retry])}/>
  </main>;
}
