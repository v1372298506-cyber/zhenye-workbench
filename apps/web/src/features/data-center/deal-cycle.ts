export type DealCycle = {days:number|null; samples:number|null; syncStatus:'SUCCESS'|'UNBOUND'|'UNAVAILABLE'};

export const dealCycleHint = '所选期间内派单并在同期成交的客群。按每笔有效成交关联的派单日期至成交日期计算。';

export function validDealCycle({days,samples,syncStatus}:DealCycle) {
  if (syncStatus==='UNBOUND'||syncStatus==='UNAVAILABLE') return days===null&&samples===null;
  if (syncStatus!=='SUCCESS'||typeof samples!=='number'||!Number.isSafeInteger(samples)||samples<0) return false;
  return samples===0?days===null:typeof days==='number'&&Number.isFinite(days)&&days>=0;
}

export function dealCycleStatus(cycle?:DealCycle) {
  if (cycle?.syncStatus==='UNBOUND') return 'CRM 员工待绑定';
  if (cycle?.syncStatus!=='SUCCESS') return '待确认';
  return cycle.samples===0?'暂无有效成交样本':`${cycle.samples} 单有效样本`;
}
