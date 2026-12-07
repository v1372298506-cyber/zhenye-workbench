import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { NewcomerTag } from "../../shared/components/NewcomerTag";
import { BoundedTable as Table } from "../../shared/components/BoundedTable";
import { Button, Card, Col, Empty, Flex, Row, Statistic, Tag, Typography } from "antd";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../../api";
import { isAdminRole } from "../../app/access";
import type { LearningSubmission } from "../../types";
import type { WorkspaceData } from "../../app/useWorkspace";
import { MiniTrend } from "../home/WorkbenchHome";

export function MemberProfilePage({data}:{data:WorkspaceData}) {
  const {id}=useParams();const nav=useNavigate();const [submissions,setSubmissions]=useState<LearningSubmission[]>([]);
  const member=data.members.find((item)=>item.id===id);const team=data.effectiveness?.teams.find((item)=>item.teamId===member?.teamId);const effect=team?.members.find((item)=>item.memberId===id);const tasks=data.tasks.filter((item)=>item.assigneeId===id);const interventions=data.interventionEffects.filter((item)=>item.memberId===id);
  const allowed=member&&(isAdminRole(data.user?.role)||data.user?.id===member.id||data.user?.role==='MANAGER'&&data.user.teamId===member.teamId);
  useEffect(()=>{if(allowed)void api<LearningSubmission[]>('/learning/submissions').then((items)=>setSubmissions(items.filter((item)=>item.userId===id)));},[id,allowed]);
  if(!allowed)return <div className="page"><Empty description="无权查看该成员资料"/></div>;if(!effect)return <div className="page"><Empty description="该成员暂无成长快照"/></div>;
  const status=effect.status==='AVERAGE_REACHED'?{color:'green',label:'已达团队人均'}:effect.status==='NEAR_AVERAGE'?{color:'orange',label:'接近团队人均'}:{color:'red',label:'需要重点提升'};return <div className="page member-profile"><Flex justify="space-between" align="center"><div><Button type="link" onClick={()=>nav(-1)}>← 返回</Button><Typography.Title level={2}>{member.name} <NewcomerTag value={effect.newcomer}/> · 个人成长档案</Typography.Title><Typography.Paragraph type="secondary">{team?.teamName} · {dayjs(member.joinedAt).format('YYYY年M月D日')}入职 · 第 {effect.daysInRole} 天 · {effect.stage} <Tag color={member.joinedAtSource==='CRM'?'green':'default'}>{member.joinedAtSource==='CRM'?'CRM入职时间':'手工入职时间'}</Tag></Typography.Paragraph></div><Tag color={status.color}>{status.label}</Tag></Flex>
    <Row gutter={[14,14]}><Col xs={12} lg={6}><Card><Statistic title="当前人均达成" value={effect.averageScore} suffix="%"/></Card></Col><Col xs={12} lg={6}><Card><Statistic title="学习通过率" value={effect.learningRate} suffix="%"/></Card></Col><Col xs={12} lg={6}><Card><Statistic title="待完成任务" value={effect.openTasks} suffix="项"/></Card></Col><Col xs={12} lg={6}><Card><Statistic title="首次达标" value={effect.daysToAverage??0} suffix={effect.daysToAverage?'天':'未达标'}/></Card></Col></Row>
    <div className="section-title"><Typography.Title level={3}>指标与成长趋势</Typography.Title><Typography.Text type="secondary">连续落后 {effect.consecutiveBelowDays} 天</Typography.Text></div><Card className="panel"><Row gutter={[16,16]}>{[['有效客资',effect.values.validLeads,team?.benchmarks.validLeads],['派单客户',effect.values.dispatchCustomers,team?.benchmarks.dispatchCustomers],['成交金额',effect.values.gmv,team?.benchmarks.gmv]].map(([name,value,benchmark])=><Col xs={24} md={8} key={String(name)}><div className="growth-metric"><span>{name}</span><b>{Number(value).toLocaleString()}{name==='成交金额'?'元':'人'}</b><small>团队人均 {Math.round(Number(benchmark??0)).toLocaleString()}</small></div></Col>)}</Row><MiniTrend values={effect.trend.map((item)=>item.averageScore)}/></Card>
    <Row gutter={[18,18]} style={{marginTop:18}}><Col xs={24} xl={12}><Card className="panel" title="学习验收记录"><Table size="small" rowKey="id" pagination={false} dataSource={submissions} columns={[{title:'课程',render:(_,item)=>item.moduleId},{title:'状态',render:(_,item)=><Tag color={item.status==='APPROVED'?'green':item.status==='REJECTED'?'red':'orange'}>{item.status==='APPROVED'?'通过':item.status==='REJECTED'?'重做':'待验收'}</Tag>},{title:'提交时间',dataIndex:'submittedAt',render:(value)=>dayjs(value).format('M月D日 HH:mm')}]} /></Card></Col><Col xs={24} xl={12}><Card className="panel" title="任务与干预记录"><Table size="small" rowKey="id" pagination={false} dataSource={tasks} columns={[{title:'任务',dataIndex:'title'},{title:'诊断',dataIndex:'diagnosisType',render:(value)=>value??'常规任务'},{title:'状态',dataIndex:'status',render:(value)=><Tag>{value==='DONE'?'已完成':value==='SUBMITTED'?'待验收':'进行中'}</Tag>}]} />{interventions.length>0&&<Typography.Paragraph type="secondary">最近干预：{interventions[0].diagnosisType}，指标变化 {interventions[0].change>=0?'+':''}{interventions[0].change}</Typography.Paragraph>}</Card></Col></Row>
  </div>;
}
