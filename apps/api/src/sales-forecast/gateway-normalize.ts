/**
 * 网关返回体 → 快照层的形状适配。
 *
 * 这一层承担两件事，都不是可有可无的：
 *
 * **一、把两个不同人群的数据配对。** 网关把「基准月派单结构」和「池化历史成交参数」分开返回
 * （`base_dispatch` / `parameters`），因为它们本来就不是同一批客户：
 * 玻尿酸 lag1 的成熟样本可能有三万个历史客户，而基准月只派了四千个。
 * 因此必须**按 project 配对**后，才能交给快照层做
 * `派单客户数 ×（first_customers ÷ mature_customers）×（first_amount ÷ first_customers）`。
 * 拿 base_dispatch 的数量去除 parameters 的分子，会把两个人群混在一起，得到一个看似合理的错数。
 *
 * **二、兜住网关返回的不规范之处。** 缺字段、空数组、非数字、未成熟的 lag 现在返回
 * `mature_customers: 0` 的完整结构（而不是 null），这些都要翻译成快照层认识的样子，
 * 并且**绝不把「没有样本」变成「成交率为 0」**。网关若回退到旧字段名（例如
 * `cohort_customers`、bands 的 `customers`），这里也仍然读得出来，避免灰度期间两侧版本不一致时
 * 直接产出错数。
 */

import { ForecastGatewayClient } from './gateway-client';
import type { CitiesResponse, CohortLagParameters, CohortLagStats, CohortsResponse, GatewayScope, PoolResponse, RawProjectCohort } from './gateway-client';

export type RawLagStats = { mature_customers: number; first_customers: number; first_amount: number; repeat_customers: number; repeat_amount: number };

const count = (value: unknown): number => (Number.isFinite(Number(value)) ? Number(value) : 0);

/** 未成熟（或缺失）的 lag：样本记 0，参数自然不可用，而不是编一个数出来。 */
export const emptyLagStats = (): RawLagStats => ({ mature_customers: 0, first_customers: 0, first_amount: 0, repeat_customers: 0, repeat_amount: 0 });

type LagPayload = Partial<CohortLagStats> & { cohort_customers?: number } | null | undefined;

/**
 * 是否拿到了这个 lag 的成熟样本。
 * 网关现在对未成熟的 lag 返回**完整结构 + mature_customers: 0**，
 * 因此这里判的是「字段在不在」，不是「值大不大」——0 要走「无成熟样本」那条路，
 * 而不是被当成缺失去猜一个值，也不能变成 0% 成交率（那是一个真实但错误的结论）。
 */
export const hasLagSample = (lag: LagPayload): boolean => !!lag && (lag.mature_customers != null || lag.cohort_customers != null);

export const normalizeLagStats = (lag: LagPayload): RawLagStats => {
  if (!hasLagSample(lag)) return emptyLagStats();
  const payload = lag as NonNullable<LagPayload>;
  return {
    // 分母是历史累计的成熟派单客户数；旧字段名 cohort_customers 只作灰度兼容。
    mature_customers: count(payload.mature_customers ?? payload.cohort_customers),
    first_customers: count(payload.first_customers),
    first_amount: count(payload.first_amount),
    repeat_customers: count(payload.repeat_customers),
    repeat_amount: count(payload.repeat_amount),
  };
};

export type NormalizedCohorts = { value: CohortsResponse; warnings: string[]; notes: string[] };

/**
 * 按 project 把 `base_dispatch` 与 `parameters` 配成快照层的单项目结构。
 *
 * - 只在 base_dispatch 里的项目：基准月有派单但没有历史参数 → 参数记 0（未成熟/无样本），
 *   项目照常出现在结构里，金额不给，而不是丢掉这个项目；
 * - 只在 parameters 里的项目：历史上有样本，但基准月没有派单客户 → 它不构成基准月结构，
 *   进不了金额（乘数是 0），单独记一条提示，避免这层数据被静默吞掉。
 */
