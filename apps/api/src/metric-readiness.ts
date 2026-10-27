import type {MetricSummary} from './crm-gateway';
export const CRM_DATA_UNAVAILABLE={error:'CRM_DATA_UNAVAILABLE',message:'部分 CRM 数据待确认，请稍后重试或检查员工关联。'} as const;
/** A known zero is valid. Missing/failed facts must never drive a diagnosis or a zero-filled chart. */
export function factsReady(summaries:MetricSummary[],fields:string[]){
  return summaries.every(summary=>summary.syncStatus==='SUCCESS'&&!summary.warning&&fields.every(field=>typeof summary.values[field]==='number'&&Number.isFinite(summary.values[field])&&summary.values[field]>=0));
}
