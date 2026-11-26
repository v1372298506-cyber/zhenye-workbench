// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import type {Team,User} from '../../types';
import {ALL_TEAMS,TeamDirectory,departmentChoices} from './TeamDirectory';

const team:Team={id:'a',companyId:'1',name:'甲组',brand:'ZHENYAN'};
const adminActions={onTabChange:vi.fn(),onViewMembers:vi.fn(),onDepartmentChange:vi.fn()};
const member=(id:string,status:User['employmentStatus'],active:boolean):User=>({
  id,name:id,username:id,crmEmployeeId:null,role:'OPERATOR',teamId:team.id,active,
  permissions:[],mustChangePassword:false,joinedAt:'2026-01-01T00:00:00Z',joinedAtSource:'MANUAL',
  employmentStatus:status,leftAt:status==='LEFT'?'2026-10-17T16:00:00Z':null,managerAssignedAt:null,
});

let host:HTMLElement,root:ReturnType<typeof createRoot>;
beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('matchMedia',vi.fn(()=>({matches:true,addListener:vi.fn(),removeListener:vi.fn()})));
  const styles=window.getComputedStyle.bind(window);
  vi.spyOn(window,'getComputedStyle').mockImplementation(element=>styles(element));
  host=document.createElement('div');
  document.body.append(host);
  root=createRoot(host);
});
afterEach(async()=>{
  await act(async()=>root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const render=async(members:User[])=>act(async()=>root.render(
  <TeamDirectory choices={departmentChoices([team],[],false)} departmentId={ALL_TEAMS}
    teams={[team]} members={members} month="2026-10" tab="TEAMS" showBrands={false}
    {...adminActions} membersPanel={null}/>,
));

it('keeps former members in the denominator and calculates by employment rather than login status',async()=>{
  await render([member('在职','IN_SERVICE',true),member('停用但在职','IN_SERVICE',false),member('已离职','LEFT',false)]);
  const stats=()=>host.querySelector('.team-directory-summary')?.textContent;
  expect(stats()).toContain('在职 / 总人数2 / 3');
  expect(stats()).toContain('留存率66.67%');
  expect(host.querySelector('tbody')?.textContent).toContain('66.67%');
  await render([member('在职','LEFT',false),member('停用但在职','IN_SERVICE',false),member('已离职','LEFT',false)]);
  expect(stats()).toContain('在职 / 总人数1 / 3');
  expect(stats()).toContain('留存率33.33%');
});
