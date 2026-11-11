import {createShopPreview} from './points-shop-preview';
/** Local demonstration data only. This module is never loaded by production. */
import type {User,Team} from '../types';
import type {PointEntry} from '../features/points/types';
const samplePolicy = {
 training:[{title:'示例 · 培训作业表现优秀',points:'15 积分'}],
 regular:[{title:'示例 · 分享优秀经验',points:'10 积分'}],
 redemption:[{title:'示例 · 学习用品',points:'40 积分',note:'提交申请，等待审批。'}],
};
export function createPointsPreview(user:User,people:User[],teams:Team[]){
 const brandFor=(member:User)=>member.role==='ZHENYAN_ADMIN'?'ZHENYAN':member.role==='YEMEI_ADMIN'?'YEMEI':teams.find(t=>t.id===member.teamId)?.brand;
 const employees=user.role==='SUPER_ADMIN'||people.some(p=>p.id===user.id)?people:[...people,user];
 const balances=new Map(employees.map((m,i)=>[`${brandFor(m)}:${m.id}`,Math.max(0,380-i*17)]));
 let ledger:Array<PointEntry&{brand:string;requestKey?:string}>=employees.map((m,i)=>({id:`demo-points-${i}`,brand:brandFor(m)??'',memberId:m.id,memberName:m.name,kind:'ADD',delta:balances.get(`${brandFor(m)}:${m.id}`)??0,balanceAfter:balances.get(`${brandFor(m)}:${m.id}`)??0,reason:'示例：优秀经验分享',businessDate:'2026-11-09',createdAt:'2026-11-09T02:00:00Z',actorName:'示例管理员'}));
 const shop=createShopPreview(user,employees,brandFor,balances,row=>{ledger=[row,...ledger];});
 return (path:string,method:string,q:URLSearchParams,body:any):unknown=>{
  const manage=['SUPER_ADMIN','ZHENYAN_ADMIN','YEMEI_ADMIN'].includes(user.role);
  const brand=user.role==='SUPER_ADMIN'?(body.brand??q.get('brand')??'ZHENYAN'):brandFor(user);
  if(!brand)return {error:'尚未分配团队，无法查看积分'};
  if(path==='/points/policy'){
   if(q.has('brand')&&q.get('brand')!==brand)return {error:'无权查看该积分范围'};
   return {policy:brand==='ZHENYAN'?samplePolicy:null};
  }
  if(path.startsWith('/points/shop/'))return shop(path,method,q,body,brand,manage);
  const members=employees.filter(m=>m.active&&m.employmentStatus!=='LEFT'&&brandFor(m)===brand);
  if(path==='/points/entries'&&method==='POST'){
   if(!manage)return {error:'只有管理员可以登记积分'};
   const previous=ledger.find(e=>e.requestKey===body.requestKey);if(previous)return {success:true};
   const member=members.find(m=>m.id===body.memberId);if(!member)return {error:'请选择本品牌员工'};
   const current=balances.get(`${brand}:${member.id}`)??0,delta=body.kind==='ADD'?body.amount:-body.amount;
   if(current+delta<0)return {error:'可用积分不足，无法扣减或兑换'};
   balances.set(`${brand}:${member.id}`,current+delta);
   ledger=[{id:`demo-points-new-${Date.now()}`,brand,memberId:member.id,memberName:member.name,kind:body.kind,delta,balanceAfter:current+delta,reason:body.reason,businessDate:body.businessDate,actorName:user.name,createdAt:new Date().toISOString(),requestKey:body.requestKey},...ledger];return {success:true};
  }
  const page=Number(q.get('page')??1),offset=(page-1)*10;
  if(path==='/points'){
   const rows=members.map(m=>({memberId:m.id,name:m.name,teamName:teams.find(t=>t.id===m.teamId)?.name??'未分配团队',balance:balances.get(`${brand}:${m.id}`)??0})).sort((a,b)=>b.balance-a.balance||a.name.localeCompare(b.name)).map((m,index)=>({...m,rank:index+1}));
   return {brand,canManage:manage,canSwitchBrand:user.role==='SUPER_ADMIN',page,pageSize:10,total:rows.length,ranking:rows.slice(offset,offset+10),me:rows.find(m=>m.memberId===user.id)??null,...(manage?{members:rows.map(m=>({id:m.memberId,name:m.name,teamName:m.teamName,balance:m.balance}))}:{})};
  }
  const selected=manage?q.get('memberId'):user.id;
  const items=ledger.filter(e=>e.brand===brand&&(!selected||e.memberId===selected));return {items:items.slice(offset,offset+10),total:items.length,page,pageSize:10};
 };
}
