/** Share exact scopes only WHILE pending. No completed result or CRM data cache. */
export class InFlightScopeReads<S,T> {
  private pending=new Map<string,Promise<T>>();
  constructor(private joined?:(promise:Promise<T>)=>Promise<T>){}

  read(items:Array<{key:string;scope:S}>,readOwned:(scopes:S[])=>Promise<T[]>):Promise<T[]> {
    const owned:Array<{key:string;scope:S;promise:Promise<T>;resolve:(value:T)=>void;reject:(error:unknown)=>void}>=[];
    const waits=items.map(({key,scope})=>{
      const existing=this.pending.get(key);
      if(existing)return this.joined?.(existing)??existing;
      let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;
      const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});
      this.pending.set(key,promise);owned.push({key,scope,promise,resolve,reject});
      return promise;
    });
    const release=()=>{for(const item of owned)if(this.pending.get(item.key)===item.promise)this.pending.delete(item.key);};
    if(owned.length)void Promise.resolve().then(()=>readOwned(owned.map(item=>item.scope))).then(values=>{
      if(values.length!==owned.length)throw new Error('OPEN_PLATFORM_QUERY_INVALID_RESPONSE');
      release();owned.forEach((item,index)=>item.resolve(values[index]));
    }).catch(error=>{release();owned.forEach(item=>item.reject(error));});
    return Promise.all(waits);
  }
}
