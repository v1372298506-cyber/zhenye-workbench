import {Controller,Get,Post,Header,Headers,Query,Body,ForbiddenException,BadRequestException} from '@nestjs/common';
import {WorkbenchStore} from '../store';
import {canManage,eligible,ledgerMember,mutation,pageNumber,rank,scopeBrand} from './policy';
import {q4PointsPolicy} from './q4-policy';
@Controller('api/points')
export class PointsController{
 constructor(private readonly store:WorkbenchStore){}
 private actor(id?:string){const actor=this.store.members.find(m=>m.id===id&&m.active);if(!actor)throw new ForbiddenException('请先登录工作台');return actor;}
 @Get()
 async overview(@Headers('x-demo-user') id?:string,@Query('brand') requested?:string,@Query('page') page?:string){
  const actor=this.actor(id),brand=scopeBrand(actor,this.store.teams,requested),number=pageNumber(page);
  const accounts=await this.store.points.accounts(brand),rows=rank(this.store.members,this.store.teams,accounts,brand);
  return {brand,canManage:canManage(actor.role),canSwitchBrand:actor.role==='SUPER_ADMIN',page:number,pageSize:10,total:rows.length,ranking:rows.slice((number-1)*10,number*10),me:rows.find(row=>row.memberId===actor.id)??null,
   ...(canManage(actor.role)?{members:rows.map(m=>({id:m.memberId,name:m.name,teamName:m.teamName,balance:m.balance}))}:{})};
 }
 @Get('policy')
 @Header('Cache-Control', 'private, no-store')
 policy(@Headers('x-demo-user') id?:string,@Query('brand') requested?:string){
  const brand=scopeBrand(this.actor(id),this.store.teams,requested);
  return {policy:brand==='ZHENYAN'?q4PointsPolicy:null};
 }
 @Get('ledger')
 async ledger(@Headers('x-demo-user') id?:string,@Query('brand') requested?:string,@Query('memberId') target?:string,@Query('page') page?:string){
  const actor=this.actor(id),brand=scopeBrand(actor,this.store.teams,requested),memberId=ledgerMember(actor,target);
  if(memberId&&canManage(actor.role)){
   const current=this.store.members.find(m=>m.id===memberId);
   const historical=(await this.store.points.accounts(brand)).some(account=>account.memberId===memberId);
   if(!historical&&(!current||!eligible(current,brand,this.store.teams)))throw new ForbiddenException('无权查看该员工积分明细');
  }
  return this.store.points.ledger(brand,memberId,pageNumber(page));
 }
 @Post('entries')
 async change(@Headers('x-demo-user') id:string|undefined,@Body() body:Record<string,unknown>){
  const actor=this.actor(id);if(!canManage(actor.role))throw new ForbiddenException('只有管理员可以登记积分');
  const brand=scopeBrand(actor,this.store.teams,body.brand as string|undefined),input=mutation(body);
  const member=this.store.members.find(m=>m.id===input.memberId);
  if(!member||!eligible(member,brand,this.store.teams))throw new BadRequestException('请选择本范围内的在职员工');
  const entry=await this.store.points.change(brand,actor,member,input);
  return {success:true,entry:{id:entry.id,memberId:entry.memberId,delta:entry.delta,balanceAfter:entry.balanceAfter,kind:entry.kind,businessDate:entry.businessDate,createdAt:entry.createdAt}};
 }
}
