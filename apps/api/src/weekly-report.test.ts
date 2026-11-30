import {describe,expect,it,vi} from 'vitest';
import {acquisitionDirectionCycles,acquisitionDirections,consistentAverageOrderValue,groupDeepDiveDispatchProjects,groupWeeklyDispatchProjects,prorateReportGoals,reliableSummaryValue,weeklyCrmScope,weeklyProjectCategory,weeklyRate} from './weekly-report';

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

it('uses all dispatch customers as the denominator for expanded project shares',()=>{
  const result=acquisitionDirections([
    {name:'鼻综合',dispatch_customers:6},{name:'耳软骨隆鼻',dispatch_customers:2},
    {name:'玻尿酸',dispatch_customers:3},{name:'肉毒素',dispatch_customers:1},
    {name:'再生/胶原',dispatch_customers:4},{name:'眼部整形',dispatch_customers:4},
  ]);
  expect(result.find(group=>group.name==='其他')?.details[0]).toMatchObject({
    name:'鼻部整形',dispatchCustomers:8,share:40,
    children:[{name:'鼻综合',dispatchCustomers:6,share:30},{name:'耳软骨隆鼻',dispatchCustomers:2,share:10}],
  });
  const injection=result.find(group=>group.name==='微整注射')?.details ?? [];
  expect(injection.find(item=>item.name==='微整注射')?.children).toMatchObject([{name:'玻尿酸',share:15},{name:'肉毒素',share:5}]);
  expect(injection.find(item=>item.name==='再生/胶原')?.children).toBeUndefined();
});

it('weights parent cycles by valid orders and keeps other parent results when a project is unknown',()=>{
  const result=acquisitionDirectionCycles([
    {name:'鼻综合',days:2,samples:3},{name:'耳软骨隆鼻',days:6,samples:1},
    {name:'双眼皮修复',days:0,samples:2},{name:'眼袋',days:null,samples:null},
    {name:'再生',days:null,samples:0},{name:'玻尿酸',days:0,samples:2},
  ]);
  expect(result.find(group=>group.name==='其他')).toMatchObject({days:null,samples:null,details:[
    {name:'鼻部整形',days:3,samples:4},{name:'眼部整形',days:null,samples:null},
  ]});
  expect(result.find(group=>group.name==='微整注射')).toMatchObject({days:0,samples:2,details:[
    {name:'再生/胶原',days:null,samples:0},{name:'微整注射',days:0,samples:2},
  ]});
});

describe('prorateReportGoals',()=>{
  it('counts inclusive days in one month and rounds only at presentation',()=>{
    const goals=prorateReportGoals('2026-11-04','2026-11-10',()=>({gmv:300_000,firstDispatchCustomers:61}));
    expect(goals.gmv).toBeCloseTo(70_000);
    expect(goals.firstDispatchCustomers).toBeCloseTo(61*7/30,10);
  });

  it('uses each calendar month and its own target across a leap-month boundary',()=>{
    const target=vi.fn((month:string)=>month==='2024-02'
      ? {gmv:290_000,firstDispatchCustomers:58}
      : {gmv:620_000,firstDispatchCustomers:93});
    const goals=prorateReportGoals('2024-02-28','2024-03-03',target);
    expect(target.mock.calls.map(call=>[...call])).toEqual([
      ['2024-02','2024-02-28','2024-02-29'],['2024-03','2024-03-01','2024-03-03'],
    ]);
    expect(goals.gmv).toBeCloseTo(80_000);
    expect(goals.firstDispatchCustomers).toBeCloseTo(13);
  });

  it('keeps a metric unavailable when a selected month has no goal for it',()=>{
    const goals=prorateReportGoals('2026-10-31','2026-11-01',month=>({
      gmv:month==='2026-11'?300_000:0,
      firstDispatchCustomers:month==='2026-11'?60:62,
    }));
    expect(goals).toEqual({gmv:null,firstDispatchCustomers:4});
  });
});
