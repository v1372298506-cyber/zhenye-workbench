import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import {useEffect,useState} from 'react';
import {Alert,Button,Card,Empty,Flex,Select,Space,Table,Tag,Typography} from 'antd';
import {useNavigate,useSearchParams} from 'react-router-dom';
import {api} from '../../api';
import type {NewcomerInfo} from '../../newcomer';
import type {Department,Team} from '../../types';
import {DispatchOvertimeTable,overtimeStatusOptions,type OvertimeReport,type OvertimeStatusFilter} from './DispatchOvertimeTable';

type Kind='YESTERDAY'|'MISSED_2'|'MISSED_3'|'LOW_7';
type Brand=Team['brand'];
type WarningRow={memberId:string;name:string;teamId:string;teamName:string;brand:Brand;
  kinds:Kind[];missedDays:number|null;yesterday:number|null;target:number;sevenDayCount:number|null;onLeave?:boolean;
  tenure?:NewcomerInfo|null;
  monthlyDispatchGoal?:{actual:number;target:number}};
type WarningScope={
  teams:Array<Pick<Team,'id'|'name'|'brand'|'departmentId'>>;
  departments?:Array<Pick<Department,'id'|'name'|'brand'>>};
type WarningReport=WarningScope&({section?:'warnings';date:string;startDate:string;rows:WarningRow[];pendingMembers:number;pendingTeams:number}
  |OvertimeReport);
const brandLabels:Record<Brand,string>={ZHENYAN:'帧颜',YEMEI:'野美'};
const labels:Record<Kind,string>={
  YESTERDAY:'昨日未完成',MISSED_2:'连续 2 天未完成',MISSED_3:'连续 3 天及以上',LOW_7:'近 7 天首次派单 ≤ 7 人',
};
const kinds=Object.keys(labels) as Kind[];

const useDispatchWarnings=(scopeKey:string,teamId?:string,brand?:Brand,departmentId?:string,overtime=false,page=1,status?:OvertimeStatusFilter)=>{
  const [refresh,setRefresh]=useState(0);
  const [loaded,setLoaded]=useState<{key:string;data?:WarningReport;failed?:boolean}>();
  const [catalog,setCatalog]=useState<{scopeKey:string;teams:WarningReport['teams'];departments:NonNullable<WarningReport['departments']>}>();
  const key=JSON.stringify([scopeKey,brand,departmentId,teamId,overtime,page,status,refresh]);
  useEffect(()=>{
    const controller=new AbortController();
    const query=new URLSearchParams();
    if(brand)query.set('brand',brand);
    if(departmentId)query.set('departmentId',departmentId);
    if(teamId)query.set('teamId',teamId);
    if(overtime)query.set('section','overtime');
    if(overtime&&page>1)query.set('page',String(page));
    if(overtime&&status)query.set('status',status);
    const search=query.toString();
    void api<WarningReport>(`/metrics/dispatch-warnings${search?`?${search}`:''}`,{signal:controller.signal})
      .then(data=>{
        if(controller.signal.aborted)return;
        setLoaded({key,data});
        setCatalog({scopeKey,teams:data.teams,departments:data.departments??[]});
      })
      .catch(()=>{if(!controller.signal.aborted)setLoaded({key,failed:true});});
    return()=>controller.abort();
  },[key,scopeKey,brand,departmentId,teamId,overtime,page,status]);
  useEffect(()=>{
    const onVisibilityChange=()=>{
      if(document.visibilityState==='visible')setRefresh(value=>value+1);
    };
    document.addEventListener('visibilitychange',onVisibilityChange);
    return()=>document.removeEventListener('visibilitychange',onVisibilityChange);
  },[]);
  const view=loaded?.key===key?loaded:undefined;
  return {data:view?.data,catalog:catalog?.scopeKey===scopeKey?catalog:undefined,failed:view?.failed,loading:!view,
    reload:()=>setRefresh(value=>value+1)};
};

