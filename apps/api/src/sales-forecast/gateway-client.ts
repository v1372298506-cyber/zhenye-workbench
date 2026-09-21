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

/** 配对后的单项目结构：派单客户数来自 base_dispatch，成交参数来自 parameters。 */
export type RawProjectCohort = {
  project: string;
  dispatch_customers: number;
  lag1: CohortLagStats;
  lag2: CohortLagStats;
};

/** 单项目单 lag 的池化统计。mature_customers 是**历史累计**成熟样本，与基准月派单数无关。 */
export type CohortLagStats = {
  mature_customers: number;
  first_customers: number;
  first_amount: number;
  repeat_customers: number;
  repeat_amount: number;
};

export type CohortLagParameters = { project: string; lag1?: CohortLagStats | null; lag2?: CohortLagStats | null };

/**
 * 队列取数。**不再返回 `by_project`**：派单结构和成交参数是两个不同的人群，必须分开看。
 *
 * - `base_dispatch`：基准月各项目的派单客户数，**这是被乘数**，随基准月变化；
 * - `parameters`：池化全部已成熟历史队列得到的成交率/客单价，与被乘数无关
 *   （玻尿酸 lag1 可能有 3 万个成熟样本，而基准月只派了 4 千个客户）。
 *
 * 两者按 project 配对使用：`dispatch_customers × (first_customers/mature_customers) × (first_amount/first_customers)`。
 * 不要拿 base_dispatch 的数量去除 parameters 的分子——分子分母来自不同人群。
 */
export type CohortsResponse = {
  base_month: string;
  data_cutoff_month: string;
  base_dispatch: Array<{ project: string; dispatch_customers: number }>;
  parameters: CohortLagParameters[];
  /**
   * 品牌整体池化参数：与项目参数同池化、同成熟边界、同互斥拆桶，等于各项目之和。
   * 用来给「自身样本不足」的项目兜底，避免它们被从总额里扣掉（覆盖缺口）。
   */
  brand_parameters?: { lag1?: CohortLagStats | null; lag2?: CohortLagStats | null } | null;
  totals: {
    dispatch_customers: number;
    /** 覆盖率计数：项目自身参数达标的项目数（未含品牌整体回退）。 */
    projects_total?: number;
    projects_with_usable_lag1?: number;
    projects_with_usable_lag2?: number;
  };
  /**
   * 按 project 配对后的单项目结构（派单客户数取自 `base_dispatch`，成交参数取自 `parameters`）。
   * **网关不返回这个字段**：它由适配层 `normalizeCohorts` 组装，生成器直接消费，
   * 这样「配对」这件事只在一个地方发生，快照层不必知道网关拆成了两块。
   */
  by_project?: RawProjectCohort[];
};

/**
 * 历史待转化客户分层。
 *
 * `dispatch_customers` 是该层派单客户数（池子规模），`unconverted_customers` 是其中**尚未首次成交**
 * 的客户数——**金额基数用它**（规格 4.3：池子里只放未成交客户）。
 * 后一个字段网关可能还没上线，因此是可选的：缺失时由快照层退化并标注，不允许静默当成两者相等。
 */
export type PoolResponse = {
  as_of_month: string;
  data_cutoff_month?: string;
  bands: Array<{
    band: string;
    dispatch_customers: number;
    unconverted_customers?: number;
    mature_customers: number;
    first_customers: number;
    first_amount: number;
  }>;
  totals?: { dispatch_customers?: number; unconverted_customers?: number; mature_customers?: number };
};

/**
 * 全周期项目产值。回答的是「派到某个项目的人最终值多少钱」，供「该派哪些项目」的决策地图使用。
 *
 * 与 `CohortsResponse.parameters` 的口径差异必须分清：
 * - cohorts 拆 lag，只算派单后第 1、2 月的首次成交与复购 → 用于正向预测；
 * - lifetime 不拆 lag，算客户**全部**成交额 → 用于项目取舍。
 *
 * 两者都按「首次派单项目」让客户互斥，所以同一批客户在两个口径下会被归到同一个项目，
 * 但金额不同（lifetime 含第 3 个月及以后、含复购）。
 */
export type LifetimeProject = {
  project: string;
  dispatch_customers: number;
  converted_customers: number;
  /** 无样本时为 null，不是 0——0 会被页面读成「一分钱不值」。 */
  conversion_rate: number | null;
  amount: number;
  /** 人均产值 = amount / dispatch_customers。分母为 0 时为 null。 */
  per_capita: number | null;
};

export type LifetimeResponse = {
  data_cutoff_month: string;
  projects: LifetimeProject[];
  totals: { dispatch_customers: number; converted_customers: number; amount: number };
};

