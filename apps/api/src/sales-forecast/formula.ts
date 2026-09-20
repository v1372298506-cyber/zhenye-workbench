/**
 * 金额公式（规格 4.1、4.2）。
 *
 * 核心约束：**参数缺失不等于 0**。
 * 某个项目的成交率或客单价拿不到时，把它的金额当作 0 加进总额，会让预估被静默低估；
 * 更糟的是页面上完全看不出来——总额看起来是个正常数字，只是偏小。
 * 因此这里把「算不出」与「算出来是 0」严格分开：前者金额为 null 并把该项目登记进
 * excludedProjects，由页面明确告知「还有 N 个派单客户的项目未计入」。
 */

import type { RateResult } from './cohort';

/** 单个项目在某个预测月的参数。null 表示该参数不可用，不是 0。 */
export type ProjectParams = {
  firstRate: number | null;
  firstTicket: number | null;
  repeatRate: number | null;
  repeatTicket: number | null;
};

export type ProjectForecastInput = {
  project: string;
  /** 该项目在基准月的去重派单客户数。 */
  dispatchCustomers: number;
  params: ProjectParams;
};

export type ProjectForecast = {
  project: string;
  dispatchCustomers: number;
  /** 首次成交预估金额；参数缺失时为 null。 */
  firstAmount: number | null;
  /** 复购增加金额；复购参数缺失时为 null。 */
  repeatAmount: number | null;
  /** 含复购总潜力；首次成交参数缺失时为 null。 */
  totalAmount: number | null;
  /** 该项目是否因参数缺失而无法给出金额。 */
  incomplete: boolean;
};

/**
 * 单项目预估（规格 4.1）：
 *   首次成交预估 = 派单客户数 × 首次成交率 × 首次成交客单价
 *   复购增加金额 = 派单客户数 × 复购客户率 × 复购客户平均金额
 *
 * **两者必须互斥**（见 totalAmount 处的说明）：参数由网关按 `deal_type` 拆分生成，
 * 首次成交只含新诊、复购只含复购，相加才是该 lag 的全部成交。
 */
export const projectForecast = (input: ProjectForecastInput): ProjectForecast => {
  const { firstRate, firstTicket, repeatRate, repeatTicket } = input.params;
  const customers = input.dispatchCustomers;

  const firstAmount = firstRate != null && firstTicket != null ? customers * firstRate * firstTicket : null;
  const repeatAmount = repeatRate != null && repeatTicket != null ? customers * repeatRate * repeatTicket : null;
  /*
   * 含复购总潜力 = 首次成交 + 复购（规格 3.6、4.1）。**这个加法成立的前提是两者互斥**：
   * 首次成交只数 `deal_type = 0`（新诊），复购只数 `deal_type = 1`，两者相加等于全部成交。
   * 如果参数来源把复购做成首次成交的**子集**（曾经就是那样），这里会把复购算两次——
   * 而且总额看上去完全正常，只会偏大一点，从页面上看不出来。
   * 网关已按 deal_type 改成互斥划分；口径再变时必须回来核对这一处。
   *
   * 另有两条退化规则：首次成交缺失时总额无意义（null）；复购缺失时总额退化为首次成交。
   */
  const totalAmount = firstAmount == null ? null : firstAmount + (repeatAmount ?? 0);

  return {
    project: input.project,
    dispatchCustomers: customers,
    firstAmount,
    repeatAmount,
    totalAmount,
    incomplete: firstAmount == null,
  };
};

export type ForecastTotal = {
  firstAmount: number;
  repeatAmount: number;
  totalAmount: number;
  /** 因参数缺失而未计入的项目。 */
  excludedProjects: Array<{ project: string; dispatchCustomers: number }>;
  /** 未计入的派单客户数，用于向用户说明口径不完整。 */
  excludedCustomers: number;
  /** 全部项目参数齐全时才为 true。 */
  complete: boolean;
};

