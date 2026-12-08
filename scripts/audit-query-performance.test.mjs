import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
const report=JSON.parse(execFileSync(process.execPath,['scripts/audit-query-performance.mjs'],{encoding:'utf8'}));
const find=route=>report.entries.find(row=>row.route==='/api/'+route);
test('all registered GET routes enter the audit',()=>{
 assert.equal(report.routes,report.entries.length);assert.equal(report.jsonRoutes,report.routes-2);
 assert.equal(find('dispatch-reference/model'),undefined);assert.equal(report.entries.filter(row=>row.stream).length,2);
});
test('helper traversal exposes conditional GET writes rather than calling every GET read only',()=>{
 assert.deepEqual(find('operating-accounts').possibleBusinessWrites,[]);
 assert.ok(find('metrics/effectiveness').possibleBusinessWrites.includes('upsertEffectivenessSnapshots'));
 assert.ok(find('metrics/manager-dashboard').possibleBusinessWrites.includes('upsertManagementAlertState'));
 assert.ok(find('metrics/historical-dispatch-values').possibleBusinessWrites.includes('upsertHistoricalDispatchValueCache'));
});
test('parameter decorators and planner dependencies are preserved in the manifest',()=>{
 assert.ok(find('metrics/data-center').queryKeys.includes('rowsOnly'));
 assert.ok(find('metrics/data-center').queryKeys.includes('departmentId'));
 assert.ok(find('metrics/sales-board').queryKeys.includes('section'));
 assert.ok(find('metrics/team-overview').crmMethods.includes('summaryPlan'));
 assert.deepEqual(find('daily-reports').crmMethods,['customerSummaries']);
});
