/**
 * Login accounts may contain letters, numbers and symbols. Whitespace is never
 * meaningful in an account identifier, so remove it consistently at every
 * boundary instead of letting invisible spaces create a second account.
 */
export const normalizeUsername=(value:unknown)=>String(value??'').replace(/\s+/gu,'');
