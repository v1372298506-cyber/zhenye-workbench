import {test} from 'node:test';
import assert from 'node:assert/strict';
import {queryPerformanceReport} from './query-performance-report.mjs';
const event=(data={})=>JSON.stringify({event:'workbench_request_timing',method:'GET',route:'/metrics/summary',status:200,dataStatus:'complete',durationMs:900,...data});
test('one slow or incomplete query fails the sample instead of hiding behind average or HTTP 200',()=>{
  const report=queryPerformanceReport([event({durationMs:1}),event({durationMs:1001}),event({durationMs:2,dataStatus:'partial'}),'not-json']);
  const row=report.entries.find(row=>row.route==='/metrics/summary');
  assert.equal(row.complete,2);assert.equal(row.incompleteOrFailed,1);assert.equal(row.over1s,1);assert.equal(row.maxMs,1001);assert.equal(report.sampleGatePassed,false);
});
test('missing endpoints and absent outcome evidence never pass; arbitrary secrets are excluded',()=>{
  const report=queryPerformanceReport([event({dataStatus:undefined,customer:'secret-customer',token:'secret-token'}),event({route:'/private-id',durationMs:3})]);
  assert.equal(report.entries.find(row=>row.route==='/metrics/summary').result,'incomplete');assert.ok(report.missing>0);
  assert.ok(!JSON.stringify(report).includes('secret-token'));assert.ok(!JSON.stringify(report).includes('secret-customer'));assert.ok(!JSON.stringify(report).includes('private-id'));
});
test('stream transfer stays separate and a full healthy inventory is only a sample pass, not a high-peak claim',()=>{
  const empty=queryPerformanceReport([]);
  const report=queryPerformanceReport([...empty.entries,...empty.assessmentEntries].map(row=>event({method:row.method,route:row.route,durationMs:row.kind==='file-stream'?8000:900})));
  assert.equal(report.sampleGatePassed,true);assert.equal(report.fileStreamRoutes,2);assert.equal(report.missing,0);
  assert.equal(report.loadEvidence,'not-proven-by-timing-log-alone');
});
test('moving CRM assessments to POST does not hide slow or missing evidence',()=>{
 const initial=queryPerformanceReport([]);const rows=initial.entries.map(row=>event({route:row.route}));
 assert.equal(queryPerformanceReport(rows).sampleGatePassed,false);
 const slow=initial.assessmentEntries.map(row=>event({method:'POST',route:row.route,durationMs:1001}));
 const report=queryPerformanceReport([...rows,...slow]);assert.equal(report.sampleGatePassed,false);assert.equal(report.assessmentEntries.length,3);assert.ok(report.assessmentEntries.every(row=>row.result==='over-budget'));
});
test('recorded completion times show only the peak overlap of tracked JSON requests',()=>{
 const report=queryPerformanceReport([
  event({finishedAt:'2026-12-08T02:30:01.000Z',durationMs:500}),
  event({finishedAt:'2026-12-08T02:30:01.250Z',durationMs:600}),
  event({finishedAt:'2026-12-08T02:30:01.900Z',durationMs:650}),
  event({finishedAt:'2026-12-08T02:30:01.175Z',status:401}),
  event({finishedAt:'2026-12-08T02:30:02.000Z',route:'/evidence-files/:fileId'}),
  event({finishedAt:'malformed'}),
 ]);
 assert.deepEqual(report.observedTraffic,{timedRequests:3,peakConcurrent:2,
  busiestFiveMinutes:{start:'2026-12-08T02:30:00.000Z',trackedRequests:3}});
 assert.equal(report.loadEvidence,'not-proven-by-timing-log-alone');
});
test('summarizes CRM call evidence without reporting operation identifiers or adding parallel calls',()=>{
 const report=queryPerformanceReport([
  event({crm:{summary:{calls:1,maxMs:300},secret:{calls:2,maxMs:420}}}),
  event({crm:{bad:{calls:0,maxMs:9999}}}),
 ]);
 const summary=report.entries.find(row=>row.route==='/metrics/summary');
 assert.equal(summary.crmTimedSamples,1);
 assert.equal(summary.slowestCrmCallP95Ms,420);
 assert.ok(!JSON.stringify(report).includes('"secret"'));
});
