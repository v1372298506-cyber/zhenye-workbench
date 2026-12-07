import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import type {MetricSummary} from './crm-gateway';
import {personalBenchmark} from './personal-benchmark';

const summary:MetricSummary={month:'2026-10',source:'CRM_GATEWAY',syncStatus:'SUCCESS',syncedAt:'2026-10-15',values:{total_customers:6}};
describe('personal core and optional benchmarks',()=>{
  it('keeps account and report calculations inside the authorized roster/date',()=>{
    const value=personalBenchmark([{id:'a'},{id:'b'}],[{userId:'a',date:'2026-10-14',privateMessages:10},{userId:'other',date:'2026-10-14',privateMessages:999},{userId:'a',date:'2026-10-13',privateMessages:999}],[{userId:'a',status:'NORMAL',platform:'抖音'},{userId:'other',status:'NORMAL',platform:'抖音'},{userId:'a',status:'NORMAL',platform:'其他'}],'2026-10-14',summary);
    expect(value).toEqual({memberCount:2,accountAverage:.5,privateMessageAverage:5,customerAverage:3,conversionRate:60});
  });
  it('does not convert CRM errors, missing values or unbound warnings into zero averages',()=>{
    for(const invalid of [{...summary,syncStatus:'STALE' as const},{...summary,warning:'unbound'},{...summary,values:{}}]){
      const value=personalBenchmark([{id:'a'}],[],[],'2026-10-14',invalid);
      expect(value.customerAverage).toBeNull();expect(value.conversionRate).toBeNull();
    }
    expect(personalBenchmark([{id:'a'}],[],[],'2026-10-14',{...summary,values:{total_customers:0}}).customerAverage).toBe(0);
  });
  it('the personal controller queries only self; wide references are separate and authorized',()=>{
    const source=readFileSync('src/home/home.controller.ts','utf8');
    const core=source.split("@Get('metrics/personal-dashboard')")[1].split("@Get('metrics/personal-benchmarks')")[0];
    expect(core.match(/this\.crm\.summary\(/g)).toHaveLength(1);expect(core).toContain('actor.crmEmployeeId?[actor.crmEmployeeId]:[]');expect(core).not.toContain('brandMembers');expect(core).not.toContain('teamSummary');
    const history=readFileSync('src/data-center/data-center.controller.ts','utf8').split("@Get('metrics/historical-dispatch-value')")[1].split("@Get('metrics/historical-dispatch-values')")[0];
    expect(history.indexOf("if(reference!=='TEAM'&&reference!=='BRAND')return")).toBeLessThan(history.indexOf('const brandMembers='));
    expect(history).toContain('canAccessTeamScope(actor,requestedTeamId)');expect(history).toContain("withCrmPriority('reference'");
  });
});
