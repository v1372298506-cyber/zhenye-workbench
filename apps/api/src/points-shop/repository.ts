import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import type {Prisma,PrismaClient} from '@prisma/client';
import {postPointEntry} from '../points/repository';
import {todayBeijing,type Person,type PointBrand} from '../points/policy';
import type {GiftImage} from './input';

const giftSelect={id:true,name:true,cost:true,stock:true,enabled:true,version:true,createdAt:true} as const;
const requestSelect={id:true,giftId:true,giftName:true,cost:true,memberId:true,memberName:true,status:true,createdAt:true,reviewedAt:true,reviewerName:true,note:true,entryId:true} as const;
const giftPageSize=12,requestPageSize=10;
type GiftDetails={name:string;cost:number;stock:number};
type RequestInput={giftId:string;requestKey:string;expectedCost:number};
type Decision={decision:'APPROVE'|'REJECT';note:string};
export class PointsShopRepository{
 constructor(private readonly db:PrismaClient){}
 async gifts(brand:PointBrand,manage:boolean,page:number){
  const where={brand,...(!manage?{enabled:true}:{})};
  const [total,items]=await this.db.$transaction([this.db.pointGift.count({where}),this.db.pointGift.findMany({where,select:giftSelect,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*giftPageSize,take:giftPageSize})]);
  return {items,total,page,pageSize:giftPageSize};
 }
 image(brand:PointBrand,id:string,manage:boolean){
  return this.db.pointGift.findFirst({where:{id,brand,...(!manage?{enabled:true}:{})},select:{imageBytes:true,imageMime:true}});
 }
 createGift(brand:PointBrand,actor:Person,details:GiftDetails,image:GiftImage){
  return this.db.pointGift.create({data:{id:randomUUID(),brand,...details,imageBytes:new Uint8Array(image.bytes),imageMime:image.mime,createdBy:actor.id},select:giftSelect});
 }
 async updateGift(brand:PointBrand,id:string,version:number,details:GiftDetails,image?:GiftImage){
  const changed=await this.db.pointGift.updateMany({where:{id,brand,version},data:{...details,version:{increment:1},...(image?{imageBytes:new Uint8Array(image.bytes),imageMime:image.mime}:{})}});
  if(!changed.count)throw new ConflictException('礼品不存在或已有变动，请刷新后重试');
  return {success:true};
 }
 async setGiftAvailability(brand:PointBrand,id:string,version:number,enabled:boolean){
  const changed=await this.db.pointGift.updateMany({where:{id,brand,version},data:{enabled,version:{increment:1}}});
  if(!changed.count)throw new ConflictException('礼品不存在或已有变动，请刷新后重试');
  return {success:true};
 }
 async requests(brand:PointBrand,memberId:string|undefined,page:number,status?:string){
  const scope={brand,...(memberId?{memberId}:{})},where={...scope,...(status?{status}:{})};
  const [total,pendingCount,items]=await this.db.$transaction([this.db.pointRedemption.count({where}),this.db.pointRedemption.count({where:{...scope,status:'PENDING'}}),this.db.pointRedemption.findMany({where,select:requestSelect,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*requestPageSize,take:requestPageSize})]);
  return {items,total,pendingCount,page,pageSize:requestPageSize};
 }
 async submit(brand:PointBrand,member:Person,input:RequestInput){
  const key={memberId_requestKey:{memberId:member.id,requestKey:input.requestKey}};
  const replay=(row:Prisma.PointRedemptionGetPayload<{select:typeof requestSelect}>|null,storedBrand?:string)=>{
   if(!row)return null;
   if(storedBrand!==brand||row.giftId!==input.giftId||row.cost!==input.expectedCost)throw new ConflictException('提交标识已用于另一笔兑换，请重新选择礼品');
   return row;
  };
  const existing=async()=>{const row=await this.db.pointRedemption.findUnique({where:key,select:{...requestSelect,brand:true}});if(!row)return null;const {brand:storedBrand,...view}=row;return replay(view,storedBrand);};
  const old=await existing();if(old)return old;
  const gift=await this.db.pointGift.findFirst({where:{id:input.giftId,brand,enabled:true},select:{id:true,name:true,cost:true,stock:true}});
  if(!gift)throw new NotFoundException('礼品已下架或不存在');
  if(gift.cost!==input.expectedCost)throw new ConflictException('兑换价格已变更，请刷新后重新确认');
  if(gift.stock<=0)throw new BadRequestException('礼品已兑完');
  const account=await this.db.pointAccount.findUnique({where:{brand_memberId:{brand,memberId:member.id}},select:{balance:true}});
  if((account?.balance??0)<gift.cost)throw new BadRequestException('可用积分不足');
  try{return await this.db.pointRedemption.create({data:{id:randomUUID(),brand,giftId:gift.id,giftName:gift.name,cost:gift.cost,memberId:member.id,memberName:member.name,requestKey:input.requestKey},select:requestSelect});}
  catch(error){if((error as {code?:string}).code==='P2002'){const row=await existing();if(row)return row;}throw error;}
 }
 async review(brand:PointBrand,id:string,actor:Person,decision:Decision,findEligibleMember:(id:string)=>Person|undefined){
  return this.db.$transaction(async tx=>{
   // This conditional no-op update locks the pending request. PostgreSQL
   // rechecks the status after a competing transaction releases that lock.
   const locked=await tx.pointRedemption.updateMany({where:{id,brand,status:'PENDING'},data:{status:'PENDING'}});
   const request=await tx.pointRedemption.findFirst({where:{id,brand},select:requestSelect});
   if(!request)throw new NotFoundException('兑换申请不存在');
   const status=decision.decision==='APPROVE'?'APPROVED':'REJECTED';
   if(!locked.count){if(request.status===status)return request;throw new ConflictException('这笔申请已处理，请刷新列表');}
   let entryId:string|null=null;
   if(status==='APPROVED'){
    const member=findEligibleMember(request.memberId);
    if(!member)throw new BadRequestException('员工已离职或不在本品牌，无法扣分，可驳回此申请');
    const stock=await tx.pointGift.updateMany({where:{id:request.giftId,brand,enabled:true,stock:{gt:0}},data:{stock:{decrement:1},version:{increment:1}}});
    if(!stock.count)throw new BadRequestException('礼品库存不足或已下架，可补货后审批或驳回申请');
    const entry=await postPointEntry(tx,brand,actor,member,{memberId:member.id,kind:'REDEEM',amount:request.cost,reason:`商城兑换：${request.giftName}`,businessDate:todayBeijing(),requestKey:`shop:${request.id}`});
    entryId=entry.id;
   }
   return tx.pointRedemption.update({where:{id},data:{status,reviewerId:actor.id,reviewerName:actor.name,reviewedAt:new Date(),note:decision.note||null,entryId},select:requestSelect});
  });
 }
}
