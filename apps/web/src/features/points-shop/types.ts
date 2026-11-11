export type Gift={id:string;name:string;cost:number;stock:number;enabled:boolean;version:number;createdAt:string};
export type GiftPage={items:Gift[];total:number;page:number;pageSize:number;canManage:boolean;canRedeem:boolean};
export type Redemption={id:string;giftId:string;giftName:string;cost:number;memberId:string;memberName:string;status:'PENDING'|'APPROVED'|'REJECTED';createdAt:string;reviewedAt:string|null;reviewerName:string|null;note:string|null};
export type RedemptionPage={items:Redemption[];total:number;pendingCount:number;page:number;pageSize:number};
