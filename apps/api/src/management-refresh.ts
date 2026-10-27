type Dashboard={rows?:Array<{onLeave?:boolean;crmReadable?:boolean}>;error?:string};
export type ManagementRefresh={syncStatus:'SUCCESS'|'STALE';checkedAt:string;warning?:string};

/** Pending-only team refresh; no saved CRM result or detached refresh worker. */
export class ManagementRefreshes {
  private pending=new Map<string,Promise<ManagementRefresh>>();
  async read(actorId:string,date:string,teamIds:string[],load:(teamId:string)=>Promise<Dashboard>):Promise<ManagementRefresh>{
    let complete=true;
    // Preserve the old bounded/sequential team traversal; do not multiply the
    // source quota just because the records and assessment have been split.
    for(const teamId of [...new Set(teamIds)]){
      const key=JSON.stringify([actorId,date,teamId]);
      let task=this.pending.get(key);
      if(!task){
        task=Promise.resolve().then(()=>load(teamId)).then(result=>({
          syncStatus:!result.error&&Array.isArray(result.rows)&&result.rows.every(row=>row.onLeave||row.crmReadable)?'SUCCESS' as const:'STALE' as const,
          checkedAt:new Date().toISOString(),
        })).catch(()=>({syncStatus:'STALE' as const,checkedAt:new Date().toISOString()})).finally(()=>{
          if(this.pending.get(key)===task)this.pending.delete(key);
        });
        this.pending.set(key,task);
      }
      if((await task).syncStatus!=='SUCCESS')complete=false;
    }
    return {syncStatus:complete?'SUCCESS':'STALE',checkedAt:new Date().toISOString(),
      ...(!complete?{warning:'部分经营判定未能刷新；已保存的跟进记录仍可查看，本次未确认的 CRM 数据不作为达标依据。'}:{})};
  }
}
