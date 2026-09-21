/**
 * 成交预估的工作台接口（规格第 7、9 节）。
 *
 * 三条硬要求，每一条都在这里落地：
 *
 * 1. **品牌由服务端解析**：`resolveForecastBrand` 只从当前账号推导品牌，
 *    前端传的 brand 只是「用户选了哪个」。总超管必须显式选一个品牌，`ALL` 一律拒绝。
 * 2. **跨品牌统一 NOT_FOUND**：错误码本身不能泄露对方品牌有没有数据。
 * 3. **接口只读快照**：请求期间不访问 CRM 网关。网关的重型查询只发生在离线生成器里，
 *    页面读到的是生成器写下的按月快照；没有成功快照就如实说不可用，不返回伪造的 0。
 *
 * 控制器本身只负责「解析账号 → 读快照 → 交给纯函数组装」，金额与口径全部在
 * `forecast-view.ts` 里，便于脱离数据库和 HTTP 测试。
 */

import { Body, Controller, Get, Headers, Post, Query } from '@nestjs/common';
import { WorkbenchStore } from '../store';
import { defaultBaseMonth } from './gateway-client';
import {
  BRAND_TARGET,
  accuracyView,
  asSnapshotDocument,
  buildForecastView,
  buildSprintView,
  channelParamSummary,
  coverageView,
  formalTargetsFor,
  lagMaturityOf,
  latestPerTarget,
  memberTarget,
  normalizeOverrides,
  paramCoverageOf,
  poolView,
  predictionMonthsOf,
  structureView,
  targetForecastSummaryOf,
  lifetimeView,
  teamComparisonView,
  teamTarget,
  trialTargetView,
} from './forecast-view';
import type { BacktestRow, SnapshotDocument, SnapshotTarget, TargetForecastSummary, TargetView } from './forecast-view';
import type { GoalRow, BrandGoalRow } from './forecast-view';
import { brandLabels, canSeeMemberSnapshot, detailVisibleMembers, forecastScopeFor, resolveForecastBrand, scopedTeams } from './scope';
import type { ForecastBrand, ForecastScope, ScopeActor } from './scope';

type StoredTeam = { id: string; name?: string; brand?: string | null };

/** 回测行 → 视图行。覆盖率一并带上：页面要能并排显示「算得准不准」与「算了多少」。 */
const backtestRowsOf = (rows: Array<{ asOfMonth: string; targetMonth: string; lag: number; wape: number | null; amountBias: number | null; samples: number; baselineWape: number | null; coverage?: number | null }>): BacktestRow[] =>
  rows.map((row) => ({ asOfMonth: row.asOfMonth, targetMonth: row.targetMonth, lag: row.lag, wape: row.wape ?? null, amountBias: row.amountBias ?? null, samples: row.samples, baselineWape: row.baselineWape ?? null, coverage: row.coverage ?? null }));

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** 基准月格式校验：非法格式不猜，直接要求前端改。 */
const validMonth = (value: unknown): string | null => {
  const month = String(value ?? '').trim();
  return MONTH_PATTERN.test(month) ? month : null;
};

const iso = (value: Date | string | null | undefined): string | null => (value ? new Date(value).toISOString() : null);

type SnapshotState = {
  status: 'SUCCESS' | 'FAILED' | 'MISSING';
  available: boolean;
  stale: boolean;
  reason: string;
  error: string | null;
  generatedAt: string | null;
  durationMs: number | null;
  modelVersion: string | null;
  /** 快照里的基准月（数据实际是哪个月的）。 */
  baseMonth: string;
  /** 本次请求要的基准月；页面据此提示「这个月还没有快照」。 */
  requestedBaseMonth: string | null;
  /** 生成器最近一次尝试的基准月（可能已经失败）。 */
  latestAttemptBaseMonth: string | null;
  latestAttemptStatus: string | null;
  dataCutoffMonth: string;
  baseMonthSource: 'REQUESTED' | 'LATEST_AVAILABLE' | 'NONE';
  availableMonths: Array<{ baseMonth: string; status: string; modelVersion: string; dataCutoffMonth: string; generatedAt: string | null; error: string | null }>;
  document: SnapshotDocument | null;
  maturity: ReturnType<typeof lagMaturityOf> | null;
  paramCoverage: ReturnType<typeof paramCoverageOf> | null;
  warnings: string[];
};

