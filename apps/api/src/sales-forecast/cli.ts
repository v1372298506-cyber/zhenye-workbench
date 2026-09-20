/**
 * 成交预估快照生成器 CLI（规格第 8、11 节）。
 *
 *     node apps/api/dist/sales-forecast-cli.js [--base-month 2026-06] [--brand ZHENYAN]
 *
 * 为什么必须是离线 CLI 而不是接口：队列与历史池是跨月大范围扫描，网关为此调过
 * 并发读槽与超时；页面请求里做这件事等于把分析库的压力交给用户点击频率。
 * 生成器把结果固化成按月快照，接口只读快照。
 *
 * 输出只到「品牌 / 基准月 / 项目数 / 耗时 / 对账结果」这一层，**不打印任何客户级数据**。
 */

import { WorkbenchStore } from '../store';
import { BacktestGatewayClient, formatSummary, parseBacktestRange, runBacktest } from './backtest-runner';
import type { BacktestDataSource } from './backtest-runner';
import { GENERATION_TARGET_TYPES, planGenerationJobs } from './generate-plan';
import type { GenerationTargetType } from './generate-plan';
import { BRAND_TARGET, asSnapshotDocument, channelRowsFrom } from './forecast-view';
import type { SnapshotDocument, SnapshotTarget } from './forecast-view';
import { defaultBaseMonth } from './gateway-client';
import { ForecastSnapshotClient } from './gateway-normalize';
import { generateSnapshot } from './generate';
import type { GenerateResult, SnapshotWriter } from './generate';
import { MODEL_VERSION, reconcileSnapshot } from './snapshot';
import type { SnapshotPayload } from './snapshot';
import type { ForecastBrand } from './scope';

/** 渠道榜写入快照的条数上限；网关自身上限 20，页面只需要前几名。 */
export const CHANNEL_LIMIT = 10;

export const usage = () => [
  '用法：',
  '  node apps/api/dist/sales-forecast-cli.js [--base-month 2026-06] [--brand ZHENYAN] [--targets BRAND,TEAM,MEMBER]',
  '  node apps/api/dist/sales-forecast-cli.js generate --brand ZHENYAN --targets BRAND,TEAM,MEMBER',
  '  node apps/api/dist/sales-forecast-cli.js backtest [--from 2025-08] [--to 2026-06] [--brand ZHENYAN]',
  '  targets 默认只生成 BRAND；TEAM/MEMBER 是显式开关（成员级按人取数，175 人约 5—6 分钟）。',
].join('\n');

export type CliOptions = { baseMonth: string; brands: ForecastBrand[]; targets: GenerationTargetType[] };
export type BacktestCliOptions = { from: string | null; to: string | null; brands: ForecastBrand[] };

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const BRANDS: ForecastBrand[] = ['ZHENYAN', 'YEMEI'];

/**
 * 参数解析。默认基准月是**上一个完整自然月**（规格第 2 节：不使用本月未结算的派单结构）。
 * 不接受 `ALL`：两个品牌的历史数据、模型与标杆必须分别生成，混算会破坏品牌隔离。
 */
