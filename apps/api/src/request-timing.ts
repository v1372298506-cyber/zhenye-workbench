import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { NextFunction, Request, Response } from 'express';
import { queryRoute,ASSESSMENT_QUERY_ROUTES } from './query-inventory';
import {queryBudgetMs,runQueryRequest} from './query-lifecycle';
import {METRIC_QUERY_CONTRACTS} from './metric-query-contracts';

type CrmOperationTiming = { calls:number; cacheHits:number; coalesced:number; coalescedWaitMs:number; misses:number; failures:number; totalMs:number; maxMs:number };
type StageTiming={calls:number;totalMs:number;maxMs:number;failures:number};
type RequestTimingContext = { requestId:string; crm:Map<string,CrmOperationTiming>;stages:Map<string,StageTiming> };

const requestTiming = new AsyncLocalStorage<RequestTimingContext>();
const requestIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

const requestIdFrom = (value:unknown) => {
  const candidate = Array.isArray(value) ? value[0] : value;
  return typeof candidate === 'string' && requestIdPattern.test(candidate) ? candidate : randomUUID();
};

export const currentRequestId = () => requestTiming.getStore()?.requestId;
export function recordQueryStage(stage:'actorLookup'|'scopeCheck'|'database',elapsedMs:number,failed=false){
  const context=requestTiming.getStore();if(!context)return;
  const value=context.stages.get(stage)??{calls:0,totalMs:0,maxMs:0,failures:0};
  value.calls++;value.totalMs+=Math.max(0,elapsedMs);value.maxMs=Math.max(value.maxMs,elapsedMs);value.failures+=Number(failed);context.stages.set(stage,value);
}
export function measureQueryStage<T>(stage:'actorLookup'|'scopeCheck',read:()=>T):T{
  const started=performance.now();let failed=false;
  try{return read();}catch(error){failed=true;throw error;}finally{recordQueryStage(stage,performance.now()-started,failed);}
}

/** Inspect status flags only. Never retain the response or log error text. */
export function queryDataStatus(body:unknown,metrics:boolean,route?:string):'complete'|'partial'|'unavailable'|'demo'{
  if(body&&typeof body==='object'&&!Array.isArray(body)&&typeof (body as any).error==='string')return 'unavailable';
  if(!metrics)return 'complete';
  let incomplete=false,demo=false;
  const walk=(value:unknown)=>{
    if(!value||typeof value!=='object')return;
    if(Array.isArray(value)){for(const item of value)walk(item);return;}
    const row=value as Record<string,unknown>;
    const knownEmpty=row.syncStatus==='SUCCESS'&&row.dispatchCustomerValue===null&&row.sampleCount===0&&typeof row.memberCount==='number';
    if(['STALE','UNAVAILABLE','PARTIAL'].includes(String(row.syncStatus))||['STALE','PARTIAL','UNAVAILABLE'].includes(String(row.projectSyncStatus))||typeof row.error==='string'||!knownEmpty&&typeof row.warning==='string'&&row.warning.length>0||typeof row.crmWarning==='string'&&row.crmWarning.length>0)incomplete=true;
    if(row.syncStatus==='MOCK'||row.source==='CRM_MOCK')demo=true;
    for(const [key,item] of Object.entries(row))if(key!=='values')walk(item);
  };
  walk(body);
  if(route&&(!METRIC_QUERY_CONTRACTS[route]||!METRIC_QUERY_CONTRACTS[route](body)))incomplete=true;
  return incomplete?'partial':demo?'demo':'complete';
}

export function recordCrmTiming(operation:string, cacheState:'hit'|'coalesced'|'miss', elapsedMs=0, failed=false) {
  const context = requestTiming.getStore();
  if (!context) return;
  const current = context.crm.get(operation) ?? { calls:0, cacheHits:0, coalesced:0, coalescedWaitMs:0, misses:0, failures:0, totalMs:0, maxMs:0 };
  current.calls += 1;
  if (cacheState === 'hit') current.cacheHits += 1;
  else if (cacheState === 'coalesced') current.coalesced += 1;
  else current.misses += 1;
  if (failed) current.failures += 1;
  current.totalMs += elapsedMs;
  current.maxMs = Math.max(current.maxMs, elapsedMs);
  context.crm.set(operation, current);
}