@Controller('api/sales-forecast')
export class SalesForecastController {
  constructor(private readonly store: WorkbenchStore) {}

  /**
   * 当前账号。这里刻意**不做**「取不到就回退到某个成员」的兜底：
   * 成交预估带品牌范围，回退会让一个无效身份读到别人的范围。
   */
  private actorOf(id?: string): ScopeActor | null {
    const member = this.store.members.find((item) => item.id === id && item.active);
    return member ? { id: member.id, role: member.role, teamId: member.teamId ?? null } : null;
  }

  private get teams(): StoredTeam[] {
    return this.store.teams;
  }

  /**
   * 读快照状态。**只读本库**，不访问网关。
   * 默认取最近一次成功的月份；显式指定基准月时，即使那次生成失败也要如实返回失败状态与原因。
   */
  private async snapshotState(brand: ForecastBrand, requestedBaseMonth: string | null, target: SnapshotTarget = BRAND_TARGET): Promise<SnapshotState> {
    // 只读所选对象那一行：品牌级、团队级、成员级同表，不限定对象就会读到别人的数字。
    const index = await this.store.salesForecastSnapshotIndex({ brand, target });
    const availableMonths = index.map((row) => ({
      baseMonth: row.baseMonth,
      status: row.status,
      modelVersion: row.modelVersion,
      dataCutoffMonth: row.dataCutoffMonth,
      generatedAt: iso(row.generatedAt),
      error: row.error ?? null,
    }));
    const latestAttempt = availableMonths[0] ?? null;

    const successMonth = availableMonths.find((row) => row.status === 'SUCCESS')?.baseMonth ?? null;
    const chosen = requestedBaseMonth ?? successMonth ?? latestAttempt?.baseMonth ?? null;
    const row = chosen ? await this.store.latestSalesForecastSnapshot({ brand, baseMonth: chosen, target }) : null;
    const document = row ? asSnapshotDocument(row.payload) : null;
    const available = !!document && !!document.baseMonth && (document.projects.length > 0 || document.pool.totalCustomers > 0);

    const baseMonth = document?.baseMonth || row?.baseMonth || requestedBaseMonth || '';
    const stale = row?.status === 'FAILED' || (latestAttempt?.status === 'FAILED' && new Date(latestAttempt.generatedAt ?? 0).getTime() > new Date(row?.generatedAt ?? 0).getTime());

    let reason = '';
    if (!available) {
      if (!row) reason = '当前范围还没有生成过成交预估快照，页面不显示任何金额';
      else if (row.status === 'FAILED') reason = `最近一次生成失败：${row.error ?? '原因未记录'}；且没有可用的上一版快照`;
      else reason = requestedBaseMonth ? `${requestedBaseMonth} 没有快照，请换一个基准月` : '快照内容为空，暂不可用';
    } else if (stale) {
      reason = `最近一次生成失败，当前显示的是 ${baseMonth} 的成功快照`;
    }

    return {
      status: row ? (row.status === 'SUCCESS' ? 'SUCCESS' : 'FAILED') : 'MISSING',
      available,
      stale,
      reason,
      error: row?.error ?? null,
      generatedAt: iso(row?.generatedAt),
      durationMs: row?.durationMs ?? null,
      modelVersion: document?.modelVersion ?? row?.modelVersion ?? null,
      baseMonth: baseMonth || (requestedBaseMonth ?? ''),
      requestedBaseMonth,
      latestAttemptBaseMonth: latestAttempt?.baseMonth ?? null,
      latestAttemptStatus: latestAttempt?.status ?? null,
      dataCutoffMonth: document?.dataCutoffMonth ?? row?.dataCutoffMonth ?? '',
      baseMonthSource: requestedBaseMonth ? 'REQUESTED' : successMonth ? 'LATEST_AVAILABLE' : 'NONE',
      availableMonths,
      document: available ? document : null,
      maturity: available && baseMonth ? lagMaturityOf(baseMonth, document?.dataCutoffMonth ?? '') : null,
      paramCoverage: available && document ? paramCoverageOf(document) : null,
      warnings: document?.warnings ?? [],
    };
  }

