import {BadRequestException,ForbiddenException} from '@nestjs/common';
export type PointBrand='ZHENYAN'|'YEMEI';
export type Person={id:string;name:string;role:string;teamId:string|null;active:boolean;employmentStatus?:string};
export type Team={id:string;name?:string;brand?:string};
export type Mutation={memberId:string;kind:'ADD'|'DEDUCT'|'REDEEM';amount:number;reason:string;businessDate:string;requestKey:string};
export const managedBrand=(role:string):PointBrand|null=>role==='ZHENYAN_ADMIN'?'ZHENYAN':role==='YEMEI_ADMIN'?'YEMEI':null;
export const canManage=(role:string)=>role==='SUPER_ADMIN'||managedBrand(role)!==null;
export const personBrand=(person:Person,teams:Team[]):PointBrand|null=>{const value=managedBrand(person.role)??teams.find(t=>t.id===person.teamId)?.brand;return value==='ZHENYAN'||value==='YEMEI'?value:null;};
export function scopeBrand(actor:Person,teams:Team[],requested?:string):PointBrand{
 const own=personBrand(actor,teams);
 if(actor.role==='SUPER_ADMIN'){
  if(requested!==undefined&&!['ZHENYAN','YEMEI'].includes(requested))throw new BadRequestException('积分范围无效');
  return (requested??'ZHENYAN') as PointBrand;
 }
 if(!own)throw new ForbiddenException('尚未分配团队，暂无法确定积分范围，请联系管理员。');
 if(requested!==undefined&&requested!==own)throw new ForbiddenException('无权查看该积分范围');
 return own;
}
export const eligible=(person:Person,brand:PointBrand,teams:Team[])=>person.active&&person.employmentStatus!=='LEFT'&&person.role!=='SUPER_ADMIN'&&personBrand(person,teams)===brand;
export function ledgerMember(actor:Person,requested?:string){
 if(canManage(actor.role))return requested;
 if(requested!==undefined&&requested!==actor.id)throw new ForbiddenException('只能查看自己的积分明细');
 return actor.id;
}
export const todayBeijing=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function mutation(body:Record<string,unknown>,today=todayBeijing()):Mutation{
 const {memberId,kind,amount,businessDate,requestKey}=body;
 const reason=typeof body.reason==='string'?body.reason.trim():'';
 if(typeof memberId!=='string'||!memberId||!['ADD','DEDUCT','REDEEM'].includes(String(kind)))throw new BadRequestException('请选择员工和积分操作');
 if(typeof amount!=='number'||!Number.isSafeInteger(amount)||amount<=0||amount>1_000_000_000)throw new BadRequestException('积分必须为1至10亿的整数');
 if(!reason||reason.length>300)throw new BadRequestException('请填写300字以内的原因或兑换内容');
 if(typeof businessDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)||!Number.isFinite(Date.parse(businessDate))||new Date(businessDate).toISOString().slice(0,10)!==businessDate||businessDate>today||businessDate<'2000-01-01')throw new BadRequestException('请选择有效的业务日期，不能晚于今天');
 if(typeof requestKey!=='string'||!/^[a-f0-9-]{36}$/i.test(requestKey))throw new BadRequestException('提交标识无效，请重新打开登记窗口');
 return {memberId,kind:kind as Mutation['kind'],amount,reason,businessDate,requestKey};
}
export function pageNumber(value?:string){
 if(value===undefined)return 1;
 if(!/^[1-9]\d{0,5}$/.test(value))throw new BadRequestException('页码无效');
 return Number(value);
}
export function rank(members:Person[],teams:Team[],balances:Array<{memberId:string;balance:number}>,brand:PointBrand){
 const byId=new Map(balances.map(b=>[b.memberId,b.balance]));
 return members.filter(m=>eligible(m,brand,teams)).map(m=>({memberId:m.id,name:m.name,teamName:teams.find(t=>t.id===m.teamId)?.name??'未分配团队',balance:byId.get(m.id)??0})).sort((a,b)=>b.balance-a.balance||a.name.localeCompare(b.name,'zh-CN')||a.memberId.localeCompare(b.memberId)).map((m,index)=>({...m,rank:index+1}));
}
