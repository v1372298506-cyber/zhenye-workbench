import { adminBrand, isBrandAdmin, isGlobalAdmin } from '../access-scope';
import type { ResourceBrandScope } from './types';
import type { LibraryActor, LibraryTeam } from './visibility';
import { readableBrandScopes } from './visibility';

/** 合集属于内容策展：品牌超管只维护自己的品牌，总超管可维护全部范围。 */
export const canManageCollection = (actor: LibraryActor, scope: ResourceBrandScope): boolean =>
  isGlobalAdmin(actor) || (isBrandAdmin(actor) && adminBrand(actor) === scope);

export const canReadCollection = (actor: LibraryActor, teams: LibraryTeam[], scope: ResourceBrandScope): boolean =>
  readableBrandScopes(actor, teams).includes(scope);

/** 防止合集跨品牌把专属资料带给另一品牌读者。 */
export const collectionAcceptsResource = (collectionScope: ResourceBrandScope, resourceScope: ResourceBrandScope): boolean =>
  collectionScope === 'SHARED' ? resourceScope === 'SHARED' : resourceScope === collectionScope || resourceScope === 'SHARED';

/** A shared resource is loaded once, but each collection keeps its own visibility and 60-item bound. */
export const collectionReadableCounts = <T extends { id: string }>(
  collectionIds: string[],
  entries: Array<{ collectionId: string; resourceId: string }>,
  resources: T[],
  canRead: (resource: T) => boolean,
): Map<string, number> => {
  const members = new Map(collectionIds.map((id) => [id, new Set<string>()]));
  for (const entry of entries) members.get(entry.collectionId)?.add(entry.resourceId);
  const readable = new Set(resources.filter(canRead).map((resource) => resource.id));
  return new Map(collectionIds.map((id) => {
    const ids = members.get(id)!;
    // Count existing resources only: hard-deleted resources may leave collection entries behind.
    const selected = resources.filter((resource) => ids.has(resource.id)).slice(0, 60);
    return [id, selected.filter((resource) => readable.has(resource.id)).length];
  }));
};