  /**
   * 解析本次请求要看哪个对象。
   *
   * 显式选择时**每一步都重新校验权限**：团队要落在可见团队里，成员级按规格 7.4 只有本人
   * 与其组长能看（跨团队、跨品牌一律 NOT_FOUND，不泄露存在性）。
   * 没显式选择时，取当前账号范围内**最具体且已生成**的那一级：组员 → 本人 → 品牌；
   * 组长 → 本团队 → 品牌；超管/品牌超管 → 品牌。
   */
  private async resolveTarget(
    actor: ScopeActor,
    brand: ForecastBrand,
    requested: { targetType?: unknown; targetId?: unknown },
    available: Array<{ targetType: string; targetId: string; baseMonth: string; status: string }>,
  ): Promise<{ ok: true; target: SnapshotTarget; level: 'BRAND' | 'TEAM' | 'MEMBER'; source: 'REQUESTED' | 'DEFAULT' } | { ok: false; error: string }> {
    const scope = forecastScopeFor(actor, this.teams, brand);
    const hasSuccess = (targetType: string, targetId: string) => available.some((row) => row.targetType === targetType && row.targetId === targetId && row.status === 'SUCCESS');
    const requestedType = String(requested?.targetType ?? '').trim().toUpperCase();

    if (requestedType) {
      if (requestedType === 'BRAND') return { ok: true, target: BRAND_TARGET, level: 'BRAND', source: 'REQUESTED' };
      if (requestedType === 'TEAM') {
        const teamId = String(requested?.targetId ?? '');
        if (!scope.aggregateTeamIds.includes(teamId)) return { ok: false, error: 'NOT_FOUND' };
        return { ok: true, target: teamTarget(teamId), level: 'TEAM', source: 'REQUESTED' };
      }
      if (requestedType === 'MEMBER') {
        const member = this.store.members.find((item) => item.id === String(requested?.targetId ?? ''));
        if (!canSeeMemberSnapshot(actor, member)) return { ok: false, error: 'NOT_FOUND' };
        return { ok: true, target: memberTarget(member!.id), level: 'MEMBER', source: 'REQUESTED' };
      }
      return { ok: false, error: 'INVALID_TARGET' };
    }

    if (scope.level === 'SELF' && hasSuccess('MEMBER', actor.id)) return { ok: true, target: memberTarget(actor.id), level: 'MEMBER', source: 'DEFAULT' };
    if (scope.level === 'TEAM' && actor.teamId && hasSuccess('TEAM', actor.teamId)) return { ok: true, target: teamTarget(actor.teamId), level: 'TEAM', source: 'DEFAULT' };
    return { ok: true, target: BRAND_TARGET, level: 'BRAND', source: 'DEFAULT' };
  }

  /** 页面的「预测对象」选择器：只列出当前账号能看、且已经生成过的对象。 */
  private availableTargetOptions(actor: ScopeActor, brand: ForecastBrand, available: Array<{ targetType: string; targetId: string; baseMonth: string; status: string }>) {
    const scope = forecastScopeFor(actor, this.teams, brand);
    const succeeded = (targetType: string, targetId: string) => available.some((row) => row.targetType === targetType && row.targetId === targetId && row.status === 'SUCCESS');
    const options: Array<{ targetType: 'BRAND' | 'TEAM' | 'MEMBER'; targetId: string; label: string }> = [];
    if (succeeded('BRAND', '')) options.push({ targetType: 'BRAND', targetId: '', label: '当前范围汇总' });
    if (scope.level !== 'SELF') {
      for (const teamId of scope.aggregateTeamIds) {
        if (!succeeded('TEAM', teamId)) continue;
        const team = this.teams.find((item) => item.id === teamId);
        options.push({ targetType: 'TEAM', targetId: teamId, label: team?.name ?? teamId });
      }
    }
    for (const member of this.store.members) {
      // 成员级只给本人与其组长（规格 7.4）；别人的成员快照连「存在」都不该暴露
      if (canSeeMemberSnapshot(actor, member) && succeeded('MEMBER', member.id)) options.push({ targetType: 'MEMBER', targetId: member.id, label: member.name });
    }
    return options;
  }

  private formalTargets(brand: ForecastBrand, months: { lag1: string; lag2: string }, scope: ForecastScope, actorId: string, requested?: { month1?: unknown; month2?: unknown }): TargetView {
    return formalTargetsFor({
      goals: this.store.goals as GoalRow[],
      brandGoals: this.store.brandGoals as BrandGoalRow[],
      brand,
      months,
      scope,
      actorId,
      teamIdsInBrand: scopedTeams(this.teams, brand).map((team) => team.id),
      requested,
    });
  }

