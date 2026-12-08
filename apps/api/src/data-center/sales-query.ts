import type { CrmGatewayClient, GatewayScope } from '../crm-gateway';
import type { StoredMember } from '../store';
import type { salesPeriod } from '../sales-period';
import { dispatchCityCoverage } from '../dispatch-city-coverage';
import { rankDispatchProjects } from '../dispatch-project-ranking';
import { factsReady } from '../metric-readiness';
import { hasMissingDispatchBinding, shanghaiDate } from '../report-period';
import { consistentAverageOrderValue, groupDeepDiveDispatchProjects } from '../weekly-report';

export async function readSalesBoard({
  brand, effectiveBrand, startDate, endDate, teamId, section, period, members, scopeIds, bindingRequired,
}: {
  brand: string; effectiveBrand: NonNullable<GatewayScope['brand']>; startDate: string; endDate: string;
  teamId?: string | null; section: string; period: ReturnType<typeof salesPeriod>; members: StoredMember[];
  scopeIds: string[]; bindingRequired: boolean;
}, crm: Pick<CrmGatewayClient, 'dispatchCities' | 'dispatchProjectCounts' | 'facts' | 'salesAnalysis'>) {
  const scope={brand:effectiveBrand,bindingRequired};
  try {
    if(section==='dispatch-city'){
      const raw=await crm.dispatchCities({...scope,startDate,endDate,crmEmployeeIds:scopeIds});
      const partial=scope.bindingRequired&&members.some(hasMissingDispatchBinding);
      return {section,teamId,brand:effectiveBrand,...period,asOf:endDate,...dispatchCityCoverage(raw,partial),updatedAt:new Date().toISOString()};
    }
    if(section==='dispatch-top'){
      const rows=await crm.dispatchProjectCounts({...scope,startDate,endDate,crmEmployeeIds:scopeIds});
      const projects=rankDispatchProjects(rows);
      const partial=bindingRequired&&members.some(hasMissingDispatchBinding);
      return {section,teamId,brand:effectiveBrand,...period,projects,syncStatus:'SUCCESS',warning:partial?'部分成员未绑定 CRM，榜单仅覆盖已绑定成员。':undefined,updatedAt:new Date().toISOString()};
    }
    if(section==='summary'){
      const [value]=await crm.facts('sales_core',[{...scope,startDate,endDate,crmEmployeeIds:scopeIds,allowCurrentSnapshot:endDate===shanghaiDate()}],4);
      if(!factsReady([value],['deal_customers','gmv','deal_orders']))return {error:'CRM_QUERY_FAILED'};
      const gmv=value.values.gmv,orders=value.values.deal_orders;
      return {section:'summary',teamId,brand,...period,summary:{gmv,deal_orders:orders,deal_customers:value.values.deal_customers,average_order_value:consistentAverageOrderValue(gmv,orders)},syncStatus:value.syncStatus,syncedAt:value.syncedAt,dataAsOf:value.dataAsOf,currentSnapshot:value.currentSnapshot,warning:value.warning,updatedAt:new Date().toISOString()};
    }
    if(section==='current'||section==='previous'){
      const start=section==='current'?startDate:period.previousStart,end=section==='current'?endDate:period.previousEnd;
      const raw=await crm.salesAnalysis({...scope,startDate:start,endDate:end,crmEmployeeIds:scopeIds});
      if(raw.warning)return {error:'CRM_QUERY_FAILED'};
      const value={...raw,dispatch_projects:groupDeepDiveDispatchProjects(raw.dispatch_projects)};
      return {section,teamId,brand,...period,[section]:value,syncStatus:'SUCCESS',syncedAt:raw.syncedAt,cacheValidUntil:raw.cacheValidUntil,cacheTtlSeconds:raw.cacheTtlSeconds,updatedAt:new Date().toISOString()};
    }
    if(section!=='members'){
      // The two periods are independent local-mirror reads. Run them
      // together so the sales board waits for the slower query once instead
      // of adding both long query times serially.
      const [currentRaw,previousRaw]=await Promise.all([
        crm.salesAnalysis({...scope,startDate,endDate,crmEmployeeIds:scopeIds}),
        crm.salesAnalysis({...scope,startDate:period.previousStart,endDate:period.previousEnd,crmEmployeeIds:scopeIds}),
      ]);
      if(currentRaw.warning||previousRaw.warning)return {error:'CRM_QUERY_FAILED'};
      const current={...currentRaw,dispatch_projects:groupDeepDiveDispatchProjects(currentRaw.dispatch_projects)};
      const previous={...previousRaw,dispatch_projects:groupDeepDiveDispatchProjects(previousRaw.dispatch_projects)};
      return {teamId,brand,...period,current,previous,syncStatus:'SUCCESS',syncedAt:currentRaw.syncedAt,cacheValidUntil:currentRaw.cacheValidUntil,cacheTtlSeconds:currentRaw.cacheTtlSeconds,updatedAt:new Date().toISOString()};
    }
    // Still lazy, but all member/current/previous scopes share one batch.
    const queried=await crm.facts('sales_core',members.flatMap(member=>[{...scope,startDate,endDate,crmEmployeeIds:member.crmEmployeeId?[member.crmEmployeeId]:[],bindingRequired:true},{...scope,startDate:period.previousStart,endDate:period.previousEnd,crmEmployeeIds:member.crmEmployeeId?[member.crmEmployeeId]:[],bindingRequired:true}]));
    const contributions=members.map((member,index)=>{
      if(!member.crmEmployeeId)return {id:member.id,name:member.name,role:member.role,status:'UNBOUND',current:null,previous:null};
      const now=queried[index*2],before=queried[index*2+1];
      const nowReady=factsReady([now],['gmv','deal_orders','deal_customers']),beforeReady=factsReady([before],['gmv','deal_orders','deal_customers']);
      return {id:member.id,name:member.name,role:member.role,status:nowReady?'SUCCESS':'UNAVAILABLE',previousStatus:beforeReady?'SUCCESS':'UNAVAILABLE',current:nowReady?now.values:null,previous:beforeReady?before.values:null};
    });
    return {members:contributions};
  }catch{return {error:'CRM_QUERY_FAILED'};}
}
