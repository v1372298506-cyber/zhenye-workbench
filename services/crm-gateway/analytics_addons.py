"""Statistics add-ons. Request-local facts; no business records are retained."""
import re
from decimal import Decimal
from analytics_query import CONTRACT, FACTS, fact_values, scalar, row_window, invalid
from statistics_query import period
from open_platform import OpenPlatformError

S01 = {'first_dispatched_customers':'first_dispatch_customers',
       'filed_wechat_passed_customers':'wechat_passed_customers',
       'current_channel_arrival_customers':'arrival_customers'}
CYCLE = ['dispatched_customers','dispatch_cohort_cycle_avg_days','dispatch_cohort_cycle_samples']
DISPATCH = [CYCLE[0],'dispatch_cohort_deal_customers','dispatch_cohort_deal_gmv',*CYCLE[1:]]
DEAL = ['deal_project_customers','deal_project_orders','deal_project_gmv']


def request(start, end, filters, fields, people=(), dimension=None):
    body={'view':'rows','period':period(start,end),'metrics':fields,
          'filters':dict(filters),'contract_version':CONTRACT}
    if people: body['filters']['employee_ids']=sorted(set(people),key=int)
    if dimension: body['dimensions']=[dimension]
    return body


def optional(item, amount=False):
    if isinstance(item,dict) and item.get('status')=='unavailable' and item.get('value') is None:
        return None
    return scalar(item,amount)


def summary(analytics, plans, deadline, *, explicit_batch_scope=False, allow_current_snapshot=False):
    def parse(response, body, count, batch=False):
        freshness = analytics._meta(response.get('meta'),body,count,batch=batch,effective=response.get('effective_period'),
                                    explicit_batch_scope=explicit_batch_scope, allow_current_snapshot=allow_current_snapshot)
        rows=response.get('rows');paging=response.get('paging',{})
        grouped=body.get('dimensions')==['employee']
        people=set(body['filters'].get('employee_ids',[])) if grouped else set()
        expected=len(people) if grouped else 1
        if not isinstance(rows,list) or len(rows)!=expected or not isinstance(paging,dict) or 'next_page_token' not in paging or paging['next_page_token'] is not None or type(paging.get('row_count')) is not int or paging['row_count']!=expected:raise invalid()
        parsed={}
        for row in rows:
            dimensions=row.get('dimensions') if isinstance(row,dict) else None
            if grouped:
                employee=dimensions.get('employee') if isinstance(dimensions,dict) and set(dimensions)=={'employee'} else None
                identity=employee.get('employee_id') if isinstance(employee,dict) else None
                if not isinstance(identity,str) or identity not in people or identity in parsed:raise invalid()
            elif dimensions!={}:raise invalid()
            row_window(row,body,response.get('effective_period') if batch else response['meta'].get('effective_period'))
            try:value={**summary_values(row,body,response['meta']), **freshness}
            except OpenPlatformError as error:
                if not grouped:raise
                value={'error':{'status':error.status,'detail':error.detail}}
            if grouped:parsed[identity]=value
            else:return value
        if set(parsed)!=people:raise invalid()
        return {'employees':parsed}
    return analytics._plans(plans,deadline,parse)


def summary_values(row, body, meta):
    if not isinstance(row.get('metrics'),dict):raise invalid()
    values={S01[key]:optional(row.get('metrics',{}).get(key)) for key in body['metrics'] if key in S01}
    total=optional(row.get('metrics',{}).get('total_customers')) if 'total_customers' in body['metrics'] else None
    if 'first_dispatched_customers' in body['metrics'] and 'total_customers' in body['metrics']:
        values['dispatch_rate_total_customers']=total
    # The denominator and current-state numerator must originate in one SELECT.
    if 'filed_wechat_passed_customers' in body['metrics']:
        if 'filed_wechat_passed_customers' not in meta.get('current_state_metrics',[]):raise invalid()
        passed=values.get('wechat_passed_customers')
        if passed is not None and total is not None and passed>total:raise invalid()
        if passed is not None and total:values['wechat_pass_rate']=round(passed/total*100,2)
    if values.get('first_dispatch_customers') is not None:values['dispatch_rate_basis']='first-dispatched-v2'
    if any(value is None for value in values.values()):values['funnel_warning']='部分首次派单、微信或到院数据待确认'
    base_fields=[field for field in body['metrics'] if field in FACTS]
    # In the separate add-on read, total_customers is only the rate
    # denominator; it must not overwrite the already confirmed core count.
    if set(base_fields)-{'total_customers'}:values={**fact_values(row['metrics'],{**body,'metrics':base_fields}),**values}
    return {**values,'metric_source':'OPEN_PLATFORM_QUERY'}


