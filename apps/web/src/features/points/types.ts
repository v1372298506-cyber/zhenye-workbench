export type PointBrand='ZHENYAN'|'YEMEI';
export type PointPerson={memberId:string;name:string;teamName:string;balance:number;rank:number};
export type PointsOverview={brand:PointBrand;canManage:boolean;canSwitchBrand:boolean;page:number;pageSize:10;total:number;ranking:PointPerson[];me:PointPerson|null;members?:Array<{id:string;name:string;teamName:string;balance:number}>};
export type PointEntry={id:string;memberId:string;memberName:string;kind:'ADD'|'DEDUCT'|'REDEEM';delta:number;balanceAfter:number;reason:string;businessDate:string;actorName:string;createdAt:string};
export type PointsLedger={items:PointEntry[];total:number;page:number;pageSize:10};
