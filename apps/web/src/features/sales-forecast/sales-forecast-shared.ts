import dayjs from 'dayjs';
import type {
  ForecastConfidenceLevel,
  ForecastCurrentView,
  ForecastLineLag,
  ForecastParentGroup,
  ForecastParamSource,
  ForecastSimulation,
  ForecastTargetView,
} from '../../types';

/**
 * 成交预估 V2 的共用文案与格式化。
 *
 * 三条规则在这里集中实现，避免各组件各写一份：
 * 1. **错误码一律翻成中文**：`api()` 在服务端返回 `{error:'CODE'}` 时抛出以 CODE 为 message
 *    的错误，用户不该看到 `BRAND_REQUIRED` 这种字样。
 * 2. **算不出就说算不出**：金额 null 不等于 0，格式化函数把 null 显示成原因，绝不显示 0。
 * 3. **每个金额都带免责说明**：见 ForecastAmount 组件，这里只提供文案常量。
 */

/** 金额下方必须出现的免责说明（规格 7.2）。这是本功能最容易被误用的地方。 */
export const EXPECTATION_NOTE = '期望值，不是保证成交金额';

/** 城市相关说明（规格 5）。 */
export const CITY_NOTE = '城市仅供方向参考，不参与预估金额';

/** 试算相关说明（规格 7.3）：模拟数据不得与真实数字混在一起。 */
export const SIMULATION_NOTE = '模拟数据：只读快照试算，不写回 CRM，也不修改正式目标';

export const confidenceLabels: Record<ForecastConfidenceLevel, string> = {
  RELIABLE: '可作为目标管理参考',
  DIRECTIONAL: '仅用于判断项目结构方向',
  INSUFFICIENT: '证据不足，不展示具体金额',
};

export const confidenceColors: Record<ForecastConfidenceLevel, string> = {
  RELIABLE: 'green',
  DIRECTIONAL: 'gold',
  INSUFFICIENT: 'red',
};

/** 等级短名，用在窄标签里。 */
export const confidenceShortLabels: Record<ForecastConfidenceLevel, string> = {
  RELIABLE: '可信',
  DIRECTIONAL: '仅方向参考',
  INSUFFICIENT: '证据不足',
};

export const paramSourceLabels: Record<ForecastParamSource | 'UNRESOLVED', string> = {
  PERSONAL: '个人参数',
  TOP10_POOL: 'Top10整体回退',
  BRAND: '品牌项目回退',
  UNRESOLVED: '无可用参数',
};

export const parentGroupLabels: Record<ForecastParentGroup, string> = {
  三大项: '三大项',
  微整注射: '微整注射',
  其他: '其他',
};

export const scopeLevelLabels: Record<string, string> = {
  SELF: '本人',
  TEAM: '本团队',
  BRAND: '本品牌',
  SELECTED_BRAND: '所选品牌',
};

export const snapshotStatusLabels: Record<string, string> = {
  SUCCESS: '已生成',
  FAILED: '生成失败',
  MISSING: '尚未生成',
};

/**
 * 错误码 → 中文文案。覆盖规格与实现里所有会出现的码：
 * 任务书列出的 8 个，加上 `api.ts` / `forecast-view.ts` / `scope.ts` 实际会返回的那些。
 */
const errorMessages: Record<string, string> = {
  BRAND_REQUIRED: '请先选择品牌：总超管必须明确选一个品牌，两个品牌的数据不会合并计算。',
  INVALID_BRAND: '品牌参数不正确：只能查看自己权限范围内的品牌。',
  FORBIDDEN: '当前账号没有成交预估权限，请联系超管开通 DATA_CENTER 权限。',
  NOT_FOUND: '没有找到对应的数据：它可能不属于当前品牌（品牌之间互相隔离，不返回对方是否存在）。',
  GATEWAY_UNAVAILABLE: 'CRM 数据网关暂时不可用，页面不会显示猜测的数字，请稍后重试或联系数据同事。',
  SNAPSHOT_NOT_GENERATED: '该月模型尚未生成：生成任务还没有产出这个基准月的快照，请换一个基准月或等待生成完成。',
  SNAPSHOT_FAILED: '该月模型生成失败：请查看失败原因，或换用上一个成功快照的月份。',
  INVALID_MONTH: '基准月格式不正确，请选择完整月份（如 2026-08）。',
  INVALID_BASE_MONTH: '基准月格式不正确，请选择完整月份（如 2026-08）。',
  SNAPSHOT_NOT_AVAILABLE: '该品牌还没有可用的成交预估快照。快照里没有派单结构时不给金额，也不会用 0 冒充预估。',
  UNAUTHENTICATED: '登录状态已失效，请重新登录后再打开成交预估。',
  OUTSIDE_SCOPE: '这个对象不在你的权限范围内，只能查看本人 / 本团队 / 本品牌的数据。',
  INVALID_TARGET: '目标金额必须是不小于 0 的数字，请检查后重新填写。',
  INVALID_PROJECT_OVERRIDES: '项目人数试算值不合法：请填写不小于 0 的数字。',
  UNKNOWN_PROJECT: '试算里出现了快照中没有的项目名，本次试算被拒绝（避免悄悄少算一块）。请刷新页面后重试。',
};