  private brandOptions(actor: ScopeActor, current: ForecastBrand) {
    // 品牌选项同样只列当前账号能看的品牌：总超管两个都能选但必须选一个，
    // 其他角色只有自己那一个，选项里不会出现另一个品牌。
    const own = resolveForecastBrand(actor, this.teams);
    const brands: ForecastBrand[] = actor.role === 'SUPER_ADMIN' ? ['ZHENYAN', 'YEMEI'] : own.ok ? [own.brand] : [];
    return {
      options: brands.map((brand) => ({ brand, label: actor.role === 'SUPER_ADMIN' ? brandLabels[brand] : '当前范围', current: brand === current })),
      requiresExplicitBrand: actor.role === 'SUPER_ADMIN',
    };
  }

  /** 模型状态：快照版本、生成时间、是否过期、参数覆盖与队列成熟度。 */
  private modelPayload(state: SnapshotState) {
    return {
      status: state.status,
      available: state.available,
      stale: state.stale,
      reason: state.reason,
      error: state.error,
      modelVersion: state.modelVersion,
      baseMonth: state.baseMonth,
      requestedBaseMonth: state.requestedBaseMonth,
      baseMonthSource: state.baseMonthSource,
      dataCutoffMonth: state.dataCutoffMonth,
      generatedAt: state.generatedAt,
      durationMs: state.durationMs,
      latestAttempt: { baseMonth: state.latestAttemptBaseMonth, status: state.latestAttemptStatus },
      availableMonths: state.availableMonths,
      maturity: state.maturity,
      paramCoverage: state.paramCoverage,
      warnings: state.warnings,
    };
  }

  /** GET /sales-forecast/context：权限范围、完整月份、正式目标、项目结构、历史池与模型状态。 */
  @Get('context')
  async context(
    @Headers('x-demo-user') id?: string,
    @Query('brand') brand?: string,
    @Query('baseMonth') baseMonth?: string,
    @Query('targetType') targetType?: string,
    @Query('targetId') targetId?: string,
  ) {
    const actor = this.actorOf(id);
    const resolved = resolveForecastBrand(actor, this.teams, brand);
    if (!resolved.ok) return { error: resolved.error };
    if (baseMonth != null && baseMonth !== '' && !validMonth(baseMonth)) return { error: 'INVALID_BASE_MONTH' };

    const available = await this.store.salesForecastSnapshotTargets(resolved.brand);
    const selection = await this.resolveTarget(actor as ScopeActor, resolved.brand, { targetType, targetId }, available);
    if (!selection.ok) return { error: selection.error };

    const state = await this.snapshotState(resolved.brand, validMonth(baseMonth), selection.target);
    const scope = forecastScopeFor(actor as ScopeActor, this.teams, resolved.brand);
    const months = predictionMonthsOf(state.baseMonth || defaultBaseMonth());
    const levelLabels = { BRAND: '当前范围汇总', TEAM: '团队', MEMBER: '成员本人' } as const;

    return {
      brand: resolved.brand,
      brandLabel: actor?.role === 'SUPER_ADMIN' ? brandLabels[resolved.brand] : '当前范围',
      brandSource: resolved.source,
      brandOptions: this.brandOptions(actor as ScopeActor, resolved.brand),
      baseMonth: state.baseMonth,
      defaultBaseMonth: defaultBaseMonth(),
      baseMonthSource: state.baseMonthSource,
      // 这次数字是哪个对象的：页面「预测对象」区域据此回显，不能只按账号范围猜
      target: { targetType: selection.target.targetType, targetId: selection.target.targetId, level: selection.level, source: selection.source, label: levelLabels[selection.level] },
      scope: {
        level: scope.level,
        teamId: scope.teamId,
        teamName: scope.teamName,
        teamIds: scope.aggregateTeamIds,
        detailTeamIds: scope.detailTeamIds,
        visibleTeamCount: scope.aggregateTeamIds.length,
        visibleMemberCount: detailVisibleMembers(actor as ScopeActor, this.store.members, this.teams, resolved.brand).length,
        // 如实反映这一份数字的口径：有团队/成员快照时就不再是品牌汇总
        dataLevel: selection.level,
        dataLevelNote: selection.level === 'BRAND'
          ? '当前展示的是范围汇总口径；如果本账号范围内已有团队/成员快照，可按对象查看'
          : `当前展示的是${levelLabels[selection.level]}口径的快照`,
        targetOptions: this.availableTargetOptions(actor as ScopeActor, resolved.brand, available),
      },
      model: this.modelPayload(state),
      targets: {
        months,
        formal: this.formalTargets(resolved.brand, months, scope, (actor as ScopeActor).id),
      },
      // 结构、池子都来自同一份快照，没有快照时为 null，由页面显示不可用而不是 0。
      structure: state.document ? structureView(state.document) : null,
      pool: state.document ? poolView(state.document.pool) : null,
      // 全周期项目产值：供「该派哪些项目」的试算器使用，与 baseMonth 无关，
      // 所以放在 context 而不是 simulate——改基准月不必重新取它。
      lifetime: state.document ? lifetimeView(state.document) : null,
      notes: [
        '金额是历史成熟样本的期望值，不是保证成交金额',
        '城市与历史客户池只作方向参考，历史池金额不计入基准月派单队列的客观预估',
        '项目试算用的「人均产值」是全周期口径（含第 3 个月及以后、含复购），与上面按月的预估口径不同，两者不可互相换算',
      ],
    };
  }

