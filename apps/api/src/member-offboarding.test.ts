import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID,scryptSync} from 'node:crypto';
import { AuthMiddleware } from './auth/auth-middleware';
import { createTestControllers } from './test-support/controllers';
import type {StoredLeaveRequest,StoredMember,StoredTeam} from './store';

const store=vi.hoisted(()=>({
  members:[] as StoredMember[],
  teams:[] as StoredTeam[],
  leaveRequests:[] as StoredLeaveRequest[],
  save:vi.fn(async()=>{}),
  audit:vi.fn(),
}));
vi.mock('./store',()=>({WorkbenchStore:class{constructor(){return store;}}}));
vi.mock('./learning-library/create-storage',()=>({createLibraryStorage:()=>({})}));

const person=(id:string,role:StoredMember['role'],teamId:string|null):StoredMember=>({
  id,name:id,username:id,role,teamId,active:true,employmentStatus:'IN_SERVICE',
  joinedAt:'2026-01-01T00:00:00+08:00',leftAt:null,managerAssignedAt:null,tokenVersion:2,
  authSubject:null,crmEmployeeId:null,passwordHash:null,passwordSalt:null,mustChangePassword:false,
  permissions:[],joinedAtSource:'MANUAL',
});
const date='2026-10-20';
const confirm={leaveDate:date,confirmed:true};

