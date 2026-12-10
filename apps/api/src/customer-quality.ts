import { customerQualityStars, customerQualityTotal, type GatewayScope, type MetricSummary } from './crm-gateway';
import type { StoredMember, StoredTeam } from './store';

type QualityTeam = Pick<StoredTeam, 'id' | 'name' | 'brand'>;
type QualityMember = Pick<StoredMember, 'id' | 'name' | 'teamId' | 'crmEmployeeId'>;
type QualityLevel = 'team' | 'member';
type ReadQuality = (scopes: GatewayScope[]) => Promise<Array<MetricSummary | undefined>>;

const compareByName = (left: {id: string; name: string}, right: {id: string; name: string}) =>
  left.name.localeCompare(right.name, 'zh-CN') || left.id.localeCompare(right.id);

export function qualityDistribution(result: MetricSummary | undefined, unbound: boolean) {
  const firstDispatchCustomers = result?.values[customerQualityTotal];
  const stars = customerQualityStars.map(field => result?.values[field]);
  if (result?.syncStatus !== 'SUCCESS' || result.warning || typeof firstDispatchCustomers !== 'number'
    || !Number.isSafeInteger(firstDispatchCustomers) || firstDispatchCustomers < 0
    || !stars.every((value): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
    || stars.reduce((sum, value) => sum + value, 0) > firstDispatchCustomers) {
    return {syncStatus: unbound ? 'UNBOUND' as const : 'UNAVAILABLE' as const, firstDispatchCustomers: null, stars: null};
  }
  return {syncStatus: 'SUCCESS' as const, firstDispatchCustomers, stars};
}

export async function readCustomerQualitySummary(
  scope: GatewayScope, unbound: boolean, drillDown: QualityLevel | null, teams: readonly QualityTeam[], read: ReadQuality,
) {
  const [result] = unbound ? [] : await read([scope]);
  const comparisonTeams = drillDown
    ? teams.map(({id, name, brand}) => ({id, name, brand: brand ?? 'ZHENYAN'})).sort(compareByName)
    : undefined;
  return {drillDown, ...qualityDistribution(result, unbound), ...(comparisonTeams ? {comparisonTeams} : {})};
}

type Comparison = {
  kind: QualityLevel;
  startDate: string;
  endDate: string;
  page: number;
  full: boolean;
  sort?: {starIndex: number; byCount: boolean; direction: 1 | -1};
};

export async function readCustomerQualityComparison(
  teams: readonly QualityTeam[], members: readonly QualityMember[], comparison: Comparison, read: ReadQuality,
) {
  const {kind, startDate, endDate, page, full, sort} = comparison;
  const membersByTeam = new Map(teams.map(team => [team.id, [] as QualityMember[]]));
  for (const member of members) {
    if (member.teamId) membersByTeam.get(member.teamId)?.push(member);
  }
  const candidates = teams.flatMap(team => {
    const teamMembers = membersByTeam.get(team.id) ?? [];
    const brand = team.brand ?? 'ZHENYAN';
    return kind === 'team' ? [{id: team.id, name: team.name, brand, members: teamMembers}]
      : teamMembers.map(member => ({id: member.id, name: member.name, teamName: team.name, brand, members: [member]}));
  });

  const pageSize = 10;
  const offset = (page - 1) * pageSize;
  // Sorting needs all permitted rows. The default view only reads its current page.
  if (full || !sort) candidates.sort(compareByName);
  const selected = full || sort ? candidates : candidates.slice(offset, offset + pageSize);
  const targets = selected.map(({members: rowMembers, brand, ...row}) => {
    const crmEmployeeIds = [...new Set(rowMembers.flatMap(member => member.crmEmployeeId ? [member.crmEmployeeId] : []))];
    return {
      row,
      unbound: !crmEmployeeIds.length || rowMembers.some(member => !member.crmEmployeeId),
      scope: {startDate, endDate, brand, crmEmployeeIds, bindingRequired: true} satisfies GatewayScope,
    };
  });

  const reportable = targets.filter(target => !target.unbound);
  const loaded = reportable.length ? await read(reportable.map(target => target.scope)) : [];
  const facts = new Map(reportable.map((target, index) => [target.row.id, loaded[index]]));
  const rows = targets.map(({row, unbound}) => ({...row, ...qualityDistribution(facts.get(row.id), unbound)}));

  if (sort) {
    const sortValue = (row: typeof rows[number]) => {
      if (!row.stars) return null;
      if (sort.byCount) return row.stars[sort.starIndex];
      return row.firstDispatchCustomers ? row.stars[sort.starIndex] / row.firstDispatchCustomers : null;
    };
    rows.sort((left, right) => {
      const a = sortValue(left);
      const b = sortValue(right);
      if (a === null || b === null) return Number(a === null) - Number(b === null) || compareByName(left, right);
      return sort.direction * (a - b) || compareByName(left, right);
    });
  }

  return {
    section: 'breakdown' as const, kind, page, pageSize, total: candidates.length,
    rows: !full && sort ? rows.slice(offset, offset + pageSize) : rows,
    syncStatus: rows.some(row => row.syncStatus === 'UNAVAILABLE') ? 'PARTIAL' : 'SUCCESS',
  };
}
