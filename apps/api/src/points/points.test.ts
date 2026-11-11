import {describe,it,expect,vi} from 'vitest';
import {eligible,rank,scopeBrand,ledgerMember,mutation,canManage,type Mutation} from './policy';
import {PointsController} from './api';
import {PointsRepository} from './repository';
const teams=[{id:'a',brand:'ZHENYAN',name:'甲组'},{id:'b',brand:'YEMEI',name:'乙组'}];
const member={id:'one',name:'员工甲',role:'OPERATOR',teamId:'a',active:true};
const other={...member,id:'two',name:'员工乙',teamId:'b'};
const actor={...member,id:'admin-a',role:'ZHENYAN_ADMIN'};
const input:Mutation={memberId:'one',kind:'ADD',amount:20,reason:'分享案例',businessDate:'2026-11-10',requestKey:'11111111-1111-4111-8111-111111111111'};
describe('points permission and business rules',()=>{
 it('isolates both brand admins and unassigned members without falling back to a brand',()=>{
  expect(scopeBrand(actor,teams)).toBe('ZHENYAN');expect(canManage(actor.role)).toBe(true);
  expect(()=>scopeBrand(actor,teams,'YEMEI')).toThrow();expect(()=>scopeBrand({...member,teamId:null},teams)).toThrow();
  expect(scopeBrand({...actor,role:'SUPER_ADMIN'},teams,'YEMEI')).toBe('YEMEI');
  expect(ledgerMember(member)).toBe(member.id);expect(()=>ledgerMember({...member,role:'MANAGER'},other.id)).toThrow();
 });
 it('serves the Q4 announcement only in the authorized brand scope',()=>{
  const manager={...member,id:'manager-a',role:'MANAGER'};
  const otherAdmin={...other,id:'admin-b',role:'YEMEI_ADMIN'};
  const globalAdmin={...actor,id:'admin',role:'SUPER_ADMIN',teamId:null};
  const api=new PointsController({members:[member,manager,actor,other,otherAdmin,globalAdmin],teams} as any);

  for(const id of [member.id,manager.id,actor.id,globalAdmin.id]){
   expect(api.policy(id,'ZHENYAN').policy?.redemption[0]).toMatchObject({points:'40 积分'});
  }
  for(const id of [other.id,otherAdmin.id]){
   expect(api.policy(id)).toEqual({policy:null});
   expect(()=>api.policy(id,'ZHENYAN')).toThrow('无权查看该积分范围');
  }
  expect(api.policy(globalAdmin.id,'YEMEI')).toEqual({policy:null});
  expect(()=>api.policy(undefined,'ZHENYAN')).toThrow('请先登录工作台');
 });
 it('ranks only current employees and keeps missing accounts at a true initial zero',()=>{
  const rows=rank([member,other,{...member,id:'left',active:false},{...member,id:'resigned',employmentStatus:'LEFT'}],teams,[{memberId:'one',balance:50}], 'ZHENYAN');
  expect(rows).toEqual([{memberId:'one',name:'员工甲',teamName:'甲组',balance:50,rank:1}]);
  expect(eligible({...member,role:'SUPER_ADMIN'},'ZHENYAN',teams)).toBe(false);
  expect(rank([member],teams,[],'ZHENYAN')[0].balance).toBe(0);
 });
 it('validates dates, positive integers and reason before writing',()=>{
  expect(mutation({...input},'2026-11-10')).toEqual(input);
  for(const patch of [{amount:0},{amount:-1},{amount:1.5},{reason:' '},{businessDate:'2026-02-30'},{businessDate:'2026-11-11'},{requestKey:'bad'}])expect(()=>mutation({...input,...patch},'2026-11-10')).toThrow();
 });
 it('paginates the full brand ranking ten at a time and retains ordinal rank',async()=>{
  const members=Array.from({length:23},(_,i)=>({...member,id:`person-${i}`,name:`员工${String(i).padStart(2,'0')}`}));
  const api=new PointsController({members:[...members,actor],teams,points:{accounts:async()=>members.map((m,i)=>({memberId:m.id,balance:100-i}))}} as any);
  const first=await api.overview(actor.id,undefined,'1'),second=await api.overview(actor.id,undefined,'2');
  expect(first.ranking).toHaveLength(10);expect(second.ranking).toHaveLength(10);expect(second.ranking[0].rank).toBe(11);expect(second.ranking[0].balance).toBe(90);
 });
 it('enforces permissions at the API for writes, ledger and paginated ranking',async()=>{
  const points={accounts:vi.fn().mockResolvedValue([{memberId:'one',balance:12}]),change:vi.fn(),ledger:vi.fn()};
  const store={members:[member,other,actor],teams,points};const api=new PointsController(store as any);
  await expect(api.change(member.id,{...input})).rejects.toThrow('只有管理员');
  await expect(api.change(actor.id,{...input,brand:'YEMEI'})).rejects.toThrow();
  await expect(api.ledger(member.id,undefined,other.id)).rejects.toThrow('自己的');
  expect(points.change).not.toHaveBeenCalled();expect(points.ledger).not.toHaveBeenCalled();
  const value=await api.overview(member.id);expect(value.ranking).toHaveLength(2);expect(value).not.toHaveProperty('members');expect(value.canManage).toBe(false);
 });
});
/** A transactional harness models atomic commits/rollback, not a live PostgreSQL test. */
function database(){
 let account:any=null;let entries:any[]=[];let tail=Promise.resolve();
 const find=({where}:any)=>entries.find(e=>e.actorId===where.actorId_requestKey.actorId&&e.requestKey===where.actorId_requestKey.requestKey)??null;
 const tx={pointAccount:{upsert:async({create}:any)=>{account??={...create};return {...account};},updateMany:async({where,data}:any)=>{if(where.balance?.gte!=null&&account.balance<where.balance.gte||where.balance?.lte!=null&&account.balance>where.balance.lte)return {count:0};account.balance+=data.balance.increment;return {count:1};},findUniqueOrThrow:async()=>({...account})},pointEntry:{create:async({data}:any)=>{if(entries.some(e=>e.actorId===data.actorId&&e.requestKey===data.requestKey))throw {code:'P2002'};const entry={...data,createdAt:new Date()};entries.push(entry);return entry;}}};
 const db={pointEntry:{findUnique:async(args:any)=>find(args)},$transaction:(fn:any)=>{const execute=async()=>{const before=account?{...account}:null,snapshot=[...entries];try{return await fn(tx);}catch(e){account=before;entries=snapshot;throw e;}};const result=tail.then(execute);tail=result.then(()=>{},()=>{});return result;}};
 return {db,get balance(){return account?.balance??0;},get entries(){return entries;}};
}
describe('points ledger atomicity and retry safety',()=>{
 it('does not double credit simultaneous retries and rejects altered payload replay',async()=>{
  const data=database(),repo=new PointsRepository(data.db as any);
  const values=await Promise.all([repo.change('ZHENYAN',actor,member,input),repo.change('ZHENYAN',actor,member,input)]);
  expect(values[0].id).toBe(values[1].id);expect(data.balance).toBe(20);expect(data.entries).toHaveLength(1);
  await expect(repo.change('ZHENYAN',actor,member,{...input,amount:30})).rejects.toThrow('其他登记');expect(data.balance).toBe(20);
 });
 it('prevents concurrent overspending and keeps redemption distinct from deduction',async()=>{
  const data=database(),repo=new PointsRepository(data.db as any);await repo.change('ZHENYAN',actor,member,input);
  const spend=(kind:'DEDUCT'|'REDEEM',key:string)=>repo.change('ZHENYAN',actor,member,{...input,kind,amount:15,requestKey:key});
  const values=await Promise.allSettled([spend('REDEEM','22222222-2222-4222-8222-222222222222'),spend('DEDUCT','33333333-3333-4333-8333-333333333333')]);
  expect(values.filter(v=>v.status==='fulfilled')).toHaveLength(1);expect(data.balance).toBe(5);expect(data.entries).toHaveLength(2);expect(data.entries[1]).toMatchObject({kind:'REDEEM',delta:-15,balanceAfter:5,businessDate:input.businessDate});
 });
});