export function recordCrmCoalescedWait(operation:string, elapsedMs:number) {
  const context = requestTiming.getStore();
  if (!context) return;
  const current = context.crm.get(operation) ?? { calls:0, cacheHits:0, coalesced:0, coalescedWaitMs:0, misses:0, failures:0, totalMs:0, maxMs:0 };
  current.coalescedWaitMs += elapsedMs;
  context.crm.set(operation, current);
}

export function requestTimingMiddleware(req:Request, res:Response, next:NextFunction) {
  // Explicit assessments still contain CRM reads and remain inside the latency budget.
  const postContracts:Record<string,string|undefined>={'/metrics/manager-dashboard/refresh':'/metrics/manager-dashboard','/management-follow-ups/refresh':undefined,'/internal/effectiveness-snapshot':'/metrics/effectiveness'};
  const cleanPath=req.path.replace(/^\/api(?=\/)/,'').replace(/\/$/,'');
  const assessment=req.method==='POST'&&ASSESSMENT_QUERY_ROUTES.some(route=>`/${route}`===cleanPath);
  const query = req.method==='GET'?queryRoute(req.path):assessment?{route:cleanPath,kind:'json' as const}:undefined;
  if (!query) return next();

  const section=String(req.query?.section ?? 'performance');
  const variant=query.route==='/metrics/weekly-report'&&req.query?.section==null?'all'
    :query.route==='/metrics/weekly-report'&&['week','month','all'].includes(section)?section
    :query.route==='/metrics/sales-board'&&['summary','current','previous','members'].includes(section)?section
    :query.route==='/metrics/member-comparison'&&['performance','history','projects','cities','cycle','deal-breakdown'].includes(section)?section
    :query.route==='/metrics/yesterday-lead-completion'?(['yesterday','history'].includes(section)?section:'full')
    :query.route==='/metrics/member-progress'?(section==='rate'?'rate':req.query.includeRate==='false'?'core':'full'):undefined;
  const requestId = requestIdFrom(req.headers['x-request-id']);
  const startedAt = performance.now();
  const context:RequestTimingContext = { requestId, crm:new Map(),stages:new Map() };
  const controller=new AbortController(),budget=queryBudgetMs(),deadline=Date.now()+budget;
  const timer=setTimeout(()=>controller.abort(),budget);timer.unref?.();
  const aborted=()=>controller.abort();req.once?.('aborted',aborted);
  res.once('close',()=>{if(!res.writableFinished)controller.abort();clearTimeout(timer);req.removeListener?.('aborted',aborted);});
  let dataStatus:string=query.kind==='file-stream'?'stream':'unobserved';
  if(typeof res.json==='function'){
    const json=res.json;
    res.json=function(body:unknown){dataStatus=queryDataStatus(body,assessment||query.route.startsWith('/metrics/'),assessment?postContracts[cleanPath]:query.route);return json.call(this,body);};
  }
  res.setHeader('X-Request-ID', requestId);
  requestTiming.run(context, () => {
    let emitted=false;
    const emit=(cancelled=false)=>{
      if(emitted)return;emitted=true;
      clearTimeout(timer);req.removeListener?.('aborted',aborted);
      const crm = Object.fromEntries([...context.crm.entries()].map(([operation, timing]) => [operation, {
        ...timing,
        totalMs:Math.round(timing.totalMs * 10) / 10,
        coalescedWaitMs:Math.round(timing.coalescedWaitMs * 10) / 10,
        maxMs:Math.round(timing.maxMs * 10) / 10,
      }]));
      const durationMs=Math.round((performance.now()-startedAt)*10)/10;
      const stages=Object.fromEntries([...context.stages].map(([stage,value])=>[stage,{...value,totalMs:Math.round(value.totalMs*10)/10,maxMs:Math.round(value.maxMs*10)/10}]));
      console.info(JSON.stringify({
        event:'workbench_request_timing', requestId, method:req.method, route:query.route, queryKind:query.kind, variant,
        status:cancelled?499:res.statusCode, dataStatus:cancelled?'cancelled':dataStatus, durationMs, overBudget:query.kind==='json'&&durationMs>1000, crm, stages,
      }));
    };
    res.once('finish',()=>emit());res.once('close',()=>{if(!res.writableFinished)emit(true);});
    runQueryRequest({signal:controller.signal,deadline},next);
  });
}