export const parseArgs = (argv: string[]): { ok: true; options: CliOptions } | { ok: false; error: string } => {
  let baseMonth = '';
  let brand: ForecastBrand | null = null;
  let targets: GenerationTargetType[] = ['BRAND'];
  // 允许显式写 `generate`：与不带子命令完全等价，只是更像子命令的用法
  const tokens = argv[0] === 'generate' ? argv.slice(1) : argv;

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const [flag, inline] = token.includes('=') ? [token.slice(0, token.indexOf('=')), token.slice(token.indexOf('=') + 1)] : [token, null];
    const next = () => inline ?? tokens[++index];

    if (flag === '--base-month' || flag === '--baseMonth') {
      const value = String(next() ?? '').trim();
      if (!MONTH_PATTERN.test(value)) return { ok: false, error: `基准月格式应为 2026-06，收到「${value}」` };
      baseMonth = value;
    } else if (flag === '--brand') {
      const value = String(next() ?? '').trim().toUpperCase();
      if (value === 'ALL') return { ok: false, error: '不接受 ALL：帧颜与野美必须分别生成，不能混算' };
      if (!BRANDS.includes(value as ForecastBrand)) return { ok: false, error: `品牌只能是 ZHENYAN 或 YEMEI，收到「${value}」` };
      brand = value as ForecastBrand;
    } else if (flag === '--targets') {
      const values = String(next() ?? '').split(',').map((item) => item.trim().toUpperCase()).filter(Boolean);
      if (!values.length) return { ok: false, error: '--targets 不能为空，例如 --targets BRAND,TEAM,MEMBER' };
      const unknown = values.filter((value) => !GENERATION_TARGET_TYPES.includes(value as GenerationTargetType));
      if (unknown.length) return { ok: false, error: `未知的生成对象「${unknown.join('、')}」，只能是 ${GENERATION_TARGET_TYPES.join(' / ')}` };
      // 去重并保持 品牌 → 团队 → 成员 的固定顺序（中断时先落地覆盖面最大的）
      targets = GENERATION_TARGET_TYPES.filter((type) => values.includes(type));
    } else if (flag === '--help' || flag === '-h') {
      return { ok: false, error: '' };
    } else {
      return { ok: false, error: `未知参数「${token}」` };
    }
  }

  return { ok: true, options: { baseMonth: baseMonth || defaultBaseMonth(), brands: brand ? [brand] : [...BRANDS], targets } };
};

/** `backtest` 子命令的参数解析；区间缺省交给 defaultBacktestRange 推导。 */
export const parseBacktestArgs = (argv: string[]): { ok: true; options: BacktestCliOptions } | { ok: false; error: string } => {
  let from: string | null = null;
  let to: string | null = null;
  let brand: ForecastBrand | null = null;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const [flag, inline] = token.includes('=') ? [token.slice(0, token.indexOf('=')), token.slice(token.indexOf('=') + 1)] : [token, null];
    const next = () => inline ?? argv[++index];

    if (flag === '--from' || flag === '--to') {
      const value = String(next() ?? '').trim();
      if (!MONTH_PATTERN.test(value)) return { ok: false, error: `月份格式应为 2026-06，收到「${value}」` };
      if (flag === '--from') from = value; else to = value;
    } else if (flag === '--brand') {
      const value = String(next() ?? '').trim().toUpperCase();
      if (value === 'ALL') return { ok: false, error: '不接受 ALL：两个品牌的历史数据必须分别回测' };
      if (!BRANDS.includes(value as ForecastBrand)) return { ok: false, error: `品牌只能是 ZHENYAN 或 YEMEI，收到「${value}」` };
      brand = value as ForecastBrand;
    } else if (flag === '--help' || flag === '-h') {
      return { ok: false, error: '' };
    } else {
      return { ok: false, error: `未知参数「${token}」` };
    }
  }

  return { ok: true, options: { from, to, brands: brand ? [brand] : [...BRANDS] } };
};

/**
 * 快照写入器。
 *
 * 三个关键决定：
 * 1. **成功时把渠道榜一并写进快照**：模板接口只读快照，不在请求时回查网关；
 * 2. **失败时不抹掉上一版**：同一个对象同一个基准月只有一行，直接写空 payload 会把
 *    上一个成功快照覆盖掉，页面就再没有可回退的数据。因此失败记录会把上一份成功 payload
 *    带下来并标记 FAILED——页面据此同时显示「上次生成失败」和上一版数字（规格第 8 节）；
 * 3. **对象维度由调用方给定**：一次生成只针对一个对象（品牌 / 团队 / 成员），
 *    写入器按该对象落行，品牌级与团队级互不覆盖。当前 CLI 只生成品牌级。
 */
