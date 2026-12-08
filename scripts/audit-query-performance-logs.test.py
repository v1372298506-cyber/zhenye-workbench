import json
from pathlib import Path
import subprocess
import sys
import unittest

SCRIPT=Path(__file__).with_name('audit-query-performance-logs.py')
def run(rows):
 result=subprocess.run([sys.executable,str(SCRIPT)],input='\n'.join(json.dumps(row) if isinstance(row,dict) else row for row in rows),text=True,capture_output=True,check=True)
 return [json.loads(line) for line in result.stdout.splitlines()]
class PrivacyTest(unittest.TestCase):
 def test_fixed_route_and_numeric_groups_exclude_payloads_and_arbitrary_keys(self):
  row={'event':'workbench_request_timing','route':'/metrics/summary','durationMs':16.2,'status':200,
       'requestId':'sensitive-untrusted-id','token':'DO_NOT_RETAIN','body':{'customer_id':'123456789'},
       'crm':{'summary':{'calls':1,'headers':'DO_NOT_RETAIN'},'private-identifier':{'calls':9}}}
  result=run([row])[0]
  self.assertEqual(result,{'event':'workbench_request_timing','route':'/metrics/summary','durationMs':16.2,'status':200,'crm':{'summary':{'calls':1}}})
 def test_only_known_query_variants_are_retained(self):
  rows=run([
      {'event':'workbench_request_timing','route':'/metrics/sales-board','variant':'summary','durationMs':12},
      {'event':'workbench_request_timing','route':'/metrics/member-progress','variant':'private-name','durationMs':13},
      {'event':'workbench_request_timing','route':'/metrics/weekly-report','variant':'month','durationMs':14},
      {'event':'workbench_request_timing','route':'/metrics/weekly-report','variant':{'staff':'discard'},'durationMs':15},
  ])
  self.assertEqual(rows[0]['variant'],'summary')
  self.assertNotIn('variant',rows[1])
  self.assertEqual(rows[2]['variant'],'month')
  self.assertNotIn('variant',rows[3])
 def test_unknown_route_cannot_log_an_account_or_parameter(self):
  self.assertEqual(run([{'event':'workbench_request_timing','route':'/metrics/private-user-id','durationMs':1}]),[])
 def test_docker_timestamp_keeps_only_millisecond_precision_and_ignores_body_timestamp(self):
  row={'event':'workbench_request_timing','route':'/metrics/summary','durationMs':16,'finishedAt':'discard'}
  rows=run(['2026-12-08T02:30:00.123456789Z '+json.dumps(row),row])
  self.assertEqual(rows[0]['finishedAt'],'2026-12-08T02:30:00.123Z')
  self.assertNotIn('finishedAt', rows[1])
 def test_explicit_assessments_and_fact_profiles_keep_only_fixed_status_and_numeric_evidence(self):
  rows=run([{'event':'workbench_request_timing','route':'/metrics/manager-dashboard/refresh','method':'POST','dataStatus':'partial','durationMs':1200,'body':{'secret':'discard'},'crm':{'facts-batch/management':{'calls':1,'totalMs':1100}}}])
  self.assertEqual(rows,[{'event':'workbench_request_timing','route':'/metrics/manager-dashboard/refresh','method':'POST','dataStatus':'partial','durationMs':1200,'crm':{'facts-batch/management':{'calls':1,'totalMs':1100}}}])
 def test_source_timings_keep_only_known_paths_and_safe_error_codes(self):
  result=run([{'event':'crm_gateway_analytics_timing','durationMs':52,'sourceTimings':{'analytics/query':{'calls':1,'transportMs':45},'account-123':{'calls':4}},'errorCodes':['OPEN_PLATFORM_QUERY_BUSY','private-value:secret']}])[0]
  self.assertEqual(result['sourceTimings'],{'analytics/query':{'calls':1,'transportMs':45}})
  self.assertEqual(result['errorCodes'],['OPEN_PLATFORM_QUERY_BUSY'])
 def test_malformed_unrelated_and_nonfinite_lines_do_not_create_false_evidence(self):
  rows=run(['not-json',{'event':'password-log','durationMs':1},{'event':'crm_gateway_analytics_timing','durationMs':float('nan')}])
  self.assertEqual(rows,[{'event':'crm_gateway_analytics_timing'}])
if __name__=='__main__':unittest.main()
