"""Offline regression checks against the actual gateway SQL; no CRM connections."""
import re
import sqlite3
import unittest
from pathlib import Path

SOURCE = Path(__file__).with_name('app.py').read_text()

def sql_parameters(sql):
    return (sql.replace('{{start:DateTime}}', ':start').replace('{{end:DateTime}}', ':end')
            .replace('{start:DateTime}', ':start').replace('{end:DateTime}', ':end')
            .replace('__CUSTOMER_CHANNEL_FILTER__', 'c.channel_id=10'))

class DispatchTimeTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.db.execute("ATTACH DATABASE ':memory:' AS ods")
        self.db.create_function('if', 3, lambda condition, yes, no: yes if condition else no)
        self.db.executescript('''
          CREATE TABLE ods.customer(id,channel_id,create_time,tenant_id,del_flag);
          CREATE TABLE ods.customer_dispatch(id,customer_id,create_time,tenant_id,del_flag);
          CREATE TABLE ods.dispatch_item(id,dispatch_id,data_type,data_id,tenant_id,del_flag);
          CREATE TABLE ods.project(id,project_name,tenant_id,del_flag);
          CREATE TABLE ods.project_type(id,type_name,tenant_id,del_flag);
          INSERT INTO ods.customer VALUES(1,10,'2026-08-01 00:00:00',1,0),(2,10,'2026-09-01 00:00:00',1,0),
            (3,10,'2026-08-01 00:00:00',1,0),(4,20,'2026-08-01 00:00:00',1,0),(5,10,'2026-08-01 00:00:00',1,0),(6,10,'2026-09-05 00:00:00',1,0);
          INSERT INTO ods.project VALUES(1,'眼部',1,0),(2,'鼻部',1,0);
          INSERT INTO ods.customer_dispatch VALUES
            (10,1,'2026-08-10 00:00:00',1,0),
            (11,1,'2026-09-01 00:00:00',1,0),
            (12,1,'2026-09-02 00:00:00',1,0),
            (20,2,'2026-10-01 00:00:00',1,0),
            (30,3,'2026-09-03 00:00:00',1,1),
            (40,4,'2026-09-03 00:00:00',1,0),
            (50,5,'2026-09-30 23:59:59',1,0),(60,6,'2026-09-06 00:00:00',1,0);
          INSERT INTO ods.dispatch_item VALUES(1,10,0,1,1,0),(2,11,0,2,1,0),(3,12,0,1,1,0);
        ''')
        self.period={'start':'2026-09-01 00:00:00','end':'2026-09-30 23:59:59'}

    def tearDown(self):
        self.db.close()

    def test_summary_uses_actual_dispatch_time_and_customer_deduplication(self):
        query=SOURCE.split('dispatch_metrics AS (',1)[1].split('),',1)[0]
        query=sql_parameters(query).replace('countDistinct(d.customer_id)','count(DISTINCT d.customer_id)')
        # 客户 1 是 8 月建档、9 月派单，必须进入 9 月派单客户；客户 5 在
        # 9 月末派单也计入。同一客户多次派单仍只算一位。
        self.assertEqual(self.db.execute(query,self.period).fetchone()[0],3)
        self.assertIn('d.create_time',query)

    def test_new_customer_dispatch_requires_both_customer_and_dispatch_dates(self):
        query=SOURCE.split('new_customer_dispatch_metrics AS (',1)[1].split('),',1)[0]
        query=sql_parameters(query).replace('countDistinct(d.customer_id)','count(DISTINCT d.customer_id)')
        self.assertEqual(self.db.execute(query,self.period).fetchone()[0],1)
        self.assertIn('c.create_time',query)
        self.assertIn('d.create_time',query)

    def test_projects_use_same_scope_and_first_project_in_period(self):
        scoped=SOURCE.split('), scoped_customers AS (',1)[1].split('), dispatch_rows AS (',1)[0]
        scoped=scoped.replace('{channel_filter}','c.channel_id=10')
        rows=SOURCE.split('), dispatch_rows AS (',1)[1].split('), first_dispatch AS (',1)[0]
        query=sql_parameters('WITH scoped_customers AS ('+scoped+') '+rows)
        result=self.db.execute(query,self.period).fetchall()
        first={}
        for customer,_created,dispatch,time,item,project in sorted(result,key=lambda r:(r[3],r[2],r[4] or 0)):
            first.setdefault(customer,project or '未标记项目')
        self.assertEqual(first,{1:'鼻部',5:'未标记项目',6:'未标记项目'})
        self.assertIn('argMin(project_name,tuple(dispatch_time,dispatch_id,item_id))',SOURCE)

    def test_deal_intersection_uses_current_period_dispatch(self):
        query=SOURCE.split('d.customer_id IN (SELECT customer_id FROM ods.customer_dispatch',1)[1].split(')) AS dispatch_deal_customers',1)[0]
        ids={row[0] for row in self.db.execute(sql_parameters('SELECT customer_id FROM ods.customer_dispatch '+query),self.period)}
        self.assertIn(1,ids)
        self.assertNotIn(2,ids)  # September entry but October dispatch
        self.assertNotIn(3,ids)  # Deleted dispatch

if __name__=='__main__':
    unittest.main()