export function DispatchWarningsEntry({scopeKey,teamId,compact=false,department=false,personal=false}:{
  scopeKey:string;teamId?:string;compact?:boolean;department?:boolean;personal?:boolean;
}){
  const nav=useNavigate();
  const {data,failed,loading}=useDispatchWarnings(scopeKey,teamId);
  const open=(kind:Kind,scopedTeam=teamId)=>{
    const query=new URLSearchParams({kind});
    if(scopedTeam)query.set('teamId',scopedTeam);
    nav(`/dispatch-warnings?${query}`);
  };
  const count=(kind:Kind)=>data&&data.section!=='overtime'?data.rows.filter(row=>row.kinds.includes(kind)).length:null;
  const display=(kind:Kind)=>{
    const total=count(kind);
    if(total===null)return failed?' · 暂不可用':loading?' · 读取中':' · 待确认';
    const pending=Boolean(data&&data.section!=='overtime'&&(data.pendingTeams||data.pendingMembers));
    if(!total&&pending)return ' · 待确认';
    if(personal)return total?' · 已触发':'';
    return pending?` · 已确认 ${total} 人`:` · ${total} 人`;
  };
  if(compact)return <Space wrap>
    <Button type="link" onClick={()=>open('LOW_7')}>{labels.LOW_7}{display('LOW_7')}</Button>
    {department&&<Button type="link" onClick={()=>nav('/dispatch-warnings')}>查看部门派单预警</Button>}
  </Space>;
  return <Card className="panel" size="small" title={personal?'我的派单预警':'派单预警'}>
    <Space wrap>{kinds.map(kind=><Button key={kind} onClick={()=>open(kind)}>{labels[kind]}{display(kind)}</Button>)}</Space>
  </Card>;
}

