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