beforeEach(()=>{
  store.members=[
    person('global','SUPER_ADMIN',null),person('brand-admin','ZHENYAN_ADMIN',null),
    person('leader','MANAGER','a'),person('staff','OPERATOR','a'),person('other-leader','MANAGER','b'),
  ];
  store.teams=[{id:'a',name:'甲组',companyId:'1',brand:'ZHENYAN'},{id:'b',name:'乙组',companyId:'1',brand:'YEMEI'}];
  store.leaveRequests=[];
  store.save.mockClear();
  store.audit.mockClear();
});
afterEach(()=>{
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function staffCredentials(){
  vi.stubEnv('AUTH_MODE','local');
  vi.stubEnv('SESSION_SECRET',randomUUID());
  const staff=store.members.find(member=>member.id==='staff')!;
  const password=randomUUID();
  const salt=randomUUID();
  Object.assign(staff,{passwordSalt:salt,passwordHash:scryptSync(password,salt,64).toString('hex')});
  return {staff,credentials:{username:staff.username,password}};
}

async function sessionStatus(token:string){
  let status=200;
  const req={path:'/api/me',headers:{authorization:`Bearer ${token}`}};
  const res={status(code:number){status=code;return this;},json(){return this;}};
  await new AuthMiddleware().use(req as never,res as never,()=>{});
  return status;
}

describe('global administrator offboarding',()=>{
  it('requires explicit confirmation and leaves non-global roles on their usual workflow',async()=>{
    const api=createTestControllers();
    expect(await api.confirmMemberLeave('brand-admin','staff',confirm)).toEqual({error:'FORBIDDEN'});
    expect(await api.confirmMemberLeave('leader','staff',confirm)).toEqual({error:'FORBIDDEN'});
    expect(await api.confirmMemberLeave('global','staff',{leaveDate:date,confirmed:'true'})).toEqual({error:'LEAVE_CONFIRMATION_REQUIRED'});
    expect(await api.confirmMemberLeave('global','global',confirm)).toEqual({error:'INVALID_LEAVE_MEMBER'});
    expect(store.save).not.toHaveBeenCalled();
    expect(store.leaveRequests).toEqual([]);
  });

  it('offboards a group leader across brands and preserves their record and roster entry',async()=>{
    const api=createTestControllers();
    const result=await api.confirmMemberLeave('global','other-leader',confirm);
    expect(result).toMatchObject({requestedBy:'global',reviewerId:'global',status:'APPROVED',teamId:'b',leaveDate:date,member:{
      id:'other-leader',role:'MANAGER',teamId:'b',active:false,employmentStatus:'LEFT',leftAt:'2026-10-19T16:00:00.000Z',
    }});
    expect(store.members.find(member=>member.id==='other-leader')?.tokenVersion).toBe(3);
    expect(api.listLeaveRequests('global')).toMatchObject([{reviewerName:'global',reviewedAt:expect.any(String)}]);
    expect(api.listLeaveRequests('brand-admin')).toEqual([]);
    expect(await api.confirmMemberLeave('global','other-leader',confirm)).toEqual({error:'MEMBER_ALREADY_LEFT'});
    expect(await api.deleteMember('global','other-leader')).toEqual({error:'LEAVE_HISTORY_REQUIRED'});
    expect(store.leaveRequests).toHaveLength(1);
    expect(store.audit).toHaveBeenCalledWith(expect.objectContaining({id:'global'}),'LEAVE_REQUEST_DIRECT_APPROVE','LEAVE_REQUEST',expect.any(String),expect.objectContaining({leaveDate:date}));
  });

  it('completes an existing request once and keeps the original requester',async()=>{
    const api=createTestControllers();
    await api.createLeaveRequest('leader','staff',{leaveDate:date});
    const original=store.leaveRequests[0];
    expect(await api.confirmMemberLeave('global','staff',{...confirm,leaveDate:'2026-10-21'})).toMatchObject({
      id:original.id,requestedBy:'leader',reviewerId:'global',status:'APPROVED',leaveDate:'2026-10-21',
    });
    expect(store.leaveRequests).toHaveLength(1);
    expect(store.audit).toHaveBeenLastCalledWith(expect.objectContaining({id:'global'}),'LEAVE_REQUEST_DIRECT_APPROVE','LEAVE_REQUEST',original.id,expect.objectContaining({previousRequestedDate:date}));
  });

  it('continues to allow a brand administrator to review a group leader’s application',async()=>{
    const api=createTestControllers();
    await api.createLeaveRequest('leader','staff',{leaveDate:date});
    const request=store.leaveRequests[0];
    expect(request).toMatchObject({status:'PENDING',requestedBy:'leader'});
    expect(await api.reviewLeaveRequest('brand-admin',request.id,{decision:'APPROVE'})).toMatchObject({
      id:request.id,status:'APPROVED',reviewerId:'brand-admin',member:{active:false,employmentStatus:'LEFT'},
    });
  });

  it('rejects new logins and an existing session for a legacy account marked as departed but still enabled',async()=>{
    const api=createTestControllers();
    const {staff,credentials}=staffCredentials();
    const {token}=await api.login(credentials);
    expect(token).toBeTypeOf('string');
    expect(await sessionStatus(token!)).toBe(200);
    staff.employmentStatus='LEFT';

    expect(await api.login(credentials)).toEqual({error:'INVALID_CREDENTIALS'});
    expect(await sessionStatus(token!)).toBe(401);
    expect(api.listMembers('global').find(member=>member.id==='staff')).toMatchObject({active:false,employmentStatus:'LEFT'});
  });

  it('revokes access after a successful approval and restores the state on a failed write',async()=>{
    const api=createTestControllers();
    const {staff,credentials}=staffCredentials();
    const {token}=await api.login(credentials);
    await api.createLeaveRequest('leader','staff',{leaveDate:date});
    const request=store.leaveRequests[0];
    store.save.mockRejectedValueOnce(new Error('write failed'));
    await expect(api.reviewLeaveRequest('brand-admin',request.id,{decision:'APPROVE'})).rejects.toThrow('write failed');
    expect(request.status).toBe('PENDING');
    expect(staff).toMatchObject({active:true,employmentStatus:'IN_SERVICE',tokenVersion:2});
    expect(await sessionStatus(token!)).toBe(200);

    expect(await api.reviewLeaveRequest('brand-admin',request.id,{decision:'APPROVE'})).toMatchObject({status:'APPROVED'});
    expect(staff).toMatchObject({active:false,employmentStatus:'LEFT',tokenVersion:3});
    expect(await sessionStatus(token!)).toBe(401);
    expect(await api.login(credentials)).toEqual({error:'INVALID_CREDENTIALS'});
  });

  it('rejects invalid dates and restores the roster when saving fails',async()=>{
    const api=createTestControllers();
    expect(await api.confirmMemberLeave('global','staff',{...confirm,leaveDate:'2026-02-30'})).toEqual({error:'INVALID_LEAVE_DATE'});
    expect(await api.confirmMemberLeave('global','staff',{...confirm,leaveDate:'2025-12-31'})).toEqual({error:'LEAVE_BEFORE_JOINED'});
    expect(await api.confirmMemberLeave('global','staff',{...confirm,leaveDate:'2099-12-31'})).toEqual({error:'LEAVE_DATE_IN_FUTURE'});
    store.save.mockRejectedValueOnce(new Error('write failed'));
    await expect(api.confirmMemberLeave('global','staff',confirm)).rejects.toThrow('write failed');
    expect(store.members.find(member=>member.id==='staff')).toMatchObject({active:true,employmentStatus:'IN_SERVICE',leftAt:null,tokenVersion:2});
    expect(store.leaveRequests).toEqual([]);
    expect(store.audit).not.toHaveBeenCalled();
  });
});
