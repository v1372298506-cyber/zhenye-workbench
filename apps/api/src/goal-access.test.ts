import { describe, expect, it } from 'vitest';
import { canReadGoal } from './goal-access';

describe('monthly goal access', () => {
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
