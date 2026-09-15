import { expect, it } from 'vitest';
import { canAccessMember, canAccessTeam, visibleTeamsFor } from './access-scope';

const teams=[
  {id:'z-team',brand:'ZHENYAN'},
  {id:'y-team',brand:'YEMEI'},
];

it('limits each brand administrator to its own brand',()=>{
  const zhenyan={role:'ZHENYAN_ADMIN',teamId:null};
  const yemei={role:'YEMEI_ADMIN',teamId:null};
  expect(visibleTeamsFor(zhenyan,teams).map(team=>team.id)).toEqual(['z-team']);
  expect(visibleTeamsFor(yemei,teams).map(team=>team.id)).toEqual(['y-team']);
  expect(canAccessTeam(zhenyan,'y-team',teams)).toBe(false);
  expect(canAccessMember(yemei,{id:'member-z',teamId:'z-team'},teams)).toBe(false);
});

it('keeps the global administrator able to view both brands',()=>{
  expect(visibleTeamsFor({role:'SUPER_ADMIN',teamId:null},teams).map(team=>team.id)).toEqual(['z-team','y-team']);
});
