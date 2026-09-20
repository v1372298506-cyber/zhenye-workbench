/**
 * 派单项目归因与客户去重（对应规格 3.2）。
 *
 * 这是整个成交预估的地基：每个客户在基准月只能归入一个派单项目，
 * 归错或重复计入会让下游的成交率、客单价、金额全部失真，
 * 而且失真后数字仍然「看起来合理」，不会报错。因此这里逐条实现规格里的排序规则，
 * 并用对账函数把「各项目之和 == 实际派单去重客户总数」变成可断言的不变量。
 */

export type DispatchRecord = {
  customerId: string;
  /** 派单记录创建时间，ISO 字符串；按北京时间自然日归属月份。 */
  dispatchedAt: string;
  /** 首个派单项目；缺失或无法识别时为 null。 */
  project: string | null;
  dispatchId: string;
  projectDetailId: string;
};

/** 未识别项目的统一归属，规格要求显示数据质量提醒而不是静默丢弃。 */
export const UNLABELED_PROJECT = '未标记项目';

export type ProjectedCustomer = {
  customerId: string;
  project: string;
  /** 该客户在基准月内最早的派单时间。 */
  firstDispatchedAt: string;
};

const asShanghaiDate = (value: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));

/** 基准月形如 2026-08；判断某条派单记录是否落在该自然月内。 */
export const inMonth = (dispatchedAt: string, month: string): boolean => asShanghaiDate(dispatchedAt).slice(0, 7) === month;

/**
 * 同一时间的稳定排序：先按派单时间，再按派单 ID，最后按项目明细 ID。
 * 规格明确要求「同时间继续按派单 ID、项目明细 ID 稳定排序」，
 * 否则同一份数据两次跑出来的项目归因可能不同，回测就失去意义。
 */
const byDispatchOrder = (a: DispatchRecord, b: DispatchRecord): number => {
  const timeDiff = Date.parse(a.dispatchedAt) - Date.parse(b.dispatchedAt);
  if (timeDiff !== 0) return timeDiff;
  const dispatchDiff = a.dispatchId.localeCompare(b.dispatchId, 'en');
  if (dispatchDiff !== 0) return dispatchDiff;
  return a.projectDetailId.localeCompare(b.projectDetailId, 'en');
};

const normalizeProject = (project: string | null): string => {
  const value = String(project ?? '').trim();
  return value || UNLABELED_PROJECT;
};

/**
 * 把基准月的派单记录归因到「每个客户一个项目」。
 * 只保留该客户的**最早**一条有效派单记录，取其首个项目；
 * 该客户在本月后续派单不再改变归因，也不额外计数。
 */
export const attributeDispatchProjects = (records: DispatchRecord[], month: string): ProjectedCustomer[] => {
  const earliest = new Map<string, DispatchRecord>();
  for (const record of records) {
    if (!inMonth(record.dispatchedAt, month)) continue;
    const current = earliest.get(record.customerId);
    if (!current || byDispatchOrder(record, current) < 0) earliest.set(record.customerId, record);
  }
  return [...earliest.values()]
    .map((record) => ({
      customerId: record.customerId,
      project: normalizeProject(record.project),
      firstDispatchedAt: record.dispatchedAt,
    }))
    .sort((a, b) => a.customerId.localeCompare(b.customerId, 'en'));
};

export type ProjectTally = { project: string; dispatchCustomers: number; share: number };

/** 按项目汇总去重派单客户数并计算占比；占比以实际派单去重客户总数为分母。 */
export const tallyByProject = (customers: ProjectedCustomer[]): ProjectTally[] => {
  const counts = new Map<string, number>();
  for (const customer of customers) counts.set(customer.project, (counts.get(customer.project) ?? 0) + 1);
  const total = customers.length;
  return [...counts.entries()]
    .map(([project, dispatchCustomers]) => ({ project, dispatchCustomers, share: total ? dispatchCustomers / total : 0 }))
    .sort((a, b) => b.dispatchCustomers - a.dispatchCustomers || a.project.localeCompare(b.project, 'zh-Hans-CN'));
};

/**
 * 对账：各项目去重派单客户数之和必须等于基准月实际派单去重客户总数。
 * 规格明确「否则该次模型结果不可发布」，所以这里返回可判断的结果而不是布尔值，
 * 便于调用方把两个数字都展示出来，而不是只说一句「对不上」。
 */
export const reconcileProjectTally = (
  customers: ProjectedCustomer[],
): { consistent: boolean; projectTotal: number; customerTotal: number; difference: number } => {
  const projectTotal = tallyByProject(customers).reduce((sum, item) => sum + item.dispatchCustomers, 0);
  // 归因后的客户集合按定义已去重；这里独立数一遍，避免 tallyByProject 自身出错时对账也跟着错。
  const customerTotal = new Set(customers.map((customer) => customer.customerId)).size;
  return { consistent: projectTotal === customerTotal, projectTotal, customerTotal, difference: projectTotal - customerTotal };
};

/**
 * 项目父类归并（规格 3.2 第一层，沿用工作台现有父类映射）。
 * 三大项 + 微整注射 + 其他，排序按派单客户数而不是成交金额。
 */
export const PARENT_BUCKETS = {
  BIG_THREE: ['胸部整形', '面部轮廓整形', '吸脂整形'],
  MICRO_INJECTION: ['微整注射', '再生', '胶原'],
} as const;

export type ParentGroup = '三大项' | '微整注射' | '其他';

export const parentGroupOf = (project: string): ParentGroup => {
  if ((PARENT_BUCKETS.BIG_THREE as readonly string[]).includes(project)) return '三大项';
  if ((PARENT_BUCKETS.MICRO_INJECTION as readonly string[]).includes(project)) return '微整注射';
  return '其他';
};

export const tallyByParentGroup = (customers: ProjectedCustomer[]) => {
  const counts = new Map<ParentGroup, number>();
  for (const customer of customers) {
    const group = parentGroupOf(customer.project);
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  const total = customers.length;
  return (['三大项', '微整注射', '其他'] as ParentGroup[])
    .map((group) => ({ group, dispatchCustomers: counts.get(group) ?? 0, share: total ? (counts.get(group) ?? 0) / total : 0 }))
    .sort((a, b) => b.dispatchCustomers - a.dispatchCustomers);
};
