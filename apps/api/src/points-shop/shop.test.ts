import {describe,expect,it,vi} from 'vitest';
import {PointsShopController} from './api';
import {PointsShopRepository} from './repository';
import {giftDetails,giftImage,redemptionInput} from './input';
const member={id:'m',name:'示例员工',role:'OPERATOR',teamId:'z',active:true,employmentStatus:'IN_SERVICE'};
const admin={...member,id:'a',role:'ZHENYAN_ADMIN'};
const other={...member,id:'other',role:'YEMEI_ADMIN',teamId:'y'};
const teams=[{id:'z',brand:'ZHENYAN'},{id:'y',brand:'YEMEI'}];
const key=(n:number)=>`${String(n).padStart(8,'0')}-1111-4111-8111-111111111111`;
const request=(giftId='g',n=1,expectedCost=12)=>({giftId,requestKey:key(n),expectedCost});
const approve={decision:'APPROVE' as const,note:''};
const person=(id:string)=>id===member.id?member:undefined;

/** Transactional test double: commits and rollbacks include request, stock and ledger. */
function database(initialBalance=20,stock=1){
 let state={balance:initialBalance,gifts:[{id:'g',brand:'ZHENYAN',name:'杯子',cost:12,stock,enabled:true,version:1},{id:'h',brand:'ZHENYAN',name:'支架',cost:12,stock:1,enabled:true,version:1}],requests:[] as any[],entries:[] as any[]};
 let queue=Promise.resolve();
 const row=(where:any)=>state.requests.find(r=>r.id===where.id&&r.brand===where.brand);
 const tx={pointGift:{findFirst:async({where}:any)=>state.gifts.find(g=>g.id===where.id&&g.brand===where.brand&&g.enabled===where.enabled),updateMany:async({where,data}:any)=>{const g=state.gifts.find(g=>g.id===where.id&&g.brand===where.brand&&(where.version==null||g.version===where.version)&&(where.enabled==null||g.enabled===where.enabled)&&(where.stock?.gt==null||g.stock>where.stock.gt));if(!g)return {count:0};if(data.stock?.decrement)g.stock-=data.stock.decrement;else if(typeof data.stock==='number')g.stock=data.stock;if(data.cost!=null)g.cost=data.cost;if(data.name!=null)g.name=data.name;g.version++;return {count:1};}},
  pointAccount:{findUnique:async()=>({balance:state.balance}),upsert:async()=>({id:'account'}),updateMany:async({where,data}:any)=>{if(state.balance<where.balance.gte)return {count:0};state.balance+=data.balance.increment;return {count:1};},findUniqueOrThrow:async()=>({balance:state.balance})},
  pointEntry:{create:async({data}:any)=>{state.entries.push(data);return data;}},
  pointRedemption:{findUnique:async({where}:any)=>state.requests.find(r=>r.memberId===where.memberId_requestKey.memberId&&r.requestKey===where.memberId_requestKey.requestKey)??null,
   findFirst:async({where}:any)=>row(where)??null,
   create:async({data}:any)=>{if(state.requests.some(r=>r.memberId===data.memberId&&r.requestKey===data.requestKey))throw {code:'P2002'};const created={...data,status:'PENDING',createdAt:new Date()};state.requests.push(created);return {...created};},
   updateMany:async({where}:any)=>({count:row(where)?.status===where.status?1:0}),
   update:async({where,data}:any)=>{const saved=state.requests.find(r=>r.id===where.id);Object.assign(saved,data);return {...saved};}}
 };
 const db={...tx,$transaction:(fn:any)=>{const result=queue.then(async()=>{const snapshot=structuredClone(state);try{return await fn(tx);}catch(error){state=snapshot;throw error;}});queue=result.then(()=>{},()=>{});return result;}};
 return {db,get state(){return state;}};
}

