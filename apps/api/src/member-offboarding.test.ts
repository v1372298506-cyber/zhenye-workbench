import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {ApiController} from './main';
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
afterEach(()=>vi.restoreAllMocks());

describe('global administrator offboarding',()=>{
  it('requires explicit confirmation and leaves non-global roles on their usual workflow',async()=>{
    const api=new ApiController();
    expect(await api.confirmMemberLeave('brand-admin','staff',confirm)).toEqual({error:'FORBIDDEN'});
    expect(await api.confirmMemberLeave('leader','staff',confirm)).toEqual({error:'FORBIDDEN'});
    expect(await api.confirmMemberLeave('global','staff',{leaveDate:date,confirmed:'true'})).toEqual({error:'LEAVE_CONFIRMATION_REQUIRED'});
    expect(await api.confirmMemberLeave('global','global',confirm)).toEqual({error:'INVALID_LEAVE_MEMBER'});
    expect(store.save).not.toHaveBeenCalled();
    expect(store.leaveRequests).toEqual([]);
  });

  it('offboards a group leader across brands and preserves their record and roster entry',async()=>{
    const api=new ApiController();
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
    const api=new ApiController();
    await api.createLeaveRequest('leader','staff',{leaveDate:date});
    const original=store.leaveRequests[0];
    expect(await api.confirmMemberLeave('global','staff',{...confirm,leaveDate:'2026-10-21'})).toMatchObject({
      id:original.id,requestedBy:'leader',reviewerId:'global',status:'APPROVED',leaveDate:'2026-10-21',
    });
    expect(store.leaveRequests).toHaveLength(1);
    expect(store.audit).toHaveBeenLastCalledWith(expect.objectContaining({id:'global'}),'LEAVE_REQUEST_DIRECT_APPROVE','LEAVE_REQUEST',original.id,expect.objectContaining({previousRequestedDate:date}));
  });

  it('continues to allow a brand administrator to review a group leader’s application',async()=>{
    const api=new ApiController();
    await api.createLeaveRequest('leader','staff',{leaveDate:date});
    const request=store.leaveRequests[0];
    expect(request).toMatchObject({status:'PENDING',requestedBy:'leader'});
    expect(await api.reviewLeaveRequest('brand-admin',request.id,{decision:'APPROVE'})).toMatchObject({
      id:request.id,status:'APPROVED',reviewerId:'brand-admin',member:{active:false,employmentStatus:'LEFT'},
    });
  });

  it('rejects invalid dates and restores the roster when saving fails',async()=>{
    const api=new ApiController();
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
