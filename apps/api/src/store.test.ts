import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { WorkbenchStore } from './store';

const file = `/tmp/workbench-store-${process.pid}.json`;
afterEach(() => { if (existsSync(file)) unlinkSync(file); });

describe('workbench persistence', () => {
  it('restores app, organization and goal changes after restart', async () => {
    process.env.DATA_FILE = file;
    const first = new WorkbenchStore();
    first.departments.push({id:'department-test',name:'一部',brand:'ZHENYAN',headMemberId:'manager-test'});
    first.teams.push({ id:'team-test', companyId:'company-1', name:'测试团队',brand:'ZHENYAN',departmentId:'department-test' });
    first.goals.push({ id:'goal-test', month:'2026-09', scope:'TEAM', teamId:'team-test', userId:null, metricCode:'gmv', target:1000 });
    first.leaveRequests.push({id:'leave-test',memberId:'member-test',teamId:'team-test',requestedBy:'manager-test',leaveDate:'2026-09-14',status:'PENDING',submittedAt:'2026-09-14T00:00:00.000Z',reviewerId:null,reviewedAt:null,reviewNote:null});
    await first.save();
    const second = new WorkbenchStore();
    expect(second.teams.find(team=>team.id==='team-test')?.departmentId).toBe('department-test');
    expect(second.departments.find(item=>item.id==='department-test')?.headMemberId).toBe('manager-test');
    expect(second.goals.some((goal) => goal.id === 'goal-test')).toBe(true);
    expect(second.leaveRequests.some((request) => request.id === 'leave-test' && request.status === 'PENDING')).toBe(true);
  });
});
