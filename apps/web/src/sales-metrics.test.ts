import {expect,it} from 'vitest';
import {comparison,ratio} from './sales-metrics';
it('handles zero denominators and comparisons without infinity',()=>{
  expect(comparison(10,0)).toBe('新增');expect(comparison(0,0)).toBe('无变化');
  expect(comparison(50,100)).toBe('-50.0%');expect(ratio(3,4)).toBe(75);expect(ratio(3,0)).toBe(0);
});