  /** GET /sales-forecast/templates：同品牌渠道榜单与项目结构（渠道榜随快照一起固化）。 */
  @Get('templates')
  async templates(@Headers('x-demo-user') id?: string, @Query('brand') brand?: string, @Query('baseMonth') baseMonth?: string) {
    const actor = this.actorOf(id);
    const resolved = resolveForecastBrand(actor, this.teams, brand);
    if (!resolved.ok) return { error: resolved.error };
    if (baseMonth != null && baseMonth !== '' && !validMonth(baseMonth)) return { error: 'INVALID_BASE_MONTH' };

    const state = await this.snapshotState(resolved.brand, validMonth(baseMonth));
    const channels = state.document?.channels ?? [];

    return {
      brand: resolved.brand,
      brandLabel: actor?.role === 'SUPER_ADMIN' ? brandLabels[resolved.brand] : '当前范围',
      baseMonth: state.baseMonth,
      model: { status: state.status, stale: state.stale, modelVersion: state.modelVersion, dataCutoffMonth: state.dataCutoffMonth, generatedAt: state.generatedAt },
      available: channels.length > 0,
      reason: channels.length ? '' : '快照里还没有渠道榜单：生成快照时会一并写入，或当前范围本期没有可排名的渠道',
      // 模板必须带参数来源：渠道榜只有结构，成交参数统一来自品牌同项目。
      channels: state.document ? channels.map((channel) => ({ ...channel, paramSources: channelParamSummary(state.document as SnapshotDocument, channel) })) : channels,
      cities: state.document?.cities ?? [],
      notes: [
        '渠道榜单按当前范围累计成交金额排名，项目结构取自基准月派单队列归因',
        '冲刺潜力复制的是该渠道的客户结构，不是客观预估',
        '城市仅供方向参考，不参与预估金额',
      ],
    };
  }

