import {useEffect,useState} from 'react';
import {readHomeMetric} from '../home/read-home-metric';
import { Card, Tag, Tooltip } from 'antd';
import type { Effectiveness, Goal, Summary, User } from '../../types';
import { goalProgress, monthPace, paceLabels, type PaceState } from '../../goal-progress';
import './team-goals-board.css';
import { MemberProgressPanel } from './MemberProgressPanel';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { CrmDataStatus } from '../../shared/components/CrmDataStatus';

const metrics = [
  { code: 'first_dispatch_customers', field: 'dispatchCustomers', name: '派单客资', unit: '人', color: '#6144c9', caption: '客户推进' },
  { code: 'gmv', field: 'gmv', name: '成交金额', unit: '元', color: '#be8633', caption: '经营结果' },
] as const;
type Progress = ReturnType<typeof goalProgress>;
const number = (value: number | undefined, money = false) => value === undefined ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: money ? 2 : 0 });
const percent = (value: number | undefined) => value === undefined ? '—' : `${value.toFixed(1)}%`;
const memberDate=(value:string|null|undefined)=>value?new Date(value).toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'}):null;
const memberInMonth=(member:User,month:string)=>{const start=`${month}-01`,[year,value]=month.split('-').map(Number),end=new Date(Date.UTC(year,value,0)).toISOString().slice(0,10),joined=memberDate(member.joinedAt),left=memberDate(member.leftAt);return !!joined&&joined<=end&&(!left||left>=start);};

function PaceBar({ progress, timePercent, color }: { progress: Progress; timePercent: number; color: string }) {
  return <div className="goal-pace-track" aria-label={`完成率 ${percent(progress.percent)}，时间进度 ${percent(timePercent)}`}>
    <span style={{ width: `${Math.min(100, Math.max(0, progress.percent ?? 0))}%`, background: progress.state === 'BEHIND' ? '#dd716d' : color }} />
    {progress.target !== undefined && <Tooltip title={`时间进度 ${percent(timePercent)}`}><i style={{ left: `${timePercent}%` }} /></Tooltip>}
  </div>;
}

