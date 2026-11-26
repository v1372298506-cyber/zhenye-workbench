import {BadRequestException,ConflictException} from '@nestjs/common';
import type {Prisma,PrismaClient} from '@prisma/client';
import {randomUUID} from 'node:crypto';
import type {PointBrand,Mutation,Person} from './policy';
export class PointsRepository{
 constructor(private readonly db:PrismaClient){}
 accounts(brand:PointBrand){return this.db.pointAccount.findMany({where:{brand},select:{memberId:true,balance:true}});}
 async ledger(brand:PointBrand,memberId:string|undefined,page:number){
  const where={brand,...(memberId?{memberId}:{})};
  const [total,items]=await this.db.$transaction([this.db.pointEntry.count({where}),this.db.pointEntry.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*10,take:10,select:{id:true,memberId:true,memberName:true,kind:true,delta:true,balanceAfter:true,reason:true,businessDate:true,actorName:true,createdAt:true}})]);
  return {items,total,page,pageSize:10};
 }
 async change(brand:PointBrand,actor:Person,member:Person,input:Mutation){
  const existing=()=>this.db.pointEntry.findUnique({where:{actorId_requestKey:{actorId:actor.id,requestKey:input.requestKey}}});
  const replay=(entry:Awaited<ReturnType<typeof existing>>)=>{
   if(!entry)return null;
   const delta=input.kind==='ADD'?input.amount:-input.amount;
   if(entry.brand!==brand||entry.memberId!==member.id||entry.kind!==input.kind||entry.delta!==delta||entry.reason!==input.reason||entry.businessDate!==input.businessDate)throw new ConflictException('提交标识已用于其他登记，请重新打开窗口');
   return entry;
  };
  const old=replay(await existing());if(old)return old;
  const transact=()=>this.db.$transaction(async tx=>{
   return postPointEntry(tx,brand,actor,member,input);
  });
  try{return await transact();}catch(error){
   if((error as {code?:string}).code==='P2002'){
    const saved=replay(await existing());if(saved)return saved;
    // A concurrent first-ever account creation may win its compound key.
    // Our failed transaction rolled back; retry once against the existing row.
    return transact();
   }
   throw error;
  }
 }
}

/** Use the caller’s transaction so a shop approval and its debit commit together. */
export async function postPointEntry(tx:Prisma.TransactionClient,brand:PointBrand,actor:Person,member:Person,input:Mutation){
   // The atomic update obtains the account row lock. Balance and ledger entry
   // commit together; overlapping deductions cannot spend the same points.
   const account=await tx.pointAccount.upsert({where:{brand_memberId:{brand,memberId:member.id}},create:{id:randomUUID(),brand,memberId:member.id,balance:0},update:{}});
   const delta=input.kind==='ADD'?input.amount:-input.amount;
   const changed=await tx.pointAccount.updateMany({where:{id:account.id,...(delta<0?{balance:{gte:input.amount}}:{balance:{lte:2_000_000_000-input.amount}})},data:{balance:{increment:delta}}});
   if(changed.count!==1)throw new BadRequestException(delta<0?'可用积分不足，无法扣减或兑换':'积分余额已超过可登记上限');
   const saved=await tx.pointAccount.findUniqueOrThrow({where:{id:account.id}});
   return tx.pointEntry.create({data:{id:randomUUID(),accountId:account.id,brand,memberId:member.id,memberName:member.name,kind:input.kind,delta,balanceAfter:saved.balance,reason:input.reason,businessDate:input.businessDate,actorId:actor.id,actorName:actor.name,requestKey:input.requestKey}});
}
