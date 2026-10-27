/** Aggregate redacted timing events; never copy payloads, query strings or IDs. */
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const inventorySource=readFileSync(new URL('../apps/api/src/query-inventory.ts',import.meta.url),'utf8');
const inventory=inventorySource.match(/GET_QUERY_ROUTES=\[([\s\S]*?)\] as const/)[1];
const routes=[...inventory.matchAll(/'([^']+)'/g)].map(match=>`/${match[1]}`);
const assessments=[...inventorySource.match(/ASSESSMENT_QUERY_ROUTES=\[([\s\S]*?)\] as const/)[1].matchAll(/'([^']+)'/g)].map(match=>`/${match[1]}`);
const streams=new Set(['/evidence-files/:fileId','/learning-library/local-objects']);
const percentile=(values,p)=>values.length?values[Math.max(0,Math.ceil(values.length*p)-1)]:null;
export function queryPerformanceReport(lines){
  const byRoute=new Map([...routes,...assessments].map(route=>[route,[]]));
  for(const line of lines){
    let row;try{row=JSON.parse(line);}catch{continue;}
    if(row?.event!=='workbench_request_timing'||row.method!==(assessments.includes(row.route)?'POST':'GET')||!byRoute.has(row.route)||!Number.isFinite(row.durationMs)||row.durationMs<0)continue;
    // Store only the five permitted fields, never the original event.
    byRoute.get(row.route).push({durationMs:row.durationMs,status:row.status,dataStatus:row.dataStatus});
  }
  const allEntries=[...byRoute].map(([route,rows])=>{
    const durations=rows.map(row=>row.durationMs).sort((a,b)=>a-b);
    const complete=rows.filter(row=>row.status>=200&&row.status<300&&row.dataStatus==='complete');
    const over1s=rows.filter(row=>row.durationMs>1000).length;
    const kind=streams.has(route)?'file-stream':'json';
    return {route,method:assessments.includes(route)?'POST':'GET',kind,samples:rows.length,complete:complete.length,incompleteOrFailed:rows.length-complete.length,over1s,p50Ms:percentile(durations,.5),p95Ms:percentile(durations,.95),p99Ms:percentile(durations,.99),maxMs:durations.at(-1)??null,
      result:kind==='file-stream'?'separate-transfer-standard':!rows.length?'missing':complete.length!==rows.length?'incomplete':over1s?'over-budget':'sample-pass'};
  });
  const entries=allEntries.filter(row=>row.method==='GET'),assessmentEntries=allEntries.filter(row=>row.method==='POST');
  return {boundary:'service-request-to-complete-response',thresholdMs:1000,loadEvidence:'not-proven-by-timing-log-alone',
    jsonRoutes:entries.filter(row=>row.kind==='json').length,fileStreamRoutes:streams.size,
    assessmentJsonRoutes:assessmentEntries.length,missing:allEntries.filter(row=>row.result==='missing').length,
    sampleGatePassed:allEntries.filter(row=>row.kind==='json').every(row=>row.result==='sample-pass'),entries,assessmentEntries};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const files=process.argv.slice(2).filter(value=>value!=='--check');
  if(!files.length){console.error('Usage: node scripts/query-performance-report.mjs [--check] timing.jsonl ...');process.exitCode=2;}
  else{const report=queryPerformanceReport(files.flatMap(file=>readFileSync(file,'utf8').split('\n')));console.log(JSON.stringify(report,null,2));if(process.argv.includes('--check')&&!report.sampleGatePassed)process.exitCode=1;}
}
