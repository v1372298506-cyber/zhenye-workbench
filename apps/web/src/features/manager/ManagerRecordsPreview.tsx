import {Button,Space,Tag} from 'antd';
import type {ManagerDashboardRecords} from '../../types';
import {NewcomerTag} from '../../shared/components/NewcomerTag';

/** Workbench-only records remain usable while CRM assessments are pending. */
export function ManagerRecordsPreview({records,error,onRetry,onOpenReports}:{records:ManagerDashboardRecords;error?:string;onRetry?:()=>void;onOpenReports:(row?:{memberId:string})=>void}){
  const missing=records.rows.filter(row=>!row.onLeave&&!row.reportUpdatedAt);
  return <section className="manager-core-workspace" aria-label="组员核心记录">
    <div className="manager-core-toolbar"><div className="manager-core-heading"><b>组员经营记录</b><span>{records.date} · {records.rows.length} 名组员</span></div><Space><Tag>名单与日报已加载</Tag><Button onClick={()=>onOpenReports()}>核验日报</Button></Space></div>
    <p role="status">{error?'CRM 与预警暂时无法读取；名单和日报仍可使用。':'CRM 与参考基准正在核对；当前仅展示账号和日报，不代表已经达标或异常已解除。'}{onRetry&&error&&<Button onClick={onRetry}>重新核对</Button>}</p>
    <p>{missing.length?`未提交 ${missing.length} 人：${missing.map(row=>row.name).join('、')}`:'当前无缺报成员（休假成员不计入缺报）'}</p>
    <div className="manager-member-list">{records.rows.map(row=><article key={row.memberId} className="manager-member-card is-gray">
      <div className="member-card-heading"><div><b>{row.name} <NewcomerTag value={row.newcomer}/></b><Tag>{row.onLeave?'休假中':!row.reportUpdatedAt?'未提交日报':row.reportStatus==='APPROVED'?'日报已核验':row.reportStatus==='NEEDS补充'?'日报需补充':'日报待核验'}</Tag></div><Button onClick={()=>onOpenReports(row)}>查看日报</Button></div>
      <div className="member-card-metrics has-dispatch"><div><span>账号</span><b>{row.accountCount}</b></div><div><span>私信</span><b>{row.privateMessages??'—'}</b></div><div><span>CRM 获客</span><b>—</b><small>{row.crmBound?'CRM 待确认':'待绑定 CRM 员工 ID'}</small></div><div className="dispatch-emphasis"><span>派单客户</span><b>—</b><small>{row.crmBound?'首次派单待确认':'待绑定 CRM 员工 ID'}</small></div><div><span>经营预警</span><b>待判断</b></div></div>
    </article>)}</div>
  </section>;
}
