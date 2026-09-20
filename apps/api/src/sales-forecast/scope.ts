/**
 * 成交预估的品牌解析与范围判定（规格第 1、4 节，第 9 节末尾）。
 *
 * 这里全部是纯函数，**品牌只从当前账号推导，绝不采信前端传值**。
 * 四种角色对应四种范围：
 *
 * - 组员：只看本人；
 * - 组长：本团队，以及**同品牌其他团队的聚合值**（不能看别组成员明细）；
 * - 品牌超管：本品牌；
 * - 总超管：一次必须显式选一个品牌，`ALL` 一律拒绝——两个品牌的历史数据、模型和
 *   标杆必须彼此独立，任何形式的混算都会让「品牌隔离」这条硬要求失效。
 *
 * 跨品牌一律返回 `NOT_FOUND` 而不是 `FORBIDDEN`：错误码本身不能泄露对方品牌有没有数据，
 * 否则试错几次就能探出另一个品牌的存在与规模。
 */

import { adminBrand, isGlobalAdmin } from '../access-scope';
import { brandForMember, brandForTeam } from '../crm-brand-scope';

export type ForecastBrand = 'ZHENYAN' | 'YEMEI';
export type ScopeActor = { id: string; role: string; teamId: string | null };
export type ScopeTeam = { id: string; name?: string; brand?: string | null };
export type ScopeMember = { id: string; teamId: string | null; role: string; active?: boolean; employmentStatus?: string };

export const FORECAST_BRANDS: ForecastBrand[] = ['ZHENYAN', 'YEMEI'];

export const brandLabels: Record<ForecastBrand, string> = { ZHENYAN: '帧颜', YEMEI: '野美' };

export type BrandError = 'UNAUTHENTICATED' | 'BRAND_REQUIRED' | 'INVALID_BRAND' | 'NOT_FOUND' | 'OUTSIDE_SCOPE';

export type BrandResolution =
  | { ok: true; brand: ForecastBrand; source: 'REQUESTED' | 'ACCOUNT' | 'TEAM' }
  | { ok: false; error: BrandError };

const isForecastBrand = (value: string): value is ForecastBrand => value === 'ZHENYAN' || value === 'YEMEI';

/**
 * 服务端品牌解析。`requested` 只是「用户选了哪个」，能不能用由账号权限决定。
 * 组员与组长不传也永远拿不到别的品牌：他们的品牌来自所在团队。
 */
export const resolveForecastBrand = (actor: ScopeActor | null, teams: ScopeTeam[], requested?: string | null): BrandResolution => {
  if (!actor) return { ok: false, error: 'UNAUTHENTICATED' };
  const asked = String(requested ?? '').trim().toUpperCase();

  if (isGlobalAdmin(actor)) {
    // 总超管没有自己的品牌，必须由请求显式指定一个；缺失与 ALL 是两回事，分别报错。
    if (!asked) return { ok: false, error: 'BRAND_REQUIRED' };
    if (!isForecastBrand(asked)) return { ok: false, error: 'INVALID_BRAND' };
    return { ok: true, brand: asked, source: 'REQUESTED' };
  }

  const account = adminBrand(actor);
  // 组员/组长必须挂在团队上才能确定品牌；没有团队时不能默认落到某个品牌。
  const own = account ?? (actor.teamId ? brandForMember(teams, { teamId: actor.teamId }) : null);
  if (!own) return { ok: false, error: 'OUTSIDE_SCOPE' };
  if (asked && asked !== own) return { ok: false, error: 'NOT_FOUND' };
  return { ok: true, brand: own, source: account ? 'ACCOUNT' : 'TEAM' };
};

/** 品牌下的全部团队。范围与品牌绑定，避免把两个品牌的团队混在一起比较。 */
export const scopedTeams = <T extends ScopeTeam>(teams: T[], brand: ForecastBrand): T[] => teams.filter((team) => (team.brand ?? 'ZHENYAN') === brand);

export type ForecastScope = {
  level: 'SELF' | 'TEAM' | 'BRAND' | 'SELECTED_BRAND';
  teamId: string | null;
  teamName: string | null;
  /** 可看成员明细的团队。 */
  detailTeamIds: string[];
  /** 可看聚合值的团队（含只能看汇总的其他团队）。 */
  aggregateTeamIds: string[];
  /** 总超管是否必须显式选品牌，前端据此强制选择。 */
  requiresExplicitBrand: boolean;
};

