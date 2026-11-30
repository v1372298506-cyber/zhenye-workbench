export type ComparisonRow = {
  id: string;
  name: string;
  username?: string;
  role?: string;
  teamId: string;
  joinedAt?: string | null;
  syncStatus: string;
  warning?: string;
  memberCount?: number;
  coverageNote?: string;
  actualDispatchCustomers?: number | null;
  [key: string]: string | number | null | undefined;
};

export type ComparisonData = {
  rows: ComparisonRow[];
  teams: Array<{id: string; name: string; departmentId: string | null; departmentName: string; brand?: string}>;
  updatedAt: string;
};

type ComparisonColumn = {
  key: string;
  label: string;
  unit: string;
  emphasis?: boolean;
  hint?: string;
};

export const comparisonColumns: ComparisonColumn[] = [
  {key:'totalCustomers', label:'客户数', unit:'人'},
  {key:'acquisitionRate', label:'获客率', unit:'%'},
  {key:'validLeads', label:'有效客资', unit:'人'},
  {key:'validRate', label:'有效率', unit:'%'},
  {key:'firstDispatchCustomers', label:'首次派单', unit:'人', emphasis:true, hint:'所选日期内首次派单的去重客户数，包含老客。'},
  {key:'dispatchRate', label:'派单率', unit:'%', emphasis:true, hint:'本期首次派单去重客户 ÷ 本期建档客户。'},
  {key:'wechatPassRate', label:'微信通过率', unit:'%', hint:'所选日期建档客户的当前微信通过状态。'},
  {key:'arrivalCustomers', label:'到院人数', unit:'人'},
  {key:'arrivalRate', label:'到院率', unit:'%', hint:'本期到院人数 ÷ 本期实际派单客户，可能超过 100%。'},
  {key:'arrivalDealRate', label:'到院成交率', unit:'%', hint:'本期成交人数 ÷ 本期到院人数，可能超过 100%。'},
  {key:'gmv', label:'成交金额', unit:'元'},
  {key:'sameMonthFiledGmv', label:'当月建档成交金额', unit:'元', hint:'所选日期内，客户建档与成交主单归入同一自然月的有效成交金额。'},
  {key:'otherMonthFiledGmv', label:'非当月建档成交金额', unit:'元', hint:'所选日期内，客户建档与成交主单归入不同自然月的有效成交金额。'},
  {key:'dealCustomers', label:'成交人数', unit:'人'},
  {key:'averageOrderValue', label:'客单价', unit:'元'},
  {key:'periodDispatchValue', label:'当月派单客户价值', unit:'元/人', emphasis:true, hint:'所选期间的当月建档成交金额 ÷ 同期实际派单去重人数。'},
  {key:'historyValue', label:'历史派单客户价值', unit:'元/人', emphasis:true, hint:'从工作台记录的入职日起，截止所选月份上月末。'},
];

export const teamComparisonColumns: ComparisonColumn[] = comparisonColumns.flatMap(column =>
  column.key==='averageOrderValue'?[column,{key:'dealCycleDays',label:'平均成交周期',unit:'天'}]:[column]);

export function compareMemberRows(rows: ComparisonRow[], key: string, descending = true) {
  return [...rows].sort((a,b) => {
    const left = a[key], right = b[key];
    const knownLeft = typeof left === 'number' && Number.isFinite(left);
    const knownRight = typeof right === 'number' && Number.isFinite(right);
    if (knownLeft !== knownRight) return knownLeft ? -1 : 1;
    if (knownLeft && knownRight && left !== right) return (descending ? -1 : 1) * (left - right);
    return a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id);
  });
}

export const displayComparisonValue = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('zh-CN', {maximumFractionDigits: 2}) : '—';

export type DispatchProjectRank = {
  id: string;
  name: string;
  dispatchCustomers: number;
  share: number;
};
