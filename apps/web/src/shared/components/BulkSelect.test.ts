import {describe,expect,it} from 'vitest';
import {updateSelection} from './BulkSelect';

describe('bulk selection',()=>{
  const options=[{label:'甲组',value:'a'},{label:'乙组',value:'b'},{label:'已停用',value:'off',disabled:true}];

  it('selects eligible items in the current filter and preserves selections outside it',()=>{
    expect(updateSelection(['legacy','a'],options,true)).toEqual(['legacy','a','b']);
    expect(updateSelection(['legacy','a','b','off'],options.slice(0,1),false)).toEqual(['legacy','b','off']);
    expect(updateSelection(['legacy','a','b','off'],options,false)).toEqual(['legacy','off']);
  });

  it('respects the existing selection limit and ignores duplicate options',()=>{
    expect(updateSelection(['legacy'],[options[0],options[0],options[1]],true,2)).toEqual(['legacy','a']);
    expect(updateSelection(['legacy'],[options[0],options[0],options[1]],true)).toEqual(['legacy','a','b']);
  });
});