/**
 * 当前账号在某个品牌下的可见范围。
 * 注意 `aggregateTeamIds` 与 `detailTeamIds` 是两个集合：
 * 组长能看同品牌其他团队的汇总，但那个团队不在 detailTeamIds 里。
 */
export const forecastScopeFor = (actor: ScopeActor, teams: ScopeTeam[], brand: ForecastBrand): ForecastScope => {
  const brandTeams = scopedTeams(teams, brand);
  const own = brandTeams.find((team) => team.id === actor.teamId) ?? null;

  if (isGlobalAdmin(actor)) {
    return { level: 'SELECTED_BRAND', teamId: null, teamName: null, detailTeamIds: brandTeams.map((team) => team.id), aggregateTeamIds: brandTeams.map((team) => team.id), requiresExplicitBrand: true };
  }
  if (adminBrand(actor)) {
    return { level: 'BRAND', teamId: null, teamName: null, detailTeamIds: brandTeams.map((team) => team.id), aggregateTeamIds: brandTeams.map((team) => team.id), requiresExplicitBrand: false };
  }
  if (actor.role === 'MANAGER') {
    return {
      level: 'TEAM',
      teamId: actor.teamId,
      teamName: own?.name ?? null,
      detailTeamIds: own ? [own.id] : [],
      aggregateTeamIds: brandTeams.map((team) => team.id),
      requiresExplicitBrand: false,
    };
  }
  return { level: 'SELF', teamId: actor.teamId, teamName: own?.name ?? null, detailTeamIds: own ? [own.id] : [], aggregateTeamIds: own ? [own.id] : [], requiresExplicitBrand: false };
};

/**
 * 能否看某个团队的聚合值。组长可以，但范围只限**同品牌**——
 * 跨品牌团队连聚合值都不可见（规格第 4 节）。
 */
export const canSeeTeamAggregate = (actor: ScopeActor, team: ScopeTeam, brand: ForecastBrand, teams: ScopeTeam[]): boolean =>
  forecastScopeFor(actor, teams, brand).aggregateTeamIds.includes(team.id);

/**
 * 能否看某个成员的明细。
 * 组长只看本团队；品牌超管看本品牌；总超管看当前选中的品牌；组员只看自己。
 */
export const canSeeMemberDetail = (actor: ScopeActor, member: ScopeMember, teams: ScopeTeam[], brand: ForecastBrand): boolean => {
  if (!member) return false;
  if (isGlobalAdmin(actor) || adminBrand(actor)) return brandForTeam(teams, member.teamId) === brand;
  if (actor.role === 'MANAGER') return !!actor.teamId && member.teamId === actor.teamId;
  return member.id === actor.id;
};

/** 成员明细列表：只返回允许看到的人，调用方不需要再判断一次。 */
export const detailVisibleMembers = <T extends ScopeMember>(actor: ScopeActor, members: T[], teams: ScopeTeam[], brand: ForecastBrand): T[] =>
  members.filter((member) => member.active !== false && member.employmentStatus !== 'LEFT' && canSeeMemberDetail(actor, member, teams, brand));

/**
 * 能否看某个**成员的成交预估快照**（规格 7.4）。
 *
 * 这里比 `canSeeMemberDetail` 更窄，是有意的：成员级预估是「这个人的业绩会怎样」，
 * 规格明确「组长只能查看其他同品牌团队的聚合数据，不能查看其他团队成员和个人明细」，
 * 所以只有**本人**和**其组长**能看，跨团队一律不可见（连品牌超管也不在这里放开——
 * 超管的「看本品牌」由品牌级快照承担，那是聚合值，不是某个人的明细）。
 */
export const canSeeMemberSnapshot = (actor: ScopeActor | null, member: ScopeMember | null | undefined): boolean => {
  if (!actor || !member) return false;
  if (member.id === actor.id) return true;
  if (actor.role !== 'MANAGER' || !actor.teamId) return false;
  return member.teamId === actor.teamId;
};
