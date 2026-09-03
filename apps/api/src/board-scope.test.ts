import {expect,it} from 'vitest';
import {boardMembers} from './board-scope';
const people:Array<{id:string;role:string;teamId:string|null;active:boolean}>=[{id:'self',role:'OPERATOR',teamId:'a',active:true},{id:'peer',role:'OPERATOR',teamId:'a',active:true},{id:'other',role:'OPERATOR',teamId:'b',active:true},{id:'lead',role:'MANAGER',teamId:'a',active:true}];
it('locks operator scope to authenticated identity even with forged team',()=>{
  expect(boardMembers(people[0],people,'b').map(m=>m.id)).toEqual(['self']);
  expect(boardMembers({...people[0],teamId:null},people,'b').map(m=>m.id)).toEqual(['self']);
});
it('locks manager to own team and lets superadmin choose a team',()=>{
  expect(boardMembers(people[3],people,'b').map(m=>m.id)).toEqual(['self','peer','lead']);
  expect(boardMembers({...people[3],role:'SUPER_ADMIN'},people,'b').map(m=>m.id)).toEqual(['other']);
});
