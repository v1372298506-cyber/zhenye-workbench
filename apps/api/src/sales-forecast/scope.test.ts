import { describe, expect, it } from 'vitest';
import { canSeeMemberDetail, canSeeMemberSnapshot, canSeeTeamAggregate, detailVisibleMembers, forecastScopeFor, resolveForecastBrand, scopedTeams } from './scope';
import type { ScopeActor, ScopeMember, ScopeTeam } from './scope';

const teams: ScopeTeam[] = [
  { id: 'z-team-1', name: '增长一组', brand: 'ZHENYAN' },
  { id: 'z-team-2', name: '增长二组', brand: 'ZHENYAN' },
  { id: 'y-team-1', name: '野美一组', brand: 'YEMEI' },
];

const operator: ScopeActor = { id: 'u-op', role: 'OPERATOR', teamId: 'z-team-1' };
const manager: ScopeActor = { id: 'u-mgr', role: 'MANAGER', teamId: 'z-team-1' };
const yemeiManager: ScopeActor = { id: 'u-mgr-y', role: 'MANAGER', teamId: 'y-team-1' };
const brandAdmin: ScopeActor = { id: 'u-za', role: 'ZHENYAN_ADMIN', teamId: null };
const globalAdmin: ScopeActor = { id: 'u-sa', role: 'SUPER_ADMIN', teamId: null };

const members: ScopeMember[] = [
  { id: 'u-op', teamId: 'z-team-1', role: 'OPERATOR' },
  { id: 'u-op-2', teamId: 'z-team-1', role: 'OPERATOR' },
  { id: 'u-op-3', teamId: 'z-team-2', role: 'OPERATOR' },
  { id: 'u-op-y', teamId: 'y-team-1', role: 'OPERATOR' },
];

describe('品牌解析：品牌永远由服务端决定', () => {
  it('组员与组长拿到的品牌来自自己所在团队，不传也拿不到别的品牌', () => {
    expect(resolveForecastBrand(operator, teams)).toEqual({ ok: true, brand: 'ZHENYAN', source: 'TEAM' });
    expect(resolveForecastBrand(manager, teams)).toEqual({ ok: true, brand: 'ZHENYAN', source: 'TEAM' });
    expect(resolveForecastBrand(yemeiManager, teams)).toEqual({ ok: true, brand: 'YEMEI', source: 'TEAM' });
  });

  it('组员与组长显式指定另一个品牌时返回 NOT_FOUND，不泄露对方品牌是否存在', () => {
    expect(resolveForecastBrand(operator, teams, 'YEMEI')).toEqual({ ok: false, error: 'NOT_FOUND' });
    expect(resolveForecastBrand(manager, teams, 'YEMEI')).toEqual({ ok: false, error: 'NOT_FOUND' });
    expect(resolveForecastBrand(yemeiManager, teams, 'ZHENYAN')).toEqual({ ok: false, error: 'NOT_FOUND' });
  });

  it('品牌超管只能看本品牌，跨品牌同样返回 NOT_FOUND', () => {
    expect(resolveForecastBrand(brandAdmin, teams)).toEqual({ ok: true, brand: 'ZHENYAN', source: 'ACCOUNT' });
    expect(resolveForecastBrand(brandAdmin, teams, 'ZHENYAN')).toEqual({ ok: true, brand: 'ZHENYAN', source: 'ACCOUNT' });
    expect(resolveForecastBrand(brandAdmin, teams, 'YEMEI')).toEqual({ ok: false, error: 'NOT_FOUND' });
  });

  it('总超管必须显式选一个品牌，ALL 一律拒绝', () => {
    expect(resolveForecastBrand(globalAdmin, teams)).toEqual({ ok: false, error: 'BRAND_REQUIRED' });
    expect(resolveForecastBrand(globalAdmin, teams, '')).toEqual({ ok: false, error: 'BRAND_REQUIRED' });
    expect(resolveForecastBrand(globalAdmin, teams, 'ALL')).toEqual({ ok: false, error: 'INVALID_BRAND' });
    expect(resolveForecastBrand(globalAdmin, teams, 'all')).toEqual({ ok: false, error: 'INVALID_BRAND' });
    expect(resolveForecastBrand(globalAdmin, teams, 'BOTH')).toEqual({ ok: false, error: 'INVALID_BRAND' });
    expect(resolveForecastBrand(globalAdmin, teams, 'yemei')).toEqual({ ok: true, brand: 'YEMEI', source: 'REQUESTED' });
  });

  it('没有身份时不回退到任何成员', () => {
    expect(resolveForecastBrand(null, teams, 'ZHENYAN')).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
  });

  it('没有团队的组员不能被默认归到帧颜', () => {
    expect(resolveForecastBrand({ id: 'u-x', role: 'OPERATOR', teamId: null }, teams)).toEqual({ ok: false, error: 'OUTSIDE_SCOPE' });
  });
});

