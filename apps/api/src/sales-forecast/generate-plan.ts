/**
 * 对象维度的生成计划（规格第 1 节：组员只看本人、组长看本团队及成员）。
 *
 * 品牌级、团队级、成员级**必须各自生成**：团队平均不是某个成员的水平，反过来也一样。
 * 这一步只负责「该跑哪些对象、每个对象用哪些 CRM 员工 ID、哪些对象跑不了」，
 * 真正的取数与写库交给生成器和写入器，因此这一层是纯函数、可以单独测。
 *
 * 两条不能省的规则：
 * 1. **没绑定 CRM 员工 ID 的对象不生成**——网关对未绑定的员工返回的是带 warning 的空结果，
 *    那是「不知道」而不是「业绩为零」；写成快照就会在页面上变成一个看起来正常的 0。
 * 2. **顺序固定为 品牌 → 团队 → 成员**：一次全量生成要跑几分钟，中途被打断时，
 *    先落地的应该是覆盖面最大的那几份。
 */

import { BRAND_TARGET, memberTarget, teamTarget } from './forecast-view';
import type { SnapshotTarget } from './forecast-view';
import type { ForecastBrand } from './scope';

export type GenerationTargetType = 'BRAND' | 'TEAM' | 'MEMBER';

export const GENERATION_TARGET_TYPES: GenerationTargetType[] = ['BRAND', 'TEAM', 'MEMBER'];

export type GeneratePlanJob = {
  brand: ForecastBrand;
  target: SnapshotTarget;
  targetType: GenerationTargetType;
  targetId: string;
  /** 进度与汇总里显示的名字。 */
  label: string;
  /** 品牌级留空；团队/成员级是要传给网关的 CRM 员工 ID。 */
  crmEmployeeIds?: string[];
};

export type SkippedJob = { brand: ForecastBrand; targetType: GenerationTargetType; targetId: string; label: string; reason: string };

export type RosterTeam = { id: string; name?: string | null; brand?: string | null };
export type RosterMember = {
  id: string;
  name?: string | null;
  teamId: string | null;
  crmEmployeeId: string | null;
  active?: boolean;
  employmentStatus?: string | null;
};

const teamBrandOf = (teams: RosterTeam[], teamId: string | null): ForecastBrand | null => {
  const team = teams.find((item) => item.id === teamId);
  if (!team) return null;
  return (team.brand ?? 'ZHENYAN') === 'YEMEI' ? 'YEMEI' : 'ZHENYAN';
};

/** 在册成员：离职的不再生成快照（他们不在当前名册里，报出来只会淹没真正的跳过原因）。 */
const inService = (member: RosterMember) => member.active !== false && member.employmentStatus !== 'LEFT';

export const planGenerationJobs = (input: {
  brands: ForecastBrand[];
  teams: RosterTeam[];
  members: RosterMember[];
  targets: GenerationTargetType[];
}): { jobs: GeneratePlanJob[]; skipped: SkippedJob[] } => {
  const jobs: GeneratePlanJob[] = [];
  const skipped: SkippedJob[] = [];
  const brandTeamsOf = (brand: ForecastBrand) => input.teams.filter((team) => teamBrandOf(input.teams, team.id) === brand && team.id);
  const staffedMembersOf = (teamId: string) => input.members.filter((member) => member.teamId === teamId && inService(member) && member.crmEmployeeId);

  for (const brand of input.brands) {
    if (input.targets.includes('BRAND')) {
      jobs.push({ brand, target: BRAND_TARGET, targetType: 'BRAND', targetId: '', label: `${brand} 品牌` });
    }

    if (input.targets.includes('TEAM')) {
      for (const team of brandTeamsOf(brand)) {
        const staffed = staffedMembersOf(team.id);
        if (!staffed.length) {
          // 没有可用的 CRM 员工 ID：网关只会返回带 warning 的空结果，不写成快照
          skipped.push({ brand, targetType: 'TEAM', targetId: team.id, label: team.name ?? team.id, reason: '该团队没有绑定 CRM 员工 ID 的在册成员' });
          continue;
        }
        jobs.push({ brand, target: teamTarget(team.id), targetType: 'TEAM', targetId: team.id, label: team.name ?? team.id, crmEmployeeIds: staffed.map((member) => member.crmEmployeeId as string) });
      }
    }

    if (input.targets.includes('MEMBER')) {
      for (const member of input.members) {
        if (!inService(member) || teamBrandOf(input.teams, member.teamId) !== brand) continue;
        const label = member.name ?? member.id;
        if (!member.crmEmployeeId) {
          skipped.push({ brand, targetType: 'MEMBER', targetId: member.id, label, reason: '未绑定 CRM 员工 ID，无法取数（不是业绩为零，是不该生成）' });
          continue;
        }
        jobs.push({ brand, target: memberTarget(member.id), targetType: 'MEMBER', targetId: member.id, label, crmEmployeeIds: [member.crmEmployeeId] });
      }
    }
  }

  return { jobs, skipped };
};
