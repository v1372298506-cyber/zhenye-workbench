import type {User} from '../types';
import type {Gift,Redemption} from '../features/points-shop/types';
import type {PointEntry,PointBrand} from '../features/points/types';
type PreviewGift=Gift&{brand:PointBrand;file?:File};
type PreviewRequest=Redemption&{brand:PointBrand;requestKey?:string};
export function createShopPreview(user:User,people:User[],brandFor:(member:User)=>PointBrand|undefined,balances:Map<string,number>,addEntry:(row:PointEntry&{brand:PointBrand})=>void){
 const now=()=>new Date().toISOString();
 const gifts:PreviewGift[]=(['ZHENYAN','YEMEI'] as const).flatMap(brand=>['随行咖啡杯','桌面充电座','轻便收纳包','多功能支架'].map((name,i)=>({id:`demo-gift-${brand}-${i}`,brand,name,cost:[120,160,80,55][i],stock:[8,5,0,12][i],enabled:true,version:1,createdAt:now()})));
 let requests:PreviewRequest[]=(['ZHENYAN','YEMEI'] as const).flatMap(brand=>{
  const member=people.find(m=>brandFor(m)===brand&&m.role==='OPERATOR'),gift=gifts.find(g=>g.brand===brand);
  return member&&gift?[{id:`demo-redemption-${brand}`,brand,giftId:gift.id,giftName:gift.name,cost:gift.cost,memberId:member.id,memberName:member.name,status:'PENDING' as const,createdAt:now(),reviewedAt:null,reviewerName:null,note:null}]:[];
 });
 return (path:string,method:string,q:URLSearchParams,body:any,brand:PointBrand,manage:boolean)=>{
  const page=Number(q.get('page')??1);
  if(path==='/points/shop/gifts'&&method==='GET'){
   const rows=gifts.filter(g=>g.brand===brand&&(manage||g.enabled)).map(({file,brand,...gift})=>gift);
   return {items:rows.slice((page-1)*12,page*12),total:rows.length,page,pageSize:12,canManage:manage,canRedeem:user.role!=='SUPER_ADMIN'};
  }
  if(path==='/points/shop/gifts'&&method==='POST'){
   if(!manage||!(body.image instanceof File))return {error:'请上传礼品图片'};
   const gift={id:`demo-gift-new-${Date.now()}`,brand,name:String(body.name),cost:Number(body.cost),stock:Number(body.stock),enabled:true,version:1,createdAt:now(),file:body.image};gifts.unshift(gift);return {id:gift.id};
  }
  if(path.startsWith('/points/shop/gifts/')){
   const gift=gifts.find(g=>g.id===decodeURIComponent(path.split('/')[4])&&g.brand===brand);
   if(!gift)return {error:'礼品不存在'};
   if(path.endsWith('/image')){
    if(gift.file)return new Response(gift.file,{headers:{'Content-Type':gift.file.type}});
    const tones=['#e7dcff','#dff3ed','#fff0dc','#e2eaff'],tone=tones[Number(gift.id.split('-').pop())%4]??tones[0];
    return new Response(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400"><rect width="300" height="400" fill="${tone}"/><circle cx="150" cy="190" r="100" fill="#fff" opacity=".45"/><rect x="78" y="175" width="144" height="104" rx="15" fill="#7665d5"/><rect x="65" y="150" width="170" height="38" rx="9" fill="#9d8af3"/><path d="M150 151c-70-25-50-75-22-39 11 15 22 39 22 39s9-26 23-39c28-35 50 15-23 39Z" fill="none" stroke="#7665d5" stroke-width="10"/><path d="M150 151v128" stroke="#fef3c6" stroke-width="20"/></svg>`,{headers:{'Content-Type':'image/svg+xml'}});
   }
   if(!manage||Number(body.version)!==gift.version)return {error:'礼品已有变动，请刷新后重试'};
   if(path.endsWith('/availability'))gift.enabled=body.enabled;
   else {gift.name=String(body.name);gift.cost=Number(body.cost);gift.stock=Number(body.stock);if(body.image instanceof File)gift.file=body.image;}
   gift.version++;return {success:true};
  }
  if(path==='/points/shop/requests'&&method==='GET'){
   const scope=requests.filter(r=>r.brand===brand&&(manage||r.memberId===user.id)),list=scope.filter(r=>!q.get('status')||r.status===q.get('status'));
   return {items:list.slice((page-1)*10,page*10),total:list.length,pendingCount:scope.filter(r=>r.status==='PENDING').length,page,pageSize:10};
  }
  if(path==='/points/shop/requests'&&method==='POST'){
   const prior=requests.find(r=>r.memberId===user.id&&r.requestKey===body.requestKey);if(prior)return prior;
   const gift=gifts.find(g=>g.brand===brand&&g.id===body.giftId&&g.enabled);
   if(!gift||!gift.stock)return {error:'礼品已兑完或下架'};
   if(gift.cost!==body.expectedCost)return {error:'礼品价格已变更，请刷新后重试'};
   if((balances.get(`${brand}:${user.id}`)??0)<gift.cost)return {error:'可用积分不足'};
   const row:PreviewRequest={id:`demo-redemption-${Date.now()}`,brand,giftId:gift.id,giftName:gift.name,cost:gift.cost,memberId:user.id,memberName:user.name,status:'PENDING',createdAt:now(),reviewedAt:null,reviewerName:null,note:null,requestKey:body.requestKey};requests=[row,...requests];return row;
  }
  if(path.startsWith('/points/shop/requests/')&&method==='PATCH'){
   const row=requests.find(r=>r.brand===brand&&r.id===path.split('/').pop());if(!manage||!row)return {error:'无权处理此兑换申请'};
   if(row.status!=='PENDING')return row;
   if(body.decision==='APPROVE'){
    const gift=gifts.find(g=>g.brand===brand&&g.id===row.giftId&&g.enabled),key=`${brand}:${row.memberId}`,balance=balances.get(key)??0;
    if(!gift||gift.stock<=0)return {error:'库存不足或礼品已下架'};if(balance<row.cost)return {error:'可用积分不足'};
    gift.stock--;gift.version++;balances.set(key,balance-row.cost);addEntry({id:`demo-shop-entry-${row.id}`,brand,memberId:row.memberId,memberName:row.memberName,kind:'REDEEM',delta:-row.cost,balanceAfter:balance-row.cost,reason:`商城兑换：${row.giftName}`,businessDate:now().slice(0,10),actorName:user.name,createdAt:now()});row.status='APPROVED';
   }else row.status='REJECTED';
   row.reviewedAt=now();row.reviewerName=user.name;row.note=body.note||null;return row;
  }
  return {error:'演示商城请求无效'};
 };
}
