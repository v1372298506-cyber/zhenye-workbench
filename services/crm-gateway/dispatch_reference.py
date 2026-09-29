"""Offline, aggregate-only reference model. Run inside the CRM gateway container.

No credentials or customer-level rows leave the gateway. Reading a published model
never calls this generator. Source timestamps are CRM creation times in Shanghai.
"""
import argparse
import calendar
import hashlib
import json
import math
import sys
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone

TREE = {
    "胸部整形": ["复合隆胸", "下垂矫正", "乳头矫正", "脂肪隆胸", "假体隆胸", "巨乳缩小"],
    "面部轮廓整形": ["下颌角整形", "颧骨颧弓整形", "颏成型", "假体下巴", "正颌"],
    "吸脂整形": ["身体吸脂", "面部吸脂", "身体填充", "填充"],
    "微整注射": ["肉毒素", "玻尿酸", "再生/胶原", "馒化修复"],
    "皮肤项目": ["美白嫩肤仪器", "补水清洁", "脱毛", "抗衰紧致仪器", "祛痘/疤/斑/痣"],
    "毛发种植": ["植发种植", "眉毛种植", "胡须种植", "毛发养护"],
    "口腔治疗": ["根管治疗", "拔牙", "牙贴面", "牙齿美白/洁牙", "正畸", "种植牙"],
    "私密整形": ["男性私密", "女性私密"],
    "眼部整形": ["全切双眼皮", "埋线双眼皮", "双眼皮修复", "内外切眼袋", "切提眉"],
    "鼻部整形": ["隆鼻", "鼻修复", "垫鼻基底", "鼻翼缩小"],
    "冷门项目": ["假体丰臀", "异物取出", "线雕", "男士隆胸", "3dpeek", "假体耳朵", "唇腭裂", "人中术", "厚唇改薄", "假体眉弓", "腹壁成形", "拉皮"],
}
COUNTS = ["samples", "buyers60", "repeat_after_first_buyers", "month1_buyers", "month2_buyers"]
AMOUNTS = ["month1_amount", "month2_amount", "month1_repeat_amount", "month2_repeat_amount"]


def period(cutoff):
    end = date.fromisoformat(cutoff)
    if end.day != 1 or end > datetime.now(timezone(timedelta(hours=8))).date():
        raise ValueError("截止日必须是已到达的月初（不包含当天）")
    return date(end.year - 1, end.month, 1), end