export const summarizeForecast = (items: ProjectForecast[]): ForecastTotal => {
  const included = items.filter((item) => !item.incomplete);
  const excluded = items.filter((item) => item.incomplete);
  return {
    firstAmount: included.reduce((sum, item) => sum + (item.firstAmount ?? 0), 0),
    repeatAmount: included.reduce((sum, item) => sum + (item.repeatAmount ?? 0), 0),
    totalAmount: included.reduce((sum, item) => sum + (item.totalAmount ?? 0), 0),
    excludedProjects: excluded.map((item) => ({ project: item.project, dispatchCustomers: item.dispatchCustomers })),
    excludedCustomers: excluded.reduce((sum, item) => sum + item.dispatchCustomers, 0),
    complete: excluded.length === 0,
  };
};

/**
 * Top10 冲刺（规格 4.2）：
 *   Top10 项目模拟派单数 = 当前派单客户总数 × Top10 该项目历史派单占比
 *   冲刺金额 = Σ（模拟派单数 × Top10 该项目成交率 × Top10 该项目客单价）
 *
 * 保持当前派单客户总量不变，只按标杆的项目结构重新分配——这样比较的才是
 * 「同样多的客户，换成他的项目结构会怎样」，而不是把他个人的客户量也复制过来。
 */
export type SprintProjectInput = {
  project: string;
  /** 该 Top10 在此项目上的历史派单占比，0–1。 */
  share: number;
  params: ProjectParams;
  /** 参数来源层级，用于页面标明个人参数还是回退。 */
  source?: 'PERSONAL' | 'TOP10_POOL' | 'BRAND';
};

export type SprintProjectResult = {
  project: string;
  simulatedCustomers: number;
  firstAmount: number | null;
  repeatAmount: number | null;
  totalAmount: number | null;
  source: 'PERSONAL' | 'TOP10_POOL' | 'BRAND';
};

export const sprintForecast = (totalCustomers: number, projects: SprintProjectInput[]): { projects: SprintProjectResult[]; total: ForecastTotal } => {
  const items: SprintProjectResult[] = projects.map((input) => {
    const simulatedCustomers = totalCustomers * input.share;
    const forecast = projectForecast({ project: input.project, dispatchCustomers: simulatedCustomers, params: input.params });
    return { project: input.project, simulatedCustomers, firstAmount: forecast.firstAmount, repeatAmount: forecast.repeatAmount, totalAmount: forecast.totalAmount, source: input.source ?? 'PERSONAL' };
  });
  return {
    projects: items,
    total: summarizeForecast(items.map((item) => ({ project: item.project, dispatchCustomers: item.simulatedCustomers, firstAmount: item.firstAmount, repeatAmount: item.repeatAmount, totalAmount: item.totalAmount, incomplete: item.firstAmount == null }))),
  };
};

/**
 * 目标缺口（规格 7.2）。
 *
 * 两个月合计只能对比两个月目标之和——规格明确禁止用两个月金额去对比单月目标，
 * 那样会得出「超额完成」的假象。这里把这条约束做成函数签名的一部分：
 * 要算两个月缺口，就必须同时给出两个月目标。
 */
export const targetGap = (month1Amount: number | null, month2Amount: number | null, target1: number, target2: number) => {
  const total = month1Amount != null && month2Amount != null ? month1Amount + month2Amount : null;
  const targetTotal = target1 + target2;
  return {
    month1: { amount: month1Amount, target: target1, gap: month1Amount == null ? null : month1Amount - target1, coverage: month1Amount == null || !target1 ? null : month1Amount / target1 },
    month2: { amount: month2Amount, target: target2, gap: month2Amount == null ? null : month2Amount - target2, coverage: month2Amount == null || !target2 ? null : month2Amount / target2 },
    combined: { amount: total, target: targetTotal, gap: total == null ? null : total - targetTotal, coverage: total == null || !targetTotal ? null : total / targetTotal },
  };
};

/** 参数是否达到可用标准（规格 4.2 的样本门槛由此处按需传入判定结果）。 */
export const paramsFromRateAndTicket = (rate: RateResult, ticket: { ticket: number | null }, repeat?: { repeatRate: number | null; repeatTicket: number | null }): ProjectParams => ({
  firstRate: rate.rate,
  firstTicket: ticket.ticket,
  repeatRate: repeat?.repeatRate ?? null,
  repeatTicket: repeat?.repeatTicket ?? null,
});