export function TeamGoalsBoard({ month, teamId, teamName, summary, goals, members, effectiveness, loading, editable=true, onSaved }: {
  month: string; teamId: string; teamName: string; summary?: Summary; goals: Goal[]; members: User[]; effectiveness?: Effectiveness; loading: boolean;
  editable?: boolean; onSaved: () => Promise<unknown>;
}) {
  const [dispatchSummary,setDispatchSummary]=useState<Summary>();
  useEffect(()=>{setDispatchSummary(undefined);if(summary?.month!==month||summary.values.first_dispatch_customers!==undefined)return;const controller=new AbortController();readHomeMetric<Summary>(`/metrics/summary?month=${month}&teamId=${encodeURIComponent(teamId)}`,controller.signal).then(value=>{if(!controller.signal.aborted)setDispatchSummary(value);}).catch(()=>{});return()=>controller.abort();},[month,teamId,summary]);
  const pace = monthPace(month);
  const periodGoals = goals.filter((goal) => goal.month === month);
  const teamGoals = periodGoals.filter((goal) => goal.scope === 'TEAM' && goal.teamId === teamId);
  const periodSummary = summary?.month === month ? summary : undefined;
  const operators = members.filter((member) => member.teamId === teamId && member.active && member.employmentStatus !== 'LEFT' && member.role !== 'SUPER_ADMIN' && memberInMonth(member,month));
  const targetEligibleOperators=operators.filter((member)=>memberDate(member.joinedAt)?.slice(0,7)!==month);
  const canUseDispatchSummary = dispatchSummary?.month===month&&dispatchSummary.syncStatus==='SUCCESS'&&!dispatchSummary.warning&&
    ((!dispatchSummary.currentSnapshot&&!periodSummary?.currentSnapshot)||
      (dispatchSummary.currentSnapshot===periodSummary?.currentSnapshot&&dispatchSummary.dataAsOf===periodSummary?.dataAsOf));
  const totals = metrics.map((metric) => {
    const progress = goalProgress(metric.code==='first_dispatch_customers'?(periodSummary?.values.first_dispatch_customers??(canUseDispatchSummary?dispatchSummary?.values.first_dispatch_customers:undefined)):periodSummary?.values[metric.code], teamGoals.find((goal) => goal.metricCode === metric.code)?.target, pace.percent, periodSummary?.syncStatus === 'SUCCESS'&&!periodSummary.warning&&!periodSummary.currentSnapshot);
    if(periodSummary?.currentSnapshot) progress.percent=undefined;
    const memberTargets = periodGoals.filter((goal) => goal.scope === 'USER' && goal.metricCode === metric.code && targetEligibleOperators.some((member) => member.id === goal.userId));
    return { ...metric, progress, memberTarget: memberTargets.reduce((sum, goal) => sum + goal.target, 0), configured: memberTargets.filter((goal) => goal.target > 0).length };
  });

  return <section className="team-goals-board">
    {!periodSummary && <FeedbackState kind={loading?'loading':'empty'} title={loading?'正在读取团队目标':'团队汇总暂不可用'} detail={loading?'成员进度会独立加载':'成员进度仍可独立查看，团队汇总可稍后重试'}/>}
    {periodSummary && <>
    <div className="goal-month-strip">
      <div><span className="goal-section-kicker">目标进度</span><h3>{teamName} · 月度目标</h3><p>仅统计当前在职且启用成员；当月入职成员的个人目标不纳入团队目标合计。</p></div>
      <div className="goal-calendar-pace"><span>本月时间进度 <b>{percent(pace.percent)}</b></span><div className="goal-calendar-track"><span style={{ width: `${pace.percent}%` }} /></div><small>已过 {pace.elapsed} / {pace.days} 天 · 剩余 {pace.remaining} 天（北京时间）</small></div>
    </div>
    <div className="team-goal-cards">
      {totals.map((metric) => <Card className={`team-month-goal ${metric.code==='first_dispatch_customers'?'dispatch-emphasis':''}`} key={metric.code}>
        <div className="goal-card-top"><span><i style={{ background: metric.color }} />{metric.name}</span><Tag color={paceLabels[metric.progress.state].color}>{paceLabels[metric.progress.state].label}</Tag></div>
        <div className="goal-card-value"><b className={metric.code==='first_dispatch_customers'&&metric.progress.current!==undefined?'dispatch-value':undefined}>{number(metric.progress.current, metric.code === 'gmv')}</b><span>{metric.unit}</span></div>
        <div className="goal-card-target"><span>团队目标 {number(metric.progress.target, metric.code === 'gmv')} {metric.unit}</span><strong style={{ color: metric.color }}>{percent(metric.progress.percent)}</strong></div>
        <PaceBar progress={metric.progress} timePercent={pace.percent} color={metric.color} />
        <div className="goal-card-gap"><span>按时间应完成 <b>{number(metric.progress.expected, metric.code === 'gmv')}</b></span><span>距目标还差 <b>{number(!periodSummary.currentSnapshot && metric.progress.target !== undefined && metric.progress.current !== undefined ? Math.max(0, metric.progress.target - metric.progress.current) : undefined, metric.code === 'gmv')}</b></span></div>
        <div className="goal-assignment"><span>成员目标合计 <b>{number(metric.memberTarget, metric.code === 'gmv')} {metric.unit}</b></span><small>{metric.configured}/{targetEligibleOperators.length} 人已设置{operators.length!==targetEligibleOperators.length?'（本月入职不纳入）':''}</small></div>
      </Card>)}
    </div>
    <div className="goal-board-note">虚线标记时间进度，领先/落后按完成率与时间进度相差超过 5 个百分点判断；月底按实际值验收。未设置目标或数据异常不判落后。团队目标与成员目标合计独立展示，不相加。</div>
    <CrmDataStatus data={periodSummary}/>
    </>}
    <MemberProgressPanel month={month} teamId={teamId} members={members} goals={goals} editable={editable} onSaved={onSaved}/>
  </section>;
}
