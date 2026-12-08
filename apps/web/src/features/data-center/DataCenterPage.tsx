import { BarChartOutlined, CalendarOutlined, StarOutlined, TeamOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Col, DatePicker, Flex, Row, Segmented, Select, Space, Spin, Statistic, Typography } from 'antd';
import { lazy, Suspense, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { api } from '../../api';
import { isAdminRole, roleBrand } from '../../app/access';
import type { BrandKey, Department, Team, User } from '../../types';
import { CrmDataStatus } from '../../shared/components/CrmDataStatus';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { RefreshDataButton } from '../../shared/components/RefreshDataButton';
import { CustomerQualityRatings, useCustomerQualitySummary } from './CustomerQualityRatings';
import { MemberComparison } from './MemberComparison';
import { WeeklyReportPanel } from './WeeklyReportPanel';
import { useDataCenterReports } from './useDataCenterReports';
import type { DataCenterView } from './report-types';
import './data-center-navigation.css';

const { RangePicker } = DatePicker;
const SalesBoard=lazy(()=>import('../sales/SalesBoard').then(({SalesBoard})=>({default:SalesBoard})));

const defaultWeekRange=()=>{const end=dayjs().subtract(1,'day'),offset=(end.day()+6)%7;return [end.subtract(offset,'day'),end] as [dayjs.Dayjs,dayjs.Dayjs];};
export function DataCenterPage({data,requestedView}:{data:{user?:User; teams:Team[]; members:User[]};requestedView?:DataCenterView}){
  const managerBrand=data.teams.find((team)=>team.id===data.user?.teamId)?.brand;const fixedBrand=data.user?.departmentBrand??roleBrand(data.user?.role);
  const departmentView=!!data.user?.departmentAdmin&&!data.user.departmentTeamId;
  const canChooseDepartment=isAdminRole(data.user?.role)||departmentView;
  const isOperator=data.user?.role==='OPERATOR'&&!departmentView;
  const storageKey=`workbench:data-center:${data.user?.id??'unknown'}:${data.user?.role??'unknown'}${departmentView?':department':''}`;
  const [savedScope]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(storageKey)??'{}') as {brand?:BrandKey;departmentId?:string;teamId?:string;userId?:string;start?:string;end?:string;view?:string};}catch{return {};}});
  const defaultBrand:BrandKey=!departmentView&&(data.user?.role==='MANAGER'||isOperator)?(managerBrand??'ZHENYAN'):(fixedBrand??'ALL');
  const initialBrand:BrandKey=data.user?.role==='SUPER_ADMIN'&&['ALL','ZHENYAN','YEMEI'].includes(savedScope.brand??'')?savedScope.brand!:defaultBrand;
  const initialDepartmentId=canChooseDepartment?savedScope.departmentId:undefined;
  const initialTeams=data.teams.filter(team=>(initialBrand==='ALL'||team.brand===initialBrand)
    &&(!initialDepartmentId||team.departmentId===initialDepartmentId));
  const initialTeamId=!departmentView&&(data.user?.role==='MANAGER'||isOperator)?data.user?.teamId??undefined:initialTeams.some(team=>team.id===savedScope.teamId)?savedScope.teamId:undefined;
  const initialUserId=isOperator?data.user?.id:data.members.some(member=>member.id===savedScope.userId&&member.active
    &&(!initialTeamId||member.teamId===initialTeamId)&&initialTeams.some(team=>team.id===member.teamId))?savedScope.userId:undefined;
  const savedStart=dayjs(savedScope.start),savedEnd=dayjs(savedScope.end);const initialRange:[dayjs.Dayjs,dayjs.Dayjs]=savedScope.start&&savedScope.end&&savedStart.isValid()&&savedEnd.isValid()&&!savedStart.isAfter(savedEnd)?[savedStart,savedEnd]:defaultWeekRange();
  const [brand,setBrand]=useState<BrandKey>(initialBrand);
  const [chosenDepartmentId,setDepartmentId]=useState(initialDepartmentId);
  const [directory,setDirectory]=useState<{key:string;items:Department[];failed?:boolean}>();
  const [teamId,setTeamId]=useState(initialTeamId);
  const [userId,setUserId]=useState(initialUserId);
  const [range,setRange]=useState(initialRange);
  const initialView=requestedView??(savedScope.view==='SALES'?'SALES':savedScope.view==='COMPARE'?'COMPARE':savedScope.view==='QUALITY'?'QUALITY':'WEEK');
  useEffect(()=>{
    if(!canChooseDepartment)return;
    const request=new AbortController();
    void api<Department[]>('/departments',{signal:request.signal}).then(items=>{
      if(!Array.isArray(items))throw new Error('invalid department directory');
      if(!request.signal.aborted)setDirectory({key:storageKey,items});
    }).catch(()=>{
      if(!request.signal.aborted)setDirectory({key:storageKey,items:[],failed:true});
    });
    return ()=>request.abort();
  },[canChooseDepartment,storageKey]);
  const departmentId=canChooseDepartment?chosenDepartmentId:undefined;
  const currentDirectory=directory?.key===storageKey?directory:undefined;
  const departments=currentDirectory?.items.filter(item=>brand==='ALL'||item.brand===brand)??[];
  const department=departments.find(item=>item.id===departmentId);
  const scopedTeams=data.teams.filter(team=>(brand==='ALL'||team.brand===brand)&&(!departmentId||team.departmentId===departmentId));
  const teamIds=new Set(scopedTeams.map(team=>team.id));
  const members=data.members.filter(member=>member.active&&member.role!=='SUPER_ADMIN'&&(!teamId||member.teamId===teamId)
    &&((brand==='ALL'&&!departmentId)||teamIds.has(member.teamId??'')));
  const sameMonthRange=range[0].format('YYYY-MM-DD')===range[1].startOf('month').format('YYYY-MM-DD');
  const weeklyDispatchQuery=new URLSearchParams({brand,startDate:range[0].format('YYYY-MM-DD'),endDate:range[1].format('YYYY-MM-DD'),...(departmentId?{departmentId}:{}),...(teamId?{teamId}:{}),...(userId?{userId}:{})}).toString();
  const baseScope=JSON.stringify([data.user?.id,data.user?.role,data.user?.departmentTeamId,brand,departmentId,teamId,range[0].valueOf(),range[1].valueOf()]);

  const {centerView,selectView,salesVisited,salesRefresh,result,weekly,monthly,loading,weeklyLoading,monthLoading,
    error,weeklyError,monthError,readSection,load}=useDataCenterReports({
    initialView,baseScope,userId,reportQuery:weeklyDispatchQuery,sameMonthRange,
  });
  useEffect(()=>{try{sessionStorage.setItem(storageKey,JSON.stringify({brand,departmentId,teamId,userId,start:range[0].format('YYYY-MM-DD'),end:range[1].format('YYYY-MM-DD'),view:centerView}));}catch{/* 浏览器禁止存储时仍可正常使用筛选 */}},[storageKey,brand,departmentId,teamId,userId,range,centerView]);
  const weeklyDispatchActive=centerView==='WEEK'&&(!!weekly||!!weeklyError);
  const qualityScope=JSON.stringify([data.user?.id,data.user?.role,data.user?.departmentAdmin,data.user?.teamId,data.user?.departmentTeamId]);
  const qualitySummary=useCustomerQualitySummary(weeklyDispatchQuery,centerView==='QUALITY'||weeklyDispatchActive,qualityScope);
  const salesSummary=result?.summary;
  const salesFields=salesSummary?.values;
  const salesQuick=salesSummary?.syncStatus==='SUCCESS'&&salesSummary.source==='CRM_GATEWAY'&&!salesSummary.warning
    &&salesFields&&[salesFields.gmv,salesFields.deal_orders,salesFields.deal_customers].every(value=>typeof value==='number'&&Number.isFinite(value)&&value>=0)
    &&result?.brand===(department?.brand??brand)&&result.departmentId===departmentId&&result.startDate===range[0].format('YYYY-MM-DD')&&result.endDate===range[1].format('YYYY-MM-DD')
    &&(result.teamId??undefined)===teamId&&(result.userId??undefined)===userId
    ?{startDate:result.startDate,endDate:result.endDate,syncStatus:'SUCCESS' as const,
      syncedAt:salesSummary.syncedAt??'',updatedAt:salesSummary.syncedAt??'',dataAsOf:salesSummary.dataAsOf,currentSnapshot:salesSummary.currentSnapshot,
      summary:{gmv:salesFields.gmv,deal_orders:salesFields.deal_orders,deal_customers:salesFields.deal_customers,
        average_order_value:salesFields.deal_orders?Math.round(salesFields.gmv/salesFields.deal_orders*100)/100:null}}
    :undefined;
  const exportCsv=()=>{if(!result)return;const values=result.summary.values;const labels=['总客户','有效客户','本期首次派单','派单率','成交客户','成交金额'];const keys=['total_customers','valid_leads','first_dispatch_customers','dispatch_rate','deal_customers','gmv'];const lines=[labels,keys.map(key=>values[key]??'—')].map(row=>row.join(','));const blob=new Blob([`\uFEFF${lines.join('\n')}`],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=`经营汇总-${range[0].format('YYYYMMDD')}-${range[1].format('YYYYMMDD')}.csv`;link.click();URL.revokeObjectURL(url);};
  const values=result?.summary.values??{};
  const crmReliable=result?.summary.syncStatus==='SUCCESS'&&!result.summary.warning;
  const canExport=crmReliable&&result?.departmentId===departmentId&&!result?.summary.currentSnapshot;
  const brandLabel=data.user?.role==='SUPER_ADMIN'?(brand==='YEMEI'?'野美':brand==='ZHENYAN'?'帧颜':'全部品牌'):departmentView?'所辖部门':'当前范围';
  const departmentLabel=department?.name??(departmentId?'所选部门':undefined);
  const scopeLabel=centerView==='COMPARE'?(departmentLabel??'当前对比范围（在下方继续筛选）')
    :userId?(data.members.find(member=>member.id===userId)?.name??'所选成员')
    :teamId?(scopedTeams.find(team=>team.id===teamId)?.name??'所选团队')
    :departmentLabel??brandLabel;
  const monthlyGoalLabel=userId?'个人月目标':teamId?'小组月目标':(departmentView||departmentId)?'部门月目标':'月目标';
  const summaryMetrics:[string,string,string][]=[['总客户','total_customers','人'],['有效客户','valid_leads','人'],['本期首次派单','first_dispatch_customers','人'],['派单率','dispatch_rate','%'],['成交客户','deal_customers','人'],['成交金额','gmv','元']];
  return <div className="page data-center-page">
    <Flex justify="space-between" align="center" wrap="wrap" gap={12}><div><Typography.Title level={2}>数据中心</Typography.Title><Typography.Paragraph type="secondary">当前查看：{brandLabel}。本期首次派单按客户去重，包含老客；派单率＝本期首次派单客户÷本期建档客户。报表按所选日期范围统计。</Typography.Paragraph></div>{(centerView==='WEEK'||centerView==='SALES')&&<Button onClick={exportCsv} disabled={!canExport}>导出数据</Button>}</Flex>
    <Card className="panel data-filter-card"><div className="data-current-scope">当前查看：{scopeLabel} · {range[0].format('YYYY年M月D日')}—{range[1].format('YYYY年M月D日')}</div><Flex gap={12} wrap="wrap"><Segmented value={brand} disabled={data.user?.role!=='SUPER_ADMIN'} onChange={(value)=>{setBrand(value as BrandKey);setDepartmentId(undefined);setTeamId(undefined);setUserId(undefined);}} options={data.user?.role==='SUPER_ADMIN'?[{label:'全部',value:'ALL'},{label:'帧颜',value:'ZHENYAN'},{label:'野美',value:'YEMEI'}]:[{label:'当前范围',value:brand}]}/><RangePicker allowClear={false} value={range} format="YYYY年M月D日" onChange={(values)=>values?.[0]&&values[1]&&setRange([values[0],values[1]])}/>
    {canChooseDepartment&&<Select aria-label="筛选部门" value={departmentId??''} style={{minWidth:155}} showSearch optionFilterProp="label"
      loading={!currentDirectory}
      options={[{value:'',label:currentDirectory?.failed?'部门列表暂不可用':'当前范围全部部门'},
        ...departments.map(item=>({value:item.id,label:brand==='ALL'?(item.brand==='ZHENYAN'?'帧颜 · ':'野美 · ')+item.name:item.name})),
        ...(departmentId&&!department?[{value:departmentId,label:departmentLabel??'所选部门'}]:[])]}
      onChange={value=>{setDepartmentId(value||undefined);setTeamId(undefined);setUserId(undefined);}}/>}
    {centerView!=='COMPARE'&&canChooseDepartment&&<Select allowClear aria-label="筛选团队" placeholder="当前范围全部团队"
      value={teamId??''} style={{minWidth:180}}
      options={[{value:'',label:departmentId?'本部门全部小组':'当前范围全部团队'},...scopedTeams.map((team)=>({value:team.id,label:team.name}))]}
      onChange={(value)=>{setTeamId(value||undefined);setUserId(undefined);}}/>}
    {centerView!=='COMPARE'&&!isOperator&&<Select allowClear aria-label="筛选成员" placeholder="全部成员" showSearch optionFilterProp="label"
      value={userId??''} style={{minWidth:180}}
      options={[{value:'',label:teamId?'整个团队':departmentId?'本部门全部成员':'当前范围全部成员'},...members.map((member)=>({value:member.id,label:`${member.name} · ${member.username}`}))]}
      onChange={(value)=>setUserId(value||undefined)}/>}{(centerView==='WEEK'||centerView==='SALES')&&<RefreshDataButton type="primary" loading={loading||weeklyLoading||monthLoading} onClick={load}>刷新</RefreshDataButton>}</Flex></Card>
    <Segmented block aria-label="数据中心模块" className="data-center-tabs" value={centerView}
      onChange={selectView}
      options={[
        {label:'周报/月报',value:'WEEK',icon:<CalendarOutlined/>},
        {label:'成员对比',value:'COMPARE',icon:<TeamOutlined/>},
        {label:'成交分析',value:'SALES',icon:<BarChartOutlined/>},
        {label:'客户质量星级',value:'QUALITY',icon:<StarOutlined/>},
      ]}/>
    {centerView==='QUALITY'&&<CustomerQualityRatings key={JSON.stringify([baseScope,userId])} query={weeklyDispatchQuery} summary={qualitySummary}/>}
    <div hidden={centerView==='COMPARE'||centerView==='QUALITY'}>
    {error&&<Card className="panel"><FeedbackState kind="error" title="数据暂时无法读取" detail={error} onRetry={()=>void readSection('summary')}/></Card>}
    {centerView==='WEEK'&&weeklyError&&<Card className="panel"><Typography.Text type="warning">{weeklyError}</Typography.Text></Card>}
    {centerView==='WEEK'&&monthError&&<Card className="panel"><Typography.Text type="warning">{monthError}</Typography.Text></Card>}
    {centerView==='WEEK'&&weeklyLoading&&<Typography.Text type="secondary">正在读取报表。</Typography.Text>}
    {centerView==='WEEK'&&monthLoading&&!sameMonthRange&&<Typography.Text type="secondary">正在读取月度累计。</Typography.Text>}
    <Space wrap><RefreshDataButton size="small" loading={loading} onClick={()=>void readSection('summary')}>刷新汇总</RefreshDataButton></Space>
    <Spin spinning={loading&&!result}><CrmDataStatus data={result?.summary}/>
      {crmReliable&&values.first_dispatch_customers==null&&<Alert type="warning" showIcon message="首次派单与派单率待确认" description={result?.summary.funnelWarning??'开放平台暂未返回所选范围的首次派单人数。'}/>}
      <Row gutter={[14,14]} className="data-summary-row">{summaryMetrics.map(([name,code,unit])=><Col xs={12} md={8} xl={4} key={code}><Card className={code==='first_dispatch_customers'||code==='dispatch_rate'?'dispatch-emphasis':undefined}><Statistic title={name} valueStyle={crmReliable&&(code==='first_dispatch_customers'||code==='dispatch_rate')?{color:'var(--wb-dispatch)',fontWeight:750}:undefined} value={crmReliable&&typeof values[code]==='number'?values[code]:'—'} suffix={crmReliable&&typeof values[code]==='number'?unit:''}/></Card></Col>)}</Row></Spin>
    </div>
    <MemberComparison key={`${data.user?.id}:${data.user?.role}`} canCompareTeams={isAdminRole(data.user?.role)||!!data.user?.departmentLead} brand={brand} departmentId={departmentId} startDate={range[0].format('YYYY-MM-DD')} endDate={range[1].format('YYYY-MM-DD')} active={centerView==='COMPARE'}/>
    <div hidden={centerView!=='WEEK'}>
      <WeeklyReportPanel range={range} brand={brand} departmentId={departmentId} teamId={teamId} userId={userId} monthlyGoalLabel={monthlyGoalLabel}
        weekly={weekly} monthly={monthly} weeklyLoading={weeklyLoading} monthLoading={monthLoading}
        weeklyDispatchQuery={weeklyDispatchQuery} weeklyDispatchActive={weeklyDispatchActive} qualitySummary={qualitySummary}
        qualityKey={JSON.stringify([baseScope,userId])} refreshWeek={()=>void readSection('week')} refreshMonth={()=>void readSection('month')}/>
    </div>
    <div hidden={centerView!=='SALES'}>{salesVisited&&<Suspense fallback={<FeedbackState kind="loading" title="正在打开成交看板"/>}><SalesBoard active={centerView==='SALES'} refreshKey={salesRefresh} key={weeklyDispatchQuery} teamId={teamId??''} month={range[1].format('YYYY-MM')} personal={!!userId} scopeUserId={userId} scopeDepartmentId={departmentId} scopeBrand={brand} scopeRange={[range[0].format('YYYY-MM-DD'),range[1].format('YYYY-MM-DD')]} sharedSummary={salesQuick} sharedSummaryPending={loading} sharedFilters/></Suspense>}</div>
  </div>;
}