export const normalizeCohorts = (raw: CohortsResponse & { warning?: string }, brand: string, baseMonth: string): NormalizedCohorts => {
  const warnings: string[] = [];
  const notes: string[] = [];
  const baseDispatch = Array.isArray(raw?.base_dispatch) ? raw.base_dispatch : [];
  const parameters = Array.isArray(raw?.parameters) ? raw.parameters : [];
  const lagStatsOf = (entry: CohortLagParameters | undefined, lag: 'lag1' | 'lag2'): RawLagStats => normalizeLagStats((entry?.[lag] ?? null) as LagPayload);

  const projects: RawProjectCohort[] = baseDispatch.map((item) => {
    const project = String(item?.project ?? '未标记项目');
    const entry = parameters.find((candidate) => String(candidate?.project ?? '未标记项目') === project);
    return {
      project,
      dispatch_customers: count(item?.dispatch_customers),
      lag1: lagStatsOf(entry, 'lag1'),
      lag2: lagStatsOf(entry, 'lag2'),
    };
  });

  const dispatched = new Set(projects.map((item) => item.project));
  const parametersOnly = parameters.map((item) => String(item?.project ?? '未标记项目')).filter((project) => !dispatched.has(project));
  if (parametersOnly.length) {
    // 这些项目有历史参数却不在基准月结构里：不影响本次金额，但值得让人看见。
    notes.push(`有 ${parametersOnly.length} 个项目只有历史参数、基准月没有派单客户：${parametersOnly.slice(0, 5).join('、')}`);
  }

  const immature = (['lag1', 'lag2'] as const).filter((lag) => projects.length > 0 && projects.every((item) => item[lag].mature_customers === 0));
  if (immature.length) {
    const labels = immature.map((lag) => `第 ${lag === 'lag1' ? 1 : 2} 月`).join('、');
    warnings.push(`${brand} 基准月 ${baseMonth} 的${labels}还没有任何成熟队列样本（网关返回 mature_customers: 0），本次快照的成交率与客单价不可用，只发布派单结构`);
  }
  if (raw?.warning) warnings.push(String(raw.warning));

  return {
    value: {
      base_month: String(raw?.base_month ?? baseMonth),
      data_cutoff_month: String(raw?.data_cutoff_month ?? ''),
      // 网关原样的两块保留下来，便于排查「参数到底是不是这一版」；
      // 生成器消费的是下面配对后的 by_project。
      base_dispatch: Array.isArray(raw?.base_dispatch) ? raw.base_dispatch : [],
      parameters,
      // 品牌整体参数与覆盖计数原样带给快照层：回退与覆盖率都按网关口径落地。
      brand_parameters: raw?.brand_parameters ?? null,
      totals: {
        dispatch_customers: count(raw?.totals?.dispatch_customers),
        projects_total: raw?.totals?.projects_total == null ? undefined : count(raw.totals.projects_total),
        projects_with_usable_lag1: raw?.totals?.projects_with_usable_lag1 == null ? undefined : count(raw.totals.projects_with_usable_lag1),
        projects_with_usable_lag2: raw?.totals?.projects_with_usable_lag2 == null ? undefined : count(raw.totals.projects_with_usable_lag2),
      },
      by_project: projects,
    },
    warnings,
    notes,
  };
};

/** 网关的分层键是「0-30」，分层模块用的是 D0_30；这里统一成后者，标签才会命中。 */
export const POOL_BAND_KEYS: Record<string, string> = {
  '0-30': 'D0_30',
  '31-60': 'D31_60',
  '61-90': 'D61_90',
  '91-180': 'D91_180',
  '181-365': 'D181_365',
  '365+': 'D365_PLUS',
};

export const normalizePoolBand = (band: string): string => POOL_BAND_KEYS[band] ?? band;

/**
 * 分层未成交客户数对账：各层之和必须等于总量（规格 4.3 的池子口径）。
 * 不一致时池子金额的基数就不可信，必须让人看见而不是继续往下算。
 */