describe('可见范围：聚合与明细是两个集合', () => {
  it('组长能看同品牌其他团队的聚合值，但看不到他们的成员明细', () => {
    const scope = forecastScopeFor(manager, teams, 'ZHENYAN');
    expect(scope.level).toBe('TEAM');
    expect(scope.detailTeamIds).toEqual(['z-team-1']);
    expect(scope.aggregateTeamIds).toEqual(['z-team-1', 'z-team-2']);

    const otherTeam = teams.find((team) => team.id === 'z-team-2')!;
    expect(canSeeTeamAggregate(manager, otherTeam, 'ZHENYAN', teams)).toBe(true);
    expect(canSeeMemberDetail(manager, { id: 'u-op-3', teamId: 'z-team-2', role: 'OPERATOR' }, teams, 'ZHENYAN')).toBe(false);
    expect(canSeeMemberDetail(manager, { id: 'u-op-2', teamId: 'z-team-1', role: 'OPERATOR' }, teams, 'ZHENYAN')).toBe(true);
  });

  it('组员只看自己，连本团队其他成员都看不到', () => {
    expect(canSeeMemberDetail(operator, { id: 'u-op', teamId: 'z-team-1', role: 'OPERATOR' }, teams, 'ZHENYAN')).toBe(true);
    expect(canSeeMemberDetail(operator, { id: 'u-op-2', teamId: 'z-team-1', role: 'OPERATOR' }, teams, 'ZHENYAN')).toBe(false);
    expect(detailVisibleMembers(operator, members, teams, 'ZHENYAN').map((member) => member.id)).toEqual(['u-op']);
  });

  it('品牌超管看本品牌两个团队，看不到另一个品牌', () => {
    expect(detailVisibleMembers(brandAdmin, members, teams, 'ZHENYAN').map((member) => member.id)).toEqual(['u-op', 'u-op-2', 'u-op-3']);
    expect(canSeeMemberDetail(brandAdmin, { id: 'u-op-y', teamId: 'y-team-1', role: 'OPERATOR' }, teams, 'ZHENYAN')).toBe(false);
    expect(canSeeMemberDetail(brandAdmin, { id: 'u-op-y', teamId: 'y-team-1', role: 'OPERATOR' }, teams, 'YEMEI')).toBe(true);
  });

  it('总超管只在自己选中的品牌范围内看明细，并强制显式选品牌', () => {
    const zhenyan = forecastScopeFor(globalAdmin, teams, 'ZHENYAN');
    expect(zhenyan.level).toBe('SELECTED_BRAND');
    expect(zhenyan.requiresExplicitBrand).toBe(true);
    expect(zhenyan.detailTeamIds).toEqual(['z-team-1', 'z-team-2']);
    expect(canSeeMemberDetail(globalAdmin, { id: 'u-op-y', teamId: 'y-team-1', role: 'OPERATOR' }, teams, 'ZHENYAN')).toBe(false);
    expect(canSeeMemberDetail(globalAdmin, { id: 'u-op-y', teamId: 'y-team-1', role: 'OPERATOR' }, teams, 'YEMEI')).toBe(true);
  });

  it('跨品牌团队连聚合值都不可见', () => {
    const yemeiTeam = teams.find((team) => team.id === 'y-team-1')!;
    expect(canSeeTeamAggregate(manager, yemeiTeam, 'ZHENYAN', teams)).toBe(false);
    expect(canSeeTeamAggregate(brandAdmin, yemeiTeam, 'ZHENYAN', teams)).toBe(false);
  });

  it('成员级快照只有本人与其组长能看，跨团队一律不可见（规格 7.4）', () => {
    const otherTeamMember = { id: 'u-op-3', teamId: 'z-team-2', role: 'OPERATOR' };
    // 本人
    expect(canSeeMemberSnapshot(operator, { id: 'u-op', teamId: 'z-team-1', role: 'OPERATOR' })).toBe(true);
    // 本组组长
    expect(canSeeMemberSnapshot(manager, { id: 'u-op', teamId: 'z-team-1', role: 'OPERATOR' })).toBe(true);
    expect(canSeeMemberSnapshot(manager, { id: 'u-mgr', teamId: 'z-team-1', role: 'MANAGER' })).toBe(true);
    // 同品牌其他团队：组长看不到（这是规格 7.4 的硬要求）
    expect(canSeeMemberSnapshot(manager, otherTeamMember)).toBe(false);
    // 另一个品牌的组长、组员互相看不到
    expect(canSeeMemberSnapshot(yemeiManager, { id: 'u-op', teamId: 'z-team-1', role: 'OPERATOR' })).toBe(false);
    expect(canSeeMemberSnapshot(operator, { id: 'u-op-2', teamId: 'z-team-1', role: 'OPERATOR' })).toBe(false);
    // 品牌超管与总超管也不在成员级放开：他们看的是品牌汇总（聚合值，不是某个人的明细）
    expect(canSeeMemberSnapshot(brandAdmin, { id: 'u-op-3', teamId: 'z-team-2', role: 'OPERATOR' })).toBe(false);
    expect(canSeeMemberSnapshot(globalAdmin, { id: 'u-op-3', teamId: 'z-team-2', role: 'OPERATOR' })).toBe(false);
    // 没有身份或对象不存在时不放行
    expect(canSeeMemberSnapshot(null, { id: 'u-op', teamId: 'z-team-1', role: 'OPERATOR' })).toBe(false);
    expect(canSeeMemberSnapshot(manager, undefined)).toBe(false);
  });

  it('团队列表按品牌切开，两个品牌的团队不会出现在同一次比较里', () => {
    expect(scopedTeams(teams, 'ZHENYAN').map((team) => team.id)).toEqual(['z-team-1', 'z-team-2']);
    expect(scopedTeams(teams, 'YEMEI').map((team) => team.id)).toEqual(['y-team-1']);
  });
});
