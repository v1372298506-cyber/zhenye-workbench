import {expect,it} from 'vitest';
import {groupDeepDiveDispatchProjects,groupWeeklyDispatchProjects,weeklyProjectCategory,weeklyRate} from './weekly-report';

it('groups weekly dispatch projects by the agreed operating categories',()=>{
  expect(weeklyProjectCategory('胶原再生')).toBe('再生/胶原');
  expect(weeklyProjectCategory('面部轮廓')).toBe('面部轮廓整形');
  expect(weeklyProjectCategory('未知项目')).toBe('其他');
  const rows=groupWeeklyDispatchProjects([{name:'鼻综合',dispatch_customers:3},{name:'耳软骨隆鼻',dispatch_customers:2},{name:'胶原再生',dispatch_customers:5}]);
  expect(rows.map(row=>[row.name,row.dispatchCustomers,row.share])).toEqual([['微整注射',5,50],['鼻部整形',5,50]]);
  expect(rows[0].children?.map(row=>row.name)).toEqual(['再生/胶原']);
  expect(rows[1].children?.map(row=>row.name)).toEqual(['鼻综合','耳软骨隆鼻']);
});
it('puts three major categories under the expandable major-project group',()=>{
  const rows=groupWeeklyDispatchProjects([{name:'隆胸',dispatch_customers:3},{name:'面部轮廓',dispatch_customers:2},{name:'腰腹吸脂',dispatch_customers:1}]);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({name:'三大项',dispatchCustomers:6,share:100,focus:'MAJOR'});
  expect(rows[0].children?.map(row=>row.name)).toEqual(['胸部整形','面部轮廓整形','吸脂整形']);
  expect(groupDeepDiveDispatchProjects([{name:'隆胸',dispatch_customers:1}])[0]).toMatchObject({name:'三大项',dispatch_customers:1});
});
it('keeps zero-denominator rates honest',()=>expect(weeklyRate(3,0)).toBe(0));
