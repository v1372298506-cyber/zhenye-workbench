import {it,expect} from 'vitest';
import {compareMemberRows,displayComparisonValue,type ComparisonRow} from './member-comparison';
it('sorts known data with a stable tie order and always keeps unknown members last',()=>{
 const rows=[{id:'u',name:'未知',firstDispatchCustomers:null},{id:'z',name:'零值',firstDispatchCustomers:0},{id:'a',name:'甲',firstDispatchCustomers:3},{id:'b',name:'乙',firstDispatchCustomers:8}].map(row=>({username:row.id,role:'OPERATOR',teamId:'team',joinedAt:null,syncStatus:'SUCCESS',...row})) as ComparisonRow[];
 expect(compareMemberRows(rows,'firstDispatchCustomers').map(row=>row.id)).toEqual(['b','a','z','u']);
 expect(compareMemberRows(rows,'firstDispatchCustomers',false).map(row=>row.id)).toEqual(['z','a','b','u']);
 expect(rows[0].id).toBe('u');expect(displayComparisonValue(0)).toBe('0');expect(displayComparisonValue(null)).toBe('—');
});
