export const beijingDate=(value:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
export const submissionTiming=(createdAt:string,dataDate:string)=>beijingDate(createdAt)>dataDate?'LATE':'ON_TIME';
