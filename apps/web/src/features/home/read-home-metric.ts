import {api} from '../../api';
import {dataLoadLabel,dataLoadProblem,notifyDataLoadProblem} from '../../shared/data/data-load-feedback';

const parallelReads = 2;
const retryDelayMs = 800;
const queued: Array<()=>void> = [];
let running = 0;

function runLimited<T>(read:()=>Promise<T>,signal?:AbortSignal) {
  return new Promise<T>((resolve,reject)=>{
    const abort=()=>{
      const index=queued.indexOf(start);
      if(index!==-1)queued.splice(index,1);
      reject(signal?.reason);
    };
    const start=()=>{
      signal?.removeEventListener('abort',abort);
      if(signal?.aborted){reject(signal.reason);return;}
      running++;
      void Promise.resolve().then(()=>{
        if(signal?.aborted)throw signal.reason;
        return read();
      }).then(resolve,reject).finally(()=>{
        running--;
        queued.shift()?.();
      });
    };
    if(signal?.aborted){reject(signal.reason);return;}
    if(running<parallelReads)start();
    else{
      queued.push(start);
      signal?.addEventListener('abort',abort,{once:true});
    }
  });
}

function waitForRetry(signal?:AbortSignal) {
  return new Promise<void>((resolve,reject)=>{
    if(signal?.aborted){reject(signal.reason);return;}
    const timeout=setTimeout(()=>{
      signal?.removeEventListener('abort',abort);
      resolve();
    },retryDelayMs);
    const abort=()=>{clearTimeout(timeout);reject(signal?.reason);};
    signal?.addEventListener('abort',abort,{once:true});
  });
}

const transientWarning=/正在排队|队列已满|排队等待超时|统计查询繁忙|开放平台查询超时|数据源暂时不可用|暂时无法读取 CRM 开放平台|数据暂未就绪|gateway status 50[234]/;
function reportNeedsRetry(value:unknown):boolean {
  if(Array.isArray(value))return value.some(reportNeedsRetry);
  if(!value||typeof value!=='object')return false;
  const result=value as Record<string,unknown>;
  return [result.warning,result.crmWarning].some(warning=>typeof warning==='string'&&transientWarning.test(warning))
    ||[result.rows,result.history,result.month,result.today,result.personal,result.team].some(reportNeedsRetry);
}

function failedRequestIsTransient(cause:unknown) {
  const status=(cause as {status?:number}|undefined)?.status;
  return cause instanceof TypeError||status===502||status===503||status===504
    ||cause instanceof Error&&/查询超出总等待时间|部分 CRM 数据待确认/.test(cause.message);
}

/** Render module feedback only after a bounded, read-only recovery attempt. */
async function readWithRecovery<T>(path:string,signal?:AbortSignal,hasUsableResult?:(data:T)=>boolean):Promise<T> {
  const attempt=()=>runLimited(()=>api<T>(path,{dataLoadFeedback:false,...(signal?{signal}:{})}),signal);
  let first:T;
  try{
    first=await attempt();
  }catch(cause){
    if(signal?.aborted||!failedRequestIsTransient(cause))throw cause;
    await waitForRetry(signal);
    return attempt();
  }
  if(hasUsableResult?.(first)||!reportNeedsRetry(first))return first;
  await waitForRetry(signal);
  try{
    const next=await attempt();
    const score=(value:T)=>{const problem=dataLoadProblem(value,path);return problem==='failed'?0:problem==='partial'?1:2;};
    return score(next)<score(first)?first:next;
  }catch(cause){
    if(signal?.aborted)throw cause;
    return first;
  }
}

export async function readHomeMetric<T>(path:string,signal?:AbortSignal,hasUsableResult?:(data:T)=>boolean):Promise<T> {
  const page=typeof window==='undefined'?undefined:window.location.pathname;
  try{
    return await readWithRecovery<T>(path,signal,hasUsableResult);
  }catch(cause){
    const label=dataLoadLabel(path,'GET');
    const cancelled=signal?.aborted||cause instanceof Error&&cause.name==='AbortError';
    const unauthorized=(cause as {status?:number}|undefined)?.status===401;
    if(label&&page!==undefined&&page===window.location.pathname&&!cancelled&&!unauthorized){
      notifyDataLoadProblem({page,label,partial:false});
    }
    throw cause;
  }
}