def sql_text(brand_predicate):
    # This mapping is a fixed local taxonomy, not user input.
    mapping = {**{p: p for p in TREE}, **{c: p for p, cs in TREE.items() for c in cs}}
    keys = ",".join("'" + k + "'" for k in mapping)
    parents = ",".join("'" + p + "'" for p in mapping.values())
    return """WITH brand_channels AS (
 SELECT id FROM ods.channel WHERE del_flag=0 AND __BRAND__
), scoped AS (
 SELECT DISTINCT id AS customer_id FROM ods.customer
 WHERE tenant_id=1 AND channel_id IN (SELECT id FROM brand_channels)
), items AS (
 SELECT d.customer_id AS customer_id, d.create_time AS dispatched_at,
        if(di.data_type=0,p.project_name,if(di.data_type=1,pt.type_name,'')) AS raw_project
 FROM ods.customer_dispatch d INNER JOIN scoped s ON d.customer_id=s.customer_id
 LEFT JOIN ods.dispatch_item di ON di.dispatch_id=d.id AND di.tenant_id=1 AND di.del_flag=0
 LEFT JOIN ods.project p ON di.data_type=0 AND di.data_id=p.id AND p.tenant_id=1 AND p.del_flag=0
 LEFT JOIN ods.project_type pt ON di.data_type=1 AND di.data_id=pt.id AND pt.tenant_id=1 AND pt.del_flag=0
 WHERE d.tenant_id=1 AND d.del_flag=0 AND d.create_time < {cutoff:DateTime}
), mapped AS (
 SELECT *, transform(raw_project,[__KEYS__],[__PARENTS__],'未识别项目') AS parent FROM items
), expanded AS (
 SELECT customer_id, dispatched_at, parent,
 arrayJoin(if(raw_project=parent OR parent='未识别项目',[parent],[parent,raw_project])) AS project
 FROM mapped
), first_dispatch AS (
 SELECT customer_id,parent,project,min(dispatched_at) AS first_at
 FROM expanded GROUP BY customer_id,parent,project
 HAVING first_at >= {start:DateTime} AND addDays(toDate(first_at),60) <= toDate({cutoff:DateTime})
), deals_unique AS (
 SELECT de.id AS id, any(de.customer_id) AS customer_id, any(de.create_time) AS dealt_at,
        any(toFloat64(de.amount)) AS amount, any(toUInt8(de.deal_type=1)) AS is_repeat
 FROM ods.customer_deal de INNER JOIN scoped s ON de.customer_id=s.customer_id
 WHERE de.tenant_id=1 AND de.del_flag=0 AND de.deal_status!=2 AND de.transaction_type!=0
 AND de.amount>0 AND de.create_time >= {start:DateTime} AND de.create_time < {cutoff:DateTime}
 GROUP BY de.id
), deal_arrays AS (
 SELECT customer_id,arraySort(groupArray(tuple(dealt_at,id,amount,is_repeat))) AS events
 FROM deals_unique GROUP BY customer_id
), observed AS (
 SELECT f.customer_id AS customer_id,f.parent AS parent,f.project AS project,f.first_at AS first_at,
 arrayFilter(x -> x.1 >= f.first_at AND toDate(x.1) < addDays(toDate(f.first_at),60),v.events) AS events60
 FROM first_dispatch f LEFT JOIN deal_arrays v ON f.customer_id=v.customer_id
), per_customer AS (
 SELECT *,
 arrayFilter(x -> dateDiff('day',first_at,x.1)<30,events60) AS month1,
 arrayFilter(x -> dateDiff('day',first_at,x.1)>=30,events60) AS month2,
 if(length(events60)>0,dateDiff('day',first_at,events60[1].1),9999) AS cycle,
 arrayExists(x -> x.4=1,arraySlice(events60,2)) AS repeat_after_first
 FROM observed
)
SELECT parent,project,toString(toStartOfMonth(first_at)) AS cohort_month,count() AS samples,
 countIf(length(events60)>0) AS buyers60,countIf(repeat_after_first) AS repeat_after_first_buyers,
 countIf(length(month1)>0) AS month1_buyers,countIf(length(month2)>0) AS month2_buyers,
 sum(arraySum(arrayMap(x -> x.3,month1))) AS month1_amount,
 sum(arraySum(arrayMap(x -> x.3,month2))) AS month2_amount,
 sum(arraySum(arrayMap(x -> if(x.4=1,x.3,0),month1))) AS month1_repeat_amount,
 sum(arraySum(arrayMap(x -> if(x.4=1,x.3,0),month2))) AS month2_repeat_amount,
 sumMap([toUInt16(cycle)],[toUInt64(cycle<60)]) AS cycle_hist
FROM per_customer GROUP BY parent,project,cohort_month
ORDER BY parent,project,cohort_month
SETTINGS max_threads=2,max_execution_time=20
""".replace("__BRAND__", brand_predicate).replace("__KEYS__", keys).replace("__PARENTS__", parents)


def validate_row(row):
    for key in COUNTS + AMOUNTS:
        value = float(row[key])
        if not math.isfinite(value) or value < 0:
            raise ValueError("聚合数值非法: " + key)
    n, b = row["samples"], row["buyers60"]
    if not 0 <= row["repeat_after_first_buyers"] <= b <= n:
        raise ValueError("客户去重校验失败")
    for i in (1, 2):
        if not 0 <= row[f"month{i}_buyers"] <= b:
            raise ValueError("时段成交客户数校验失败")
        if row[f"month{i}_repeat_amount"] > row[f"month{i}_amount"] + 0.01:
            raise ValueError("复购金额超过总金额")
        if (row[f"month{i}_amount"] > 0) != (row[f"month{i}_buyers"] > 0):
            raise ValueError("成交人数与金额不一致")
    days, counts = row["cycle_hist"]
    if sum(c for d, c in zip(days, counts) if d < 60) != b:
        raise ValueError("周期人数回加失败")


