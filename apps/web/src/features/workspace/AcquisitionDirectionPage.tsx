import {useEffect, useState} from 'react';
import {Alert, Card, Col, Empty, List, Row, Skeleton, Space, Typography} from 'antd';
import {RightOutlined} from '@ant-design/icons';
import {Link} from 'react-router-dom';
import {api} from '../../api';
import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import type {User} from '../../types';
import {DispatchCitiesTopFive} from '../data-center/WeeklyDispatchCities';

import './workspace-directions.css';

type ProjectShare = {name:string; dispatchCustomers:number; share:number};
type DirectionItem = ProjectShare & {children?: Array<ProjectShare & {id:string}>};
type DirectionResult = {
  asOf: string;
  syncStatus: 'SUCCESS' | 'STALE';
  directions: (DirectionItem & {details: DirectionItem[]})[];
};

const dispatchShare = (item:ProjectShare) => `${item.dispatchCustomers.toLocaleString()} 人 · ${item.share}%`;

function DirectionProject({item}: {item: DirectionItem}) {
  if (!item.children?.length) return <div className="acquisition-project-line">
    <span>{item.name}</span><span>{dispatchShare(item)}</span>
  </div>;
  return <details className="acquisition-project">
    <summary className="acquisition-project-line">
      <span><RightOutlined aria-hidden="true"/> {item.name}</span><span>{dispatchShare(item)}</span>
    </summary>
    <div className="acquisition-project-children">
      <p>子项目 · 占本父类派单人数</p>
      <ul aria-label={`${item.name}子项目`}>
        {item.children.map(child=><li className="acquisition-project-line" key={child.id}>
          <span>{child.name}</span><strong>{dispatchShare(child)}</strong>
        </li>)}
      </ul>
    </div>
  </details>;
}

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
            renderItem={item=><List.Item key={item.name}><DirectionProject item={item}/></List.Item>}/>
        </Card>
      </Col>)}</Row>}
    <DispatchCitiesTopFive active requestPath={`${requestPath}&section=dispatch-city`} refreshKey={JSON.stringify([user.id,user.teamId])}/>
  </main>;
}