def dispatch_count(row, seen):
    dimensions=row.get('dimensions')
    metrics=row.get('metrics')
    if not isinstance(dimensions,dict) or not isinstance(metrics,dict):
        raise invalid()
    obj=dimensions.get('dispatch_project')
    if not isinstance(obj,dict) or type(obj.get('unmarked')) is not bool:
        raise invalid()
    tenant,project=obj.get('tenant_id'),obj.get('project_id')
    if ('tenant_id' in obj and not isinstance(tenant,str)) or (project is not None and not isinstance(project,str)):
        raise invalid()
    identity=(tenant,project,obj['unmarked'])
    if identity in seen:
        raise invalid()
    seen.add(identity)
    name='未标记项目' if obj['unmarked'] else obj.get('project_name')
    if not isinstance(name,str) or not name.strip():
        raise invalid()
    return {'name':name,'project_id':project,'tenant_id':tenant,
            'dispatch_customers':scalar(metrics.get('dispatched_customers'))}


def project_cycle(row, fields):
    samples = optional(fields.get('dispatch_cohort_cycle_samples'))
    avg = optional(fields.get('dispatch_cohort_cycle_avg_days'), True)
    diag = row.get('cycle_diagnostics')
    if not isinstance(diag,dict) or diag.get('start_basis')!='order_linked_dispatch' or diag.get('end_field')!='deal.deal_date' or diag.get('precision')!='calendar_day':
        raise invalid()
    orders = optional(diag.get('candidate_orders'))
    excluded = optional(diag.get('excluded_orders'))
    if orders is not None and samples is not None and excluded is not None and samples + excluded != orders:
        raise invalid()
    if samples == 0 and avg is not None:
        raise invalid()
    return {'deal_orders':orders, 'cycle_samples':samples, 'cycle_days':avg}


def dispatch_cycle_summary(rows):
    if any(row['cycle_samples'] is None or row['cycle_samples'] > 0 and row['cycle_days'] is None for row in rows):
        return {'cycle_days':None, 'cycle_samples':None}
    samples = sum(row['cycle_samples'] for row in rows)
    weighted = sum(row['cycle_days'] * row['cycle_samples'] for row in rows if row['cycle_samples'])
    return {'cycle_days':round(weighted / samples, 2) if samples else None, 'cycle_samples':samples}


