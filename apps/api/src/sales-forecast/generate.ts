/**
 * 离线快照生成器（规格第 8 节）。
 *
 * 按月跑一次，把网关的重型聚合查询结果固化成快照；页面只读快照，
 * 不在用户打开页面时扫描历史——这既是性能设计，也是把「查询会不会压垮分析库」
 * 从每次请求里挪到一次可控的离线任务里的关键。
 *
 * 设计上刻意**不做部分成功**：任何一段失败就整份标记失败并保留上一版快照，
 * 页面显示过期状态。半份快照比没有快照更危险——数字看起来是新的，实际缺了一角。
 */

import { randomUUID } from 'node:crypto';
import { buildSnapshot, coverageInputFrom, MODEL_VERSION, reconcileSnapshot } from './snapshot';
import type { SnapshotPayload } from './snapshot';
import { ForecastGatewayClient } from './gateway-client';
import type { ForecastGatewayError } from './gateway-client';

const AGE_BAND_LABELS: Record<string, string> = {
  D0_30: '0—30 天',
  D31_60: '31—60 天',
  D61_90: '61—90 天',
  D91_180: '91—180 天',
  D181_365: '181—365 天',
  D365_PLUS: '365 天以上（沉睡客户）',
};

export type GenerateResult =
  | { status: 'SUCCESS'; payload: SnapshotPayload; durationMs: number }
  | { status: 'FAILED'; error: string; durationMs: number };

export type SnapshotWriter = (input: {
  id: string;
  brand: string;
  baseMonth: string;
  dataCutoffMonth: string;
  modelVersion: string;
  status: 'SUCCESS' | 'FAILED';
  error: string | null;
  payload: unknown;
  durationMs: number;
}) => Promise<unknown>;

/**
 * 生成一个品牌的快照。
 *
 * 顺序刻意如此：先取队列（决定基准月与数据截止月），再取其余三块。
 * 队列是主干——它失败，快照就没有意义，其余不必再查。
 */
export const generateSnapshot = async (input: {
  brand: 'ZHENYAN' | 'YEMEI';
  baseMonth: string;
  client?: ForecastGatewayClient;
  write: SnapshotWriter;
  /** 团队/成员维度生成时传入，品牌级生成留空。 */
  crmEmployeeIds?: string[];
}): Promise<GenerateResult> => {
  const startedAt = Date.now();
  const client = input.client ?? new ForecastGatewayClient();
  const scope = { brand: input.brand, crmEmployeeIds: input.crmEmployeeIds };
  const id = randomUUID();

  const fail = async (error: string): Promise<GenerateResult> => {
    const durationMs = Date.now() - startedAt;
    // 失败也要落一条记录：页面据此显示「上次生成失败」，而不是悄悄用旧数据。
    await input.write({
      id,
      brand: input.brand,
      baseMonth: input.baseMonth,
      dataCutoffMonth: input.baseMonth,
      modelVersion: MODEL_VERSION,
      status: 'FAILED',
      error,
      payload: {},
      durationMs,
    });
    return { status: 'FAILED', error, durationMs };
  };

  try {
    const cohorts = await client.cohorts(scope, input.baseMonth);
    const dataCutoffMonth = cohorts.data_cutoff_month;
    if (!dataCutoffMonth) return fail('网关未返回数据截止月，无法判定队列成熟度');

    // 对账不通过就不生成：规格 3.2 明确「否则该次模型结果不可发布」。
    const draft = buildSnapshot({
      brand: input.brand,
      baseMonth: cohorts.base_month ?? input.baseMonth,
      dataCutoffMonth,
      projects: cohorts.by_project ?? [],
      pool: [],
      poolLabels: AGE_BAND_LABELS,
      cities: [],
      brandParameters: cohorts.brand_parameters,
      coverage: coverageInputFrom(cohorts.totals),
    });
    const reconcile = reconcileSnapshot(draft, cohorts.totals?.dispatch_customers ?? 0);
    if (!reconcile.consistent) {
      return fail(
        `派单客户对不上账：各项目之和 ${reconcile.projectTotal}，派单去重总数 ${reconcile.dispatchCustomersTotal}，差 ${reconcile.difference}`,
      );
    }

    // 其余几块并行取，任一块失败都让整份失败。
    const [pool, cities, lifetime] = await Promise.all([
      client.pool(scope, input.baseMonth), client.cities(scope, input.baseMonth), client.lifetime(scope),
    ]);

    const payload = buildSnapshot({
      brand: input.brand,
      baseMonth: draft.baseMonth,
      dataCutoffMonth,
      projects: cohorts.by_project ?? [],
      pool: pool.bands ?? [],
      poolLabels: AGE_BAND_LABELS,
      cities: (cities.cities ?? []).map((item) => ({
        city: item.city,
        dispatchCustomers: item.dispatch_customers,
        share: item.share,
        topProjects: item.top_projects ?? [],
      })),
      brandParameters: cohorts.brand_parameters,
      coverage: coverageInputFrom(cohorts.totals),
      // 全周期产值用于项目取舍，不参与 lag 预测。取不到就不写进 payload，
      // 页面据此显示「该部分不可用」——不要用 lag 参数凑一个替代值。
      lifetime: lifetime.projects ?? [],
    });

    const durationMs = Date.now() - startedAt;
    await input.write({
      id,
      brand: input.brand,
      baseMonth: payload.baseMonth,
      dataCutoffMonth,
      modelVersion: MODEL_VERSION,
      status: 'SUCCESS',
      error: null,
      payload,
      durationMs,
    });
    return { status: 'SUCCESS', payload, durationMs };
  } catch (error) {
    const gatewayError = error as ForecastGatewayError;
    const detail = gatewayError?.endpoint ? `${gatewayError.endpoint}（HTTP ${gatewayError.status ?? '网络异常'}）${gatewayError.detail}` : String(error);
    return fail(detail.slice(0, 300));
  }
};

/** 由 CLI 调用：两个品牌各生成一份，互不影响。 */
export const generateAllBrands = async (input: { baseMonth: string; write: SnapshotWriter; client?: ForecastGatewayClient }): Promise<Record<string, GenerateResult>> => {
  const results: Record<string, GenerateResult> = {};
  for (const brand of ['ZHENYAN', 'YEMEI'] as const) {
    results[brand] = await generateSnapshot({ ...input, brand });
  }
  return results;
};