  /** POST /sales-forecast/simulate：当前结构客观预估、渠道冲刺潜力与目标缺口。 */
  @Post('simulate')
  async simulate(@Headers('x-demo-user') id?: string, @Body() body: any = {}) {
    const actor = this.actorOf(id);
    const resolved = resolveForecastBrand(actor, this.teams, body?.brand);
    if (!resolved.ok) return { error: resolved.error };
    if (body?.baseMonth != null && body.baseMonth !== '' && !validMonth(body.baseMonth)) return { error: 'INVALID_BASE_MONTH' };

    for (const key of ['target', 'trialTarget'] as const) {
      const raw = body?.[key];
      if (raw != null && raw !== '' && (!Number.isFinite(Number(raw)) || Number(raw) < 0)) return { error: 'INVALID_TARGET' };
    }

    const available = await this.store.salesForecastSnapshotTargets(resolved.brand);
    const selection = await this.resolveTarget(actor as ScopeActor, resolved.brand, { targetType: body?.targetType, targetId: body?.targetId }, available);
    if (!selection.ok) return { error: selection.error };

    const state = await this.snapshotState(resolved.brand, validMonth(body?.baseMonth), selection.target);
    if (!state.document) return { error: 'SNAPSHOT_NOT_AVAILABLE', reason: state.reason };

    const document = state.document;
    // 没有派单结构时不给金额：此时「0」会被读成「预估为零」，而事实是这一期没有可用结构。
    if (!document.projects.length) {
      return { error: 'SNAPSHOT_NOT_AVAILABLE', reason: '快照里没有派单项目结构（基准月可能没有可用派单，或关键数据缺失），不给出金额' };
    }
    const overrides = normalizeOverrides(body?.projectOverrides, document.projects.map((item) => item.project));
    if (!overrides.ok) return { error: overrides.error };

    const scope = forecastScopeFor(actor as ScopeActor, this.teams, resolved.brand);
    const current = buildForecastView(document, overrides.value);
    // 渠道冲刺始终按**快照里的**派单客户总量分配，避免和项目人数试算互相叠加。
    const baselineCustomers = document.projects.reduce((sum, item) => sum + item.dispatchCustomers, 0);
    const channelId = body?.channelId == null || body.channelId === '' ? null : String(body.channelId);
    const channel = channelId ? (document.channels ?? []).find((item) => item.channelId === channelId) ?? null : null;
    if (channelId && !channel) return { error: 'NOT_FOUND' };

    const sprint = channel ? buildSprintView(document, channel, baselineCustomers) : null;
    const formal = this.formalTargets(resolved.brand, current.months, scope, (actor as ScopeActor).id, { month1: body?.target, month2: body?.target });
    const trial = trialTargetView(body?.trialTarget);

    // 可信度来自本库的回测结果（不是网关查询）：没有回测记录时返回「可信度待确认」，
    // 而不是把未知当成准确，也不是伪造一个 0。
    const backtests = await this.store.salesForecastBacktests({ brand: resolved.brand, take: 60 });
    const accuracy = accuracyView(backtestRowsOf(backtests), { modelVersions: [...new Set(backtests.map((row) => row.modelVersion))] });

    return {
      brand: resolved.brand,
      brandLabel: actor?.role === 'SUPER_ADMIN' ? brandLabels[resolved.brand] : '当前范围',
      baseMonth: state.baseMonth,
      months: current.months,
      target: { targetType: selection.target.targetType, targetId: selection.target.targetId, level: selection.level, source: selection.source },
      scope: { level: scope.level, teamId: scope.teamId, teamName: scope.teamName, detailTeamIds: scope.detailTeamIds },
      model: this.modelPayload(state),
      current,
      channel: sprint,
      targets: { formal, trial, note: '正式目标来自目标管理，试算目标只用于本次比较，两者都不会被写回' },
      coverage: {
        // 首屏用「两月含复购总潜力」对比两个月目标之和（targetGap 内部保证不会拿两个月金额比单月目标）；
        // 首次成交单独一档，避免把复购当成新派单产出。
        total: {
          formal: coverageView(current.lag1.totalAmount, current.lag2.totalAmount, formal),
          trial: coverageView(current.lag1.totalAmount, current.lag2.totalAmount, trial),
        },
        firstOnly: {
          formal: coverageView(current.lag1.firstAmount, current.lag2.firstAmount, formal),
          trial: coverageView(current.lag1.firstAmount, current.lag2.firstAmount, trial),
        },
        sprint: sprint
          ? {
              formal: coverageView(sprint.lag1.totalAmount, sprint.lag2.totalAmount, formal),
              trial: coverageView(sprint.lag1.totalAmount, sprint.lag2.totalAmount, trial),
            }
          : null,
      },
      // 回测只在品牌级跑过：把品牌级的准确率标签直接贴到团队/成员数字上，
      // 就是「标签覆盖不了它标注的东西」。这里如实降级为待确认并说明。
      confidence: selection.level === 'BRAND'
        ? accuracy.confidence
        : {
            ...accuracy.confidence,
            provisional: true,
            note: `回测只在品牌级做过：这个等级描述的是品牌模型的准确率，不能当作${selection.level === 'TEAM' ? '该团队' : '该成员'}自己预估的准确率。成员级样本通常远小于品牌级，多数项目会回退到品牌整体参数（页面按来源层级标明）。`,
          },
      notes: [
        ...current.notes,
        ...(sprint?.notes ?? []),
        '模拟只读快照，不写回 CRM，也不修改正式目标',
      ],
    };
  }

