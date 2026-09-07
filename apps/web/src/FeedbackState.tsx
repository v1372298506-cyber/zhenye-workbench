import {Button,Empty,Result,Spin} from 'antd';
import './feedback-state.css';

export type FeedbackKind='loading'|'empty'|'error';

/** Shared, calm feedback for loading, empty data and read failures. */
export function FeedbackState({kind,title,detail,onRetry}:{kind:FeedbackKind;title:string;detail?:string;onRetry?:()=>void}){
  if(kind==='loading')return <div className="feedback-state is-loading"><Spin size="large"/><div><b>{title}</b>{detail&&<span>{detail}</span>}</div></div>;
  if(kind==='empty')return <div className="feedback-state"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<><b>{title}</b>{detail&&<small>{detail}</small>}</>}/></div>;
  return <div className="feedback-state"><Result status="warning" title={title} subTitle={detail} extra={onRetry&&<Button onClick={onRetry}>重新读取</Button>}/></div>;
}