def dispatch_counts_batch(analytics, plans, deadline, *, cycle_only=False, include_cycle_projects=False):
    def result(rows):
        values = dispatch_cycle_summary(rows) if cycle_only else {'dispatch_projects':rows}
        if cycle_only and include_cycle_projects:
            values['cycle_projects'] = [{key:row[key] for key in ('name','cycle_days','cycle_samples')} for row in rows]
        return {'rows':[{**values,'metric_source':'OPEN_PLATFORM_QUERY'}]}

    def read_all(body, count):
        try:
            rows,_=projects(analytics,body,count,deadline,counts_only=True,cycle_only=cycle_only)
            return result(rows)
        except OpenPlatformError as error:
            return {'error':{'status':error.status,'detail':error.detail}}

    if len(plans)==1:
        return [read_all(*plans[0])]

    def parse(response, body, count, batch=False):
        meta=response.get('meta')
        if cycle_only and batch and (meta is None or isinstance(meta,dict) and (
                'resolved_channel_count' not in meta
                or body['filters'].get('employee_ids') and analytics.employee_filters and 'employee_scope' not in meta)):
            # The provider's abbreviated cycle batch metadata can omit scope evidence.
            # Read that scope individually with the same deadline and full validation.
            return {'needs_single_query':True}
        if not batch or meta is not None or body['filters'].get('employee_ids'):
            analytics._meta(meta,body,count,batch=batch,effective=response.get('effective_period'))
        rows,paging=response.get('rows'),response.get('paging')
        if (not isinstance(rows,list) or not isinstance(paging,dict) or type(paging.get('row_count')) is not int
            or paging['row_count']!=len(rows) or 'next_page_token' not in paging):
            raise invalid()
        token=paging['next_page_token']
        if token is not None:
            if not isinstance(token,str) or not token:
                raise invalid()
            # The existing complete paging reader validates successive scope
            # fingerprints. Use it only for the scopes with more results.
            return {'needs_pages':True}
        effective=response.get('effective_period') if batch else meta.get('effective_period')
        seen=set()
        counts=[]
        for row in rows:
            if not isinstance(row,dict):
                raise invalid()
            row_window(row,body,effective)
            count_row = dispatch_count(row,seen)
            counts.append({**count_row,**project_cycle(row,row['metrics'])} if cycle_only else count_row)
        return result(counts)

    # Each cycle subquery performs a cohort calculation. Keep batches small
    # and serial to stay within the provider's heavy-query admission limit.
    chunk_size = 4 if cycle_only else len(plans) or 1
    results = []
    for index in range(0,len(plans),chunk_size):
        results.extend(analytics._plans(plans[index:index+chunk_size],deadline,parse))
    for index, row in enumerate(results):
        if not (row.get('needs_pages') or row.get('needs_single_query')):
            continue
        results[index]=read_all(*plans[index])
    return results


def projects(analytics, body, count, deadline, counts_only=False, cycle_only=False):
    rows=[];tokens=set();seen=set();stamp=None;reconciliation=None
    requested=dict(body)
    while True:
        response=analytics.statistics._request('/analytics/query',body,deadline)
        analytics._meta(response.get('meta'),requested,count)
        meta=response['meta'];current=tuple(str(meta.get(k)) for k in ('effective_period','scope_fingerprint','resolved_channel_count'))
        if stamp is not None and current!=stamp:raise invalid()
        stamp=current
        page=response.get('rows');paging=response.get('paging')
        if not isinstance(page,list) or not isinstance(paging,dict) or paging.get('row_count')!=len(page) or 'next_page_token' not in paging:raise invalid()
        dimension=requested['dimensions'][0]
        if dimension=='deal_project':
            rec=response.get('reconciliation')
            if not isinstance(rec,dict) or rec.get('scope')!='full_candidate_deals':raise invalid()
            if reconciliation is not None and rec!=reconciliation:raise invalid()
            parsed={'scope':'full_candidate_deals'}
            for key in ['deal_customers','deal_orders','main_amount','item_amount','mismatched_orders']:
                parsed[key]=scalar(rec.get(key),key.endswith('amount'))
            difference=rec.get('amount_difference',{})
            raw=difference.get('value')
            if difference.get('status')!='ok' or difference.get('reason') is not None or not isinstance(raw,str):raise invalid()
            try:delta=Decimal(raw)
            except Exception:raise invalid()
            if not delta.is_finite() or delta!=Decimal(str(parsed['main_amount']))-Decimal(str(parsed['item_amount'])):raise invalid()
            parsed['amount_difference']=float(delta)
            reconciliation=rec;safe_reconciliation=parsed
        for row in page:
            row_window(row,requested,meta.get('effective_period'))
            if counts_only and dimension=='dispatch_project':
                count_row = dispatch_count(row,seen)
                rows.append({**count_row,**project_cycle(row,row['metrics'])} if cycle_only else count_row)
                continue
            obj=row.get('dimensions',{}).get(dimension)
            if not isinstance(obj,dict) or type(obj.get('unmarked')) is not bool:raise invalid()
            if not isinstance(obj.get('tenant_id'),str):raise invalid()
            identity=(obj.get('tenant_id'),obj.get('project_id'),obj['unmarked'])
            if identity in seen:raise invalid()
            seen.add(identity)
            name='未标记项目' if obj['unmarked'] else obj.get('project_name')
            if not isinstance(name,str) or not name.strip():raise invalid()
            result={'name':name,'project_id':obj.get('project_id'),'tenant_id':obj.get('tenant_id')}
            fields=row.get('metrics',{})
            if dimension=='dispatch_project':
                result.update(dispatch_customers=scalar(fields.get('dispatched_customers')),
                              deal_customers=scalar(fields.get('dispatch_cohort_deal_customers')),
                              gmv=scalar(fields.get('dispatch_cohort_deal_gmv'),True))
                cycle = project_cycle(row,fields)
                if cycle['deal_orders'] is None:raise invalid()
                result.update(cycle)
            else:
                result.update(deal_customers=scalar(fields.get('deal_project_customers')),
                              deal_orders=scalar(fields.get('deal_project_orders')),
                              gmv=scalar(fields.get('deal_project_gmv'),True),cycle_days=None,cycle_samples=None)
            rows.append(result)
        token=paging['next_page_token']
        if token is None:return rows,(safe_reconciliation if reconciliation is not None else None)
        if not isinstance(token,str) or not token or token in tokens or len(tokens)>=199:raise invalid()
        tokens.add(token);body={**requested,'page_token':token}


