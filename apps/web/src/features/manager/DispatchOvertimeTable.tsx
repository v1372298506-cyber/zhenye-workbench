import {Empty,Table,Tag,Typography} from 'antd';

export type OvertimeRow={
  memberId:string;name:string;teamName:string;dayNumber:number|null;target:number|null;
  period:{startDate:string;endDate:string;workdays:[string,string]}|null;
  firstDispatchCustomers:number|null;highStarCustomers:number|null;
  status:'EXEMPT'|'BELOW_THRESHOLD'|'PENDING'|'ON_LEAVE'|'NOT_REQUIRED';
};
export type OvertimeReport={section:'overtime';date:string;page:number;pageSize:number;total:number;rows:OvertimeRow[];pendingCount?:number};
const assessments={
  EXEMPT:{label:'免加班',color:'green'},
  BELOW_THRESHOLD:{label:'需加班',color:'volcano'},
  PENDING:{label:'待确认',color:'gold'},
  ON_LEAVE:{label:'今日排休',color:'default'},
  NOT_REQUIRED:{label:'适应期 · 不考核',color:'default'},
};
export const overtimeStatusOptions=[
  {value:'ALL',label:'全部加班判定'},
  {value:'BELOW_THRESHOLD',label:assessments.BELOW_THRESHOLD.label},
  {value:'EXEMPT',label:assessments.EXEMPT.label},
  {value:'PENDING',label:assessments.PENDING.label},
] as const;
export type OvertimeStatusFilter=Exclude<typeof overtimeStatusOptions[number]['value'],'ALL'>;

export function DispatchOvertimeTable({report,loading,page,onPageChange,failed,filter}:{
  report?:OvertimeReport;loading:boolean;page:number;onPageChange:(page:number)=>void;failed?:boolean;filter?:OvertimeStatusFilter;
}){
  return <>
    <Typography.Paragraph type="secondary">
      入职前 14 天不考核。第 15–21 天满 4 位首次派单客户，第 22 天起满 5 位，或达到 3 位星级客户（3–4 星），即可免加班。
      工作日按排休记录确定。从前两个工作日中较早的那天统计至昨日，期间排休产生的首次派单也计入。
    </Typography.Paragraph>
    <Table rowKey="memberId" size="small" loading={loading} dataSource={report?.rows??[]} scroll={{x:850}}
      pagination={{current:report?.page??page,pageSize:report?.pageSize??10,total:report?.total??0,onChange:onPageChange,
        hideOnSinglePage:true,showSizeChanger:false}}
      locale={{emptyText:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={loading?'正在读取加班判定':failed?'暂时无法读取加班判定':filter?'当前范围没有符合所选判定的成员':'当前范围暂无成员'}/>}}
      columns={[
        {title:'成员 / 小组',render:(_,row)=><><b>{row.name}</b><br/><Typography.Text type="secondary">{row.teamName}</Typography.Text></>},
        {title:'入职天数',render:(_,row)=>row.dayNumber===null?'待确认':`${row.dayNumber} 天`},
        {title:'统计范围',render:(_,row)=>row.period?<><div>{row.period.startDate} 至 {row.period.endDate}</div>
          <Typography.Text type="secondary">工作日 {row.period.workdays.join('、')}</Typography.Text></>:'—'},
        {title:'首次派单 / 门槛',align:'right',render:(_,row)=>!row.period||row.target===null?'—':`${row.firstDispatchCustomers??'待确认'} / ${row.target}`},
        {title:'星级客户 / 门槛',align:'right',render:(_,row)=>!row.period?'—':`${row.highStarCustomers??'待确认'} / 3`},
        {title:'今日判定',render:(_,row)=><Tag color={assessments[row.status].color}>{assessments[row.status].label}</Tag>},
      ]}/>
  </>;
}
