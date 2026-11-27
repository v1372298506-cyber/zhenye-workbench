import {useEffect,useState} from 'react';
import {Alert,Button,Modal,Radio,Space,Spin,Tag} from 'antd';
import {TeamOutlined} from '@ant-design/icons';
import {api,setDepartmentTeam} from '../../api';
import type {User} from '../../types';

type ManagedTeam={id:string;name:string;departmentName:string};

export function DepartmentTeamSwitcher({user,teamName}:{user:User;teamName?:string}){
  const [open,setOpen]=useState(false);
  const [teams,setTeams]=useState<ManagedTeam[]>();
  const [selected,setSelected]=useState('');
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    void api<ManagedTeam[]>('/departments/managed-teams',{signal:controller.signal})
      .then(items=>{if(!controller.signal.aborted)setTeams(items);})
      .catch(()=>{if(!controller.signal.aborted)setError('暂时无法读取管辖小组。');});
    return ()=>controller.abort();
  },[open,attempt]);
  if(!user.departmentLead&&!user.departmentTeamId)return null;
  const select=()=>{
    if(!setDepartmentTeam(selected||undefined)){setError('浏览器无法保存当前小组，请启用站点存储后重试。');return;}
    const url=new URL('/',location.href);
    if(import.meta.env.DEV)url.search=location.search;
    location.assign(url.href);
  };
  return <>
    <Button type="text" className="department-team-switch" icon={<TeamOutlined/>} title={teamName??'切换管辖小组'} aria-label="切换管辖小组"
      onClick={()=>{setSelected(user.departmentTeamId??'');setTeams(undefined);setError('');setOpen(true);}}>
      {user.departmentTeamId?(teamName??'当前小组'):'管辖小组'}
    </Button>
    <Modal title="切换管辖小组" open={open} onCancel={()=>setOpen(false)} onOk={select} okText="进入"
      okButtonProps={{disabled:selected===(user.departmentTeamId??'')||!!selected&&!teams?.some(team=>team.id===selected)}}>
      {error&&<Alert type="error" showIcon message={error} action={<Button onClick={()=>{setError('');setAttempt(value=>value+1);}}>重试</Button>}/>}
      {!teams&&!error&&<Spin size="small"/>}
      <Radio.Group value={selected} onChange={event=>setSelected(event.target.value)}>
        <Space direction="vertical">
          <Radio value="">{user.departmentAdmin?'部门范围':'我的工作台'}</Radio>
          {teams?.map(team=><Radio key={team.id} value={team.id}>{team.name} <Tag>{team.departmentName}</Tag></Radio>)}
        </Space>
      </Radio.Group>
      {teams?.length===0&&<p>当前部门暂无小组。</p>}
    </Modal>
  </>;
}