describe('shop redemption workflow',()=>{
 it('retries requests safely; only approval deducts the price shown on the request',async()=>{
  const d=database(),shop=new PointsShopRepository(d.db as any);
  const [a,b]=await Promise.all([shop.submit('ZHENYAN',member,request()),shop.submit('ZHENYAN',member,request())]);
  expect(a.id).toBe(b.id);expect(d.state.requests).toHaveLength(1);expect(d.state.balance).toBe(20);expect(d.state.gifts[0].stock).toBe(1);expect(d.state.entries).toEqual([]);
  await shop.updateGift('ZHENYAN','g',1,{name:'新名称',cost:18,stock:1});
  const [first,repeated]=await Promise.all([shop.review('ZHENYAN',a.id,admin,approve,person),shop.review('ZHENYAN',a.id,admin,approve,person)]);
  expect(first.entryId).toBe(repeated.entryId);expect(first).toMatchObject({status:'APPROVED',cost:12,giftName:'杯子'});expect(d.state.balance).toBe(8);expect(d.state.gifts[0].stock).toBe(0);
  expect(d.state.entries).toHaveLength(1);expect(d.state.entries[0]).toMatchObject({delta:-12,kind:'REDEEM',reason:'商城兑换：杯子'});
 });
 it('does not oversell the last unit when approvals compete, or overwrite stock with a stale gift edit',async()=>{
  const d=database(100),shop=new PointsShopRepository(d.db as any);
  const a=await shop.submit('ZHENYAN',member,request('g',1)),b=await shop.submit('ZHENYAN',member,request('g',2));
  const results=await Promise.allSettled([shop.review('ZHENYAN',a.id,admin,approve,person),shop.review('ZHENYAN',b.id,admin,approve,person)]);
  expect(results.map(r=>r.status)).toEqual(['fulfilled','rejected']);expect(d.state.balance).toBe(88);expect(d.state.requests[1].status).toBe('PENDING');
  await expect(shop.updateGift('ZHENYAN','g',1,{name:'杯子',cost:12,stock:1})).rejects.toThrow('已有变动');expect(d.state.gifts[0].stock).toBe(0);
 });
 it('rolls back the second gift stock if the balance no longer covers its approval',async()=>{
  const d=database(),shop=new PointsShopRepository(d.db as any);
  const a=await shop.submit('ZHENYAN',member,request('g',1)),b=await shop.submit('ZHENYAN',member,request('h',2));
  await shop.review('ZHENYAN',a.id,admin,approve,person);
  await expect(shop.review('ZHENYAN',b.id,admin,approve,person)).rejects.toThrow('可用积分不足');
  expect(d.state.balance).toBe(8);expect(d.state.gifts[1].stock).toBe(1);expect(d.state.entries).toHaveLength(1);expect(d.state.requests[1].status).toBe('PENDING');
  await shop.review('ZHENYAN',b.id,admin,{decision:'REJECT',note:'余额不足'},person);
  expect(d.state.requests[1]).toMatchObject({status:'REJECTED',note:'余额不足',entryId:null});expect(d.state.gifts[1].stock).toBe(1);expect(d.state.balance).toBe(8);
 });
 it('refuses stale prices, cross-brand gifts and approvals for transferred employees',async()=>{
  const d=database(),shop=new PointsShopRepository(d.db as any);
  await expect(shop.submit('ZHENYAN',member,request('g',1,11))).rejects.toThrow('价格已变更');
  await expect(shop.submit('YEMEI',member,request())).rejects.toThrow('不存在');
  const row=await shop.submit('ZHENYAN',member,request());await expect(shop.review('ZHENYAN',row.id,admin,approve,()=>undefined)).rejects.toThrow('不在本品牌');
  expect(d.state.gifts[0].stock).toBe(1);expect(d.state.entries).toHaveLength(0);
 });
});

it('enforces brand and approval permissions before repository calls',async()=>{
 const pointsShop={review:vi.fn(),createGift:vi.fn(),requests:vi.fn().mockResolvedValue({items:[]}),image:vi.fn().mockResolvedValue(null),submit:vi.fn().mockResolvedValue({status:'PENDING'})};
 const controller=new PointsShopController({members:[member,admin,other],teams,pointsShop} as any);
 await expect(controller.review(member.id,'r',approve)).rejects.toThrow('只有管理员');
 await expect(controller.review(other.id,'r',{...approve,brand:'ZHENYAN'})).rejects.toThrow('无权');
 await expect(controller.create(member.id,{name:'杯子',cost:12,stock:1})).rejects.toThrow('只有管理员');
 await expect(controller.image(other.id,'g','ZHENYAN',{} as any)).rejects.toThrow('无权');
 expect(pointsShop.review).not.toHaveBeenCalled();expect(pointsShop.createGift).not.toHaveBeenCalled();expect(pointsShop.image).not.toHaveBeenCalled();
 await controller.requests(member.id);expect(pointsShop.requests).toHaveBeenCalledWith('ZHENYAN',member.id,1,undefined);
 await controller.requests(admin.id);expect(pointsShop.requests).toHaveBeenCalledWith('ZHENYAN',undefined,1,undefined);
 await controller.submit(member.id,{...request(),memberId:other.id});expect(pointsShop.submit.mock.calls[0][1].id).toBe(member.id);
});
it('requires a real image signature and validates numeric gift fields and request price',()=>{
 expect(giftDetails({name:'  杯子  ',cost:'100',stock:'2'})).toEqual({name:'杯子',cost:100,stock:2});
 for(const values of [{cost:0,stock:1},{cost:1,stock:-1},{cost:1,stock:0.5}])expect(()=>giftDetails({name:'杯子',...values})).toThrow();
 expect(()=>giftImage({buffer:Buffer.from('<svg>bad</svg>'),mimetype:'image/png'})).toThrow('图片格式');
 const png=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);expect(giftImage({buffer:png,mimetype:'image/png'})?.mime).toBe('image/png');
 expect(()=>giftImage({buffer:png,mimetype:'image/jpeg'})).toThrow('图片格式');
 expect(()=>redemptionInput({...request(),expectedCost:0})).toThrow('价格无效');
});
