import type { BrandKey, Summary } from '../../types';

type ReportScope = {
  brand: BrandKey;
  startDate: string;
  endDate: string;
  teamId: string | null;
  departmentId?:string;
};

type SummaryRow = {
  id: string;
  name: string;
  kind: 'TEAM' | 'MEMBER';
  memberCount: number;
  syncStatus: Summary['syncStatus'];
  warning?: string;
  syncedAt: string;
  total_customers?: number;
  valid_leads?: number;
  dispatch_customers?: number;
  new_customer_dispatch_customers?: number;
  first_dispatch_customers?: number;
  dispatch_organizations?: number;
  deal_customers?: number;
  deal_organizations?: number;
  gmv?: number;
  valid_rate?: number;
  dispatch_rate?: number;
};

export type DataCenterResult = ReportScope & {
  userId: string | null;
  summary: Summary;
  rows: SummaryRow[];
};

type Goals = {gmv: number; firstDispatchCustomers: number};
type MonthData = {
  gmv: number | null;
  firstDispatchCustomers: number | null;
  syncStatus: Summary['syncStatus'];
  warning?: string;
  syncedAt?: string;
  dataAsOf?: string;
  currentSnapshot?: boolean;
};

type PeriodData = {
  memberCount: number;
  joined: number;
  left: number;
  netGrowth: number;
  privateMessages: number;
  contentCount: number;
  workloadPerMember: number;
  totalCustomers: number;
  validLeads: number;
  validRate: number;
  customersPerMember: number;
  validPerMember: number;
  dispatchCustomers: number;
  dispatchPerMember: number;
  firstDispatchCustomers: number | null;
  dispatchRate: number | null;
  wechatPassRate?: number | null;
  arrivalCustomers?: number | null;
  arrivalRate?: number | null;
  arrivalDealRate?: number | null;
  gmv: number | null;
  dealCustomers: number;
};

export type WeeklyCore = ReportScope & {
  month: string;
  syncStatus: Summary['syncStatus'];
  syncedAt: string;
  cacheValidUntil?: string;
  cacheTtlSeconds?: number;
  warning?: string;
  funnelWarning?: string;
  metricSource?: Summary['metricSource'];
  dataAsOf?: string;
  currentSnapshot?: boolean;
  goals: Goals;
  monthData?: MonthData;
  week: PeriodData;
  coreOutcomes?: {dispatchDealRate: number | null; averageOrderValue: number | null};
  summary?: Summary;
  periodGoals?: {gmv: number | null; firstDispatchCustomers: number | null};
};

export type WeeklyMonth = {goals: Goals; monthData: MonthData};
export type DataCenterView = 'WEEK' | 'SALES' | 'COMPARE' | 'QUALITY';

export function dataCenterView(search:string):DataCenterView|undefined {
  const view=new URLSearchParams(search).get('view');
  if(view==='report')return 'WEEK';
  if(view==='compare')return 'COMPARE';
  if(view==='sales')return 'SALES';
  if(view==='quality')return 'QUALITY';
}