export type CitiesResponse = {
  base_month: string;
  cities: Array<{ city: string; dispatch_customers: number; dispatches?: number; share: number; top_projects?: string[] }>;
  totals?: { dispatch_customers?: number; cities?: number; unresolved_customers?: number };
};

/**
 * 渠道榜单。产品确认渠道之间不重叠（共管渠道不产生重复计算），
 * 因此按渠道排名，项目结构直接取自该渠道基准月的派单队列归因。
 */
export type ActualLag = { first_customers: number; first_amount: number; repeat_customers: number; repeat_amount: number };

/**
 * 某个基准月队列**后来实际发生**的成交（回测用）。
 *
 * `maturity` 必须检查：lag 不成熟时该块是 0，那是「数据还没走完」而不是「实际为零」。
 * 把未成熟的 0 当成实际值，会得到一条漂亮且完全错误的回测曲线。
 *
 * 注意 `totals` 里的 lag 只给首次成交两个字段（项目级才带复购），
 * 所以读总量时要按可选字段处理。
 */
export type ActualResponse = {
  base_month: string;
  observed_through?: string;
  maturity?: { lag1?: boolean; lag2?: boolean };
  by_project?: Array<{ project: string; dispatch_customers: number; lag1?: ActualLag | null; lag2?: ActualLag | null }>;
  totals?: { dispatch_customers?: number; lag1?: Partial<ActualLag> | null; lag2?: Partial<ActualLag> | null };
  warning?: string;
};

export type ChannelsResponse = {
  base_month: string;
  channels: Array<{
    channel_id: string;
    channel_name: string;
    rank: number;
    deal_amount: number;
    period_deal_amount: number;
    dispatch_customers: number;
    projects: Array<{ project: string; dispatch_customers: number; share: number }>;
  }>;
  totals?: { distinct_dispatch_customers?: number; channel_deal_total?: number };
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

  /** 不传就不出现在请求体里：网关据此走默认的数据截止月。 */
  private cutoffBody(dataCutoffMonth?: string) {
    return dataCutoffMonth ? { data_cutoff_month: dataCutoffMonth } : {};
  }

  /**
   * `dataCutoffMonth` 用于回测：把参数能看到的数据截到与基准月对齐的位置，
   * 避免预测窗口内的成交被参数提前看到（规格 10.1 禁止未来数据泄漏）。
   * 网关只接受不晚于「上一个完整月」的值，传更晚的会被直接拒绝而不是悄悄改成默认值。
   */
  cohorts(scope: GatewayScope, baseMonth: string, dataCutoffMonth?: string) {
    return this.post<CohortsResponse>('/v1/forecast-cohorts', { brand: scope.brand, base_month: baseMonth, ...this.cutoffBody(dataCutoffMonth), ...this.scopeBody(scope) });
  }

  pool(scope: GatewayScope, asOfMonth: string, dataCutoffMonth?: string) {
    return this.post<PoolResponse>('/v1/forecast-pool', { brand: scope.brand, as_of_month: asOfMonth, ...this.cutoffBody(dataCutoffMonth), ...this.scopeBody(scope) });
  }

  cities(scope: GatewayScope, baseMonth: string) {
    return this.post<CitiesResponse>('/v1/forecast-cities', { brand: scope.brand, base_month: baseMonth, ...this.scopeBody(scope) });
  }

  /**
   * 全周期项目产值。`dataCutoffMonth` 与 cohorts 同义：回测时把可见数据截到与基准月对齐，
   * 避免参数看到预测窗口内的成交。
   */
  lifetime(scope: GatewayScope, dataCutoffMonth?: string) {
    return this.post<LifetimeResponse>('/v1/forecast-lifetime', { brand: scope.brand, ...this.cutoffBody(dataCutoffMonth), ...this.scopeBody(scope) });
  }

  /**
   * 渠道榜单目前只有品牌口径（网关侧 `ForecastChannelsQuery` 不接受员工过滤），
   * 因此这里刻意不传 crm_employee_ids：传了也会被忽略，反而让人以为拿到的是团队口径。
   */
  channels(brand: GatewayScope['brand'], baseMonth: string, limit = 10) {
    return this.post<ChannelsResponse>('/v1/forecast-channels', { brand, base_month: baseMonth, limit });
  }

  /** 基准月队列后来实际发生的成交。只用于回测，不参与任何预测计算。 */
  actual(scope: GatewayScope, baseMonth: string) {
    return this.post<ActualResponse>('/v1/forecast-actual', { brand: scope.brand, base_month: baseMonth, ...this.scopeBody(scope) });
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
