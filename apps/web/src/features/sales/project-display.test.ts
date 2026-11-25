import {expect,it} from 'vitest';
import {injectionProjectRows} from './project-display';
it('exposes all positive CRM leaf projects in one expansion, retaining totals and regenerative emphasis',()=>{
  type Node={id:string;name:string;dispatch_customers?:number;focus?:'MAJOR'|'REGENERATIVE';children?:Node[]};
  const data:Node[]=[{id:'micro',name:'微整注射',dispatch_customers:12,children:[{id:'generic',name:'微整注射',children:[{id:'a',name:'玻尿酸',dispatch_customers:5},{id:'b',name:'肉毒',dispatch_customers:3}]},{id:'regen',name:'再生/胶原',focus:'REGENERATIVE' as const,children:[{id:'c',name:'胶原针',dispatch_customers:4},{id:'empty',name:'无记录',dispatch_customers:0}]}]},{id:'other',name:'鼻部整形',dispatch_customers:7}];
  const before=structuredClone(data);const rows=injectionProjectRows(data);
  expect(rows[0].dispatch_customers).toBe(12);
  expect(rows[0].children?.map(row=>row.name)).toEqual(['玻尿酸','肉毒','胶原针']);
  expect(rows[0].children?.[2]).toMatchObject({dispatch_customers:4,focus:'REGENERATIVE'});
  expect(rows[1]).toBe(data[1]);expect(data).toEqual(before);
});
