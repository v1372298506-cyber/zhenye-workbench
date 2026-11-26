import {expect,it} from 'vitest';
import {acquisitionDirections,consistentAverageOrderValue,groupDeepDiveDispatchProjects,groupWeeklyDispatchProjects,reliableSummaryValue,weeklyCrmScope,weeklyProjectCategory,weeklyRate} from './weekly-report';

it('calculates weekly customer price from matching deep-dive GMV and order count',()=>{
  expect(consistentAverageOrderValue(120000,3)).toBe(40000);
  expect(consistentAverageOrderValue(120000,0)).toBeNull();
});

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
it('uses complete brand channels unless a team is explicitly selected',()=>{
  expect(weeklyCrmScope(undefined,['employee-a','employee-b'])).toEqual({crmEmployeeIds:[],bindingRequired:false});
  expect(weeklyCrmScope('team-1',['employee-a','employee-a','employee-b'])).toEqual({crmEmployeeIds:['employee-a','employee-b'],bindingRequired:true});
});
it('does not turn a failed monthly summary into a zero value',()=>{
  expect(reliableSummaryValue({syncStatus:'STALE',warning:'temporarily unavailable',values:{}},'gmv')).toBeNull();
  expect(reliableSummaryValue({syncStatus:'SUCCESS',values:{gmv:12}},'first_dispatch_customers')).toBeNull();
  expect(reliableSummaryValue({syncStatus:'SUCCESS',values:{first_dispatch_customers:0}},'first_dispatch_customers')).toBe(0);
  expect(reliableSummaryValue({syncStatus:'SUCCESS',warning:'mapping incomplete',values:{gmv:12}},'gmv')).toBeNull();
});
it('reduces CRM project rows to ranked acquisition directions',()=>{
  const result=acquisitionDirections([
    {name:'胸部整形',dispatch_customers:5},{name:'吸脂整形',dispatch_customers:3},
    {name:'再生/胶原',dispatch_customers:4},{name:'眼部整形',dispatch_customers:2},{name:'鼻部整形',dispatch_customers:1},
  ]);
  expect(result.map(item=>[item.name,item.dispatchCustomers,item.share])).toEqual([['三大项',8,53.33],['微整注射',4,26.67],['其他',3,20]]);
  expect(result[2].details.map(item=>item.name)).toEqual(['眼部整形','鼻部整形']);
});
