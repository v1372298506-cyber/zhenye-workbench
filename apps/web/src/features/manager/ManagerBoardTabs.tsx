import type {CSSProperties} from 'react';
import './manager-core-workspace.css';

export type ManagerBoardView='MEMBERS'|'TEAM'|'SALES';
const tabs:Array<{value:ManagerBoardView;label:string}>=[{label:'组员经营',value:'MEMBERS'},{label:'团队目标',value:'TEAM'},{label:'成交分析',value:'SALES'}];
export function ManagerBoardTabs({value,onChange,labels='short'}:{value:ManagerBoardView;onChange:(value:ManagerBoardView)=>void;labels?:'short'|'full'}){
  const activeIndex=tabs.findIndex(item=>item.value===value);
  return <div className="manager-board-tabs" style={{'--active-tab':Math.max(0,activeIndex)} as CSSProperties} role="tablist" aria-label="组长看板切换">
    {tabs.map(item=><button key={item.value} type="button" role="tab" aria-selected={item.value===value} className={item.value===value?'is-active':''} onClick={()=>onChange(item.value)}>{labels==='full'?item.value==='MEMBERS'?'组员三维看板':item.value==='TEAM'?'团队目标看板':'成交看板':item.label}</button>)}
  </div>;
}
