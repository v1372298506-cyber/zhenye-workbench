import {randomUUID} from 'node:crypto';
import {currentQueryDeadline,currentQuerySignal,queryCheckpoint} from './query-lifecycle';

/** One opaque work ID per actual upstream read, independent of caller-controlled trace IDs. */
export async function gatewayReadFetch(url:string,init:RequestInit){
  queryCheckpoint();
  const workId=randomUUID(),parent=currentQuerySignal(),deadline=currentQueryDeadline();
  const signals=[init.signal,parent].filter((signal):signal is AbortSignal=>!!signal);
  if(Number.isFinite(deadline))signals.push(AbortSignal.timeout(Math.max(1,Math.ceil(deadline!-Date.now()))));
  const signal=signals.length?AbortSignal.any(signals):undefined;
  const headers=new Headers(init.headers);headers.set('x-workbench-work-id',workId);
  if(Number.isFinite(deadline))headers.set('x-workbench-budget-ms',String(Math.max(1,Math.ceil(deadline!-Date.now()))));
  const cancel=()=>{
    const endpoint=new URL('/v1/cancel',url);
    void fetch(endpoint,{method:'POST',headers:{'content-type':'application/json',authorization:headers.get('authorization')??''},body:JSON.stringify({work_id:workId}),signal:AbortSignal.timeout(1000)}).catch(()=>undefined);
  };
  signal?.addEventListener('abort',cancel,{once:true});
  try{return await fetch(url,{...init,headers:Object.fromEntries(headers.entries()),signal});}
  finally{signal?.removeEventListener('abort',cancel);}
}