export const reconcilePoolBands = (bands: Array<{ band: string; unconverted_customers?: number; dispatch_customers?: number }>, totals?: { unconverted_customers?: number }) => {
  const bandTotal = bands.reduce((sum, band) => sum + count(band.unconverted_customers ?? band.dispatch_customers), 0);
  const totalsTotal = totals?.unconverted_customers;
  return {
    /** totals 里没有这个数时为 null：无法对账不等于对得上。 */
    consistent: totalsTotal == null ? null : bandTotal === count(totalsTotal),
    bandTotal,
    totalsTotal: totalsTotal == null ? null : count(totalsTotal),
    difference: totalsTotal == null ? null : bandTotal - count(totalsTotal),
  };
};

export type NormalizedPool = { value: PoolResponse; warnings: string[]; notes: string[]; reconcile: ReturnType<typeof reconcilePoolBands> };

export const normalizePool = (raw: PoolResponse & { warning?: string }, brand: string): NormalizedPool => {
  const warnings: string[] = [];
  const notes: string[] = [];
  // 旧字段名 customers 只作灰度兼容。
  const bands = (Array.isArray(raw?.bands) ? raw.bands : []).map((item) => {
    const row = item as { band?: string; dispatch_customers?: number; customers?: number; unconverted_customers?: number; mature_customers?: number; first_customers?: number; first_amount?: number };
    const dispatchCustomers = count(row.dispatch_customers ?? row.customers);
    return {
      band: normalizePoolBand(String(row.band)),
      dispatch_customers: dispatchCustomers,
      // 缺失就保持缺失：由快照层退化成「全部客户数」并标注，不在这里悄悄补齐。
      unconverted_customers: row.unconverted_customers == null ? undefined : count(row.unconverted_customers),
      mature_customers: count(row.mature_customers),
      first_customers: count(row.first_customers),
      first_amount: count(row.first_amount),
    };
  });

  const reconcile = reconcilePoolBands(bands, raw?.totals);
  const missing = bands.filter((band) => band.unconverted_customers == null).length;
  if (missing) {
    // 网关还没给分层未成交数：金额基数只能退化成该层全部客户数，池子金额会偏高。
    warnings.push(`网关未返回分层未成交客户数（${missing}/${bands.length} 层缺失），历史客户池金额按各层全部客户数估算，会偏高`);
  } else if (reconcile.consistent === false) {
    warnings.push(`分层未成交客户数之和 ${reconcile.bandTotal} 与总量 ${reconcile.totalsTotal} 不一致（差 ${reconcile.difference}），历史客户池金额不可信，暂不建议展示`);
    notes.push(`历史客户池对账失败：各层之和 ${reconcile.bandTotal} != 总量 ${reconcile.totalsTotal}`);
  }
  if (raw?.warning) warnings.push(String(raw.warning));

  return { value: { as_of_month: String(raw?.as_of_month ?? ''), data_cutoff_month: raw?.data_cutoff_month, bands }, warnings, notes, reconcile };
};

export type NormalizedCities = { value: CitiesResponse; warnings: string[]; notes: string[] };

export const normalizeCities = (raw: CitiesResponse & { warning?: string }): NormalizedCities => {
  const warnings: string[] = [];
  const notes: string[] = [];
  let unresolved = 0;
  const cities = (Array.isArray(raw?.cities) ? raw.cities : []).map((item) => {
    const row = item as { city?: string; customers?: number; dispatch_customers?: number; dispatches?: number; share?: number; top_projects?: string[] };
    const name = String(row.city ?? '城市待确认');
    // 旧字段名 customers 只作灰度兼容。
    const customers = count(row.dispatch_customers ?? row.customers);
    if (name === '城市待确认') unresolved += customers;
    // share 是 0–1 的小数（网关与工作台统一口径）。出现大于 1 的值说明对面还是旧版本，
    // 如实记一条说明，而不是悄悄除以 100——那样会把 100% 与 1% 的情况猜错。
    const share = count(row.share);
    if (share > 1) notes.push(`城市占比出现大于 1 的值（${name} ${share}），网关可能仍返回 0–100 的百分数`);
    return { city: name, dispatch_customers: customers, dispatches: count(row.dispatches), share, top_projects: row.top_projects ?? [] };
  });

  if (unresolved > 0) warnings.push(`${unresolved} 个派单客户的城市无法从承接机构确认，已归入「城市待确认」；城市仅供方向参考，不参与预估金额`);
  if (raw?.warning) warnings.push(String(raw.warning));

  return { value: { base_month: String(raw?.base_month ?? ''), cities, totals: raw?.totals }, warnings, notes };
};

