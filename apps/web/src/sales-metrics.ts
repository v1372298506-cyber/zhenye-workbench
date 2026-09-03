export const ratio=(part:number,total:number)=>total>0?part/total*100:0;
export function comparison(now:number,previous:number){
  if(previous===0)return now===0?'无变化':'新增';
  const change=(now-previous)/Math.abs(previous)*100;
  return `${change>0?'+':''}${change.toFixed(1)}%`;
}
