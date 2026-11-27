import {BulkSelect} from '../../shared/components/BulkSelect';
import {useState} from 'react';
import {Alert,Form,Input,Modal,Select} from 'antd';
import {api} from '../../api';
import type {Department,Team,User} from '../../types';

export type OrganizationEdit = {kind:'TEAM';team?:Team}|{kind:'DEPARTMENT';department?:Department};
type Values = {name:string;brand:Team['brand'];departmentId?:string;headMemberId?:string;teamIds?:string[]};
const brands=[{label:'帧颜',value:'ZHENYAN'},{label:'野美',value:'YEMEI'}];
const errorMessages:Record<string,string>={
  INVALID_TEAM_NAME:'请填写 80 字以内的小组名称。',
  INVALID_DEPARTMENT_NAME:'请填写 80 字以内的部门名称。',
  DUPLICATE_DEPARTMENT_NAME:'本品牌已有同名部门。',
  INVALID_TEAM_DEPARTMENT:'所属部门与小组品牌不一致，请重新选择。',
  INVALID_DEPARTMENT_TEAMS:'请选择同一品牌的现有小组。',
  INVALID_DEPARTMENT_HEAD:'负责人须是同一品牌的在职账号。',
  OUTSIDE_SCOPE:'所选对象不在当前账号的管理范围内。',
};

export function OrganizationEditor({edit,user,teams,departments,members,onClose,onSaved}:{
  edit:OrganizationEdit;user:User;teams:Team[];departments:Department[];members:User[];
  onClose:()=>void;onSaved:()=>Promise<void>;
}){
  const [form]=Form.useForm<Values>();
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const team=edit.kind==='TEAM'?edit.team:undefined;
  const department=edit.kind==='DEPARTMENT'?edit.department:undefined;
  const isGlobal=user.role==='SUPER_ADMIN';
  const ownBrand=user.departmentBrand??(user.role==='YEMEI_ADMIN'?'YEMEI':'ZHENYAN');
  const initialBrand=team?.brand??department?.brand??(isGlobal?undefined:ownBrand);
  const brand=Form.useWatch('brand',form)??initialBrand;
  const sameBrandTeams=teams.filter(item=>item.brand===brand);
  const currentHead=members.find(item=>item.id===department?.headMemberId&&item.active&&item.employmentStatus!=='LEFT');
  const initialValues={
    name:team?.name??department?.name,
    brand:initialBrand,
    departmentId:team?.departmentId??(user.departmentAdmin&&departments.length===1?departments[0].id:undefined),
    headMemberId:currentHead?.id,
    teamIds:department?teams.filter(item=>item.departmentId===department.id).map(item=>item.id):[],
  };
  const scopeForMember=(member:User)=>member.role==='ZHENYAN_ADMIN'?'ZHENYAN':member.role==='YEMEI_ADMIN'?'YEMEI':teams.find(item=>item.id===member.teamId)?.brand;
  const headOptions=members.filter(item=>item.active&&item.employmentStatus!=='LEFT'&&scopeForMember(item)===brand)
    .map(item=>({label:`${item.name}（${item.username}）`,value:item.id}));
  const save=async()=>{
    let values:Values;
    try{values=await form.validateFields();}catch{return;}
    const collection=edit.kind==='TEAM'?'teams':'departments';
    const existing=team?.id??department?.id;
    const payload=edit.kind==='TEAM'?
      {name:values.name,departmentId:values.departmentId??null,...(isGlobal?{brand:values.brand}:{})}:
      {name:values.name,headMemberId:values.headMemberId??null,teamIds:values.teamIds??[],...(!department&&isGlobal?{brand:values.brand}:{})};
    setSaving(true);setError('');
    try{
      await api(`/admin/${collection}${existing?`/${encodeURIComponent(existing)}`:''}`,{method:existing?'PATCH':'POST',body:JSON.stringify(payload)});
    }catch(reason){
      setError(errorMessages[reason instanceof Error?reason.message:'']??'保存失败，请稍后重试。');
      setSaving(false);
      return;
    }
    await onSaved();
    onClose();
  };
  const editing=!!team||!!department;
  return <Modal open title={`${editing?'编辑':'新增'}${edit.kind==='TEAM'?'小组':'部门'}`} okText="保存" confirmLoading={saving}
    onOk={()=>void save()} onCancel={()=>{if(!saving)onClose();}} cancelButtonProps={{disabled:saving}}>
    {error&&<Alert type="error" showIcon message={error}/>}
    <Form form={form} layout="vertical" initialValues={initialValues} disabled={saving}>
      <Form.Item label={edit.kind==='TEAM'?'小组名称':'部门名称'} name="name" rules={[{required:true,whitespace:true,message:'请输入名称'}]}>
        <Input maxLength={80}/>
      </Form.Item>
      {isGlobal&&<Form.Item name="brand" label="所属品牌" rules={[{required:true,message:'请选择所属品牌'}]}>
        <Select options={brands} disabled={!!department} onChange={()=>form.setFieldsValue({departmentId:undefined,headMemberId:undefined,teamIds:[]})}/>
      </Form.Item>}
      {edit.kind==='TEAM'?<Form.Item name="departmentId" label="所属部门" rules={user.departmentAdmin?[{required:true,message:'请选择所属部门'}]:undefined}>
        <Select allowClear={!user.departmentAdmin} disabled={!brand} placeholder={user.departmentAdmin?'请选择管辖部门':'未分配部门'} optionFilterProp="label" showSearch
          options={departments.filter(item=>item.brand===brand).map(item=>({label:item.name,value:item.id}))}/>
      </Form.Item>:<>
        <Form.Item name="headMemberId" label="部门负责人">
          <Select showSearch optionFilterProp="label" allowClear disabled={!brand} placeholder="选择同品牌在职成员（可选）" options={headOptions}/>
        </Form.Item>
        <Form.Item name="teamIds" label="所属小组" extra="勾选已有小组即可移入，取消勾选后将移出本部门。">
          <BulkSelect disabled={!brand} optionFilterProp="label" placeholder="选择同品牌已有小组（可多选）"
            options={sameBrandTeams.map(item=>({label:item.name,value:item.id}))}/>
        </Form.Item>
      </>}
    </Form>
  </Modal>;
}
