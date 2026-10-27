/**
 * Historical dispatch customer value is deliberately fixed at a closed monthly
 * cutoff.  It must never include the currently selected month.
 */
export const historicalDispatchCustomerValue = (dealAmount: number, dispatchCustomers: number) => {
  if (!Number.isFinite(dealAmount) || !Number.isFinite(dispatchCustomers) || dispatchCustomers <= 0) return null;
  return Math.round(dealAmount / dispatchCustomers * 100) / 100;
};

export const historicalDispatchCacheId = (input: { memberId: string; crmEmployeeId: string; brand: string; startDate: string; endDate: string }) =>
  `historical-dispatch:${input.memberId}:${input.crmEmployeeId}:${input.brand}:${input.startDate}:${input.endDate}`;

export type HistoricalValueRow={startDate:string;endDate:string;syncStatus:string;warning?:string|null;dispatchCustomerValue:number|null};
/** Preserve the existing mean of individual values, not a ratio of totals. */
export function historicalValueAverage(values:HistoricalValueRow[],endDate:string){
  const usable=values.filter(value=>value.dispatchCustomerValue!==null);
  const startDate=values.map(value=>value.startDate).sort()[0]??'2000-01-01';
  const unavailable=values.filter(value=>value.syncStatus!=='SUCCESS'||value.warning);
  const warning=unavailable.length?`部分成员历史数据暂不可用，当前均值按 ${usable.length} 位可计算成员计算`:usable.length?null:'历史派单客户数为 0，暂不计算价值';
  return {startDate,endDate,syncStatus:unavailable.length?'STALE' as const:'SUCCESS' as const,warning,memberCount:values.length,sampleCount:usable.length,dispatchCustomerValue:usable.length?Math.round(usable.reduce((sum,value)=>sum+Number(value.dispatchCustomerValue),0)/usable.length*100)/100:null};
}
