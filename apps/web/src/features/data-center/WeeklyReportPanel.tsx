import { Alert, Card, Col, Row, Space, Statistic, Tag, Typography } from 'antd';
import type { Dayjs } from 'dayjs';
import type { ReactNode } from 'react';
import type { BrandKey } from '../../types';
import { RefreshDataButton } from '../../shared/components/RefreshDataButton';
import { CrmDataStatus } from '../../shared/components/CrmDataStatus';
import { CustomerQualityRatings, type useCustomerQualitySummary } from './CustomerQualityRatings';
import { WeeklyDispatchTopFive } from './WeeklyDispatchTopFive';
import { WeeklyDispatchCities } from './WeeklyDispatchCities';
import { WeeklyAverageDealCycle } from './WeeklyAverageDealCycle';
import { WeeklyHistoricalDispatchValue } from './WeeklyHistoricalDispatchValue';
import { WeeklyFiledDealAmount, weeklyFiledDealLabel } from './WeeklyFiledDealAmount';
import { periodDispatchCustomerValue } from './weekly-metrics';
import type { WeeklyCore, WeeklyMonth } from './report-types';
import './weekly-dispatch-value.css';

export function WeeklyReportPanel({
  range, brand, departmentId, teamId, userId, monthlyGoalLabel, weekly, monthly, weeklyLoading, monthLoading,
  weeklyDispatchQuery, weeklyDispatchActive, qualitySummary, qualityKey, refreshWeek, refreshMonth,
}: {
  range: [Dayjs, Dayjs]; brand: BrandKey; departmentId?:string; teamId?: string; userId?: string; monthlyGoalLabel: string;
  weekly?: WeeklyCore; monthly?: WeeklyMonth; weeklyLoading: boolean; monthLoading: boolean;
  weeklyDispatchQuery: string; weeklyDispatchActive: boolean; qualitySummary: ReturnType<typeof useCustomerQualitySummary>;
  qualityKey: string; refreshWeek: () => void; refreshMonth: () => void;
}) {
  const week=weekly?.week;
  const weeklyReliable=weekly?.syncStatus==='SUCCESS'&&!weekly.warning;
  const monthReliable=monthly?.monthData?.syncStatus==='SUCCESS'&&!monthly.monthData.warning;
  const progress=(actual:number,target:number)=>target?Math.round(actual/target*10_000)/100:null;
  const goals=monthly?.goals??weekly?.goals;
  const goalCards=[
    {label:'当月成交目标',target:goals?.gmv,monthValue:monthly?.monthData?.gmv,periodTarget:weekly?.periodGoals?.gmv,periodValue:week?.gmv,unit:'元'},
    {label:'当月派单客资目标',target:goals?.firstDispatchCustomers,monthValue:monthly?.monthData?.firstDispatchCustomers,periodTarget:weekly?.periodGoals?.firstDispatchCustomers,periodValue:week?.firstDispatchCustomers,unit:'人'},
  ];
  const projectReliable=!!weekly?.coreOutcomes&&weeklyReliable;
  const frontMetrics:[string,number|null|undefined,string][]=[['本期客户数',week?.totalCustomers,'人'],['获客率',week?(week.privateMessages?Math.round((week.totalCustomers/week.privateMessages)*10_000)/100:0):null,'%'],['有效客资',week?.validLeads,'人'],['有效率',week?.validRate,'%'],['本期首次派单',week?.firstDispatchCustomers,'人'],['派单率',week?.dispatchRate,'%'],['微信通过率',week?.wechatPassRate,'%']];
  const dispatchCustomerValue=weeklyReliable&&week?periodDispatchCustomerValue(week.gmv,week.dispatchCustomers):null;
  type WeeklyMetric=[string,number|null|undefined,string,ReactNode?];
  const backMetrics:WeeklyMetric[]=[['到院人数',week?.arrivalCustomers,'人'],['到院率',week?.arrivalRate,'%'],['到院成交率',week?.arrivalDealRate,'%'],['成交金额',week?.gmv,'元'],
    [weeklyFiledDealLabel,null,'元',<WeeklyFiledDealAmount query={weeklyDispatchQuery} active={weeklyDispatchActive}/>],
    ['成交人数',week?.dealCustomers,'人'],['客单价',projectReliable?weekly?.coreOutcomes?.averageOrderValue:null,'元'],['当月派单客户价值',dispatchCustomerValue,'元/人']];
  const renderMetrics=(metrics:WeeklyMetric[],className='',extra?:ReactNode)=> <Row gutter={[12,12]} className={`weekly-metric-row ${className}`}>{metrics.map(([name,value,unit,content])=><Col xs={12} md={6} xl={4} key={name}>{content??<div className={`weekly-metric ${name==='本期首次派单'||name==='派单率'||name==='当月派单客户价值'?'dispatch-emphasis':''}`}><span>{name}</span><b className={(name==='本期首次派单'||name==='派单率'||name==='当月派单客户价值')&&weeklyReliable&&value!=null?'dispatch-value':undefined}>{weeklyReliable&&value!=null?Number(value).toLocaleString():'—'}<small>{weeklyReliable&&value!=null?unit:''}</small></b></div>}</Col>)}{extra}</Row>;

  const goalNumber=(value:number|null|undefined,unit:string)=>value==null?'—':`${value.toLocaleString('zh-CN',{maximumFractionDigits:2})}${unit}`;
  return <Card className="panel weekly-report-card" title={`周报/月报 · ${range[0].format('M月D日')}—${range[1].format('M月D日')}`} extra={<Space><RefreshDataButton size="small" loading={weeklyLoading} onClick={refreshWeek}>刷新报表</RefreshDataButton><RefreshDataButton size="small" loading={monthLoading} onClick={refreshMonth}>刷新月度</RefreshDataButton></Space>}>
      <CrmDataStatus data={weekly ? {...weekly,source:'CRM_GATEWAY'} : undefined}/>
      <Typography.Paragraph type="secondary">月进度按月累计计算。本期进度＝所选日期内的实际业绩 ÷ 按所选自然日折算的目标。跨月时分别按各月天数折算后相加。工作量来自日报，其余经营数据来自 CRM。</Typography.Paragraph>
      <Row gutter={[14,14]}>{goalCards.map(item=>{
        const monthActual=monthReliable?item.monthValue:null;
        const periodActual=weeklyReliable?item.periodValue:null;
        const monthProgress=!monthly?.monthData.currentSnapshot&&item.target&&monthActual!=null?progress(monthActual,item.target):null;
        const periodProgress=!weekly?.currentSnapshot&&item.periodTarget&&periodActual!=null?progress(periodActual,item.periodTarget):null;
        return <Col xs={24} md={12} key={item.label}>
          <div className="weekly-goal-card">
            <b>{item.label}</b>
            <div className="weekly-goal-breakdown">
              <section>
                <span>{monthlyGoalLabel} <strong>{item.target?goalNumber(item.target,item.unit):goals?'未设置':'—'}</strong></span>
                <span>月数据 <strong>{goalNumber(monthActual,item.unit)}</strong></span>
                <Tag color={monthProgress!=null?'purple':'default'}>月进度 {monthProgress==null?'—':`${monthProgress}%`}</Tag>
              </section>
              <section>
                <span>本期折算目标 <strong>{goalNumber(item.periodTarget,item.unit)}</strong></span>
                <span>本期数据 <strong>{goalNumber(periodActual,item.unit)}</strong></span>
                <Tag color={periodProgress!=null?'blue':'default'}>本期进度 {periodProgress==null?'—':`${periodProgress}%`}</Tag>
              </section>
            </div>
          </div>
        </Col>;
      })}</Row>
      {monthly?.monthData.currentSnapshot&&monthly.monthData.dataAsOf!==weekly?.dataAsOf&&<CrmDataStatus compact data={{...monthly.monthData,source:'CRM_GATEWAY'}}/>}
      {monthly?.monthData.warning&&<Typography.Text type="warning">月度 CRM 数据暂不可用：{monthly.monthData.warning}</Typography.Text>}
      {monthReliable&&monthly?.monthData.firstDispatchCustomers==null&&<Typography.Text type="warning">月度派单进度待确认</Typography.Text>}
      <Row gutter={[14,14]} className="weekly-workload-row"><Col xs={24} md={8}><Statistic title={userId?'查看人数':'运营组员人数'} value={week?.memberCount??0} suffix="人"/><Typography.Text type="secondary">本期新增 {week?.joined??0} · 离职 {week?.left??0} · 净增长 {week?.netGrowth??0}</Typography.Text></Col><Col xs={24} md={8}><Statistic title="本期工作量" value={week?.privateMessages??0} suffix="次私信"/><Typography.Text type="secondary">内容 {week?.contentCount??0} 条</Typography.Text></Col><Col xs={24} md={8}><Statistic title="人均工作量" value={week?.workloadPerMember??0} suffix="次/条"/><Typography.Text type="secondary">私信次数与内容条数合计 ÷ 运营组员</Typography.Text></Col></Row>
      <div className="weekly-metric-group">
        <h3>前端数据</h3>
        <Typography.Paragraph type="secondary">获客、客户质量和派单表现。微信通过率按所选期间建档客户的当前通过状态统计。</Typography.Paragraph>
        {renderMetrics(frontMetrics)}
        {weeklyDispatchActive&&<CustomerQualityRatings key={qualityKey} query={weeklyDispatchQuery} summary={qualitySummary} compact/>}
        <WeeklyDispatchTopFive active={weeklyDispatchActive} query={weeklyDispatchQuery}/>
        <WeeklyDispatchCities active={weeklyDispatchActive} query={weeklyDispatchQuery}/>
      </div>
      <div className="weekly-metric-group">
        <h3>后端数据</h3>
        <Typography.Paragraph type="secondary">到院率 = 本期到院人数 ÷ 本期派单人数；到院成交率 = 本期成交人数 ÷ 本期到院人数。分子、分母可能不是同一批客户，比例可能超过 100%。当月建档成交金额统计所选期间内建档与成交同月的有效成交。<br/>当月派单客户价值按页面所选期间计算：成交总金额 ÷ 实际派单去重客户数。历史价值截至所选月份上月末，团队按成员历史价值取平均。</Typography.Paragraph>
        {renderMetrics(backMetrics,'weekly-back-metric-row',<>
          <Col xs={12} md={6} xl={4}><WeeklyAverageDealCycle query={weeklyDispatchQuery} active={weeklyDispatchActive}/></Col>
          <Col xs={12} md={6} xl={4}><WeeklyHistoricalDispatchValue month={range[1].format('YYYY-MM')} brand={brand} departmentId={departmentId} teamId={teamId} userId={userId} active={weeklyDispatchActive}/></Col>
        </>)}
      </div>
      {weeklyReliable&&week&&(week.firstDispatchCustomers==null||week.arrivalCustomers==null||week.wechatPassRate==null)&&
        <Alert type="warning" showIcon
          message={`${[week.firstDispatchCustomers==null?'首次派单':null,week.wechatPassRate==null?'微信通过率':null,week.arrivalCustomers==null?'到院':null].filter(Boolean).join('、')}待确认`}
          description={weekly?.funnelWarning??'开放平台未确认所选范围的这些指标。'}/>}
      {weekly?.warning&&<Typography.Text type="warning">{weekly.warning}</Typography.Text>}

    </Card>;
}