  /** GET /sales-forecast/team-comparison：同品牌团队聚合差异。 */
  @Get('team-comparison')
  async teamComparison(@Headers('x-demo-user') id?: string, @Query('brand') brand?: string, @Query('baseMonth') baseMonth?: string) {
    const actor = this.actorOf(id);
    const resolved = resolveForecastBrand(actor, this.teams, brand);
    if (!resolved.ok) return { error: resolved.error };
    if (baseMonth != null && baseMonth !== '' && !validMonth(baseMonth)) return { error: 'INVALID_BASE_MONTH' };

    const state = await this.snapshotState(resolved.brand, validMonth(baseMonth));
    const scope = forecastScopeFor(actor as ScopeActor, this.teams, resolved.brand);
    const teams = scopedTeams(this.teams, resolved.brand);
    const months = predictionMonthsOf(state.baseMonth || defaultBaseMonth());

    const memberCounts: Record<string, number> = {};
    for (const team of teams) {
      // 只数人数，不返回成员明细：其他团队的成员身份本身就在范围之外。
      memberCounts[team.id] = this.store.members.filter((member) => member.teamId === team.id && member.active && member.employmentStatus !== 'LEFT').length;
    }
    const targets: Record<string, TargetView> = {};
    for (const team of teams) {
      targets[team.id] = this.formalTargets(resolved.brand, months, { ...scope, level: 'TEAM', teamId: team.id }, (actor as ScopeActor).id);
    }

    // 团队级数字只来自团队级快照行（由生成器按团队单独取数写入）。
    // 还没有生成过的团队留空，页面显示「未生成」——不拿品牌数字拆算，也不做等比估计。
    // 按当前基准月取团队快照：不同月的数字放在一起比，差异会来自月份而不是团队
    const teamRows = await this.store.salesForecastSnapshotsOfType({ brand: resolved.brand, targetType: 'TEAM', baseMonth: state.baseMonth || undefined });
    const latestTeamRow = latestPerTarget(teamRows);
    const teamForecasts: Record<string, TargetForecastSummary | null> = {};
    for (const team of teams) {
      const row = latestTeamRow.get(`TEAM:${team.id}`);
      teamForecasts[team.id] = row ? targetForecastSummaryOf(row) : null;
    }

    const current = state.document ? buildForecastView(state.document) : null;
    const view = teamComparisonView({
      brand: resolved.brand,
      actor: actor as ScopeActor,
      scope,
      teams,
      memberCounts,
      targets,
      teamForecasts,
      brandAggregate: state.document && current
        ? {
            baseMonth: state.baseMonth,
            dataCutoffMonth: state.dataCutoffMonth,
            dispatchCustomers: state.document.projects.reduce((sum, item) => sum + item.dispatchCustomers, 0),
            lag1Month: current.months.lag1,
            lag2Month: current.months.lag2,
            lag1TotalAmount: current.lag1.totalAmount,
            lag2TotalAmount: current.lag2.totalAmount,
          }
        : null,
    });

    return { ...view, months, model: { status: state.status, stale: state.stale, modelVersion: state.modelVersion, generatedAt: state.generatedAt } };
  }

  /** GET /sales-forecast/accuracy：模型版本与滚动回测结果。没有数据时返回空并说明。 */
  @Get('accuracy')
  async accuracy(@Headers('x-demo-user') id?: string, @Query('brand') brand?: string, @Query('modelVersion') modelVersion?: string) {
    const actor = this.actorOf(id);
    const resolved = resolveForecastBrand(actor, this.teams, brand);
    if (!resolved.ok) return { error: resolved.error };

    const rows = await this.store.salesForecastBacktests({ brand: resolved.brand, modelVersion: modelVersion || undefined });
    const view = accuracyView(backtestRowsOf(rows), { modelVersions: [...new Set(rows.map((row) => row.modelVersion))] });

    return {
      brand: resolved.brand,
      brandLabel: actor?.role === 'SUPER_ADMIN' ? brandLabels[resolved.brand] : '当前范围',
      modelVersion: modelVersion || null,
      ...view,
    };
  }
}
