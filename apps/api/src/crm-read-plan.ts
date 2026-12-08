import type {CrmGatewayClient,GatewayScope} from './crm-gateway';
import {summaryScopeKey} from './crm-scope-key';

type Reader=Pick<CrmGatewayClient,'summary'|'summaries'>&Partial<Pick<CrmGatewayClient,'reader'>>;
/** Reuse overlapping ranges in one request; demo seeds retain the old values. */
export async function readSummaryPlan(reader:Reader,items:Array<{scope:GatewayScope;seed:number}>,cacheMs?:number){
  if(process.env.CRM_GATEWAY_MODE==='gateway')return reader.summaries(items.map(item=>item.scope),items[0]?.seed??1,cacheMs);
  return Promise.all(items.map(item=>reader.summary(item.scope,item.seed,cacheMs)));
}

/** Optional workbench sections: a fast week never waits for a slow month. */
export async function readWeeklySections(reader:Reader,week:GatewayScope,month:GatewayScope,section:'all'|'week'|'month',projected=false){
  if(projected&&reader.reader){
    if(section==='week')return {week:await reader.reader('weekly_report').summary(week,8)};
    if(section==='month')return {monthData:await reader.reader('weekly_month').summary(month,8)};
    const report=reader.reader('weekly_report').summary(week,8);
    if(summaryScopeKey(week)===summaryScopeKey(month)){
      const value=await report;
      return {week:value,monthData:value};
    }
    const [weekData,monthData]=await Promise.all([report,reader.reader('weekly_month').summary(month,8)]);
    return {week:weekData,monthData};
  }
  if(section==='week')return {week:await reader.summary(week,8)};
  if(section==='month'){
    // Monthly dispatch targets require confirmed lifetime-first dispatch facts.
    const monthlyReader=reader;
    return {monthData:await monthlyReader.summary(month,8)};
  }
  const [weekData,monthData]=await readSummaryPlan(reader,[{scope:week,seed:8},{scope:month,seed:8}]);
  return {week:weekData,monthData};
}

export function needsBrandCrm(rules:Array<{enabled:boolean;dimension:string;benchmarkType:string}>){
  return rules.some(rule=>rule.enabled&&rule.dimension==='SPEECH_QUALITY'&&rule.benchmarkType==='BRAND_AVERAGE');
}

const defaults=[{dimension:'ACCOUNT_COUNT',benchmarkType:'TEAM_AVERAGE',fixedValue:null,yellowRatio:1,redRatio:.6,minimumSample:0,enabled:true,version:1},{dimension:'PRIVATE_MESSAGES',benchmarkType:'TEAM_AVERAGE',fixedValue:null,yellowRatio:1,redRatio:.6,minimumSample:1,enabled:true,version:1},{dimension:'SPEECH_QUALITY',benchmarkType:'TEAM_AVERAGE',fixedValue:null,yellowRatio:1,redRatio:.6,minimumSample:10,enabled:true,version:1}];
export function resolvedManagerRules(stored:Array<any>,teamId:string,brand:string){
  return defaults.map(item=>stored.find(rule=>rule.dimension===item.dimension&&rule.scopeType==='TEAM'&&rule.scopeId===teamId)??stored.find(rule=>rule.dimension===item.dimension&&rule.scopeType==='BRAND'&&rule.scopeId===brand)??stored.find(rule=>rule.dimension===item.dimension&&rule.scopeType==='GLOBAL')??item);
}

export const mapWithCrmConcurrency = async <T,R>(items:T[],load:(item:T)=>Promise<R>,limit=3):Promise<R[]> => {
  const results:R[]=[];
  for(let index=0;index<items.length;index+=limit) results.push(...await Promise.all(items.slice(index,index+limit).map(load)));
  return results;
};
