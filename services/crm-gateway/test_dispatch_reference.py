import copy
import unittest
from datetime import date
from dispatch_reference import aggregate, backtest, build_model, period, sql_text, validate_row


def row(month="2025-09-01", project="微整注射"):
    return dict(parent="微整注射", project=project, cohort_month=month, samples=100, buyers60=10,
                repeat_after_first_buyers=3, month1_buyers=8, month2_buyers=4,
                month1_amount=200000, month2_amount=60000, month1_repeat_amount=30000,
                month2_repeat_amount=20000, cycle_hist=([0,20,40],[4,4,2]))


class ReferenceTest(unittest.TestCase):
    def test_period_is_twelve_complete_months(self):
        self.assertEqual(period("2026-09-01"), (date(2025,9,1),date(2026,9,1)))
        with self.assertRaises(ValueError): period("2026-09-02")

    def test_monthly_overlap_and_repeat_do_not_double_amount(self):
        r=row(); validate_row(r); m=aggregate([r])
        self.assertEqual(m["buyers60"],10)
        self.assertEqual(sum(w["buyers"] for w in m["windows"]),12)
        self.assertEqual(sum(80*w["rate"]*w["ticket"] for w in m["windows"]),208000)
        self.assertEqual(sum(80*w["repeatPerCustomer"] for w in m["windows"]),40000)
        self.assertEqual(m["repeatRate60"],0.3)
        self.assertEqual(m["medianCycleDays"],20)
        self.assertEqual(m["meanCycleDays"],16)

    def test_empty_sample_is_not_zero_estimate(self):
        m=aggregate([])
        self.assertIsNone(m["windows"][0]["perCustomer"])
        self.assertIsNone(m["meanCycleDays"])

    def test_reject_bad_aggregates(self):
        for key,value in [("buyers60",101),("month1_repeat_amount",300000),("month1_amount",float('nan'))]:
            r=row();r[key]=value
            with self.assertRaises(ValueError):validate_row(r)
        r=row();r["cycle_hist"]=([0],[2])
        with self.assertRaises(ValueError):validate_row(r)

    def test_backtest_excludes_unmature_training_and_partial_test_month(self):
        rows=[row("2025-09-01"),row("2025-10-01"),row("2026-01-01"),row("2026-07-01")]
        result=backtest(rows,"微整注射","微整注射",date(2026,9,1))
        self.assertEqual([o["month"] for o in result["observations"]],["2026-01"])
        changed=copy.deepcopy(rows)
        changed[-1]["month1_amount"]*=100
        self.assertEqual(backtest(changed,"微整注射","微整注射",date(2026,9,1)),result)

    def test_parent_fallback_is_whole_metric_set(self):
        m=build_model([row()],date(2025,9,1),date(2026,9,1))
        p=next(p for p in m["projects"] if p["name"]=="再生/胶原")
        self.assertEqual(p["source"],"PARENT")
        self.assertEqual(p["parameters"],aggregate([row()]))
        unknown=next(p for p in m["projects"] if p["name"]=="鼻部整形")
        self.assertIsNone(unknown["parameters"])

    def test_sql_boundaries_and_all_history_start(self):
        sql=sql_text("channel_name LIKE '%帧颜%'")
        self.assertNotIn("+WITH",sql)
        self.assertNotIn("customer_type",sql)
        self.assertIn("min(dispatched_at)",sql)
        self.assertIn("HAVING first_at >=",sql)
        self.assertIn("dateDiff('day',first_at,x.1)<30",sql)
        self.assertIn("dateDiff('day',first_at,x.1)>=30",sql)
        self.assertIn("addDays(toDate(f.first_at),60)",sql)
        self.assertIn("GROUP BY de.id",sql)
        self.assertIn("max_threads=2,max_execution_time=20",sql)


if __name__ == '__main__': unittest.main()
