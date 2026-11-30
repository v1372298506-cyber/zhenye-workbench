import {useEffect, useState} from 'react';
import {Alert, Card, Col, Empty, List, Row, Skeleton, Space, Typography} from 'antd';
import {Link} from 'react-router-dom';
import {api} from '../../api';
import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import type {User} from '../../types';
import {DispatchCitiesTopFive} from '../data-center/WeeklyDispatchCities';

type DirectionItem = {name:string; dispatchCustomers:number; share:number};
type DirectionResult = {
  asOf: string;
  syncStatus: 'SUCCESS' | 'STALE';
  directions: (DirectionItem & {details: DirectionItem[]})[];
};

export function AcquisitionDirectionPage({user}: {user: User}) {
  const month = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date()).slice(0,7);
  const [result, setResult] = useState<DirectionResult>();
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const team = user.role === 'MANAGER';
  const query = new URLSearchParams({month});
  if (team) query.set('scope','TEAM');
  const requestPath = `/metrics/acquisition-direction?${query}`;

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

  const ready = result?.syncStatus === 'SUCCESS';
  const hasDispatch = ready && result.directions.some(group=>group.dispatchCustomers>0);
  return <main className="page">
    <Space direction="vertical" size={12} style={{marginBottom:18}}>
      <Link to="/">返回工作台</Link>
      <Typography.Title level={2} style={{margin:0}}>本月获客方向</Typography.Title>
      <Space wrap>
        <Typography.Text type="secondary">{team?'本组':'个人'}派单数据{ready?` · 截至 ${result.asOf}`:''}</Typography.Text>
        <RefreshDataButton loading={loading} onClick={()=>setRetry(value=>value+1)}>刷新方向</RefreshDataButton>
      </Space>
    </Space>
    {loading?<Skeleton active/>:!ready?<Alert showIcon type="warning" message="本月获客方向待确认" description="暂时无法读取 CRM 派单项目，请稍后刷新。"/>:!hasDispatch?<Empty description="本月暂无派单项目"/>:
      <Row gutter={[16,16]}>{result.directions.map(group=><Col xs={24} lg={8} key={group.name}>
        <Card title={group.name} extra={<strong>{group.dispatchCustomers.toLocaleString()} 人 · {group.share}%</strong>}>
          <List size="small" dataSource={group.details} locale={{emptyText:'暂无派单项目'}}
            renderItem={item=><List.Item><span>{item.name}</span><span>{item.dispatchCustomers.toLocaleString()} 人 · {item.share}%</span></List.Item>}/>
        </Card>
      </Col>)}</Row>}
    <DispatchCitiesTopFive active requestPath={`${requestPath}&section=dispatch-city`} refreshKey={JSON.stringify([user.id,user.teamId])}/>
  </main>;
}
