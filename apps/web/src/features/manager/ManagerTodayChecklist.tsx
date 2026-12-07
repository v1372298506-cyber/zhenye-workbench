import {Button,Progress,Tag} from 'antd';
import {CheckCircleOutlined,ClockCircleOutlined,RightOutlined} from '@ant-design/icons';
import './manager-checklist.css';

export type ManagerChecklistItem={key:string;title:string;detail:string;done:boolean;priority:'URGENT'|'NORMAL'|'ROUTINE';actionLabel:string;onAction:()=>void};

export function ManagerTodayChecklist({date,items,loading,anchorId}:{anchorId?:string;date:string;items:ManagerChecklistItem[];loading:boolean}){
  const done=items.filter(item=>item.done).length,pending=items.filter(item=>!item.done),percent=Math.round(done/Math.max(1,items.length)*100),next=pending[0];
  return <section id={anchorId} className="manager-today-checklist workspace-home-anchor">
    <header><div><span className="manager-checklist-eyebrow">今日重点</span><h2>今日管理清单</h2><p>核对 {date} 经营结果 · 今天按顺序处理，完成一项清掉一项</p></div><div className="manager-checklist-progress"><Progress type="circle" size={68} percent={loading?0:percent} strokeColor="#7564df"/><span>{loading?'正在生成':`${done}/${items.length} 项完成`}</span></div><div className="manager-checklist-progress-linear"><div><span>管理进度</span><strong>{loading?'正在生成':`${done} / ${items.length} 项完成`}</strong></div><Progress percent={loading?0:percent} showInfo={false} size="small" strokeColor="#7965df" trailColor="#eeeaf6"/></div></header>
    <div className={`manager-next-action ${next?'':'is-complete'}`}><div className="manager-next-icon">{next?<ClockCircleOutlined/>:<CheckCircleOutlined/>}</div><div><span>{next?'下一项管理动作':'今天的管理动作已闭环'}</span><strong>{next?.title??'保持关注新的经营异常'}</strong><p>{next?.detail??'如出现新提交、异常或待验收，清单会自动更新。'}</p></div>{next&&<Button type="primary" onClick={next.onAction}>{next.actionLabel}<RightOutlined/></Button>}</div>
    <div className="manager-checklist-list">{pending.slice(1).map((item,index)=><div className={`manager-checklist-row ${item.priority==='URGENT'?'is-urgent':''}`} key={item.key}><div className="manager-checklist-index">{index+2}</div><div><div className="manager-checklist-title"><b>{item.title}</b>{item.priority==='URGENT'&&<Tag color="red">优先处理</Tag>}</div><p>{item.detail}</p></div><Button onClick={item.onAction}>{item.actionLabel}</Button></div>)}</div>
    {!loading&&done>0&&<footer><CheckCircleOutlined/> {done} 项已完成并自动收起</footer>}
  </section>;
}