def aggregate(rows):
    totals = {k: sum(r[k] for r in rows) for k in COUNTS + AMOUNTS}
    histogram = {}
    for r in rows:
        for d, c in zip(*r["cycle_hist"]):
            if d < 60 and c:
                histogram[d] = histogram.get(d, 0) + c
    n, b = totals["samples"], totals["buyers60"]
    values = []
    # Only the 60 aggregate day buckets are expanded, never customer identifiers.
    if b:
        ranks = [(b - 1) // 2, b // 2]
        before = 0
        for d, c in sorted(histogram.items()):
            values.extend(d for rank in ranks if before <= rank < before + c)
            before += c
    windows = []
    for i in (1, 2):
        buyers = totals[f"month{i}_buyers"]
        amount = totals[f"month{i}_amount"]
        windows.append({
            "month": i, "buyers": buyers, "amount": amount,
            "rate": buyers / n if n else None,
            "ticket": amount / buyers if buyers else 0 if n else None,
            "perCustomer": amount / n if n else None,
            "repeatAmount": totals[f"month{i}_repeat_amount"],
            "repeatPerCustomer": totals[f"month{i}_repeat_amount"] / n if n else None,
        })
    return {
        "samples": n, "buyers60": b, "repeatBuyers60": totals["repeat_after_first_buyers"],
        "repeatRate60": totals["repeat_after_first_buyers"] / b if b else None,
        "meanCycleDays": sum(d * c for d, c in histogram.items()) / b if b else None,
        "medianCycleDays": sum(values) / 2 if values else None,
        "windows": windows,
    }


def enough(metrics):
    return metrics["samples"] >= 30 and metrics["buyers60"] >= 3


def month_complete_end(value):
    d = date.fromisoformat(value[:10])
    return date(d.year, d.month, calendar.monthrange(d.year, d.month)[1]) + timedelta(days=1)


def backtest(all_rows, parent, project, cutoff):
    outcomes = []
    own = [r for r in all_rows if r["parent"] == parent and r["project"] == project]
    for test in own:
        origin = date.fromisoformat(test["cohort_month"][:10])
        if month_complete_end(test["cohort_month"]) + timedelta(days=59) > cutoff:
            continue
        train = [r for r in own if month_complete_end(r["cohort_month"]) + timedelta(days=59) <= origin]
        params = aggregate(train)
        source = project
        if not enough(params) and project != parent:
            train = [r for r in all_rows if r["project"] == parent and r["parent"] == parent
                     and month_complete_end(r["cohort_month"]) + timedelta(days=59) <= origin]
            params = aggregate(train)
            source = parent
        if not enough(params):
            continue
        outcomes.append({"month": str(origin)[:7], "source": source, "samples": test["samples"],
                         "predicted": [test["samples"] * w["perCustomer"] for w in params["windows"]],
                         "actual": [test["month1_amount"], test["month2_amount"]]})
    stats = []
    for i in (0, 1, 2):
        actual = [r["actual"][i] if i < 2 else sum(r["actual"]) for r in outcomes]
        predicted = [r["predicted"][i] if i < 2 else sum(r["predicted"]) for r in outcomes]
        total = sum(actual)
        stats.append({"period": i + 1, "wape": sum(abs(p-a) for p,a in zip(predicted,actual))/total if total else None,
                      "bias": (sum(predicted)-total)/total if total else None})
    return {"months": len(outcomes), "results": stats, "observations": outcomes}


def build_model(rows, start, cutoff):
    for r in rows:
        validate_row(r)
    if len({(r["parent"],r["project"],r["cohort_month"]) for r in rows}) != len(rows):
        raise ValueError("项目月份重复")
    metrics = {(p,c): aggregate([r for r in rows if r["parent"] == p and r["project"] == c])
               for p, cs in TREE.items() for c in [p,*cs]}
    projects = []
    for (p,c), own in metrics.items():
        parent_metrics = metrics[(p,p)]
        # Child first dispatch can fall inside this year while parent first dispatch
        # predates it, so their mature cohorts are not necessarily nested.
        usable = enough(own) or (c != p and enough(parent_metrics))
        effective = own if enough(own) else parent_metrics if usable else None
        projects.append({"id": ("parent:" if c==p else "child:") + c,
                         "name": c, "parent": p, "level": "PARENT" if c==p else "CHILD",
                         "source": "SELF" if enough(own) else "PARENT" if usable else "INSUFFICIENT",
                         "sourceName": c if enough(own) else p,
                         "observed": own, "parameters": effective,
                         "backtest": backtest(rows,p,c,cutoff)})
    meaningful = [r for r in rows if r["parent"] in TREE]
    if not meaningful:
        raise ValueError("没有可用项目聚合数据")
    payload = {
        "schemaVersion": 1, "brand": "ZHENYAN", "trainingStart": str(start),
        "cutoffExclusive": str(cutoff), "generatedAt": datetime.now(timezone.utc).isoformat(),
        "modelVersion": "dispatch-reference-v1-" + str(cutoff),
        "timeBasis": "CRM成交记录创建时间；北京时间自然日",
        "repeatDefinition": "复购金额按CRM复购标识；再次购买率为派单后先成交、之后再发生复购的客户占60天成交客户比例",
        "sampleThresholds": {"customers": 30, "buyers": 3},
        "projects": projects,
        "validation": {"passed": True, "aggregateRows": len(rows), "projectCount": len(projects),
                       "unmappedSamples": sum(r["samples"] for r in rows if r["parent"] not in TREE),
                       "backtestNote": "滚动留出完整月份；仅使用预测起点前成熟的月份训练。当前归属及删除状态可能与历史时点不同。"},
    }
    digest = hashlib.sha256(json.dumps(projects,sort_keys=True,ensure_ascii=False).encode()).hexdigest()[:12]
    payload["modelVersion"] += "-" + digest
    return payload


def _moment(value):
    """Parse an Open Platform timestamp without depending on provider internals."""
    text = str(value or "")
    if not text:
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).replace(tzinfo=None)
    except ValueError:
        return None