export const forecastErrorText = (error: unknown, fallback = '操作没有成功，请稍后重试。') => {
  const code = error instanceof Error ? error.message : '';
  if (!code) return fallback;
  if (errorMessages[code]) return errorMessages[code];
  if (code.includes('请求失败')) return '系统暂时无法完成这次请求，请检查网络后重试。';
  return fallback;
};

/** 接口报错时优先显示服务端给的原因，没有就翻错误码。 */
export const forecastFailureText = (error: unknown, reason?: string | null, fallback?: string) => {
  const code = error instanceof Error ? error.message : '';
  if (code === 'SNAPSHOT_NOT_AVAILABLE' && reason) return `${errorMessages.SNAPSHOT_NOT_AVAILABLE}（服务端说明：${reason}）`;
  return forecastErrorText(error, fallback);
};

const moneyFormatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const exactFormatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
const decimalFormatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });

/**
 * 金额统一用「万」显示；小于 1 万时改用「元」。
 * 否则 872 元会被显示成「0.1 万」，把一个小额参数放大成看起来像万的数字。
 * 没有金额时返回 null，由调用方决定怎么说，绝不返回 0。
 */
export const moneyText = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return null;
  if (Math.abs(value) < 10000) return `${exactFormatter.format(Math.round(value))} 元`;
  return `${moneyFormatter.format(value / 10000)} 万`;
};

/** 精确到元的写法，用于客单价这种需要看细节的地方。 */
export const yuanText = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return null;
  return `${exactFormatter.format(Math.round(value))} 元`;
};

export const countText = (value: number | null | undefined) => (value == null || !Number.isFinite(value) ? '—' : `${exactFormatter.format(value)} 人`);

/** 不带「人」的计数：回测样本是「点」不是人，套用 countText 会读成人数。 */
export const numberText = (value: number | null | undefined) => (value == null || !Number.isFinite(value) ? '—' : exactFormatter.format(value));

/** 占比：null 显示成「—」，不显示 0%。 */
export const shareText = (value: number | null | undefined) => (value == null || !Number.isFinite(value) ? '—' : `${(value * 100).toFixed(1)}%`);

/** 成交率与偏差这类比率，保留两位。 */
export const rateText = (value: number | null | undefined) => (value == null || !Number.isFinite(value) ? '—' : `${(value * 100).toFixed(2)}%`);

