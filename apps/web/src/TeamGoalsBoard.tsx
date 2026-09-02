import { useState } from 'react';
import { Avatar, Card, Input, Select, Table, Tag, Tooltip } from 'antd';
import type { Effectiveness, Goal, Summary, User } from './types';
import { goalProgress, monthPace, paceLabels, type PaceState } from './goal-progress';
import './team-goals-board.css';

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

export function TeamGoalsBoard({ month, teamId, teamName, summary, goals, members, effectiveness, loading }: {
  month: string; teamId: string; teamName: string; summary?: Summary; goals: Goal[]; members: User[]; effectiveness?: Effectiveness; loading: boolean;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('ALL');
  const pace = monthPace(month);
  const periodGoals = goals.filter((goal) => goal.month === month);
  const teamGoals = periodGoals.filter((goal) => goal.scope === 'TEAM' && goal.teamId === teamId);
  const periodSummary = summary?.month === month ? summary : undefined;
  const group = effectiveness?.month === month ? effectiveness.teams.find((team) => team.teamId === teamId) : undefined;
  const operators = members.filter((member) => member.teamId === teamId && member.role === 'OPERATOR' && member.active && member.employmentStatus !== 'LEFT');
  const rows = operators.map((member) => {
    const result = group?.members.find((item) => item.memberId === member.id);
    const items = metrics.map((metric) => goalProgress(result?.values[metric.field], periodGoals.find((goal) => goal.scope === 'USER' && goal.userId === member.id && goal.metricCode === metric.code)?.target, pace.percent, !!member.crmEmployeeId && result?.syncStatus === 'SUCCESS'));
    const state: PaceState = items.some((item) => item.state === 'BEHIND') ? 'BEHIND' : items.some((item) => item.state === 'UNAVAILABLE') ? 'UNAVAILABLE' : items.some((item) => item.state === 'UNSET') ? 'UNSET' : items.every((item) => item.state === 'DONE') ? 'DONE' : items.some((item) => item.state === 'NOT_STARTED') ? 'NOT_STARTED' : items.every((item) => item.state === 'AHEAD' || item.state === 'DONE') ? 'AHEAD' : 'ON_TRACK';
    return { id: member.id, name: member.name, username: member.username, bound: !!member.crmEmployeeId, items, state };
  });
  const visible = rows.filter((row) => (!query || `${row.name} ${row.username}`.toLowerCase().includes(query.toLowerCase())) && (filter === 'ALL' || (filter === 'UNSET' ? row.items.some((item) => item.state === 'UNSET') : row.state === filter)));
  const totals = metrics.map((metric) => {
    const progress = goalProgress(periodSummary?.values[metric.code], teamGoals.find((goal) => goal.metricCode === metric.code)?.target, pace.percent, periodSummary?.syncStatus === 'SUCCESS');
    const memberTargets = periodGoals.filter((goal) => goal.scope === 'USER' && goal.metricCode === metric.code && operators.some((member) => member.id === goal.userId));
    return { ...metric, progress, memberTarget: memberTargets.reduce((sum, goal) => sum + goal.target, 0), configured: memberTargets.filter((goal) => goal.target > 0).length };
  });

  return <section className="team-goals-board">
    <div className="goal-month-strip">
      <div><span className="goal-section-kicker">TEAM PERFORMANCE</span><h3>{teamName} · 月度目标</h3><p>团队实际含组长；组员明细仅含本组在职、启用的业务专员。</p></div>
      <div className="goal-calendar-pace"><span>本月时间进度 <b>{percent(pace.percent)}</b></span><div className="goal-calendar-track"><span style={{ width: `${pace.percent}%` }} /></div><small>已过 {pace.elapsed} / {pace.days} 天 · 剩余 {pace.remaining} 天（北京时间）</small></div>
    </div>
    <div className="team-goal-cards">
      {totals.map((metric) => <Card className="team-month-goal" key={metric.code}>
        <div className="goal-card-top"><span><i style={{ background: metric.color }} />{metric.name}</span><Tag color={paceLabels[metric.progress.state].color}>{paceLabels[metric.progress.state].label}</Tag></div>
        <div className="goal-card-value"><b>{number(metric.progress.current, metric.code === 'gmv')}</b><span>{metric.unit}</span></div>
        <div className="goal-card-target"><span>团队目标 {number(metric.progress.target, metric.code === 'gmv')} {metric.unit}</span><strong style={{ color: metric.color }}>{percent(metric.progress.percent)}</strong></div>
        <PaceBar progress={metric.progress} timePercent={pace.percent} color={metric.color} />
        <div className="goal-card-gap"><span>按时间应完成 <b>{number(metric.progress.expected, metric.code === 'gmv')}</b></span><span>距目标还差 <b>{number(metric.progress.target !== undefined && metric.progress.current !== undefined ? Math.max(0, metric.progress.target - metric.progress.current) : undefined, metric.code === 'gmv')}</b></span></div>
        <div className="goal-assignment"><span>组员目标合计 <b>{number(metric.memberTarget, metric.code === 'gmv')} {metric.unit}</b></span><small>{metric.configured}/{operators.length} 人已设置</small></div>
      </Card>)}
    </div>
    <div className="goal-board-note">虚线标记时间进度，领先/落后按完成率与时间进度相差超过 5 个百分点判断；月底按实际值验收。未设置目标或数据异常不判落后。团队目标与组员目标合计独立展示，不相加。</div>
    {periodSummary?.syncStatus !== 'SUCCESS' && <div className="goal-data-warning">{periodSummary ? 'CRM 数据暂未同步成功，当前显示最近可用数据，暂不判断团队进度。' : '正在读取所选月份的数据，暂不展示其他月份的结果。'}</div>}
    <Card className="member-goals-panel">
      <div className="member-goals-heading"><div><span className="goal-section-kicker">MEMBER PROGRESS</span><h3>组员目标与进度 <small>{operators.length} 人</small></h3><p>按指标完成率排序，优先看到需要帮助的组员。</p></div><div className="member-goals-filters"><Input allowClear placeholder="搜索组员 / 账号" value={query} onChange={(event) => setQuery(event.target.value)} /><Select value={filter} onChange={setFilter} options={[{value:'ALL',label:'全部组员'},{value:'BEHIND',label:'存在落后'},{value:'UNSET',label:'目标未齐'},{value:'DONE',label:'全部达标'},{value:'UNAVAILABLE',label:'数据待核验'}]} /></div></div>
      <Table rowKey="id" loading={loading && !group} dataSource={visible} size="middle" pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 1040 }} locale={{ emptyText: '暂无符合条件的组员' }} columns={[
        { title: '组员', width: 175, fixed: 'left', render: (_, row) => <div className="goal-member"><Avatar>{row.name.slice(-2)}</Avatar><div><b>{row.name}</b><small>{row.bound ? row.username : '未绑定 CRM'}</small></div></div> },
        ...metrics.map((metric, index) => ({ title: `${metric.name} · ${metric.unit}`, width: 245, sorter: (a: typeof rows[number], b: typeof rows[number]) => (a.items[index].percent ?? -1) - (b.items[index].percent ?? -1), render: (_: unknown, row: typeof rows[number]) => {
          const item = row.items[index];
          return <div className="goal-member-metric"><div><b>{number(item.current, metric.code === 'gmv')} <small>/ {number(item.target, metric.code === 'gmv')}</small></b><strong>{percent(item.percent)}</strong></div><PaceBar progress={item} timePercent={pace.percent} color={metric.color} /><div><span className={`goal-cell-status ${item.state.toLowerCase()}`}>{paceLabels[item.state].label}</span><small>{item.gap === undefined ? '实际 / 目标' : `较时间进度 ${item.gap < 0 ? '差' : '多'} ${number(Math.abs(item.gap), metric.code === 'gmv')} ${metric.unit}`}</small></div></div>;
        }})),
        { title: '综合状态', width: 130, filters: [{text:'存在落后',value:'BEHIND'},{text:'全部达标',value:'DONE'},{text:'目标未齐',value:'UNSET'}], onFilter: (value, row) => row.state === value, render: (_, row) => <Tag color={paceLabels[row.state].color}>{row.state === 'BEHIND' ? '存在落后' : row.state === 'DONE' ? '全部达标' : row.state === 'UNSET' ? '目标未齐' : paceLabels[row.state].label}</Tag> },
      ]} />
    </Card>
  </section>;
}