def _stable_id(value):
    try:
        return (0, int(str(value)))
    except ValueError:
        return (1, str(value or ""))


def mirror_rows(source, cutoff):
    """Build aggregate cohort rows from the gateway's Open Platform mirror.

    No customer row leaves this function.  It is the mirror equivalent of the
    former read-only ClickHouse aggregation and deliberately keeps the same
    customer/project/cohort semantics used by the published model.
    """
    start, end = period(str(cutoff))
    cutoff_at = datetime.combine(end, datetime.min.time())
    channel_ids = {
        str(row.get("channel_id")) for row in source.records("channels")
        if "帧颜" in str(row.get("channel_name") or "")
    }
    customer_ids = {
        str(row.get("customer_id")) for row in source.records("customers")
        if str(row.get("channel_id")) in channel_ids
    }
    projects = {str(row.get("project_id")): str(row.get("project_name") or "") for row in source.records("projects")}
    project_types = {str(row.get("type_id")): str(row.get("type_name") or "") for row in source.records("project_types")}
    items_by_dispatch = defaultdict(list)
    for item in source.records("dispatch_items"):
        items_by_dispatch[str(item.get("dispatch_id"))].append(item)

    def project_pair(item):
        raw = ""
        if item:
            # data_type is always 0 in the Open Platform response and cannot
            # distinguish a project from a project-type id.  The v3 row label
            # is canonical; dictionaries only cover legacy cached rows.
            raw = str(item.get("data_name") or "").strip()
            if not raw:
                data_id = str(item.get("data_id") or "")
                project_name = projects.get(data_id, "")
                type_name = project_types.get(data_id, "")
                raw = project_name if project_name and not type_name else type_name if type_name and not project_name else project_name if project_name == type_name else ""
        for parent, children in TREE.items():
            if raw == parent:
                return [(parent, parent)]
            if raw in children:
                return [(parent, parent), (parent, raw)]
        return [("未识别项目", "未识别项目")]

    first_dispatch = {}
    for dispatch in source.records("dispatches"):
        customer_id = str(dispatch.get("customer_id"))
        dispatched_at = _moment(dispatch.get("create_time"))
        if customer_id not in customer_ids or not dispatched_at or dispatched_at >= cutoff_at:
            continue
        items = items_by_dispatch.get(str(dispatch.get("dispatch_id"))) or [None]
        for item in items:
            item_time = _moment((item or {}).get("create_time")) or dispatched_at
            item_id = str((item or {}).get("item_id") or "")
            for parent, project in project_pair(item):
                key = (customer_id, parent, project)
                ordering = (dispatched_at, _stable_id(dispatch.get("dispatch_id")), item_time, _stable_id(item_id))
                previous = first_dispatch.get(key)
                if previous is None or ordering < previous[0]:
                    first_dispatch[key] = (ordering, dispatched_at)

    deals_by_customer = defaultdict(list)
    for deal in source.records("deals"):
        customer_id = str(deal.get("customer_id"))
        created_at = _moment(deal.get("create_time"))
        if customer_id not in customer_ids or not created_at or not (datetime.combine(start, datetime.min.time()) <= created_at < cutoff_at):
            continue
        if int(deal.get("deal_status") or 0) == 2 or int(deal.get("transaction_type") or 0) == 0 or float(deal.get("amount") or 0) <= 0:
            continue
        deals_by_customer[customer_id].append((created_at, _stable_id(deal.get("deal_id")), float(deal.get("amount") or 0), int(deal.get("deal_type") or 0)))
    for events in deals_by_customer.values():
        events.sort(key=lambda event: (event[0], event[1]))

    grouped = {}
    for (customer_id, parent, project), (_, first_at) in first_dispatch.items():
        if first_at < datetime.combine(start, datetime.min.time()) or first_at.date() + timedelta(days=60) > end:
            continue
        events = [event for event in deals_by_customer.get(customer_id, []) if first_at <= event[0] and event[0].date() < first_at.date() + timedelta(days=60)]
        cohort = first_at.date().replace(day=1).isoformat()
        row = grouped.setdefault((parent, project, cohort), {
            "parent": parent, "project": project, "cohort_month": cohort, "samples": 0, "buyers60": 0,
            "repeat_after_first_buyers": 0, "month1_buyers": 0, "month2_buyers": 0,
            "month1_amount": 0.0, "month2_amount": 0.0, "month1_repeat_amount": 0.0,
            "month2_repeat_amount": 0.0, "_cycles": defaultdict(int),
        })
        row["samples"] += 1
        if not events:
            continue
        row["buyers60"] += 1
        cycle = (events[0][0].date() - first_at.date()).days
        row["_cycles"][cycle] += 1
        if any(event[3] == 1 for event in events[1:]):
            row["repeat_after_first_buyers"] += 1
        month1 = [event for event in events if (event[0].date() - first_at.date()).days < 30]
        month2 = [event for event in events if (event[0].date() - first_at.date()).days >= 30]
        for index, events_in_window in ((1, month1), (2, month2)):
            if events_in_window:
                row[f"month{index}_buyers"] += 1
            row[f"month{index}_amount"] += sum(event[2] for event in events_in_window)
            row[f"month{index}_repeat_amount"] += sum(event[2] for event in events_in_window if event[3] == 1)

    rows = []
    for row in grouped.values():
        cycles = row.pop("_cycles")
        row["cycle_hist"] = (sorted(cycles), [cycles[day] for day in sorted(cycles)])
        rows.append(row)
    return rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cutoff", required=True)
    args = parser.parse_args()
    start,end = period(args.cutoff)
    # The running gateway owns credentials and its Open Platform mirror.  This
    # offline model generator has no database connection of its own.
    from open_platform import CrmMirror, OpenPlatformClient
    source = CrmMirror(OpenPlatformClient())
    source.require_ready()
    rows = mirror_rows(source, end)
    model = build_model(rows,start,end)
    print(json.dumps(model,ensure_ascii=False,allow_nan=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        # Database exceptions may contain connection details. Never echo them.
        print("模型生成未完成：" + type(exc).__name__ + "；请在网关侧核对查询与数据校验。",file=sys.stderr)
        sys.exit(1)
