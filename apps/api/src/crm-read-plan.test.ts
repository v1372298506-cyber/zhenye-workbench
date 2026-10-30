import {readFileSync} from 'node:fs';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {needsBrandCrm,readSummaryPlan,readWeeklySections,resolvedManagerRules} from './crm-read-plan';

afterEach(()=>vi.unstubAllEnvs());
describe('scoped CRM read plans',()=>{
  it('uses one ordered batch and preserves authorized period and brand scopes',async()=>{
    vi.stubEnv('CRM_GATEWAY_MODE','gateway');
    const week={startDate:'2026-10-08',endDate:'2026-10-14',brand:'YEMEI' as const,crmEmployeeIds:['9007199254740993'],bindingRequired:true};
    const month={...week,startDate:'2026-10-01'};
    const summaries=vi.fn().mockResolvedValue([{values:{total_customers:7}},{values:{total_customers:14}}]),summary=vi.fn();
    const result=await readSummaryPlan({summaries,summary},[{scope:week,seed:8},{scope:month,seed:8}]);
    expect(summaries).toHaveBeenCalledExactlyOnceWith([week,month],8,undefined);expect(summary).not.toHaveBeenCalled();
    expect(result.map(item=>item.values.total_customers)).toEqual([7,14]);
  });
  it('retains a valid item next to a failed item without substituting zero',async()=>{
    vi.stubEnv('CRM_GATEWAY_MODE','gateway');
    const summaries=vi.fn().mockResolvedValue([{syncStatus:'SUCCESS',values:{gmv:20}},{syncStatus:'STALE',values:{},warning:'budget'}]);
    const result=await readSummaryPlan({summaries,summary:vi.fn()},[{scope:{date:'2026-10-14'},seed:1},{scope:{month:'2026-10'},seed:8}]);
    expect(result[0].values.gmv).toBe(20);expect(result[1].values).toEqual({});
  });
  it('preserves the existing seeds in mock mode',async()=>{
    vi.stubEnv('CRM_GATEWAY_MODE','mock');const summary=vi.fn().mockResolvedValue({values:{}}),summaries=vi.fn();
    await readSummaryPlan({summary,summaries},[{scope:{date:'2026-10-14'},seed:1},{scope:{month:'2026-10'},seed:4}],300);
    expect(summary.mock.calls.map(call=>call.slice(1))).toEqual([[1,300],[4,300]]);expect(summaries).not.toHaveBeenCalled();
  });
  it('loads brand CRM only when the effective enabled speech rule requires it',()=>{
    const brand={dimension:'SPEECH_QUALITY',benchmarkType:'BRAND_AVERAGE',scopeType:'BRAND',scopeId:'YEMEI',enabled:true};
    const override={...brand,benchmarkType:'TEAM_AVERAGE',scopeType:'TEAM',scopeId:'team-a'};
    expect(needsBrandCrm(resolvedManagerRules([],'team-a','YEMEI'))).toBe(false);
    expect(needsBrandCrm(resolvedManagerRules([brand],'team-a','YEMEI'))).toBe(true);
    expect(needsBrandCrm(resolvedManagerRules([brand,override],'team-a','YEMEI'))).toBe(false);
    expect(needsBrandCrm(resolvedManagerRules([{...brand,enabled:false}],'team-a','YEMEI'))).toBe(false);
    expect(needsBrandCrm(resolvedManagerRules([{...brand,scopeId:'ZHENYAN'}],'team-a','YEMEI'))).toBe(false);
    expect(needsBrandCrm([{...brand,dimension:'ACCOUNT_COUNT'}])).toBe(false);
  });
  it('wires all three previously duplicated range reads through the planner',()=>{
    const source=readFileSync('src/main.ts','utf8');
    for(const [first,next] of [['brand-summary','sales-board'],['weekly-report','weekly-report/projects'],['today','team-ranking']]){
      const route=source.split(`@Get('metrics/${first}')`)[1].split(`@Get('metrics/${next}')`)[0];
      expect(route).toContain(first==='weekly-report'?'readWeeklySections(this.crm':'readSummaryPlan(this.crm');expect(route).not.toContain('Promise.all([this.crm.summary');
    }
  });
  it('week-only reads return independently and never start the monthly request',async()=>{
    const week={startDate:'2026-10-12',endDate:'2026-10-18',brand:'YEMEI' as const,crmEmployeeIds:['9'],bindingRequired:true};
    const month={...week,startDate:'2026-10-01'},summary=vi.fn().mockResolvedValue({values:{total_customers:7}}),summaries=vi.fn();
    expect(await readWeeklySections({summary,summaries},week,month,'week')).toEqual({week:{values:{total_customers:7}}});
    expect(summary).toHaveBeenCalledExactlyOnceWith(week,8);expect(summaries).not.toHaveBeenCalled();
  });
  it('month-only retries retain the original full month cutoff without rereading week',async()=>{
    const week={startDate:'2026-10-12',endDate:'2026-10-18'},month={...week,startDate:'2026-10-01'};
    const summary=vi.fn().mockResolvedValue({values:{gmv:42}}),summaries=vi.fn();
    expect(await readWeeklySections({summary,summaries},week,month,'month')).toEqual({monthData:{values:{gmv:42}}});
    expect(summary).toHaveBeenCalledExactlyOnceWith(month,8);expect(summaries).not.toHaveBeenCalled();
  });
  it('uses the existing lightweight performance profile for a different monthly period',async()=>{
    const week={startDate:'2026-10-12',endDate:'2026-10-18',brand:'YEMEI' as const,crmEmployeeIds:['9'],bindingRequired:true},month={...week,startDate:'2026-10-01'};
    const full=vi.fn(),light=vi.fn().mockResolvedValue({syncStatus:'SUCCESS',values:{valid_leads:15,gmv:4200}}),profile=vi.fn().mockReturnValue({summary:light,summaries:vi.fn()});
    expect(await readWeeklySections({summary:full,summaries:vi.fn(),reader:profile},week,month,'month')).toEqual({monthData:{syncStatus:'SUCCESS',values:{valid_leads:15,gmv:4200}}});
    expect(profile).toHaveBeenCalledExactlyOnceWith('performance');expect(light).toHaveBeenCalledExactlyOnceWith(month,8);expect(full).not.toHaveBeenCalled();
  });
  it('joins the full summary when month and week scopes are identical',async()=>{
    const same={startDate:'2026-10-01',endDate:'2026-10-07',brand:'YEMEI' as const,crmEmployeeIds:['9'],bindingRequired:true};
    const full=vi.fn().mockResolvedValue({syncStatus:'SUCCESS',values:{valid_leads:9,gmv:1200}}),profile=vi.fn();
    expect(await readWeeklySections({summary:full,summaries:vi.fn(),reader:profile},same,{...same,crmEmployeeIds:['9']},'month')).toEqual({monthData:{syncStatus:'SUCCESS',values:{valid_leads:9,gmv:1200}}});
    expect(full).toHaveBeenCalledExactlyOnceWith(same,8);expect(profile).not.toHaveBeenCalled();
  });
  it('preserves unavailable state when the lightweight monthly source fails',async()=>{
    const week={startDate:'2026-10-12',endDate:'2026-10-18'},month={...week,startDate:'2026-10-01'};
    const light=vi.fn().mockResolvedValue({syncStatus:'STALE',values:{},warning:'暂不可用'}),reader=vi.fn().mockReturnValue({summary:light,summaries:vi.fn()});
    expect(await readWeeklySections({summary:vi.fn(),summaries:vi.fn(),reader},week,month,'month')).toEqual({monthData:{syncStatus:'STALE',values:{},warning:'暂不可用'}});
  });
  it('retains the original combined response for clients omitting the section',async()=>{
    vi.stubEnv('CRM_GATEWAY_MODE','gateway');const summary=vi.fn(),summaries=vi.fn().mockResolvedValue([{values:{gmv:7}},{values:{gmv:18}}]);
    expect(await readWeeklySections({summary,summaries},{date:'2026-10-18'},{month:'2026-10'},'all')).toEqual({week:{values:{gmv:7}},monthData:{values:{gmv:18}}});
    expect(summaries).toHaveBeenCalledTimes(1);expect(summary).not.toHaveBeenCalled();
  });
  it('plans cross-team comparisons and intervention reads once while preserving independent scope results',()=>{
    const source=readFileSync('src/main.ts','utf8');
    for(const name of ['team-overview','intervention-effects']){
      const route=source.split(`@Get('metrics/${name}')`)[1].split(/\n  @(?:Get|Post|Patch)\(/)[0];
      expect(route).toContain('readSummaryPlan(this.crm');expect(route).not.toContain('await this.crm.summary(');
    }
    const effect=source.split("@Get('metrics/effectiveness')")[1].split("@Post('internal/effectiveness-snapshot')")[0];
    expect(effect.match(/this\.crm\.facts\('performance'/g)).toHaveLength(1);
    expect(effect.indexOf("this.crm.facts('performance'")).toBeLessThan(effect.indexOf('mapWithCrmConcurrency(plannedTeams'));
  });
});