export const createSnapshotWriter = (input: { store: WorkbenchStore; client: ForecastSnapshotClient; log: (line: string) => void; target?: SnapshotTarget }): SnapshotWriter => {
  const target = input.target ?? BRAND_TARGET;
  return async (record) => {
    if (record.status === 'FAILED') {
      const previous = await input.store.lastSuccessfulSalesForecastSnapshot({ brand: record.brand, target });
      const carried = previous ? asSnapshotDocument(previous.payload) : null;
      const payload: SnapshotDocument | Record<string, never> = carried && carried.baseMonth
        ? { ...carried, warnings: [...carried.warnings, `本次生成失败：${record.error ?? '原因未记录'}`] }
        : {};
      await input.store.upsertSalesForecastSnapshot({ ...record, dataCutoffMonth: previous?.dataCutoffMonth ?? record.baseMonth, payload, target });
      input.log(`  已写入 FAILED 记录${carried?.baseMonth ? `，保留 ${carried.baseMonth} 的上一版快照` : ''}`);
      return;
    }

    const payload = record.payload as SnapshotPayload;
    // 渠道榜只有品牌口径（网关的渠道端点不接受员工过滤），团队/成员级快照不带渠道模板。
    const channels = target.targetType === 'BRAND' ? await input.client.channels(record.brand as ForecastBrand, record.baseMonth, CHANNEL_LIMIT) : null;
    const diagnostics = input.client.diagnosticsFor(record.brand, record.baseMonth);
    const document: SnapshotDocument = {
      ...payload,
      // 渠道结构必须与快照同源同月；写在同一份 payload 里，页面读的就是同一批数据。
      channels: channels ? channelRowsFrom(channels.channels) : undefined,
      warnings: [...payload.warnings, ...diagnostics.warnings],
    };
    await input.store.upsertSalesForecastSnapshot({ ...record, payload: document, target });
  };
};

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} 秒`;

const reportSummary = (brand: ForecastBrand, baseMonth: string, result: Extract<GenerateResult, { status: 'SUCCESS' }>, client: ForecastSnapshotClient, log: (line: string) => void) => {
  const label = brand === 'ZHENYAN' ? '帧颜' : '野美';
  const payload = result.payload;
  const dispatchCustomers = payload.projects.reduce((sum, item) => sum + item.dispatchCustomers, 0);
  const total = client.dispatchCustomersTotalFor(brand, baseMonth);
  const reconcile = reconcileSnapshot(payload, total ?? dispatchCustomers);
  const usableLag = (lag: 'lag1' | 'lag2') => payload.projects.filter((item) => item[lag].usable).length;

  log(`${label}（${brand}）`);
  log(`  基准月：${payload.baseMonth}；数据截止：${payload.dataCutoffMonth || '（网关未返回）'}；模型版本 ${payload.modelVersion}`);
  log(`  项目数：${payload.projects.length}；派单去重客户：${dispatchCustomers}`);
  log(`  对账：各项目之和 ${reconcile.projectTotal} ${reconcile.consistent ? '==' : '!='} 网关派单去重总数 ${reconcile.dispatchCustomersTotal}${reconcile.consistent ? '（通过）' : `（差 ${reconcile.difference}，本次不应发布）`}`);
  log(`  参数可用项目：第 1 月 ${usableLag('lag1')}/${payload.projects.length}，第 2 月 ${usableLag('lag2')}/${payload.projects.length}`);
  if (payload.projects.some((item) => !item.lag1.usable)) log('  提示：有项目的第 1 月参数样本不足（池化历史队列里样本不够），这些项目不给金额、也不会被当成 0，页面会显示派单结构并说明缺哪些项目');
  log(`  历史客户池分层：${payload.pool.bands.length} 层，共 ${payload.pool.totalCustomers} 人${payload.pool.unresolvedBands.length ? `（${payload.pool.unresolvedBands.length} 层缺参数）` : ''}`);
  log(`  耗时：${seconds(result.durationMs)}`);
  if (payload.warnings.length) log(`  数据质量提示 ${payload.warnings.length} 条：${payload.warnings.join('；')}`);
};

/**
 * 回测子命令（规格 10.1）。
 *
 * 串行执行，逐月打进度：网关只有 3 个并发读槽，回测每月要打 3 次
 * （预测队列与实际成交各一次），并发只会撞限流。
 * 输出只到聚合层，不打印任何客户级数据。
 */
export const runBacktestCommand = async (
  argv: string[],
  dependencies?: { store?: WorkbenchStore; source?: BacktestDataSource; log?: (line: string) => void },
): Promise<number> => {
  const log = dependencies?.log ?? ((line: string) => process.stdout.write(`${line}\n`));
  const parsed = parseBacktestArgs(argv);
  if (!parsed.ok) {
    if (parsed.error) log(`参数错误：${parsed.error}`);
    log(usage());
    return 2;
  }

  const cutoffMonth = defaultBaseMonth();
  const range = parseBacktestRange({ from: parsed.options.from ?? undefined, to: parsed.options.to ?? undefined, cutoffMonth });
  if (!range.ok) {
    log(`参数错误：${range.error}`);
    log(usage());
    return 2;
  }

  const { brands } = parsed.options;
  log(`成交预估滚动回测：模型 ${MODEL_VERSION}，品牌 ${brands.join('、')}，基准月 ${range.from} ~ ${range.to}（${range.months.length} 个月，数据截止 ${cutoffMonth}）`);
  log('预测口径：cohorts(base_month = M, data_cutoff_month = M)，只使用当时已成熟的队列；实际口径：/v1/forecast-actual，且该 lag 必须 mature');
  log('基线：品牌整体池化人均成交金额（Σ(首次成交+复购) ÷ Σ成熟样本）× 基准月派单客户数；模型是逐项目的，基线只有一条品牌平均，两者必须不同才有对照意义');

  const store = dependencies?.store ?? new WorkbenchStore();
  const source = dependencies?.source ?? new BacktestGatewayClient();
  let failures = 0;

  try {
    const result = await runBacktest({
      brands,
      months: range.months,
      source,
      log,
      write: (record) => store.upsertSalesForecastBacktest(record),
    });

    // 预测取数留下的警示语（例如整月没有成熟样本）单独播报，避免混在进度里被忽略。
    if (source instanceof BacktestGatewayClient) {
      const notes = result.timeline.flatMap((item) => source.warningsFor(item.brand, item.baseMonth).map((warning) => `${item.brand} ${item.baseMonth}：${warning}`));
      for (const note of [...new Set(notes)]) log(`  取数提示 ${note}`);
    }

    log('');
    log('汇总（WAPE 越小越好；金额偏差为正表示高估）：');
    const summary = formatSummary(result.summary);
    if (summary.length) summary.forEach((line) => log(line));
    else log('  没有可评分的点：所选区间内没有成熟的队列或没有可用预测');

    if (result.skipped.length) {
      const reasons = [...new Set(result.skipped.map((item) => item.reason))];
      log(`跳过 ${result.skipped.length} 个点：${reasons.join('；')}`);
      for (const item of result.skipped.slice(0, 5)) log(`  · ${item.brand} ${item.baseMonth} lag=${item.lag}：${item.reason}`);
      if (result.skipped.length > 5) log(`  · 其余 ${result.skipped.length - 5} 条同类跳过未逐条列出`);
    }
    if (result.failures.length) {
      failures += result.failures.length;
      log(`有 ${result.failures.length} 个基准月取数失败（已跳过，其余月份照常汇总）：`);
      for (const item of result.failures.slice(0, 5)) log(`  · ${item.brand} ${item.baseMonth}：${item.reason}`);
      log('  重跑这一段即可补齐：已写入的行按唯一键幂等，不会产生重复或翻倍。');
    }
    log(`已写入 SalesForecastBacktest：${result.records.length} 条（按品牌/模型/基准月/目标月/lag 幂等，重跑不会翻倍）`);
  } catch (error) {
    failures += 1;
    log(`回测异常终止：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await store.disconnect().catch(() => undefined);
  }

  return failures ? 1 : 0;
};

