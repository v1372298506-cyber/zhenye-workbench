import {expect,it} from 'vitest';
import {boardMembers,visibleTeams} from './board-scope';
const people:Array<{id:string;role:string;teamId:string|null;active:boolean}>=[{id:'self',role:'OPERATOR',teamId:'a',active:true},{id:'peer',role:'OPERATOR',teamId:'a',active:true},{id:'other',role:'OPERATOR',teamId:'b',active:true},{id:'lead',role:'MANAGER',teamId:'a',active:true}];
it('locks operator scope to authenticated identity even with forged team',()=>{
  expect(boardMembers(people[0],people,'b').map(m=>m.id)).toEqual(['self']);
  expect(boardMembers({...people[0],teamId:null},people,'b').map(m=>m.id)).toEqual(['self']);
});
it('locks manager to own team and lets superadmin choose a team',()=>{
  expect(boardMembers(people[3],people,'b').map(m=>m.id)).toEqual(['self','peer','lead']);
  expect(boardMembers({...people[3],role:'SUPER_ADMIN'},people,'b').map(m=>m.id)).toEqual(['other']);
});
it('only returns the manager own team in team management',()=>{
  const teams=[{id:'a',name:'甲组'},{id:'b',name:'乙组'}];
  expect(visibleTeams(people[3],teams).map(team=>team.id)).toEqual(['a']);
  expect(visibleTeams({...people[3],role:'SUPER_ADMIN'},teams).map(team=>team.id)).toEqual(['a','b']);
});
