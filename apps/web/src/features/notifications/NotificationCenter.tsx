import {useCallback,useEffect,useRef,useState} from 'react';
import {Alert,Badge,Button,Card,Drawer,Empty,Flex,Segmented,Space,Spin,Tag,Typography,message} from 'antd';
import {MailOutlined,ReloadOutlined} from '@ant-design/icons';
import {useNavigate} from 'react-router-dom';
import dayjs from 'dayjs';
import {api} from '../../api';
import type {User} from '../../types';
import './notifications.css';

export type NotificationItem={id:string;kind:'LEAVE_REQUEST'|'MANAGEMENT_FOLLOW_UP'|'FOLLOW_UP_SUBMISSION'|'DISPATCH_WARNING';createdAt:string;pending:boolean;title:string;detail:string;status:string;leaveRequestId?:string;memberName?:string;followUpId?:string;actionPath?:string};
type View='PENDING'|'ALL'|'DONE';
type Read={controller:AbortController;promise:Promise<boolean>};
const isAdmin=(role:User['role'])=>role==='SUPER_ADMIN'||role==='ZHENYAN_ADMIN'||role==='YEMEI_ADMIN';

export function NotificationCenter({user,onChanged}:{user:User;onChanged:()=>Promise<void>}){
  const nav=useNavigate();
  const [open,setOpen]=useState(false),[items,setItems]=useState<NotificationItem[]>([]),[loaded,setLoaded]=useState(false);
  const [loading,setLoading]=useState(false),[error,setError]=useState(''),[refreshWarning,setRefreshWarning]=useState('');
  const [view,setView]=useState<View>('PENDING'),[processingId,setProcessingId]=useState<string>();
  const identity=useRef(0),activeRead=useRef<Read|undefined>(undefined),processing=useRef(false);
  const cancelRead=useCallback(()=>{activeRead.current?.controller.abort();activeRead.current=undefined;},[]);
  const load=useCallback(()=>{
    if(activeRead.current)return activeRead.current.promise;
    const epoch=identity.current,controller=new AbortController();
    setLoading(true);setError('');
    const read:Read={controller,promise:Promise.resolve(false)};
    const current=()=>identity.current===epoch&&activeRead.current===read&&!controller.signal.aborted;
    read.promise=api<{items:NotificationItem[]}>('/notifications',{signal:controller.signal})
      .then(result=>{if(!current())return false;if(!Array.isArray(result.items))throw new Error('INVALID_NOTIFICATIONS');setItems(result.items);setLoaded(true);setRefreshWarning('');return true;})
      .catch(()=>{if(current())setError('通知暂时无法读取，请重试；已显示的通知仍保留。');return false;})
      .finally(()=>{if(current()){activeRead.current=undefined;setLoading(false);}});
    activeRead.current=read;
    return read.promise;
  },[user.id]);
  useEffect(()=>{
    identity.current++;cancelRead();processing.current=false;
    setItems([]);setLoaded(false);setError('');setRefreshWarning('');setProcessingId(undefined);setView('PENDING');
    void load();const timer=window.setInterval(()=>void load(),60_000);
    return()=>{identity.current++;cancelRead();window.clearInterval(timer);};
  },[user.id,load,cancelRead]);
  const close=()=>{setOpen(false);cancelRead();setLoading(false);};
  const review=async(item:NotificationItem,decision:'APPROVE'|'REJECT')=>{
    if(!item.leaveRequestId||processing.current)return;
    processing.current=true;setProcessingId(item.id);setRefreshWarning('');const epoch=identity.current;
    try{
      await api(`/admin/leave-requests/${item.leaveRequestId}`,{method:'PATCH',body:JSON.stringify({decision})});
    }catch{
      if(identity.current===epoch){message.error('审批未完成，请稍后重试');setProcessingId(undefined);processing.current=false;}
      return;
    }
    if(identity.current!==epoch)return;
    cancelRead();setItems(current=>current.map(row=>row.id===item.id?{...row,pending:false,status:decision==='APPROVE'?'APPROVED':'REJECTED'}:row));
    message.success(decision==='APPROVE'?`${item.memberName??'成员'} 已确认离职`:'已驳回离职申请');
    const refreshed=await Promise.allSettled([load(),Promise.resolve().then(onChanged)]);
    if(identity.current!==epoch)return;
    if(refreshed.some(result=>result.status==='rejected'||result.value===false))setRefreshWarning('审批已保存，列表刷新暂时失败；请刷新通知，不要重复审批。');
    setProcessingId(undefined);processing.current=false;
  };
  const openNotification=async(item:NotificationItem)=>{
    const path=item.actionPath;
    if(!path)return;
    if(item.kind==='DISPATCH_WARNING'){
      if(processing.current)return;
      processing.current=true;
      setProcessingId(item.id);
      const epoch=identity.current;
      try{
        await api('/notifications/dispatch-warnings/view',{method:'PATCH',body:JSON.stringify({id:item.id})});
        if(identity.current!==epoch)return;
        setItems(current=>current.filter(row=>row.id!==item.id));
      }catch{
        if(identity.current!==epoch)return;
        message.warning('暂时无法记录已查看，可继续查看预警人员。');
      }
      processing.current=false;
      setProcessingId(undefined);
    }
    close();
    nav(path);
  };
  const pendingCount=items.filter(item=>item.pending).length,doneCount=items.length-pendingCount;
  const shown=items.filter(item=>view==='ALL'||(view==='PENDING'?item.pending:!item.pending));
  const label=(item:NotificationItem)=>item.kind==='DISPATCH_WARNING'?'派单预警':item.kind==='LEAVE_REQUEST'?'离职审批':item.kind==='FOLLOW_UP_SUBMISSION'?'跟进验收':'管理跟进';
  const color=(item:NotificationItem)=>item.kind==='DISPATCH_WARNING'?'gold':item.kind==='LEAVE_REQUEST'?'orange':item.status==='RED'?'red':item.kind==='FOLLOW_UP_SUBMISSION'?'blue':'purple';
  const emptyDescription=!items.length?'暂无通知':view==='PENDING'?'当前没有待处理通知':view==='DONE'?'当前没有已完成通知':'暂无通知';
  return <>
    <Badge dot={pendingCount>0} offset={[-2,4]}><Button type="text" className="notification-entry" aria-label="打开通知中心" title={pendingCount?`有 ${pendingCount} 条待处理通知`:'通知中心'} icon={<MailOutlined/>} onClick={()=>{setOpen(true);void load();}}/></Badge>
    <Drawer className="notification-drawer notification-workflow" title={<Space size={10}><MailOutlined/><span>通知中心</span>{pendingCount>0&&<Tag color="red">{pendingCount} 条待处理</Tag>}</Space>} placement="right" width={480} open={open} onClose={close}>
      <div className="notification-controls"><Typography.Paragraph type="secondary">派单预警查看后收起，下一天仍符合预警条件时会再次提醒。</Typography.Paragraph><Button size="small" icon={<ReloadOutlined/>} loading={loading} onClick={()=>void load()}>刷新通知</Button></div>
      <Segmented block aria-label="通知筛选" value={view} onChange={value=>setView(value as View)} options={[{label:`待处理 ${loaded?pendingCount:'—'}`,value:'PENDING'},{label:`全部 ${loaded?items.length:'—'}`,value:'ALL'},{label:`已完成 ${loaded?doneCount:'—'}`,value:'DONE'}]}/>
      {error&&<Alert className="notification-feedback" type="warning" showIcon message={error} action={<Button size="small" loading={loading} onClick={()=>void load()}>重试</Button>}/>}
      {refreshWarning&&<Alert className="notification-feedback" type="warning" showIcon message={refreshWarning}/>}
      <Spin spinning={loading&&!loaded}>
        {shown.length?<div className="notification-list">{shown.map(item=><Card className="notification-card" size="small" key={item.id}>
          <div className="notification-card-heading"><Tag color={color(item)}>{label(item)}</Tag><Tag color={item.status==='RED'?'red':item.pending?'orange':'green'}>{item.status==='RED'?'已逾期':item.pending?'待处理':'已完成'}</Tag></div>
          <b className="notification-title">{item.title}</b><Typography.Paragraph className="notification-detail">{item.detail}</Typography.Paragraph>
          <div className="notification-card-footer"><Typography.Text type="secondary">{dayjs(item.createdAt).format('M月D日 HH:mm')}</Typography.Text>
            {item.kind==='LEAVE_REQUEST'&&(isAdmin(user.role)||user.departmentAdmin)&&item.pending?<Flex gap={8}><Button size="small" disabled={!!processingId&&processingId!==item.id} loading={processingId===item.id} onClick={()=>void review(item,'REJECT')}>驳回</Button><Button size="small" type="primary" danger disabled={!!processingId&&processingId!==item.id} loading={processingId===item.id} onClick={()=>void review(item,'APPROVE')}>批准离职</Button></Flex>:item.actionPath&&<Button size="small" type={item.pending?'primary':'default'} loading={item.kind==='DISPATCH_WARNING'&&processingId===item.id} onClick={()=>void openNotification(item)}>{item.kind==='DISPATCH_WARNING'?'查看人员':'查看并执行'}</Button>}
          </div>
        </Card>)}</div>:loaded&&!error?<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyDescription}>{items.length>0&&view!=='ALL'?<Button size="small" onClick={()=>setView('ALL')}>查看全部通知</Button>:<Typography.Text type="secondary">新的管理跟进和审批事项会显示在这里。</Typography.Text>}</Empty>:!loading&&!error?<Typography.Paragraph type="secondary">正在准备通知。</Typography.Paragraph>:null}
      </Spin>
    </Drawer>
  </>;
}
