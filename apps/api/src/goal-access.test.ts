import { describe, expect, it } from 'vitest';
import { canReadGoal, canWriteGoal } from './goal-access';

describe('monthly goal access', () => {
  it('allows managers to set only active operators in their own team',()=>{
    const actor={id:'leader',role:'MANAGER',teamId:'a'};
    const members=[{id:'a1',teamId:'a',role:'OPERATOR',active:true},{id:'b1',teamId:'b',role:'OPERATOR',active:true},{id:'left',teamId:'a',role:'OPERATOR',active:true,employmentStatus:'LEFT'},{id:'leader',teamId:'a',role:'MANAGER',active:true}];
    expect(canWriteGoal(actor,'USER','a1',members)).toBe(true);
    for(const id of ['b1','left','missing'])expect(canWriteGoal(actor,'USER',id,members)).toBe(false);
    expect(canWriteGoal(actor,'USER','leader',members)).toBe(true);
    expect(canWriteGoal({...actor,teamId:null},'USER','a1',members)).toBe(false);
    expect(canWriteGoal({...actor,role:'OPERATOR'},'USER','a1',members)).toBe(false);
    expect(canWriteGoal(actor,'TEAM','b',members)).toBe(false);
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
