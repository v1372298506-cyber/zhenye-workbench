import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { NextFunction, Request, Response } from 'express';

type CrmOperationTiming = { calls:number; cacheHits:number; coalesced:number; coalescedWaitMs:number; misses:number; failures:number; totalMs:number; maxMs:number };
type RequestTimingContext = { requestId:string; crm:Map<string,CrmOperationTiming> };

const requestTiming = new AsyncLocalStorage<RequestTimingContext>();
const requestIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

const requestIdFrom = (value:unknown) => {
  const candidate = Array.isArray(value) ? value[0] : value;
  return typeof candidate === 'string' && requestIdPattern.test(candidate) ? candidate : randomUUID();
};

export const currentRequestId = () => requestTiming.getStore()?.requestId;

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

const safeMetricRoute = (path:string) => {
  const index = path.indexOf('/metrics/');
  return index >= 0 ? path.slice(index) : undefined;
};

export function requestTimingMiddleware(req:Request, res:Response, next:NextFunction) {
  const route = safeMetricRoute(req.path);
  if (!route) return next();

  const requestId = requestIdFrom(req.headers['x-request-id']);
  const startedAt = performance.now();
  const context:RequestTimingContext = { requestId, crm:new Map() };
  res.setHeader('X-Request-ID', requestId);
  requestTiming.run(context, () => {
    res.once('finish', () => {
      const crm = Object.fromEntries([...context.crm.entries()].map(([operation, timing]) => [operation, {
        ...timing,
        totalMs:Math.round(timing.totalMs * 10) / 10,
        coalescedWaitMs:Math.round(timing.coalescedWaitMs * 10) / 10,
        maxMs:Math.round(timing.maxMs * 10) / 10,
      }]));
      console.info(JSON.stringify({
        event:'workbench_request_timing', requestId, method:req.method, route,
        status:res.statusCode, durationMs:Math.round((performance.now() - startedAt) * 10) / 10, crm,
      }));
    });
    next();
  });
}
