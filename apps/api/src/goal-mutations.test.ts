import {beforeEach,describe,expect,it,vi} from 'vitest';
import { createTestControllers } from './test-support/controllers';

const store=vi.hoisted(()=>({
  members:[] as Array<{id:string;role:string;teamId:string|null;active:boolean}>,
  teams:[{id:'frame-team',brand:'ZHENYAN'},{id:'other-team',brand:'YEMEI'}],
  metrics:[{code:'first_dispatch_customers'},{code:'gmv'}],
  goals:[] as Array<{id:string;month:string;scope:string;teamId:string|null;userId:string|null;metricCode:string;target:number}>,
  save:vi.fn(),
  audit:vi.fn(),
}));
vi.mock('./store',()=>({WorkbenchStore:class{constructor(){return store;}}}));
vi.mock('./learning-library/create-storage',()=>({createLibraryStorage:()=>({})}));

const monthlyTeam={id:'frame-goal',month:'2026-11',scope:'TEAM',teamId:'frame-team',userId:null,metricCode:'first_dispatch_customers',target:70};
const teamBatch={month:'2026-11',scope:'TEAM',targetIds:['frame-team'],metricTargets:[
  {metricCode:'first_dispatch_customers',target:80},{metricCode:'gmv',target:100000},
]};

beforeEach(()=>{
  store.members=[
    {id:'admin',role:'SUPER_ADMIN',teamId:null,active:true},
    {id:'frame-admin',role:'ZHENYAN_ADMIN',teamId:null,active:true},
    {id:'other-admin',role:'YEMEI_ADMIN',teamId:null,active:true},
    {id:'leader',role:'MANAGER',teamId:'frame-team',active:true},
    {id:'member',role:'OPERATOR',teamId:'frame-team',active:true},
  ];
  store.goals=[{...monthlyTeam}];
  store.save.mockClear();
  store.audit.mockClear();
});

describe('monthly goal writes',()=>{
  it('lets a leader read the team goal and upsert personal goals, and rejects every team mutation',async()=>{
    const api=createTestControllers();
    expect(api.listGoals('leader','2026-11')).toEqual([monthlyTeam]);
    expect(await api.createGoal('leader',teamBatch)).toMatchObject({error:'TEAM_GOAL_ADMIN_REQUIRED'});
    expect(await api.updateGoal('leader',monthlyTeam.id,{target:99})).toEqual({error:'FORBIDDEN'});
    expect(await api.deleteGoal('leader',monthlyTeam.id)).toEqual({error:'FORBIDDEN'});
    expect(store.save).not.toHaveBeenCalled();
    expect(await api.createGoal('leader',{...teamBatch,scope:'USER',targetIds:['leader','member']})).toMatchObject({created:4});
    expect(store.goals.find(goal=>goal.id===monthlyTeam.id)).toEqual(monthlyTeam);
  });

  it('upserts both targets and rejects mixed-brand writes before making any change',async()=>{
    const api=createTestControllers();
    const mixed={...teamBatch,targetIds:['frame-team','other-team']};
    expect(await api.createGoal('frame-admin',mixed)).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.updateGoal('other-admin',monthlyTeam.id,{target:90})).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.deleteGoal('other-admin',monthlyTeam.id)).toEqual({error:'OUTSIDE_SCOPE'});
    expect(await api.updateGoal('frame-admin',monthlyTeam.id,{teamId:'other-team'})).toEqual({error:'GOAL_OWNER_IMMUTABLE'});
    expect(store.save).not.toHaveBeenCalled();
    expect(await api.createGoal('frame-admin',teamBatch)).toMatchObject({created:2});
    expect(store.goals.find(goal=>goal.id===monthlyTeam.id)?.target).toBe(80);
    expect(await api.updateGoal('frame-admin',monthlyTeam.id,{target:90})).toMatchObject({target:90});
    expect(await api.createGoal('admin',mixed)).toMatchObject({created:4});
    expect(store.goals.filter(goal=>goal.teamId==='other-team')).toHaveLength(2);
    expect(await api.deleteGoal('frame-admin',monthlyTeam.id)).toEqual({success:true});
  });
});

it('retains old lead goals and refuses to reuse them as new dispatch goals',async()=>{
 const api=createTestControllers();store.goals.push({...monthlyTeam,id:'old-lead',metricCode:'valid_leads',target:7346});
 expect(await api.createGoal('frame-admin',{...teamBatch,metricTargets:[{metricCode:'valid_leads',target:4}]})).toEqual({error:'INVALID_GOAL_BATCH'});
 expect(await api.updateGoal('frame-admin','old-lead',{target:8})).toEqual({error:'HISTORICAL_GOAL_READ_ONLY'});
 await api.createGoal('frame-admin',teamBatch);
 expect(store.goals.find(g=>g.id==='old-lead')?.target).toBe(7346);
});
