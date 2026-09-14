export type CrmBrand = 'ZHENYAN' | 'YEMEI';

type TeamLike = { id:string; brand?:string|null };
type MemberLike = { teamId?:string|null };

/**
 * Every member-scoped CRM read must carry the brand of that member's team.
 * Leaving it out makes the CRM gateway fall back to ZHENYAN, which silently
 * turns YEMEI member results into zeroes.
 */
export const brandForTeam = (teams:TeamLike[], teamId?:string|null):CrmBrand =>
  teams.find(team=>team.id===teamId)?.brand === 'YEMEI' ? 'YEMEI' : 'ZHENYAN';

export const brandForMember = (teams:TeamLike[], member?:MemberLike|null):CrmBrand =>
  brandForTeam(teams,member?.teamId);

/** A mixed-brand super-admin aggregate is explicitly all brands, never an implicit default. */
export const brandForMembers = (teams:TeamLike[], members:MemberLike[]):CrmBrand|'ALL' => {
  const brands=[...new Set(members.map(member=>brandForMember(teams,member)))];
  return brands.length===1 ? brands[0] : 'ALL';
};
