import { describe, expect, it } from 'vitest';
import { canReadGoal, canWriteGoal } from './goal-access';

describe('monthly goal access', () => {
  it('allows managers to set only active operators in their own team',()=>{
    const actor={id:'leader',role:'MANAGER',teamId:'a'};
    const members=[{id:'a1',teamId:'a',role:'OPERATOR',active:true},{id:'b1',teamId:'b',role:'OPERATOR',active:true},{id:'left',teamId:'a',role:'OPERATOR',active:true,employmentStatus:'LEFT'},{id:'leader',teamId:'a',role:'MANAGER',active:true}];
    const teams=[{id:'a',brand:'ZHENYAN'},{id:'b',brand:'YEMEI'}];
    expect(canWriteGoal(actor,'USER','a1',members,teams)).toBe(true);
    for(const id of ['b1','left','missing'])expect(canWriteGoal(actor,'USER',id,members,teams)).toBe(false);
    expect(canWriteGoal(actor,'USER','leader',members,teams)).toBe(true);
    expect(canWriteGoal({...actor,teamId:null},'USER','a1',members,teams)).toBe(false);
    expect(canWriteGoal({...actor,role:'OPERATOR'},'USER','a1',members,teams)).toBe(false);
    expect(canWriteGoal(actor,'TEAM','a',members,teams)).toBe(false);
    expect(canWriteGoal(actor,'TEAM','b',members,teams)).toBe(false);
  });
  it('uses team brands to restrict team goal writes by brand administrators',()=>{
    const teams=[{id:'a',brand:'ZHENYAN'},{id:'b',brand:'YEMEI'}];
    const admin={id:'admin',role:'SUPER_ADMIN',teamId:null};
    for (const team of teams) {
      expect(canWriteGoal(admin,'TEAM',team.id,[],teams)).toBe(true);
      const brandAdmin={...admin,role:`${team.brand}_ADMIN`};
      expect(canWriteGoal(brandAdmin,'TEAM',team.id,[],teams)).toBe(true);
      expect(canWriteGoal(brandAdmin,'TEAM',team.id==='a'?'b':'a',[],teams)).toBe(false);
    }
  });
  const manager = { id: 'leader', role: 'MANAGER', teamId: 'a' };
  const members = [{id:'member-a',teamId:'a'},{id:'member-b',teamId:'b'}];
  it('finds member goals by membership even when goal.teamId is null', () => {
    expect(canReadGoal(manager, {scope:'USER',userId:'member-a',teamId:null}, members)).toBe(true);
  });
  it('rejects other teams and transferred members regardless of stale goal team fields', () => {
    expect(canReadGoal(manager, {scope:'USER',userId:'member-b',teamId:'a'}, members)).toBe(false);
    expect(canReadGoal(manager, {scope:'TEAM',userId:null,teamId:'b'}, members)).toBe(false);
  });
  it('limits operators to personal goals and permits own team goals for managers', () => {
    expect(canReadGoal({id:'member-a',role:'OPERATOR',teamId:'a'}, {scope:'USER',userId:'member-b',teamId:'a'}, members)).toBe(false);
    expect(canReadGoal(manager, {scope:'TEAM',userId:null,teamId:'a'}, members)).toBe(true);
  });
});
