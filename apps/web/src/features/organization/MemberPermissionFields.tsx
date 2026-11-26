import {Button,Checkbox,Form} from 'antd';
import {isRetiredFeature,managerFeatureOptions,managerHomeModuleOptions,operatorFeatureOptions,operatorHomeModuleOptions} from '../../app/access';
import type {Role} from '../../types';
import {updateSelection,type SelectionOption} from '../../shared/components/BulkSelect';
import './member-permissions.css';

const historicalLabels:Record<string,string>={
  DAILY_REPORTS:'每日填报与核验',
  HOME_PERSONAL_DIMENSIONS:'个人三维看板',
  HOME_PERSONAL_GOALS:'个人目标与进度',
  HOME_PERSONAL_SALES:'个人成交看板',
  HOME_TEAM_PROGRESS:'团队今日进度',
  HOME_ALERTS:'异常与待处理',
  HOME_REPORTS:'团队填报概览',
  HOME_PERSONAL:'组长个人今日数据',
};

export function memberPermissionOptions(role:'MANAGER'|'OPERATOR'){
  return role==='MANAGER'?{features:managerFeatureOptions,home:managerHomeModuleOptions}:
    {features:operatorFeatureOptions,home:operatorHomeModuleOptions};
}

export function memberPermissionValues(role:Role,configured:string[]=[]){
  if(role!=='MANAGER'&&role!=='OPERATOR')return {pagePermissions:[],homeModules:[]};
  const {features,home}=memberPermissionOptions(role);
  const homeModules=configured.filter(value=>value.startsWith('HOME_'));
  return {
    pagePermissions:configured.length?configured.filter(value=>!value.startsWith('HOME_')&&!isRetiredFeature(value)):features.map(item=>item.value),
    homeModules:homeModules.length?homeModules:home.map(item=>item.value),
  };
}

function PermissionChecklist({id,label,options,value=[],onChange}:{
  id?:string;label:string;options:SelectionOption[];value?:string[];onChange?:(value:string[])=>void;
}){
  const available=new Set(options.map(option=>option.value));
  const current=value.filter(item=>available.has(item));
  const historical=value.filter(item=>!available.has(item));
  const all=updateSelection(value,options,true),cleared=updateSelection(value,options,false);
  return <div id={id} className="permission-checklist" role="group" aria-label={label}>
    <div className="permission-checklist-toolbar">
      <span>已选 <strong>{current.length}</strong> / {options.length}</span>
      <Button size="small" type="link" disabled={all.length===value.length} onClick={()=>onChange?.(all)}>全选</Button>
      <Button size="small" type="text" disabled={cleared.length===value.length} onClick={()=>onChange?.(cleared)}>取消全选</Button>
    </div>
    <Checkbox.Group className="permission-checklist-grid" options={options} value={current}
      onChange={next=>onChange?.([...historical,...next as string[]])}/>
    {historical.length>0&&<details className="permission-checklist-legacy">
      <summary>历史配置（{historical.length} 项）</summary>
      <div>{historical.map((item,index)=><span key={item}>{historicalLabels[item]??`历史配置项 ${index+1}`}</span>)}</div>
    </details>}
  </div>;
}

export function MemberPermissionFields({role,allowEmptyFeatures=false}:{role:'MANAGER'|'OPERATOR';allowEmptyFeatures?:boolean}){
  const {features,home}=memberPermissionOptions(role);
  const name=role==='MANAGER'?'组长':'组员';
  return <>
    <Form.Item label={`${name}可查看功能板块`} name="pagePermissions"
      rules={[{required:!allowEmptyFeatures,message:'请至少选择一个板块'}]}
      extra="每日填报与核验固定保留。">
      <PermissionChecklist label={`${name}可查看功能板块`} options={features}/>
    </Form.Item>
    <Form.Item label={`${name}首页显示模块`} name="homeModules"
      rules={[{required:true,message:'请至少保留一个首页模块'}]}
      extra="学习入口与首页学习卡分别设置。">
      <PermissionChecklist label={`${name}首页显示模块`} options={home}/>
    </Form.Item>
  </>;
}