/** CLI 主流程。返回进程退出码：全部品牌成功为 0，任一失败为 1，参数错误为 2。 */
export const main = async (argv: string[], dependencies?: { store?: WorkbenchStore; client?: ForecastSnapshotClient; source?: BacktestDataSource; log?: (line: string) => void }): Promise<number> => {
  const log = dependencies?.log ?? ((line: string) => process.stdout.write(`${line}\n`));
  // 子命令：`backtest` 走回测，`generate` 是生成（与不带子命令等价，只是写起来更清楚）；
  // 没有子命令时保持原来的快照生成行为。
  if (argv[0] === 'backtest') return runBacktestCommand(argv.slice(1), dependencies);
  const parsed = parseArgs(argv);
  if (!parsed.ok) {
    if (parsed.error) log(`参数错误：${parsed.error}`);
    log(usage());
    return 2;
  }

  const { baseMonth, brands, targets } = parsed.options;
  log(`成交预估快照生成：基准月 ${baseMonth}，品牌 ${brands.join('、')}，对象 ${targets.join('、')}`);
  log(targets.length > 1
    ? '对象维度各自取数：成员级按人调用，串行执行、可随时中断（已写入的对象按唯一键幂等，重跑补齐）。'
    : '数据来源为 CRM 数据网关（只读，限流路径内）；生成期间逐一调用队列、历史池、城市与渠道榜。');

  const store = dependencies?.store ?? new WorkbenchStore();
  const client = dependencies?.client ?? new ForecastSnapshotClient();
  let failures = 0;
  let succeededCount = 0;
  let skippedCount = 0;
  const failedTargets: string[] = [];

  try {
    // 只有需要团队/成员时才读名册：默认的品牌级生成不碰成员表。
    const roster = targets.every((type) => type === 'BRAND') ? { teams: [], members: [] } : await store.salesForecastRoster();
    const plan = planGenerationJobs({ brands, teams: roster.teams, members: roster.members, targets });
    if (!plan.jobs.length) {
      log(targets.length === 1 && targets[0] === 'BRAND'
        ? '没有需要生成的品牌对象'
        : `没有可生成的对象：${plan.skipped.length} 个被跳过（见下）`);
    }
    skippedCount = plan.skipped.length;
    log(`计划生成 ${plan.jobs.length} 个对象${plan.skipped.length ? `，跳过 ${plan.skipped.length} 个` : ''}`);

    let index = 0;
    for (const job of plan.jobs) {
      index += 1;
      const prefix = `[${index}/${plan.jobs.length}] ${job.targetType} ${job.label}`;
      try {
        const write = createSnapshotWriter({ store, client, log: () => undefined, target: job.target });
        const result = await generateSnapshot({ brand: job.brand, baseMonth, write, client, crmEmployeeIds: job.crmEmployeeIds });
        if (result.status === 'FAILED') {
          failures += 1;
          failedTargets.push(`${job.targetType} ${job.label}（${job.targetId || job.brand}）`);
          log(`${prefix}：失败——${result.error}`);
          continue;
        }
        succeededCount += 1;
        const payload = result.payload;
        const usable = (lag: 'lag1' | 'lag2') => payload.projects.filter((item) => item[lag].usable).length;
        log(`${prefix}：项目 ${payload.projects.length}，第 1 月参数可用 ${usable('lag1')}/${payload.projects.length}，耗时 ${seconds(result.durationMs)}`);
        // 品牌级才打详细对账；否则 175 行成员输出会把关键信息淹掉
        if (job.targetType === 'BRAND') reportSummary(job.brand, baseMonth, result, client, log);
      } catch (error) {
        // 单个对象失败不中断整批：写入器或数据库的偶发异常只影响这一个对象
        failures += 1;
        failedTargets.push(`${job.targetType} ${job.label}（${job.targetId || job.brand}）`);
        log(`${prefix}：异常——${error instanceof Error ? error.message : String(error)}`);
      }
    }

    if (plan.skipped.length) {
      log(`跳过 ${plan.skipped.length} 个对象（未生成空快照）：`);
      for (const item of plan.skipped.slice(0, 10)) log(`  · ${item.targetType} ${item.label}（${item.targetId}）：${item.reason}`);
      if (plan.skipped.length > 10) log(`  · 其余 ${plan.skipped.length - 10} 个同类跳过未逐条列出`);
    }
  } catch (error) {
    // 这里兜住的是生成流程之外的异常（例如数据库连不上）；生成器内部失败已由它自己落库。
    failures += 1;
    log(`生成过程异常终止：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await store.disconnect().catch(() => undefined);
  }

  log(`完成：成功 ${succeededCount}，失败 ${failures}${skippedCount ? `，跳过 ${skippedCount}` : ''}`);
  if (failures) {
    log(`失败 ${failures} 个对象：`);
    for (const target of failedTargets) log(`  · ${target}`);
    log('  已成功的对象不受影响；重跑同一命令即可补齐（按对象+基准月+模型版本幂等）。');
  }
  return failures ? 1 : 0;
};

/* istanbul ignore next -- 直接执行时的入口，测试调用 main() 不会走到这里 */
if (require.main === module) {
  void main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
