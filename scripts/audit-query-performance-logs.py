"""Emit numeric timing evidence only; raw service log lines are never retained."""
import json
import math
from pathlib import Path
import re
import sys

EVENTS={'workbench_request_timing','crm_gateway_analytics_timing','crm_gateway_admission','crm_gateway_search_timing','open_platform_response_timing'}
NUMERIC={'durationMs','status','queries','uniqueQueries','directoryPages','successfulItems','nativeEmployeeGroups','waitMs','queueDepth','sourceCalls','rows','calls','totalMs','maxMs','cacheHits','coalesced','coalescedWaitMs','misses','failures','transportMs','throttleMs','httpStatus','elapsedMs'}
inventory=(Path(__file__).resolve().parent.parent/'apps/api/src/query-inventory.ts').read_text()
ROUTES={'/'+route for route in re.findall(r"'([^']+)'",inventory.split('GET_QUERY_ROUTES=[')[1].split('] as const')[0])}
ROUTES|={'/'+route for route in re.findall(r"'([^']+)'",inventory.split('ASSESSMENT_QUERY_ROUTES=[')[1].split('] as const')[0])}
GROUPS={
 'crm':{'summary','summary-batch','query-batch','lead-summary-batch','historical-summary','historical-summary-batch','historical-value-batch','member-progress-batch','customer-count-batch','facts-batch/management','facts-batch/member_progress_core','facts-batch/summary_core','facts-batch/sales_core','facts-batch/performance','facts-batch/ranking','facts-batch/trend','facts-batch/weekly_report','facts-batch/weekly_month','customer-count-scope','profile-scope','deep-dive','dispatch-projects','dispatch-distribution','recent-deals','employees','health','summary-scope','lead-scope','history-scope','member-progress-scope','historical-value-scope'},
 'sourceTimings':{'employees/search','channels/search','channel-types/tree','analytics/catalog','analytics/query','analytics/query/batch','customers/search','dispatches/search','deals/search','organizations/search','organization-types/tree','projects/search','project-types/tree','aggregates/performance','aggregates/performance/batch'},
 'stageTimings':{'directoryReadMs','scopePlanningMs','capabilityWaitMs','capabilityReadMs','statisticsSlotWaitMs','responseParseMs'},
}
VARIANTS={
    '/metrics/weekly-report':{'week','month','all'},
    '/metrics/sales-board':{'summary','current','previous','members'},
    '/metrics/member-progress':{'core','full','rate'},
    '/metrics/member-comparison':{'performance','history','projects','cities','cycle','deal-breakdown'},
    '/metrics/yesterday-lead-completion':{'yesterday','history','full'},
}
DOCKER_TIMESTAMP=re.compile(r'^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z\s+')
def numeric_tree(value,group):
    if not isinstance(value,dict):return {}
    result={}
    for key,item in value.items():
        if key not in GROUPS[group] or not isinstance(item,dict):continue
        child={name:number for name,number in item.items() if name in NUMERIC and type(number) in (float,int) and math.isfinite(number)}
        if child:result[key]=child
    return result
for line in sys.stdin:
    try:
        row=json.loads(line[line.index('{'):])
        if row.get('event') not in EVENTS:continue
        result={'event':row['event']}
        stamp=DOCKER_TIMESTAMP.match(line)
        if stamp and row['event']=='workbench_request_timing':
            milliseconds=(stamp[2] or '').ljust(3,'0')[:3]
            result['finishedAt']=f'{stamp[1]}.{milliseconds}Z'
        if isinstance(row.get('requestId'),str) and re.fullmatch(r'[a-fA-F0-9-]{36}',row['requestId']):result['requestId']=row['requestId']
        route=row.get('route')
        if row['event']=='workbench_request_timing' and route not in ROUTES:continue
        if route in ROUTES:result['route']=route
        if row.get('method') in {'GET','POST'}:result['method']=row['method']
        variant=row.get('variant')
        if isinstance(variant,str) and variant in VARIANTS.get(route,()):result['variant']=variant
        if row.get('dataStatus') in {'complete','partial','unavailable','demo','cancelled','stream','unobserved'}:result['dataStatus']=row['dataStatus']
        for key in NUMERIC:
            if type(row.get(key)) in (int,float) and math.isfinite(row[key]):result[key]=row[key]
        for key in ('crm','sourceTimings','stageTimings'):
            if isinstance(row.get(key),dict):result[key]=numeric_tree(row[key],key)
        codes=row.get('errorCodes')
        if isinstance(codes,list):result['errorCodes']=[code for code in codes if isinstance(code,str) and re.fullmatch(r'OPEN_PLATFORM_[A-Z_]{1,100}',code)]
        print(json.dumps(result,separators=(',',':')))
    except (ValueError,KeyError,TypeError,AttributeError):continue
