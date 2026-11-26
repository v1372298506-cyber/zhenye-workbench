import {useEffect,useState} from 'react';
import {Alert,Button,Modal,Spin,Tabs} from 'antd';
import {api} from '../../api';
import type {PointBrand} from './types';
import './points-policy.css';

const sections = [
  {key:'training', label:'培训期积分'},
  {key:'regular', label:'正式期积分'},
  {key:'redemption', label:'礼品兑换'},
] as const;
export type PolicySection = (typeof sections)[number]['key'];
type PolicyRule = {title:string; points:string; note?:string};
type Policy = Record<PolicySection, PolicyRule[]>;

export function PointsPolicy({brand,section,onClose}:{brand:PointBrand;section:PolicySection;onClose:()=>void}){
  const [policy,setPolicy]=useState<Policy|null>();
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);

  useEffect(()=>{
    const controller=new AbortController();
    void api<{policy:Policy|null}>(`/points/policy?brand=${brand}`,{signal:controller.signal})
      .then(result=>{if(!controller.signal.aborted)setPolicy(result.policy);})
      .catch(reason=>{if(!controller.signal.aborted)setError(reason instanceof Error?reason.message:'请稍后重试。');});
    return ()=>controller.abort();
  },[brand,attempt]);

  return <Modal title="Q4 积分政策与兑换说明" open onCancel={onClose} width={680}
    footer={<Button onClick={onClose}>关闭</Button>}>
    {error?<Alert type="error" showIcon message="积分政策暂时无法读取" description={error}
      action={<Button onClick={()=>{setError('');setAttempt(value=>value+1);}}>重试</Button>}/>:
      policy===undefined?<div className="points-policy-loading" role="status"><Spin size="small"/> 正在读取积分政策</div>:
      policy===null?<Alert type="info" message="当前范围暂无积分政策"/>:
      <Tabs defaultActiveKey={section} items={sections.map(({key,label})=>({
        key,label,children:<>
          {key==='redemption'&&<p className="points-policy-intro">在积分商城提交申请，审批通过后扣减积分和库存。</p>}
          <ul className="points-policy-rules">
            {policy[key].map(rule=><li key={rule.title}>
              <div>
                <strong>{rule.title}</strong>
                {rule.note&&<p>{rule.note}</p>}
              </div>
              <span className="points-policy-amount">{rule.points}</span>
            </li>)}
          </ul>
        </>,
      }))}/>}
  </Modal>;
}
