import {describe,expect,it} from 'vitest';
import {managerEffectiveStart,rankingSampleLevel,tenureStage} from './management-metrics';

describe('management metric boundaries',()=>{
  it('groups employees by tenure without gaps',()=>expect([1,7,8,30,31,90,91].map(tenureStage)).toEqual(['1—7天','1—7天','8—30天','8—30天','31—90天','31—90天','90天以上']));
  it('does not attribute results before manager assignment',()=>expect(managerEffectiveStart('2026-09-01','2026-09-05T08:00:00.000Z','2026-08-01T00:00:00.000Z')).toBe('2026-09-05'));
  it('labels small samples conservatively',()=>expect([rankingSampleLevel(0),rankingSampleLevel(5),rankingSampleLevel(20)]).toEqual(['LOW','LIMITED','SUFFICIENT']));
});