def dispatch_city_batches(analytics, plans, deadline, *, include_total=True):
    def parse(response, body, count, batch=False):
        meta = response.get("meta")
        if batch and meta is None and body["filters"].get("employee_ids"):
            raise invalid()
        if not body.get("dimensions"):
            return analytics._facts(response, body, count, batch=batch)
        if not batch or meta is not None:
            analytics._meta(meta, body, count, batch=batch, effective=response.get("effective_period"))
        rows, paging = response.get("rows"), response.get("paging")
        if (not isinstance(rows, list) or len(rows) > 373 or not isinstance(paging, dict)
                or "next_page_token" not in paging or paging["next_page_token"] is not None
                or type(paging.get("row_count")) is not int or paging["row_count"] != len(rows)):
            raise invalid()
        effective = response.get("effective_period") if batch else meta.get("effective_period")
        cities, seen = [], set()
        for row in rows:
            dimensions = row.get("dimensions") if isinstance(row, dict) else None
            city = dimensions.get("dispatch_city") if isinstance(dimensions, dict) else None
            if not isinstance(city, dict) or set(dimensions) != {"dispatch_city"}:
                raise invalid()
            code, name, unresolved = city.get("city_code"), city.get("city_name"), city.get("unresolved")
            if "city_code" not in city or type(unresolved) is not bool or not isinstance(name, str) or not name.strip():
                raise invalid()
            if unresolved:
                if code is not None or name != "城市待确认":
                    raise invalid()
            elif not isinstance(code, str) or not re.fullmatch(r"[1-9][0-9]{5}", code):
                raise invalid()
            metrics = row.get("metrics")
            if code in seen or not isinstance(metrics, dict):
                raise invalid()
            row_window(row, body, effective)
            seen.add(code)
            cities.append({"city_code": code, "city_name": name, "unresolved": unresolved,
                           "dispatch_customers": scalar(metrics.get("dispatched_customers"))})
        return {"cities": cities}

    queries = [({**total, "dimensions": ["dispatch_city"]}, channel_count) for total, channel_count in plans]
    if not include_total:
        return [result if "error" in result else {
            "rows": [{**result, "total_dispatch_customers": None}],
        } for result in analytics._plans(queries, deadline, parse)]
    queries = [query for pair in zip(queries, plans) for query in pair]
    results = analytics._plans(queries, deadline, parse)
    # City rows can succeed when the independent C03 result cannot be confirmed.
    return [cities if "error" in cities else {
        "rows": [{**cities, "total_dispatch_customers": independent.get("dispatch_customers")}],
    } for cities, independent in zip(results[::2], results[1::2])]
