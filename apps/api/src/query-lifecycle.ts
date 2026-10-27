import {AsyncLocalStorage} from 'node:async_hooks';
type QueryControl={signal:AbortSignal;deadline:number};
const requestControl=new AsyncLocalStorage<QueryControl>();
const workControl=new AsyncLocalStorage<QueryControl>();
export class QueryStopped extends Error {
  constructor(code='QUERY_CANCELLED'){super(code);this.name='AbortError';}
}
export const runQueryRequest=<T>(control:QueryControl,read:()=>T)=>requestControl.run(control,read);
export const runQueryWork=<T>(control:QueryControl,read:()=>T)=>workControl.run(control,read);
export const currentQuerySignal=()=>workControl.getStore()?.signal??requestControl.getStore()?.signal;
export const currentQueryDeadline=()=>workControl.getStore()?.deadline??requestControl.getStore()?.deadline;
export function queryCheckpoint(){
  if(currentQuerySignal()?.aborted)throw new QueryStopped();
  if((currentQueryDeadline()??Infinity)<=Date.now())throw new QueryStopped('QUERY_BUDGET_EXCEEDED');
}
export const queryBudgetMs=()=>{
  const value=Number(process.env.CRM_DIRECT_TOTAL_TIMEOUT_MS??50000);
  return Number.isFinite(value)?Math.max(1000,Math.min(180000,value)):50000;
};
