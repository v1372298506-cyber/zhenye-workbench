import { monthlyGoalMetrics, isMonthlyGoalMetric } from "../../monthly-goals";
import { BulkSelect } from "../../shared/components/BulkSelect";
import { useState } from "react";
import dayjs from "dayjs";
import { BoundedTable as Table } from "../../shared/components/BoundedTable";
import { Alert, Button, Card, Col, DatePicker, Flex, Form, Input, InputNumber, Modal, Row, Segmented, Select, Space, Statistic, Tag, Typography, message } from "antd";
import { api } from "../../api";
import { isAdminRole, roleBrand } from "../../app/access";
import type { Goal, DailyGoal } from "../../types";
import type { WorkspaceData } from "../../app/useWorkspace";
const { RangePicker } = DatePicker;

export function MetricPage({ data }: { data: WorkspaceData }) {
  const [kind, setKind] = useState<"metric" | "TEAM" | "USER">();
  const [savingGoal, setSavingGoal] = useState(false);
  const [deletingGoal,setDeletingGoal]=useState<Goal>();
  const [editingGoal,setEditingGoal]=useState<Goal>();
  const [goalDeleteLoading,setGoalDeleteLoading]=useState(false);
  const [dailyOpen,setDailyOpen]=useState(false);
  const [editingDailyGoal,setEditingDailyGoal]=useState<DailyGoal>();
  const [dailyMode,setDailyMode]=useState<'DATE'|'LONG_TERM'>('DATE');
  const [dailyForm]=Form.useForm();
  const [goalEditForm]=Form.useForm();
  const [goalView,setGoalView]=useState<'ALL'|'USER'|'TEAM'>('ALL');
  const [goalMonth,setGoalMonth]=useState<string>(()=>dayjs().format('YYYY-MM'));
  const [goalSection,setGoalSection]=useState<'MONTH'|'DAILY'|'HISTORY'>('MONTH');
  const [goalMetric,setGoalMetric]=useState<string>('all');
  const [form] = Form.useForm();
  const [msg, ctx] = message.useMessage();
  const actor=data.user;
  const isGlobalGoalAdmin=actor?.role==='SUPER_ADMIN';
  const canManageTeamGoals=isAdminRole(actor?.role)||!!actor?.departmentAdmin;
  const ownBrand=roleBrand(actor?.role);
  const monthlyTargetMembers=data.members.filter(member=>member.active&&(canManageTeamGoals||
    (actor?.role==='MANAGER'&&!!actor.teamId&&member.teamId===actor.teamId
      &&(member.role==='OPERATOR'||member.id===actor.id)&&member.employmentStatus!=='LEFT')));
  const editableMembers=new Set(monthlyTargetMembers.map(member=>member.id));
  const canEditGoal=(goal:Goal)=>canManageTeamGoals||(actor?.role==='MANAGER'&&goal.scope==='USER'&&!!goal.userId&&editableMembers.has(goal.userId));
  const goalTeams=data.teams.filter(team=>!ownBrand||(team.brand??'ZHENYAN')===ownBrand);
  const brandLabels={ZHENYAN:'帧颜',YEMEI:'野美'};
  const openGoalForm=(next:NonNullable<typeof kind>)=>{form.resetFields();setKind(next);};
  const create = async () => {
    if (!kind||savingGoal) return;
    let values;
    try { values = await form.validateFields(); } catch { return; }
    if (kind==='TEAM'&&!canManageTeamGoals) return;
    const metricTargets=kind==='TEAM'?
      [{metricCode:'first_dispatch_customers',target:values.firstDispatchCustomers},{metricCode:'gmv',target:values.gmv}]
        .filter(item=>typeof item.target==='number'):values.metricTargets;
    if (kind==='TEAM'&&!metricTargets.length) {
      msg.warning('请至少填写派单客资目标或成交金额目标');
      return;
    }
    const payload=kind==='metric'?values:{scope:kind,month:values.month.format('YYYY-MM'),targetIds:values.targetIds,metricTargets};
    setSavingGoal(true);
    try {
      await api(kind==='metric'?'/admin/metric-definitions':'/admin/goals',{method:'POST',body:JSON.stringify(payload)});
      msg.success(kind==='metric'?'指标已创建':kind==='TEAM'?'团队月目标已保存':'个人月目标已保存');
      setKind(undefined);
      form.resetFields();
      await data.reload();
    } catch (error) {
      const code=error instanceof Error?error.message:'';
      msg.error(code.includes('TEAM_GOAL_ADMIN_REQUIRED')?'团队月目标由超管设置':code.includes('OUTSIDE_SCOPE')?'所选对象不在可设置范围内':code.includes('DUPLICATE_CODE')?'指标编码已存在':'保存失败，请检查填写内容后重试');
    } finally {
      setSavingGoal(false);
    }
  };
  const metricName = (code: string) =>
    monthlyGoalMetrics.find(m=>m.code===code)?.name ?? data.metrics.find((m) => m.code === code)?.name ?? code;
  const targetName = (goal: Goal) => {
    if (goal.scope==='USER') return data.members.find(member=>member.id===goal.userId)?.name??'成员';
    const team=goalTeams.find(item=>item.id===goal.teamId);
    if (!team) return '小组';
    return isGlobalGoalAdmin?`${brandLabels[team.brand??'ZHENYAN']} · ${team.name}`:team.name;
  };
  const visibleGoals=data.goals.filter((goal)=>(goalSection==='HISTORY'?!isMonthlyGoalMetric(goal.metricCode):isMonthlyGoalMetric(goal.metricCode))&&(goalView==='ALL'||goal.scope===goalView)&&(goalMonth==='all'||goal.month===goalMonth)&&(goalMetric==='all'||goal.metricCode===goalMetric));
  const totalFor=(metric:string,scope:Goal['scope'])=>visibleGoals
    .filter(goal=>goal.metricCode===metric&&goal.scope===scope).reduce((sum,goal)=>sum+goal.target,0);
  const goalGroupsMap=new Map<string,Goal[]>();
  visibleGoals.forEach((goal)=>{
    const ownerId=goal.scope==='TEAM'?goal.teamId:goal.userId;
    const key=`${goal.scope}:${ownerId??'unassigned'}:${goal.month}`;
    goalGroupsMap.set(key,[...(goalGroupsMap.get(key)??[]),goal]);
  });
  const groupedGoals=Array.from(goalGroupsMap.values()).map((goals)=>({id:goals.map((goal)=>goal.id).join('-'),goal:goals[0],goals}));
  const goalValue=(goal:Goal)=>{
    const unit=data.metrics.find((metric)=>metric.code===goal.metricCode)?.unit;
    return `${goal.target.toLocaleString()}${unit?` ${unit}`:''}`;
  };
  const confirmDeleteGoal=async()=>{
    if(!deletingGoal)return;
    setGoalDeleteLoading(true);
    try{await api(`/admin/goals/${deletingGoal.id}`,{method:'DELETE'});msg.success('目标已删除');setDeletingGoal(undefined);await data.reload();}
    catch{msg.error('目标删除失败，请稍后重试');}
    finally{setGoalDeleteLoading(false);}
  };
  const openGoalEdit=(goal:Goal)=>{setEditingGoal(goal);goalEditForm.setFieldsValue({target:goal.target});};
  const saveGoalEdit=async()=>{if(!editingGoal)return;try{const {target}=await goalEditForm.validateFields();await api('/admin/goals',{method:'POST',body:JSON.stringify({month:editingGoal.month,scope:editingGoal.scope,targetIds:[editingGoal.scope==='TEAM'?editingGoal.teamId:editingGoal.userId],metricTargets:[{metricCode:editingGoal.metricCode,target}]})});msg.success('目标已更新');setEditingGoal(undefined);goalEditForm.resetFields();await data.reload();}catch{msg.error('目标更新失败，请检查目标值后重试');}};
  const openDailyGoalEdit=(goal:DailyGoal)=>{setEditingDailyGoal(goal);setDailyMode(goal.date==='LONG_TERM'?'LONG_TERM':'DATE');dailyForm.setFieldsValue({dateRange:goal.date==='LONG_TERM'?undefined:[dayjs(goal.date),dayjs(goal.date)],targetIds:[goal.userId],target:goal.target});setDailyOpen(true);};
  const saveDailyGoals=async()=>{try{const values=await dailyForm.validateFields();const [start,end]=values.dateRange??[];const result=await api<{saved:number;dates:number}>('/daily-goals/batch',{method:'POST',body:JSON.stringify({...values,date:dailyMode==='LONG_TERM'?'LONG_TERM':undefined,startDate:dailyMode==='LONG_TERM'?undefined:start.format('YYYY-MM-DD'),endDate:dailyMode==='LONG_TERM'?undefined:end.format('YYYY-MM-DD')})});msg.success(dailyMode==='LONG_TERM'?'长期每日派单目标已更新':`已为 ${values.targetIds.length} 位成员设置 ${result.dates} 天目标`);setDailyOpen(false);setEditingDailyGoal(undefined);dailyForm.resetFields();await data.reload();}catch{msg.error('每日派单目标保存失败，请检查日期、权限及新人最低要求');}};
  const dailyMembers=data.members.filter((member)=>member.active&&member.role!=='SUPER_ADMIN'&&(canManageTeamGoals||member.teamId===data.user?.teamId));
  return (
    <div className="page">
      {ctx}
      <Flex className="goal-page-header" justify="space-between" align="center" wrap="wrap" gap={16}>
        <div>
          <Typography.Title level={2}>目标管理</Typography.Title>
          <Typography.Paragraph type="secondary">{canManageTeamGoals?'按月为各小组设置派单客资与成交金额目标，也可单独设置成员的个人目标。':'团队月目标由超管设置。组长可查看本组目标，并设置自己和本组成员的个人目标。'}</Typography.Paragraph>
        </div>
        {data.user?.role !== "OPERATOR" && (
          <Space className="goal-page-actions" wrap>
            <Button onClick={()=>{setEditingDailyGoal(undefined);setDailyMode('DATE');dailyForm.setFieldsValue({dateRange:[dayjs(),dayjs()],targetIds:dailyMembers.map((member)=>member.id),target:undefined});setDailyOpen(true);}}>设置每日目标</Button>
            <Button type={canManageTeamGoals?'default':'primary'} onClick={()=>openGoalForm('USER')}>设置个人月目标</Button>
            {canManageTeamGoals&&<Button type="primary" onClick={()=>openGoalForm('TEAM')}>设置团队月目标</Button>}
            {isGlobalGoalAdmin&&<Button type="text" onClick={()=>openGoalForm('metric')}>新增指标</Button>}
          </Space>
        )}
      </Flex>
      <Segmented className="goal-section-tabs" value={goalSection} onChange={value=>{setGoalSection(value as typeof goalSection);setGoalMetric('all');}} options={[{label:'月度目标',value:'MONTH'},{label:'每日派单目标',value:'DAILY'},{label:'历史客资目标',value:'HISTORY'}]}/>
      {goalSection!=='DAILY'&&<>
      {goalSection==='MONTH'&&<Row className="goal-summary-grid" gutter={[16,16]}>
        <Col xs={24} md={8}><Card className="goal-summary-card"><Statistic title="已配置对象" value={groupedGoals.length} suffix="个"/><Typography.Text type="secondary">当前筛选条件下的团队或成员</Typography.Text></Card></Col>
        <Col xs={24} md={8}><Card className="goal-summary-card"><Statistic title={goalView==='USER'?'个人派单客资目标合计':'团队派单客资目标合计'} value={totalFor('first_dispatch_customers',goalView==='USER'?'USER':'TEAM')} suffix="人"/>{goalView==='ALL'&&<Typography.Text type="secondary">个人目标合计 {totalFor('first_dispatch_customers','USER').toLocaleString()} 人</Typography.Text>}</Card></Col>
        <Col xs={24} md={8}><Card className="goal-summary-card"><Statistic title={goalView==='USER'?'个人成交金额目标合计':'团队成交金额目标合计'} value={totalFor('gmv',goalView==='USER'?'USER':'TEAM')} prefix="¥" precision={0}/>{goalView==='ALL'&&<Typography.Text type="secondary">个人目标合计 ¥{totalFor('gmv','USER').toLocaleString()}</Typography.Text>}</Card></Col>
      </Row>}
      <Card className="goal-list-card" title={goalSection==='HISTORY'?'历史目标（仅供查阅）':'月度目标'} extra={<Typography.Text type="secondary">共 {groupedGoals.length} 个目标对象</Typography.Text>}>
        <Flex className="goal-filter-bar" gap={12} wrap="wrap" align="center">
          <Segmented value={goalView} onChange={(value)=>setGoalView(value as typeof goalView)} options={[{label:'全部',value:'ALL'},{label:'个人',value:'USER'},{label:'团队',value:'TEAM'}]}/>
          <Select value={goalMonth} onChange={setGoalMonth} style={{width:150}} options={[{label:'全部月份',value:'all'},...[...new Set([dayjs().format('YYYY-MM'),...data.goals.map((goal)=>goal.month)])].sort().reverse().map((month)=>({label:`${month.slice(0,4)}年${Number(month.slice(5))}月`,value:month}))]}/>
          <Select value={goalMetric} onChange={setGoalMetric} style={{width:150}} options={[{label:'全部指标',value:'all'},...(goalSection==='HISTORY'?data.metrics:monthlyGoalMetrics).map((metric)=>({label:metric.name,value:metric.code}))]}/>
        </Flex>
        <Table
          rowKey="id"
          dataSource={groupedGoals}
          locale={{emptyText:'当前筛选条件下暂无月目标。'}}
          pagination={{pageSize:10,showSizeChanger:true,showTotal:(total)=>`共 ${total} 个对象`}}
          columns={[
            { title: "目标对象", render: (_, row) => <Space size={8}><b>{targetName(row.goal)}</b><Tag color={row.goal.scope==='TEAM'?'purple':'default'}>{row.goal.scope==='TEAM'?'团队':'个人'}</Tag></Space>, sorter:(a,b)=>targetName(a.goal).localeCompare(targetName(b.goal),'zh-CN') },
            { title: "目标值", render: (_,row) => <div className="goal-chip-list">{row.goals.map((goal:Goal)=><div className={`goal-chip ${goal.metricCode==='gmv'?'is-money':''}`} key={goal.id}><span>{metricName(goal.metricCode)}</span><b>{goalValue(goal)}</b>{goalSection!=='HISTORY'&&canEditGoal(goal)&&<Button type="link" size="small" onClick={()=>openGoalEdit(goal)}>修改</Button>}{goalSection!=='HISTORY'&&canManageTeamGoals&&<Button danger type="link" size="small" onClick={()=>setDeletingGoal(goal)}>删除</Button>}</div>)}</div> },
            { title: "月份", width:150, render: (_,row) => <Tag color="purple">{row.goal.month.slice(0,4)}年{Number(row.goal.month.slice(5))}月</Tag>, sorter:(a,b)=>a.goal.month.localeCompare(b.goal.month), defaultSortOrder:'descend' as const },
          ]}
        />
      </Card>
      </>}
      {goalSection==='DAILY'&&<Card className="goal-list-card" title="每日派单目标">
        <div className="goal-support-content">
          <Typography.Title level={4}>每日派单目标</Typography.Title>
          <Typography.Paragraph type="secondary">新人派单规则：前14天每天0人，第15—21天每天2人，第22天起每天3人。按当天首次派单客户去重统计，包含老客；手动目标可提高要求。</Typography.Paragraph>
          <Table rowKey="id" dataSource={data.dailyGoals.filter((goal)=>goal.metricCode==='first_dispatch_customers'&&goal.source!=='ONBOARDING')} pagination={false} locale={{emptyText:'暂无手动派单目标；新人派单要求已自动执行。'}} columns={[{title:'成员',dataIndex:'userId',render:(userId:string)=>data.members.find((member)=>member.id===userId)?.name??'成员'},{title:'团队',dataIndex:'userId',render:(userId:string)=>{const member=data.members.find((item)=>item.id===userId);return data.teams.find((team)=>team.id===member?.teamId)?.name??'未分组';}},{title:'生效日期',dataIndex:'date',render:(value:string)=>value==='LONG_TERM'?<Tag color="purple">长期每日</Tag>:dayjs(value).format('YYYY年M月D日')},{title:'派单客资目标',dataIndex:'target',render:(value:number)=>`${value.toLocaleString()} 人`},...(data.user?.role!=='OPERATOR'?[{title:'操作',width:100,render:(_:unknown,goal:DailyGoal)=><Button type="link" onClick={()=>openDailyGoalEdit(goal)}>修改</Button>}]:[])]}/>
        </div>
      </Card>}
      {goalSection==='HISTORY'&&<Card title="历史每日有效客资目标"><Table rowKey="id" dataSource={data.dailyGoals.filter(goal=>goal.metricCode!=='first_dispatch_customers')} columns={[{title:'成员',dataIndex:'userId',render:(id:string)=>data.members.find(m=>m.id===id)?.name??'成员'},{title:'生效日期',dataIndex:'date'},{title:'原有效客资目标',dataIndex:'target'}]} pagination={{pageSize:10}}/></Card>}
      <details className="goal-support-details"><summary>查看指标库</summary><div className="goal-support-content"><Table rowKey="id" dataSource={data.metrics} pagination={false} columns={[{title:"指标",dataIndex:"name"},{title:"编码",dataIndex:"code"},{title:"单位",dataIndex:"unit"}]}/></div></details>
      <Modal
        title={kind==='metric'?'新增指标':kind==='TEAM'?'设置团队月目标':'设置个人月目标'}
        open={!!kind}
        width={kind==='USER'?720:undefined}
        onCancel={() => {if(!savingGoal)setKind(undefined);}}
        onOk={create}
        okText="保存"
        confirmLoading={savingGoal}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" preserve={false}>
          {kind === "metric" ? (
            <>
              <Form.Item
                label="指标名称"
                name="name"
                rules={[{ required: true }]}
              >
                <Input />
              </Form.Item>
              <Form.Item
                label="指标编码"
                name="code"
                rules={[{ required: true, pattern: /^[a-z][a-z0-9_]*$/ }]}
              >
                <Input placeholder="例如 valid_customers" />
              </Form.Item>
              <Form.Item label="单位" name="unit" rules={[{ required: true }]}>
                <Input placeholder="人、元、单" />
              </Form.Item>
              <Form.Item label="CRM字段" name="crmField">
                <Input />
              </Form.Item>
            </>
          ) : kind && (
            <>
              <Form.Item label="月份" name="month" initialValue={goalMonth==='all'?dayjs():dayjs(`${goalMonth}-01`)} rules={[{ required: true }]}>
                <DatePicker picker="month" format="YYYY年MM月" placeholder="请选择月份" style={{ width: "100%" }} />
              </Form.Item>
              {kind==='TEAM'?<>
                {isGlobalGoalAdmin&&<Form.Item label="品牌" name="brand" initialValue="ALL">
                  <Select options={[{value:'ALL',label:'全部品牌'},{value:'ZHENYAN',label:'帧颜'},{value:'YEMEI',label:'野美'}]} onChange={()=>form.setFieldValue('targetIds',[])}/>
                </Form.Item>}
                <Form.Item noStyle shouldUpdate={(previous,current)=>previous.brand!==current.brand}>
                  {({getFieldValue})=>{
                    const brand=getFieldValue('brand')??'ALL';
                    const options=goalTeams.filter(team=>brand==='ALL'||(team.brand??'ZHENYAN')===brand).map(team=>({
                      label:isGlobalGoalAdmin?`${brandLabels[team.brand??'ZHENYAN']} · ${team.name}`:team.name,value:team.id,
                    }));
                    return <Form.Item label="选择小组（可多选）" name="targetIds" rules={[{required:true,message:'请选择小组'}]}
                      extra="多选时，每个小组分别使用下方填写的目标值。">
                      <BulkSelect optionFilterProp="label" maxTagCount="responsive" options={options}/>
                    </Form.Item>;
                  }}
                </Form.Item>
                <Form.Item label="团队派单客资目标" name="firstDispatchCustomers">
                  <InputNumber min={0} precision={0} style={{width:'100%'}} addonAfter="人"/>
                </Form.Item>
                <Form.Item label="团队成交金额目标" name="gmv">
                  <InputNumber min={0} precision={2} style={{width:'100%'}} addonAfter="元"/>
                </Form.Item>
              </>:<>
                <Form.Item label="选择成员（可多选）" name="targetIds" rules={[{required:true,message:'请选择成员'}]}>
                  <BulkSelect optionFilterProp="label" maxTagCount="responsive" options={monthlyTargetMembers.map(member=>({
                    label:`${member.name}（${member.username}）`,value:member.id,
                  }))}/>
                </Form.Item>
                <Form.List name="metricTargets" initialValue={[{}]}>
                {(fields,{add,remove})=><><Typography.Text strong>指标与目标值（可添加多项）</Typography.Text><div className="desktop-scroll-list">{fields.map((field,index)=><Row gutter={12} key={field.key} style={{marginTop:12}}><Col span={11}><Form.Item name={[field.name,'metricCode']} rules={[{required:true,message:'请选择指标'}]}><Select placeholder="选择指标" options={monthlyGoalMetrics.map((m)=>({label:m.name,value:m.code}))}/></Form.Item></Col><Col span={10}><Form.Item name={[field.name,'target']} rules={[{required:true,message:'请输入目标值'}]}><InputNumber min={0} placeholder="目标值" style={{width:'100%'}}/></Form.Item></Col><Col span={3}><Button danger disabled={fields.length===1} onClick={()=>remove(field.name)}>删除</Button></Col></Row>)}</div><Button type="dashed" block onClick={()=>add()}>＋ 添加指标</Button></>}
                </Form.List>
              </>}
            </>
          )}
        </Form>
      </Modal>
      <Modal title={editingDailyGoal?'修改每日派单目标':'批量设置每日派单目标'} open={dailyOpen} onCancel={()=>{setDailyOpen(false);setEditingDailyGoal(undefined);dailyForm.resetFields();}} onOk={saveDailyGoals} okText={editingDailyGoal?'保存修改':'保存目标'}>
        <Form form={dailyForm} layout="vertical"><Form.Item label="生效方式"><Segmented disabled={!!editingDailyGoal} block value={dailyMode} onChange={(value)=>setDailyMode(value as typeof dailyMode)} options={[{label:'指定日期或区间',value:'DATE'},{label:'长期每日',value:'LONG_TERM'}]}/></Form.Item>{dailyMode==='DATE'&&<Form.Item label="日期范围" name="dateRange" rules={[{required:true,message:'请选择开始和结束日期'}]} extra="可选同一天；最多连续 31 天。"><RangePicker disabled={!!editingDailyGoal} format="YYYY年MM月DD日" style={{width:'100%'}}/></Form.Item>}<Form.Item label="选择成员（可多选）" name="targetIds" rules={[{required:true,message:'请选择成员'}]}><BulkSelect disabled={!!editingDailyGoal} maxTagCount="responsive" options={dailyMembers.map((member)=>({label:`${member.name}（${member.username}）`,value:member.id}))}/></Form.Item><Form.Item label="每人每日派单客资目标" name="target" rules={[{required:true,message:'请输入目标值'}]}><InputNumber min={0} precision={0} style={{width:'100%'}} addonAfter="人"/></Form.Item><Form.Item noStyle shouldUpdate>{({getFieldValue})=>{const ids:string[]=getFieldValue("targetIds")??[];const dates=getFieldValue("dateRange");return <Alert type="info" showIcon message={`影响 ${ids.length} 位成员 · ${dailyMode==='LONG_TERM'?'长期每日':dates?.[0]&&dates?.[1]?`${dates[0].format('YYYY年M月D日')}—${dates[1].format('YYYY年M月D日')}`:'请选择日期'}`} description={ids.map(id=>dailyMembers.find(member=>member.id===id)?.name??id).join("、")||"请选择成员"}/>;}}</Form.Item></Form>
      </Modal>
      <Modal title={`修改${editingGoal?`${targetName(editingGoal)}的${metricName(editingGoal.metricCode)}目标`:''}`} open={!!editingGoal} onCancel={()=>{setEditingGoal(undefined);goalEditForm.resetFields();}} onOk={()=>void saveGoalEdit()} okText="保存修改"><Typography.Paragraph type="secondary">{editingGoal&&`${editingGoal.month.slice(0,4)}年${Number(editingGoal.month.slice(5))}月 · ${editingGoal.scope==='TEAM'?'团队目标':'个人目标'}`}</Typography.Paragraph><Form form={goalEditForm} layout="vertical"><Form.Item label="目标值" name="target" rules={[{required:true,message:'请输入目标值'}]}><InputNumber min={0} precision={editingGoal?.metricCode==='gmv'?2:0} style={{width:'100%'}} addonAfter={editingGoal?data.metrics.find(metric=>metric.code===editingGoal.metricCode)?.unit:''}/></Form.Item></Form></Modal>
      <Modal title="确认删除这条目标？" open={!!deletingGoal} okText="确认删除" okButtonProps={{danger:true,loading:goalDeleteLoading}} cancelText="取消" onCancel={()=>!goalDeleteLoading&&setDeletingGoal(undefined)} onOk={confirmDeleteGoal}>
        {deletingGoal&&`${targetName(deletingGoal)} · ${metricName(deletingGoal.metricCode)} · ${deletingGoal.target.toLocaleString()}`}<br/><Typography.Text type="secondary">删除后无法恢复。</Typography.Text>
      </Modal>
    </div>
  );
}
