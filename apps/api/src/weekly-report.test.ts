import {expect,it} from 'vitest';
import {groupWeeklyDispatchProjects,weeklyProjectCategory,weeklyRate} from './weekly-report';

it('groups weekly dispatch projects by the agreed operating categories',()=>{
  expect(weeklyProjectCategory('胶原再生')).toBe('再生/胶原');
  expect(weeklyProjectCategory('面部轮廓')).toBe('面部轮廓整形');
  expect(weeklyProjectCategory('未知项目')).toBe('其他');
  expect(groupWeeklyDispatchProjects([{name:'鼻综合',dispatch_customers:3},{name:'耳软骨隆鼻',dispatch_customers:2},{name:'胶原再生',dispatch_customers:5}])).toEqual([
    {name:'鼻部整形',dispatchCustomers:5,dealCustomers:0,dealOrders:0,gmv:0,share:50},
    {name:'再生/胶原',dispatchCustomers:5,dealCustomers:0,dealOrders:0,gmv:0,share:50},
  ]);
});
it('keeps zero-denominator rates honest',()=>expect(weeklyRate(3,0)).toBe(0));
