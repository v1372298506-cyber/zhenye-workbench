import { Button, Modal } from 'antd';
import { useRegisterSW } from 'virtual:pwa-register/react';

/** Keeps service-worker update messaging identical across every route. */
export function PwaUpdatePrompt() {
  const {needRefresh:[needRefresh,setNeedRefresh],offlineReady:[offlineReady,setOfflineReady],updateServiceWorker}=useRegisterSW();
  return <>{needRefresh&&<Modal open title="全站运营工作台有新版本" okText="立即更新" cancelText="稍后" onOk={()=>void updateServiceWorker(true)} onCancel={()=>setNeedRefresh(false)}>更新后会自动重新打开，账号和业务数据不会丢失。</Modal>}{offlineReady&&<Modal open title="工作台已准备完成" footer={<Button type="primary" onClick={()=>setOfflineReady(false)}>知道了</Button>} closable={false}>基础页面已缓存；网络短暂波动时仍可打开工作台，CRM 实时数据需要联网。</Modal>}</>;
}
