import dayjs from 'dayjs';

export const NEWCOMER_PERIOD_DAYS=30;
export type NewcomerInfo={isNewcomer:boolean;dayNumber:number;label:string};

const beijingDate=(value?:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(value?new Date(value):new Date());

/** Keep the member identity treatment consistent across every data view. */
export const newcomerInfo=(joinedAt:string,date=beijingDate()):NewcomerInfo=>{
  const days=Math.max(1,dayjs(date).diff(dayjs(beijingDate(joinedAt)),'day')+1);
  if(days<=7)return {isNewcomer:true,dayNumber:days,label:'新人 · 首周'};
  if(days<=14)return {isNewcomer:true,dayNumber:days,label:'新人 · 第二周'};
  if(days<=NEWCOMER_PERIOD_DAYS)return {isNewcomer:true,dayNumber:days,label:'新人 · 成长期'};
  return {isNewcomer:false,dayNumber:days,label:''};
};
