import {BadRequestException,Body,Controller,ForbiddenException,Get,Headers,NotFoundException,Param,Patch,Post,Query,Res,UploadedFile,UseInterceptors} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import type {Response} from 'express';
import {WorkbenchStore} from '../store';
import {canManage,eligible,pageNumber,scopeBrand} from '../points/policy';
import {MAX_GIFT_IMAGE,decisionInput,giftDetails,giftImage,giftVersion,redemptionInput} from './input';
const giftUpload=FileInterceptor('image',{limits:{fileSize:MAX_GIFT_IMAGE,files:1,fields:6,parts:8,fieldSize:1024}});
type Upload={buffer:Buffer;mimetype:string};

@Controller('api/points/shop')
export class PointsShopController{
 constructor(private readonly store:WorkbenchStore){}
 private actor(id?:string){const actor=this.store.members.find(m=>m.id===id&&m.active&&m.employmentStatus!=='LEFT');if(!actor)throw new ForbiddenException('请使用在职工作台账号');return actor;}
 private manager(id?:string){const actor=this.actor(id);if(!canManage(actor.role))throw new ForbiddenException('只有管理员可以管理礼品或审批兑换');return actor;}
 @Get('gifts')
 async gifts(@Headers('x-demo-user') id?:string,@Query('brand') requested?:string,@Query('page') page?:string){
  const actor=this.actor(id),brand=scopeBrand(actor,this.store.teams,requested),manage=canManage(actor.role);
  return {...await this.store.pointsShop.gifts(brand,manage,pageNumber(page)),canManage:manage,canRedeem:eligible(actor,brand,this.store.teams)};
 }
 @Get('gifts/:giftId/image')
 async image(@Headers('x-demo-user') id:string|undefined,@Param('giftId') giftId:string,@Query('brand') requested:string|undefined,@Res() response:Response){
  const actor=this.actor(id),brand=scopeBrand(actor,this.store.teams,requested);
  const image=await this.store.pointsShop.image(brand,giftId,canManage(actor.role));
  if(!image)throw new NotFoundException('礼品图片不存在');
  return response.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}).type(image.imageMime).send(Buffer.from(image.imageBytes));
 }
 @Post('gifts')
 @UseInterceptors(giftUpload)
 async create(@Headers('x-demo-user') id:string|undefined,@Body() body:Record<string,unknown>,@UploadedFile() file?:Upload){
  const actor=this.manager(id),brand=scopeBrand(actor,this.store.teams,body?.brand as string|undefined),details=giftDetails(body??{}),image=giftImage(file);
  if(!image)throw new BadRequestException('请先上传礼品图片');
  return this.store.pointsShop.createGift(brand,actor,details,image);
 }
 @Patch('gifts/:giftId')
 @UseInterceptors(giftUpload)
 async update(@Headers('x-demo-user') id:string|undefined,@Param('giftId') giftId:string,@Body() body:Record<string,unknown>,@UploadedFile() file?:Upload){
  const actor=this.manager(id),brand=scopeBrand(actor,this.store.teams,body?.brand as string|undefined);
  return this.store.pointsShop.updateGift(brand,giftId,giftVersion(body?.version),giftDetails(body??{}),giftImage(file));
 }
 @Patch('gifts/:giftId/availability')
 async availability(@Headers('x-demo-user') id:string|undefined,@Param('giftId') giftId:string,@Body() body:Record<string,unknown>){
  const actor=this.manager(id),brand=scopeBrand(actor,this.store.teams,body?.brand as string|undefined);
  if(typeof body?.enabled!=='boolean')throw new BadRequestException('请选择上架或下架');
  return this.store.pointsShop.setGiftAvailability(brand,giftId,giftVersion(body.version),body.enabled);
 }
 @Get('requests')
 async requests(@Headers('x-demo-user') id?:string,@Query('brand') requested?:string,@Query('page') page?:string,@Query('status') status?:string){
  const actor=this.actor(id),brand=scopeBrand(actor,this.store.teams,requested),manage=canManage(actor.role);
  if(status!==undefined&&!['PENDING','APPROVED','REJECTED'].includes(status))throw new BadRequestException('审批状态无效');
  return this.store.pointsShop.requests(brand,manage?undefined:actor.id,pageNumber(page),status);
 }
 @Post('requests')
 async submit(@Headers('x-demo-user') id:string|undefined,@Body() body:Record<string,unknown>){
  const actor=this.actor(id),brand=scopeBrand(actor,this.store.teams,body?.brand as string|undefined);
  if(!eligible(actor,brand,this.store.teams))throw new ForbiddenException('当前账号没有本品牌员工积分账户');
  return this.store.pointsShop.submit(brand,actor,redemptionInput(body??{}));
 }
 @Patch('requests/:requestId')
 async review(@Headers('x-demo-user') id:string|undefined,@Param('requestId') requestId:string,@Body() body:Record<string,unknown>){
  const actor=this.manager(id),brand=scopeBrand(actor,this.store.teams,body?.brand as string|undefined);
  return this.store.pointsShop.review(brand,requestId,actor,decisionInput(body??{}),memberId=>this.store.members.find(m=>m.id===memberId&&eligible(m,brand,this.store.teams)));
 }
}
