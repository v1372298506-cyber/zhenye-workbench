import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { BoundedTable as Table } from "../../shared/components/BoundedTable";
import { Button, Card, Col, Flex, Row, Spin, Tag, Typography } from "antd";
import { api } from "../../api";
import type { OperationsStatus } from "../../types";

export function OperationsPage() {
  const [status,setStatus]=useState<OperationsStatus>();
  const [loading,setLoading]=useState(true);
  const load=async()=>{setLoading(true);try{setStatus(await api<OperationsStatus>('/admin/operations'));}finally{setLoading(false);}};
  useEffect(()=>{void load();const timer=window.setInterval(()=>void load(),60_000);return()=>window.clearInterval(timer);},[]);
  const serviceLabel:Record<string,string>={api:'工作台 API',database:'PostgreSQL 数据库',crm:'CRM 数据网关'};
  const actionLabel:Record<string,string>={PASSWORD_CHANGE:'修改个人密码',APP_CREATE:'新增应用',APP_UPDATE:'修改应用',TEAM_CREATE:'新增团队',TEAM_UPDATE:'修改团队',TEAM_DELETE:'删除团队',MEMBER_CREATE:'新增成员',MEMBER_UPDATE:'修改成员',MEMBER_REACTIVATE:'恢复在职并启用账号',MEMBER_DELETE:'删除成员',MEMBER_PASSWORD_RESET:'重置成员密码',METRIC_CREATE:'新增指标',METRIC_UPDATE:'修改指标',GOAL_BATCH_SAVE:'批量设置月目标',GOAL_UPDATE:'修改月目标',GOAL_DELETE:'删除月目标',DAILY_GOAL_BATCH_SAVE:'批量设置今日目标',DAILY_GOAL_DELETE:'删除今日目标',TASK_CREATE:'派发任务',TASK_SUBMIT:'提交任务',TASK_APPROVE:'验收任务'};
  const entries=status?Object.entries(status.services):[];
  return <div className="page operations-page"><Flex justify="space-between" align="center"><div><Typography.Title level={2}>运行保障</Typography.Title><Typography.Paragraph type="secondary">查看服务健康、自动备份和关键操作记录。</Typography.Paragraph></div><Button loading={loading} onClick={()=>void load()}>立即检查</Button></Flex><Spin spinning={loading&&!status}>
    <Row gutter={[16,16]}>{entries.map(([key,value])=><Col xs={24} md={8} key={key}><Card className="panel service-card"><Flex justify="space-between" align="start"><div><Typography.Text type="secondary">{serviceLabel[key]}</Typography.Text><Typography.Title level={3}>{value.status==='HEALTHY'?'运行正常':value.status==='MOCK'?'模拟模式':'需要处理'}</Typography.Title></div><span className={`service-dot ${value.status==='HEALTHY'?'healthy':'warning'}`}/></Flex>{'latencyMs' in value&&<Typography.Text type="secondary">响应 {value.latencyMs}ms</Typography.Text>}</Card></Col>)}</Row>
    <Row gutter={[16,16]} className="operations-row"><Col xs={24} lg={12}><Card className="panel" title="自动备份"><Flex vertical gap={8}><Tag color={status?.backup?.status==='SUCCESS'?'green':'red'}>{status?.backup?.status==='SUCCESS'?'最近备份成功':'暂无成功备份'}</Tag><Typography.Text>执行时间：{status?.backup?.checkedAt?dayjs(status.backup.checkedAt).format('YYYY-MM-DD HH:mm:ss'):'--'}</Typography.Text><Typography.Text>备份大小：{status?.backup?.sizeBytes?`${(status.backup.sizeBytes/1024/1024).toFixed(2)} MB`:'--'}</Typography.Text><Typography.Text type="secondary">每日 03:30 自动执行，保留 {status?.backup?.retentionDays??14} 天</Typography.Text></Flex></Card></Col><Col xs={24} lg={12}><Card className="panel" title="五分钟巡检"><Flex vertical gap={8}><Tag color={status?.monitor?.status==='HEALTHY'?'green':'red'}>{status?.monitor?.status==='HEALTHY'?'所有服务正常':'发现服务异常'}</Tag><Typography.Text>巡检时间：{status?.monitor?.checkedAt?dayjs(status.monitor.checkedAt).format('YYYY-MM-DD HH:mm:ss'):'--'}</Typography.Text><Typography.Text type="secondary">异常会写入服务器系统日志，运行保障页同步显示。</Typography.Text></Flex></Card></Col></Row>
    <div className="section-title"><Typography.Title level={3}>操作审计日志</Typography.Title><Typography.Text type="secondary">最近 100 条关键变更</Typography.Text></div><Table rowKey="id" dataSource={status?.auditLogs??[]} pagination={{pageSize:15,hideOnSinglePage:true}} columns={[{title:'时间',dataIndex:'createdAt',width:180,render:(value:string)=>dayjs(value).format('YYYY-MM-DD HH:mm:ss')},{title:'操作人',dataIndex:'actorName',width:120},{title:'操作',dataIndex:'action',render:(value:string)=><Tag color="blue">{actionLabel[value]??value}</Tag>},{title:'对象',dataIndex:'resourceId',render:(value:string|null,row)=><Typography.Text type="secondary">{row.resource}{value?` · ${value}`:''}</Typography.Text>}]} />
  </Spin></div>;
}
