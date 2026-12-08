import type { CrmGatewayClient, GatewayScope } from '../crm-gateway';
import type { StoredMember, StoredTeam } from '../store';
import { shanghaiDate } from '../report-period';

export async function readDataCenterSummary({
  scope, brand, startDate, endDate, teamId, userId, departmentId, teams, members, selected, summaryOnly, rowsOnly, projected,
}: {
  scope: GatewayScope; brand: NonNullable<GatewayScope['brand']>; startDate: string; endDate: string;
  teamId?: string | null; userId?: string; departmentId?:string; teams: StoredTeam[]; members: StoredMember[];
  selected: StoredMember[]; summaryOnly?: string; rowsOnly?: string; projected?: boolean;
}, crm: Pick<CrmGatewayClient, 'summary' | 'summaries' | 'reader'>) {
  const loadRows=async()=>{
    const byMember=!!(teamId||userId);
    const groups=byMember
      ? (userId?selected:members).map(member=>({id:member.id,name:member.name,members:[member]}))
      : teams.map(team=>({id:team.id,name:team.name,members:members.filter(member=>member.teamId===team.id)}));
    const results=await crm.summaries(groups.map(group=>({
      startDate,endDate,brand,crmEmployeeIds:[...new Set(group.members.flatMap(member=>member.crmEmployeeId?[member.crmEmployeeId]:[]))],
      bindingRequired:true,
    })),4);
    return groups.map((group,index)=>{
      const item=results[index];
      return {id:group.id,name:group.name,kind:byMember?'MEMBER':'TEAM',memberCount:group.members.length,
        syncStatus:item.syncStatus,warning:item.warning,syncedAt:item.syncedAt,...item.values};
    });
  };
  if(rowsOnly==='true'){
    const rows=await loadRows();
    return {rows};
  }
  const readScope=endDate===shanghaiDate()?{...scope,allowCurrentSnapshot:true}:scope;
  const summary=projected?await crm.reader('weekly_report').summary(readScope,8):await crm.summary(readScope,8);
  const reportScope={brand,startDate,endDate,teamId:teamId??null,userId:userId??null,...(departmentId?{departmentId}:{})};
  if(summaryOnly==='true')return {...reportScope,summary,rows:[]};
  const rows=await loadRows();
  return {...reportScope,summary,rows};
}
