import { Card, Tag, Tooltip } from 'antd';
import type { Effectiveness, Goal, Summary, User } from './types';
import { goalProgress, monthPace, paceLabels, type PaceState } from './goal-progress';
import './team-goals-board.css';
import { MemberProgressPanel } from './MemberProgressPanel';
import { FeedbackState } from './FeedbackState';

const metrics = [
  { code: 'valid_leads', field: 'validLeads', name: '有效客资', unit: '人', color: '#7361e8', caption: '获客质量' },
  { code: 'dispatch_customers', field: 'dispatchCustomers', name: '派单客户', unit: '人', color: '#169c91', caption: '客户推进' },
  { code: 'gmv', field: 'gmv', name: '成交金额', unit: '元', color: '#be8633', caption: '经营结果' },
] as const;
type Progress = ReturnType<typeof goalProgress>;
const number = (value: number | undefined, money = false) => value === undefined ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: money ? 2 : 0 });
const percent = (value: number | undefined) => value === undefined ? '—' : `${value.toFixed(1)}%`;

function PaceBar({ progress, timePercent, color }: { progress: Progress; timePercent: number; color: string }) {
  return <div className="goal-pace-track" aria-label={`完成率 ${percent(progress.percent)}，时间进度 ${percent(timePercent)}`}>
    <span style={{ width: `${Math.min(100, Math.max(0, progress.percent ?? 0))}%`, background: progress.state === 'BEHIND' ? '#dd716d' : color }} />
    {progress.target !== undefined && <Tooltip title={`时间进度 ${percent(timePercent)}`}><i style={{ left: `${timePercent}%` }} /></Tooltip>}
  </div>;
}

export function TeamGoalsBoard({ month, teamId, teamName, summary, goals, members, effectiveness, loading, onSaved }: {
  month: string; teamId: string; teamName: string; summary?: Summary; goals: Goal[]; members: User[]; effectiveness?: Effectiveness; loading: boolean;
  onSaved: () => Promise<unknown>;
}) {
  const pace = monthPace(month);
  const periodGoals = goals.filter((goal) => goal.month === month);
  const teamGoals = periodGoals.filter((goal) => goal.scope === 'TEAM' && goal.teamId === teamId);
  const periodSummary = summary?.month === month ? summary : undefined;
  const operators = members.filter((member) => member.teamId === teamId && member.role !== 'SUPER_ADMIN' && member.active && member.employmentStatus !== 'LEFT');
  const totals = metrics.map((metric) => {
    const progress = goalProgress(periodSummary?.values[metric.code], teamGoals.find((goal) => goal.metricCode === metric.code)?.target, pace.percent, periodSummary?.syncStatus === 'SUCCESS');
    const memberTargets = periodGoals.filter((goal) => goal.scope === 'USER' && goal.metricCode === metric.code && operators.some((member) => member.id === goal.userId));
    return { ...metric, progress, memberTarget: memberTargets.reduce((sum, goal) => sum + goal.target, 0), configured: memberTargets.filter((goal) => goal.target > 0).length };
  });

  if (loading && !periodSummary) return <section className="team-goals-board"><FeedbackState kind="loading" title="正在读取团队目标" detail="正在同步 CRM 实际值与成员进度"/></section>;
  if (!loading && !periodSummary) return <section className="team-goals-board"><FeedbackState kind="empty" title="所选月份暂无团队数据" detail="可切换月份，或在目标管理中先配置团队目标"/></section>;

  return <section className="team-goals-board">
    <div className="goal-month-strip">
      <div><span className="goal-section-kicker">目标进度</span><h3>{teamName} · 月度目标</h3><p>团队实际、成员明细和目标合计均包含本组在职、启用的组长与组员。</p></div>
      <div className="goal-calendar-pace"><span>本月时间进度 <b>{percent(pace.percent)}</b></span><div className="goal-calendar-track"><span style={{ width: `${pace.percent}%` }} /></div><small>已过 {pace.elapsed} / {pace.days} 天 · 剩余 {pace.remaining} 天（北京时间）</small></div>
    </div>
    <div className="team-goal-cards">
      {totals.map((metric) => <Card className="team-month-goal" key={metric.code}>
        <div className="goal-card-top"><span><i style={{ background: metric.color }} />{metric.name}</span><Tag color={paceLabels[metric.progress.state].color}>{paceLabels[metric.progress.state].label}</Tag></div>
        <div className="goal-card-value"><b>{number(metric.progress.current, metric.code === 'gmv')}</b><span>{metric.unit}</span></div>
        <div className="goal-card-target"><span>团队目标 {number(metric.progress.target, metric.code === 'gmv')} {metric.unit}</span><strong style={{ color: metric.color }}>{percent(metric.progress.percent)}</strong></div>
        <PaceBar progress={metric.progress} timePercent={pace.percent} color={metric.color} />
        <div className="goal-card-gap"><span>按时间应完成 <b>{number(metric.progress.expected, metric.code === 'gmv')}</b></span><span>距目标还差 <b>{number(metric.progress.target !== undefined && metric.progress.current !== undefined ? Math.max(0, metric.progress.target - metric.progress.current) : undefined, metric.code === 'gmv')}</b></span></div>
        <div className="goal-assignment"><span>成员目标合计 <b>{number(metric.memberTarget, metric.code === 'gmv')} {metric.unit}</b></span><small>{metric.configured}/{operators.length} 人已设置</small></div>
      </Card>)}
    </div>
    <div className="goal-board-note">虚线标记时间进度，领先/落后按完成率与时间进度相差超过 5 个百分点判断；月底按实际值验收。未设置目标或数据异常不判落后。团队目标与成员目标合计独立展示，不相加。</div>
    {periodSummary?.syncStatus !== 'SUCCESS' && <div className="goal-data-warning">{periodSummary ? 'CRM 数据暂未同步成功，当前显示最近可用数据，暂不判断团队进度。' : '正在读取所选月份的数据，暂不展示其他月份的结果。'}</div>}
    <MemberProgressPanel month={month} teamId={teamId} members={members} goals={goals} onSaved={onSaved}/>
  </section>;
}