export type GatewayDiagnostics = { warnings: string[]; notes: string[] };

const emptyDiagnostics = (): GatewayDiagnostics => ({ warnings: [], notes: [] });

/**
 * 生成快照时使用的取数客户端：与 `ForecastGatewayClient` 走同一套请求，
 * 只把返回体翻译成快照层认识的形状，并把差异记成诊断信息。
 *
 * `dataCutoffMonth` 是给回测用的默认截止月：构造时给定后，本次生成的所有队列与历史池请求
 * 都用它截断，这样回测复用同一条生成链路也不必改生成器本身。
 */
export class ForecastSnapshotClient extends ForecastGatewayClient {
  private readonly diagnostics = new Map<string, GatewayDiagnostics>();
  private readonly cohortTotals = new Map<string, number>();

  constructor(private readonly defaultDataCutoffMonth?: string) {
    super();
  }

  private collect(key: string, part: { warnings: string[]; notes: string[] }) {
    const current = this.diagnostics.get(key) ?? emptyDiagnostics();
    this.diagnostics.set(key, { warnings: [...current.warnings, ...part.warnings], notes: [...current.notes, ...part.notes] });
  }

  /** 某个品牌某个月取数时留下的诊断；页面可见的警示语与只给 CLI 的说明分开存。 */
  diagnosticsFor(brand: string, baseMonth: string): GatewayDiagnostics {
    return this.diagnostics.get(`${brand}:${baseMonth}`) ?? emptyDiagnostics();
  }

  /** 网关给出的基准月派单去重客户总数（数据库口径），CLI 用它做对账播报。 */
  dispatchCustomersTotalFor(brand: string, baseMonth: string): number | null {
    return this.cohortTotals.get(`${brand}:${baseMonth}`) ?? null;
  }

  override async cohorts(scope: GatewayScope, baseMonth: string, dataCutoffMonth?: string): Promise<CohortsResponse> {
    const cutoff = dataCutoffMonth ?? this.defaultDataCutoffMonth;
    const normalized = normalizeCohorts(await super.cohorts(scope, baseMonth, cutoff) as CohortsResponse & { warning?: string }, scope.brand, baseMonth);
    this.collect(`${scope.brand}:${baseMonth}`, normalized);
    this.cohortTotals.set(`${scope.brand}:${baseMonth}`, normalized.value.totals.dispatch_customers);
    return normalized.value;
  }

  override async pool(scope: GatewayScope, asOfMonth: string, dataCutoffMonth?: string): Promise<PoolResponse> {
    const cutoff = dataCutoffMonth ?? this.defaultDataCutoffMonth;
    const normalized = normalizePool(await super.pool(scope, asOfMonth, cutoff) as PoolResponse & { warning?: string }, scope.brand);
    this.collect(`${scope.brand}:${asOfMonth}`, normalized);
    return normalized.value;
  }

  override async cities(scope: GatewayScope, baseMonth: string): Promise<CitiesResponse> {
    const normalized = normalizeCities(await super.cities(scope, baseMonth) as CitiesResponse & { warning?: string });
    this.collect(`${scope.brand}:${baseMonth}`, normalized);
    return normalized.value;
  }
}
