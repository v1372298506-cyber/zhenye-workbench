import copy
import unittest
from datetime import date
from dispatch_reference import aggregate, backtest, build_model, mirror_rows, period, validate_row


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

    def test_mirror_rows_keep_first_dispatch_and_sixty_day_windows(self):
        records={
            "channels":[{"channel_id":1,"channel_name":"帧颜渠道"}],
            "customers":[{"customer_id":101,"channel_id":1}],
            "projects":[{"project_id":9,"project_name":"肉毒素"}], "project_types":[],
            "dispatches":[{"dispatch_id":3,"customer_id":101,"create_time":"2026-07-01 10:00:00"}],
            "dispatch_items":[{"item_id":7,"dispatch_id":3,"data_id":9,"data_type":0,"create_time":"2026-07-01 10:00:01"}],
            "deals":[
                {"deal_id":10,"customer_id":101,"amount":1000,"deal_status":1,"transaction_type":2,"deal_type":0,"create_time":"2026-07-03 10:00:00"},
                {"deal_id":11,"customer_id":101,"amount":500,"deal_status":1,"transaction_type":2,"deal_type":1,"create_time":"2026-08-05 10:00:00"},
            ],
        }
        source=type("Source",(),{"records":lambda self,kind:records.get(kind,[])})()
        rows=mirror_rows(source,date(2026,9,1))
        child=next(item for item in rows if item["project"]=="肉毒素")
        self.assertEqual(child["samples"],1)
        self.assertEqual(child["buyers60"],1)
        self.assertEqual(child["month1_amount"],1000)
        self.assertEqual(child["month2_amount"],500)
        self.assertEqual(child["repeat_after_first_buyers"],1)


if __name__ == '__main__': unittest.main()
