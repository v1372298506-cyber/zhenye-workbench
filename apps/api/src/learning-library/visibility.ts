import { adminBrand, isGlobalAdmin } from '../access-scope';
import type { Brand } from '../access-scope';
import type { ResourceBrandScope, ResourceStatus } from './types';

export type LibraryActor = { id: string; role: string; teamId: string | null };
export type LibraryTeam = { id: string; brand?: string };
export type LibraryResourceLike = {
  id: string;
  authorId: string;
  brandScope: ResourceBrandScope;
  status: ResourceStatus;
  /** 当前对读者可见的版本。已发布稿件改版待审期间 status 会是 PENDING_REVIEW，但旧版本仍须可读。 */
  publishedRevisionId?: string | null;
};

/**
 * 团队品牌兜底与 access-scope 保持一致。历史 Team 记录没有 brand 时必须按帧颜处理，
 * 否则老数据会整片漏掉可见性判断。
 */
export const teamBrand = (team: LibraryTeam | undefined): Brand | null =>
  team ? ((team.brand ?? 'ZHENYAN') as Brand) : null;

/** 账号的有效品牌：品牌超管按角色判定，其余按所属团队判定。没有归属时返回 null。 */
export const actorBrand = (actor: LibraryActor, teams: LibraryTeam[]): Brand | null =>
  adminBrand(actor) ?? teamBrand(teams.find((team) => team.id === actor.teamId));

/**
 * 该账号可阅读的发布范围。
 * 总超管看全部；品牌超管看本品牌 + 通用；组员组长看自己团队品牌 + 通用。
 * 没有有效团队归属的普通账号只保留通用内容——宁可少看，不可越权。
 */
export const readableBrandScopes = (actor: LibraryActor, teams: LibraryTeam[]): ResourceBrandScope[] => {
  if (isGlobalAdmin(actor)) return ['ZHENYAN', 'YEMEI', 'SHARED'];
  const brand = actorBrand(actor, teams);
  return brand ? [brand, 'SHARED'] : ['SHARED'];
};

/**
 * 可投稿的发布范围。
 * 组员组长只能投自己所属品牌；总超管是终审人，可以自行选择任一范围，含两品牌通用。
 */
export const writableBrandScopes = (actor: LibraryActor, teams: LibraryTeam[]): ResourceBrandScope[] => {
  if (isGlobalAdmin(actor)) return ['ZHENYAN', 'YEMEI', 'SHARED'];
  const brand = actorBrand(actor, teams);
  return brand ? [brand] : [];
};

/** 是否由投稿人自行指定发布范围。只有总超管是。 */
export const choosesBrandScope = (actor: LibraryActor): boolean => isGlobalAdmin(actor);

/**
 * 总超管是终审人，自己审自己没有意义，其投稿直接发布。
 * 其他角色的投稿一律先进入待审队列。
 */
export const publishesDirectly = (actor: LibraryActor): boolean => isGlobalAdmin(actor);

/**
 * 硬删除只对总超管开放。
 * 文档要求已发布内容只归档不删除，这是经确认后开的一个明确例外，
 * 删除动作本身仍会写入审计，保证事后可追溯。
 */
export const canHardDeleteResource = (actor: LibraryActor): boolean => isGlobalAdmin(actor);

/** 能否编辑指定稿件：作者本人，或总超管代管他人稿件。 */
export const canEditResource = (
  actor: LibraryActor,
  teams: LibraryTeam[],
  resource: LibraryResourceLike,
): boolean => {
  if (resource.authorId === actor.id) return true;
  return isGlobalAdmin(actor) && readableBrandScopes(actor, teams).includes(resource.brandScope);
};

/**
 * 是否具备审核该稿件的权限。
 * 品牌超管只审本品牌（通用稿件不属于任何单品牌，必须留给总超管终审）；
 * 任何人都不能审核自己的稿件，避免自投自批。
 */
export const canReviewResource = (
  actor: LibraryActor,
  _teams: LibraryTeam[],
  resource: LibraryResourceLike,
): boolean => {
  if (resource.authorId === actor.id) return false;
  if (isGlobalAdmin(actor)) return true;
  const brand = adminBrand(actor);
  return !!brand && resource.brandScope === brand;
};

/** 已发布的通用稿件只有总超管能改判或归档。 */
export const canManageSharedResource = (actor: LibraryActor): boolean => isGlobalAdmin(actor);

/**
 * 稿件是否有对普通读者可见的版本。
 * 归档后即使曾经发布过也不再对读者可见。
 */
export const hasReadableVersion = (resource: LibraryResourceLike): boolean =>
  resource.status !== 'ARCHIVED' && (resource.status === 'PUBLISHED' || resource.publishedRevisionId != null);

/**
 * 能否读取稿件正文与媒体。
 * 必须同时满足「发布范围可读」和「状态可读」；无权一律返回 false，
 * 由调用方统一转成 NOT_FOUND，不泄露稿件是否存在。
 */
export const canReadResource = (
  actor: LibraryActor,
  teams: LibraryTeam[],
  resource: LibraryResourceLike,
): boolean => {
  if (!readableBrandScopes(actor, teams).includes(resource.brandScope)) return false;
  if (hasReadableVersion(resource)) return true;
  if (resource.authorId === actor.id) return true;
  // 待审、退回内容仅对该稿件的审核者可见，用于审核队列。
  return resource.status !== 'DRAFT' && canReviewResource(actor, teams, resource);
};

/**
 * 列表与搜索的服务端过滤条件。
 * 直接下推到 Prisma，避免把整表读进内存再过滤；语义与 canReadResource 完全对应。
 */
export const readableResourceFilter = (actor: LibraryActor, teams: LibraryTeam[]) => {
  const scopes = readableBrandScopes(actor, teams);
  const queueStatuses = ['PENDING_REVIEW', 'CHANGES_REQUESTED', 'ARCHIVED'];
  const visible: Array<Record<string, unknown>> = [
    // 有已发布版本的稿件对读者可见，包括改版待审期间——旧版本继续可读，归档后才撤下。
    { status: { not: 'ARCHIVED' }, OR: [{ status: 'PUBLISHED' }, { publishedRevisionId: { not: null } }] },
    // 作者始终能看到自己的稿件，含草稿与被退回稿。
    { authorId: actor.id },
  ];
  if (isGlobalAdmin(actor)) {
    visible.push({ status: { in: queueStatuses } });
  } else {
    const brand = adminBrand(actor);
    if (brand) visible.push({ brandScope: brand, status: { in: queueStatuses } });
  }
  return { brandScope: { in: scopes }, OR: visible };
};
