/**
 * 成交预估的网关取数层。
 *
 * 与既有 `apps/api/src/crm-gateway.ts` 分开：那个文件服务现有页面，改动它会波及
 * 一整片已经上线的报表；这里只服务成交预估，读写边界清晰，也便于日后单独调整。
 *
 * 三条约定：
 * - 只走工作台 API → CRM 网关这条路，不直连 CRM 数据库（契约文档第 1 节）。
 * - 缓存**只用于同一次生成**内的去重；跨次生成的复用由快照承担，
 *   否则会把过期数据当作新数据。
 * - 网关返回的任何一个端点失败，都不要用 0 顶替——交给调用方决定是整份失败还是跳过。
 */

export type GatewayScope = { brand: 'ZHENYAN' | 'YEMEI'; crmEmployeeIds?: string[] };

export class ForecastGatewayError extends Error {
  constructor(readonly endpoint: string, readonly status: number | null, readonly detail: string) {
    super(`${endpoint} 取数失败：${detail}`);
  }
}

export type RawProjectCohort = {
  project: string;
  dispatch_customers: number;
  lag1: { mature_customers: number; first_customers: number; first_amount: number; repeat_customers: number; repeat_amount: number };
  lag2: { mature_customers: number; first_customers: number; first_amount: number; repeat_customers: number; repeat_amount: number };
};

export type CohortsResponse = {
  base_month: string;
  data_cutoff_month: string;
  by_project: RawProjectCohort[];
  totals: { dispatch_customers: number };
};

export type PoolResponse = {
  as_of_month: string;
  bands: Array<{ band: string; customers: number; mature_customers: number; first_customers: number; first_amount: number }>;
};

export type CitiesResponse = {
  base_month: string;
  cities: Array<{ city: string; dispatch_customers: number; share: number; top_projects?: string[] }>;
  totals?: { distinct_dispatch_customers?: number };
};

export type Top10Response = {
  base_month: string;
  owners: Array<{
    crm_user_id: string;
    rank: number;
    owned_channels: number;
    deal_amount: number;
    dispatch_customers: number;
    projects: Array<{ project: string; dispatch_customers: number; share: number }>;
  }>;
};

export class ForecastGatewayClient {
  private readonly url = (process.env.CRM_GATEWAY_URL ?? '').replace(/\/$/, '');
  private readonly token = process.env.CRM_GATEWAY_TOKEN ?? '';
  private readonly timeoutMs = Math.max(20_000, Number(process.env.CRM_GATEWAY_TIMEOUT_MS ?? 20_000));

  get configured(): boolean {
    return !!this.url && !!this.token;
  }

  private async post<T>(endpoint: string, body: Record<string, unknown>): Promise<T> {
    if (!this.configured) throw new ForecastGatewayError(endpoint, null, '网关未配置');
    let response: Response;
    try {
      response = await fetch(`${this.url}${endpoint}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      // 网络层失败与业务失败要分开：前者可重试，后者要人看。
      throw new ForecastGatewayError(endpoint, null, error instanceof Error ? error.message : '未知错误');
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new ForecastGatewayError(endpoint, response.status, text.slice(0, 200) || `HTTP ${response.status}`);
    }
    const payload = (await response.json()) as T & { error?: string };
    // 网关以 {error} 表达业务失败，这里不能当成正常结果往下走。
    if (payload && typeof payload === 'object' && 'error' in payload && payload.error) {
      throw new ForecastGatewayError(endpoint, response.status, String(payload.error));
    }
    return payload;
  }

  private scopeBody(scope: GatewayScope) {
    return scope.crmEmployeeIds?.length ? { crm_employee_ids: scope.crmEmployeeIds } : {};
  }

  cohorts(scope: GatewayScope, baseMonth: string) {
    return this.post<CohortsResponse>('/v1/forecast-cohorts', { brand: scope.brand, base_month: baseMonth, ...this.scopeBody(scope) });
  }

  pool(scope: GatewayScope, asOfMonth: string) {
    return this.post<PoolResponse>('/v1/forecast-pool', { brand: scope.brand, as_of_month: asOfMonth, ...this.scopeBody(scope) });
  }

  cities(scope: GatewayScope, baseMonth: string) {
    return this.post<CitiesResponse>('/v1/forecast-cities', { brand: scope.brand, base_month: baseMonth, ...this.scopeBody(scope) });
  }

  top10(scope: GatewayScope, baseMonth: string, limit = 10) {
    return this.post<Top10Response>('/v1/forecast-top10', { brand: scope.brand, base_month: baseMonth, limit, ...this.scopeBody(scope) });
  }
}

/**
 * 基准月默认取**上一个完整自然月**（规格第 2 节）。
 * 用上海时区判定，避免跨时区把当月当成完整月。
 */
export const defaultBaseMonth = (now: Date = new Date()): string => {
  const [year, month] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit' })
    .format(now)
    .slice(0, 7)
    .split('-')
    .map(Number);
  const previous = new Date(Date.UTC(year, month - 2, 1));
  return `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, '0')}`;
};