export function DispatchWarningsPage({scopeKey,personal=false}:{scopeKey:string;personal?:boolean}){
  const [params,setParams]=useSearchParams();
  const teamId=personal?undefined:params.get('teamId')??undefined;
  const departmentId=personal?undefined:params.get('departmentId')??undefined;
  const requestedBrand=params.get('brand');
  const brand=!personal&&(requestedBrand==='ZHENYAN'||requestedBrand==='YEMEI')?requestedBrand:undefined;
  const overtime=params.get('section')==='overtime';
  const requestedStatus=overtimeStatusOptions.find(option=>option.value===params.get('status'))?.value;
  const status=overtime&&requestedStatus!=='ALL'?requestedStatus:undefined;
  const requestedPage=Number(params.get('page')??'1');
  const page=overtime&&Number.isSafeInteger(requestedPage)&&requestedPage>0&&requestedPage<=10_000?requestedPage:1;
  const selected=params.get('kind');
  const kind=kinds.find(value=>value===selected);
  const {data,catalog,failed,loading,reload}=useDispatchWarnings(scopeKey,teamId,brand,departmentId,overtime,page,status);
  const warnings=data?.section==='overtime'?undefined:data;
  const overtimeReport=data?.section==='overtime'?data:undefined;
  const scopeTeams=catalog?.teams??[];
  const brands=(Object.keys(brandLabels) as Brand[]).filter(value=>scopeTeams.some(team=>team.brand===value));
  const departments=(catalog?.departments??[]).filter(department=>!brand||department.brand===brand);
  const teams=scopeTeams.filter(team=>(!brand||team.brand===brand)&&(!departmentId||team.departmentId===departmentId));
  const rows=(warnings?.rows??[]).filter(row=>!kind||row.kinds.includes(kind));
  const update=(name:'kind'|'brand'|'departmentId'|'teamId'|'section'|'page'|'status',value:string)=>{
    const next=new URLSearchParams(params);
    if(value==='ALL')next.delete(name);else next.set(name,value);
    if(name==='brand')next.delete('departmentId');
    if(name==='brand'||name==='departmentId')next.delete('teamId');
    if(name!=='page')next.delete('page');
    setParams(next);
  };
  const title=kind?labels[kind]:'全部派单预警';
  const pending=Boolean(warnings?.pendingTeams||warnings?.pendingMembers);
  const emptyText=loading?'正在读取预警':personal||failed||pending?'暂无已确认的预警':`暂无${title}成员`;
  return <div className="page">
    <Flex align="center" justify="space-between" gap={12} wrap>
      <Typography.Title level={2}>{personal?'我的派单预警':'派单预警'}</Typography.Title>
      <RefreshDataButton onClick={reload} loading={loading}>{personal?'刷新预警':'刷新名单'}</RefreshDataButton>
    </Flex>
    <Card className="panel">
      <Space wrap style={{marginBottom:16}}>
        <Button type={overtime?'default':'primary'} aria-pressed={!overtime} onClick={()=>update('section','ALL')}>预警名单</Button>
        <Button type={overtime?'primary':'default'} aria-pressed={overtime} onClick={()=>update('section','overtime')}>今日加班判定</Button>
      </Space>
      <Flex wrap align="center" gap={12} style={{marginBottom:16}}>
        {!overtime&&<Select aria-label="预警类别" value={kind??'ALL'} style={{minWidth:185}}
          onChange={value=>update('kind',value)}
          options={[{value:'ALL',label:'全部预警'},...kinds.map(value=>({value,label:labels[value]}))]}/>}
        {overtime&&<Select aria-label="加班判定" value={status??'ALL'} style={{minWidth:150}}
          onChange={value=>update('status',value)} options={[...overtimeStatusOptions]}/>}
        {!personal&&brands.length>1&&<Select aria-label="筛选品牌" value={brand??'ALL'} style={{minWidth:135}}
          onChange={value=>update('brand',value)}
          options={[{value:'ALL',label:'权限内全部品牌'},...brands.map(value=>({value,label:brandLabels[value]}))]}/>}
        {!personal&&departments.length>0&&<Select aria-label="筛选部门" value={departmentId??'ALL'} style={{minWidth:145}}
          onChange={value=>update('departmentId',value)}
          options={[{value:'ALL',label:'当前范围全部部门'},...departments.map(department=>({
            value:department.id,label:!brand&&brands.length>1?`${department.name} · ${brandLabels[department.brand]}`:department.name,
          }))]}/>}
        {!personal&&<Select aria-label="筛选小组" value={teamId??'ALL'} style={{minWidth:150}}
          onChange={value=>update('teamId',value)}
          options={[{value:'ALL',label:brand||departmentId?'当前范围全部小组':'权限内全部小组'},...teams.map(team=>({
            value:team.id,label:brand?team.name:`${team.name} · ${brandLabels[team.brand]}`,
          }))]}/>}
        {warnings&&<Typography.Text type="secondary">检查日 {warnings.date} · 近 7 天 {warnings.startDate} 至 {warnings.date}</Typography.Text>}
        {overtimeReport&&<Typography.Text type="secondary">判定日 {overtimeReport.date}</Typography.Text>}
      </Flex>
      {failed&&<Alert type="warning" showIcon message={personal?'暂时无法读取你的派单预警。':'名单暂时无法读取，或所选范围已超出当前权限。'}
        action={!personal&&(brand||departmentId||teamId)?<Button size="small" onClick={()=>update('brand','ALL')}>清除范围筛选</Button>:undefined}/>}
      {warnings&&pending&&<Alert type="warning" showIcon style={{marginBottom:12}}
        message={personal?'你的派单数据待确认':[`${warnings.pendingTeams} 个小组待核对`,`${warnings.pendingMembers} 位成员数据待确认`]
          .filter((_,index)=>index===0?warnings.pendingTeams>0:warnings.pendingMembers>0).join('，')}/>}
      {overtimeReport&&status&&status!=='PENDING'&&Boolean(overtimeReport.pendingCount)&&<Alert type="warning" showIcon style={{marginBottom:12}}
        message={`当前范围还有 ${overtimeReport.pendingCount} 位成员的加班判定待确认。`}/>}
      {overtime?<DispatchOvertimeTable report={overtimeReport} page={page} failed={failed} loading={loading} filter={status}
        onPageChange={value=>update('page',String(value))}/>:<Table key={JSON.stringify([scopeKey,kind,brand,departmentId,teamId])} rowKey="memberId" size="small" loading={loading} dataSource={rows} scroll={{x:760}}
        pagination={{pageSize:10,hideOnSinglePage:true,showSizeChanger:false}}
        locale={{emptyText:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={emptyText}/>}}
        columns={[
          {title:'成员 / 小组',render:(_,row)=><div><b>{row.name}</b><br/><Typography.Text type="secondary">{row.teamName}</Typography.Text></div>},
          {title:'入职天数',width:145,render:(_,row)=>row.tenure
            ? <Space size={6} wrap>
              <b>{row.tenure.dayNumber} 天</b>
              {row.tenure.isNewcomer?<Tag color="purple" title={row.tenure.label}>新人</Tag>:<Typography.Text type="secondary">已过新人期</Typography.Text>}
            </Space>
            : <Typography.Text type="secondary">入职日期待确认</Typography.Text>},
          {title:'昨日派单 / 目标',align:'right',render:(_,row)=>row.onLeave?
            <Space size={6}>{row.yesterday??'—'}<Tag>昨日排休</Tag></Space>:`${row.yesterday??'—'} / ${row.target}`},
          {title:'连续未完成',align:'right',render:(_,row)=>row.onLeave||row.missedDays===null?'—':`${row.missedDays} 天`},
          {title:'近 7 天首次派单',align:'right',render:(_,row)=>row.sevenDayCount===null?'—':`${row.sevenDayCount} 人`},
          {title:'预警',render:(_,row)=><Space wrap size={[4,4]}>
            {row.kinds.map(value=><Tag key={value} color={value==='MISSED_3'?'red':'gold'}>{labels[value]}</Tag>)}
            {row.monthlyDispatchGoal&&<Tag color="green">
              月度派单目标已完成 · {row.monthlyDispatchGoal.actual} / {row.monthlyDispatchGoal.target}
            </Tag>}
          </Space>},
        ]}/>}
    </Card>
  </div>;
}