/** 带正负号的比率，用于缺口与偏差。 */
export const signedRateText = (value: number | null | undefined) => (value == null || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : ''}${(value * 100).toFixed(2)}%`);

export const percentText = (value: number | null | undefined, digits = 1) => (value == null || !Number.isFinite(value) ? '—' : `${value.toFixed(digits)}%`);

export const monthLabel = (value: string | null | undefined) => (value ? dayjs(`${value}-01`).format('YYYY年M月') : '—');

export const dateTimeText = (value: string | null | undefined) => (value ? dayjs(value).format('YYYY-MM-DD HH:mm') : '—');

export const dateText = (value: string | null | undefined) => (value ? dayjs(value).format('YYYY-MM-DD') : '—');

export const baseMonthSourceLabels: Record<string, string> = {
  REQUESTED: '你选择的月份',
  LATEST_AVAILABLE: '最近一次成功生成的月份',
  NONE: '还没有可用月份',
};

/** 该 lag 的队列是否已经完整走完；未成熟时参数不代表最终结果。 */
export const maturityText = (mature: boolean | undefined) => (mature == null ? '成熟度未知' : mature ? '队列已完整走完' : '队列尚未走完，参数还会变化');

/** 参数来源标签，null 统一显示成「无可用参数」。 */
export const sourceLabel = (source: ForecastParamSource | null | undefined) => (source ? paramSourceLabels[source] : paramSourceLabels.UNRESOLVED);

export type LineLagKey = 'lag1' | 'lag2';

export const lagOf = (line: { lag1: ForecastLineLag; lag2: ForecastLineLag }, lag: LineLagKey) => line[lag];

/**
 * 单项目「每派单客户价值」：首次成交 + 复购的期望金额。
 * 规格 7.3 的「派单客户价值」和「优先补哪些项目」都由它排序；
 * 任一 lag 参数不可用时返回 null——不能把缺参数的项目当成价值为 0。
 */
export const customerValueOf = (line: ForecastCurrentView['lines'][number]): number | null => {
  let total = 0;
  for (const lag of ['lag1', 'lag2'] as LineLagKey[]) {
    const { params } = line[lag];
    if (!params.usable || params.firstRate == null || params.firstTicket == null) return null;
    total += params.firstRate * params.firstTicket;
    if (params.repeatRate != null && params.repeatTicket != null) total += params.repeatRate * params.repeatTicket;
  }
  return total;
};

/**
 * 成交周期参考：用两个预测月的「新增首次成交客户数」判断首次成交主要落在第 1 月还是第 2 月。
 * 两个月的量级接近时不下「主要发生在某个月」的结论——样本相当的时候这么说是在编故事。
 */
export const dealCycleHint = (line: ForecastCurrentView['lines'][number]) => {
  const first = line.lag1.params;
  const second = line.lag2.params;
  if (!first.usable || !second.usable || first.firstRate == null || second.firstRate == null) return '参数不足，无法判断成交周期';
  const firstCount = first.firstRate * first.matureCustomers;
  const secondCount = second.firstRate * second.matureCustomers;
  const total = firstCount + secondCount;
  if (total <= 0) return '历史样本里两个预测月都没有首次成交';
  const detail = `第 1 月 ${rateText(first.firstRate)} / 第 2 月新增 ${rateText(second.firstRate)}`;
  if (Math.abs(firstCount - secondCount) / total < 0.1) return `两个预测月的新增首次成交接近（${detail}）`;
  return firstCount > secondCount
    ? `首次成交主要发生在派单后第 1 月（${detail}）`
    : `首次成交更多发生在派单后第 2 月（${detail}）`;
};

/** 覆盖率对应的目标来源说明；trial 没有 month1/month2 之外的来源字段。 */
export const targetSourceText = (target: ForecastTargetView | null | undefined) => (target ? target.sourceLabel : '目标管理中还没有这两个月的成交目标');

/**
 * 目标反推（规格 7.3）：只用可用且样本达标的项目。
 * 反推口径写成显式公式，页面会把公式一起显示出来，避免被当成承诺：
 *   需要增加的派单客户 ≈ 缺口金额 ÷ 当前结构的加权平均每派单客户价值
 */
export type TargetReversePlan = {
  /** 当前结构里参数齐全、可用于反推的项目数。 */
  usableProjects: number;
  skippedProjects: number;
  /** 按派单客户数加权的平均每客户价值。 */
  averageValue: number | null;
  /** 缺口金额（正式目标优先，其次试算目标）。 */
  gapAmount: number | null;
  gapSource: 'FORMAL' | 'TRIAL' | null;
  /** 补足缺口需要的派单客户数；缺口已补足或无法计算时为 null。 */
  extraCustomers: number | null;
  /** 优先补的项目：按每派单客户价值从高到低。 */
  priorities: Array<{ project: string; value: number; gapCustomers: number; gapAmount: number }>;
};

export const buildTargetReversePlan = (input: {
  current: ForecastCurrentView;
  gapTotal: number | null;
  gapSource: 'FORMAL' | 'TRIAL' | null;
  limit?: number;
}): TargetReversePlan => {
  const valued = input.current.lines
    .map((line) => ({ line, value: customerValueOf(line) }))
    .filter((item): item is { line: ForecastCurrentView['lines'][number]; value: number } => item.value != null && item.value > 0 && item.line.dispatchCustomers > 0);

  const usableCustomers = valued.reduce((sum, item) => sum + item.line.dispatchCustomers, 0);
  const averageValue = usableCustomers > 0 ? valued.reduce((sum, item) => sum + item.value * item.line.dispatchCustomers, 0) / usableCustomers : null;
  const gapAmount = input.gapTotal != null && input.gapTotal > 0 ? input.gapTotal : null;
  const extraCustomers = gapAmount != null && averageValue != null && averageValue > 0 ? Math.ceil(gapAmount / averageValue) : null;

  const priorities = [...valued]
    .sort((left, right) => right.value - left.value)
    .slice(0, input.limit ?? 3)
    .map((item) => ({
      project: item.line.project,
      value: item.value,
      // 若缺口全部由这一个项目补齐需要多少人：这是「优先补哪些项目」的可比口径。
      gapCustomers: gapAmount != null ? Math.ceil(gapAmount / item.value) : 0,
      gapAmount: gapAmount ?? 0,
    }));

  return {
    usableProjects: valued.length,
    skippedProjects: input.current.lines.length - valued.length,
    averageValue,
    gapAmount,
    gapSource: gapAmount != null ? input.gapSource : null,
    extraCustomers,
    priorities,
  };
};

/** 试算里出现过的项目数：用于提示「本次是模拟数据」。 */
export const overrideCount = (overrides: Record<string, number>) => Object.keys(overrides).length;

/** 服务端返回的是模拟结果时，页面上必须挂上模拟标识。 */
export const isSimulated = (simulation: ForecastSimulation | undefined) => !!simulation?.current.overridden;
