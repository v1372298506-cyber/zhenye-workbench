import {currentQueryDeadline,currentQuerySignal,QueryStopped,runQueryWork} from './query-lifecycle';

type Consumer={signal?:AbortSignal;deadline:number};
type Entry<S,T>={key:string;scope:S;promise:Promise<T>;resolve:(value:T)=>void;reject:(error:unknown)=>void;consumers:Set<Consumer>;batch?:Batch<S,T>};
type Batch<S,T>={items:Entry<S,T>[];controller:AbortController;finished:boolean};
type ReadOptions={signal?:AbortSignal;deadline?:number;groupKey?:string};
/** Pending facts only. Every consumer owns its cancellation, never another reader's. */
export class InFlightScopeReads<S,T> {
  private pending=new Map<string,Entry<S,T>>();
  private queues=new Map<string,{items:Entry<S,T>[];load:(scopes:S[])=>Promise<T[]>}>();
  constructor(private joined?:(promise:Promise<T>)=>Promise<T>,private options:{windowMs?:number|(()=>number);maxBatch?:number;orderScopes?:(first:S,second:S)=>number}={}){}
  has(key:string,group=''){return this.pending.has(JSON.stringify([group,key]));}

  read(items:Array<{key:string;scope:S}>,readOwned:(scopes:S[])=>Promise<T[]>,options:ReadOptions={}):Promise<T[]> {
    const consumer:Consumer={signal:options.signal??currentQuerySignal(),deadline:options.deadline??currentQueryDeadline()??Infinity};
    if(consumer.signal?.aborted)return Promise.reject(new QueryStopped());
    const group=options.groupKey??'',owned:Entry<S,T>[]=[],attached=new Set<Entry<S,T>>();
    const waits=items.map(({key,scope})=>{
      const identity=JSON.stringify([group,key]);let entry=this.pending.get(identity);
      if(entry?.batch?.controller.signal.aborted){this.pending.delete(identity);entry=undefined;}
      const existing=!!entry;
      if(!entry){
        let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;
        const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});
        entry={key:identity,scope,promise,resolve,reject,consumers:new Set()};
        this.pending.set(identity,entry);owned.push(entry);
      }
      entry.consumers.add(consumer);attached.add(entry);
      return existing&&this.joined?this.joined(entry.promise):entry.promise;
    });
    let rejectAbort!:(error:unknown)=>void;
    const aborted=new Promise<never>((_,reject)=>{rejectAbort=reject;});
    const detach=()=>{
      for(const entry of attached){
        entry.consumers.delete(consumer);
        if(!entry.consumers.size){
          if(this.pending.get(entry.key)===entry)this.pending.delete(entry.key);
          const batch=entry.batch;
          if(batch&&!batch.finished&&batch.items.every(item=>!item.consumers.size))batch.controller.abort();
        }
      }
    };
    const onAbort=()=>{detach();rejectAbort(new QueryStopped());};
    consumer.signal?.addEventListener('abort',onAbort,{once:true});
    if(owned.length){
      const configured=typeof this.options.windowMs==='function'?this.options.windowMs():this.options.windowMs??0;
      const delay=Math.max(0,Math.min(20,configured));
      if(delay){
        let queue=this.queues.get(group);
        if(!queue){
          queue={items:[],load:readOwned};this.queues.set(group,queue);
          setTimeout(()=>{this.queues.delete(group);this.launch(queue!.items,queue!.load);},delay);
        }
        queue.items.push(...owned);
      }else void Promise.resolve().then(()=>this.launch(owned,readOwned));
    }
    const result=Promise.race([Promise.all(waits),aborted]);
    if(consumer.signal?.aborted)onAbort();
    return result.finally(()=>{consumer.signal?.removeEventListener('abort',onAbort);detach();});
  }

  private launch(entries:Entry<S,T>[],load:(scopes:S[])=>Promise<T[]>){
    for(const entry of entries.filter(item=>!item.consumers.size))entry.reject(new QueryStopped());
    const live=entries.filter(item=>item.consumers.size),size=Math.max(1,Math.min(100,this.options.maxBatch??100));
    const order=this.options.orderScopes;
    if(order)live.sort((first,second)=>order(first.scope,second.scope));
    for(let offset=0;offset<live.length;offset+=size){
      const items=live.slice(offset,offset+size),batch:Batch<S,T>={items,controller:new AbortController(),finished:false};
      items.forEach(item=>item.batch=batch);
      const deadline=Math.max(...items.flatMap(item=>[...item.consumers].map(consumer=>consumer.deadline)));
      const release=()=>{batch.finished=true;for(const item of items)if(this.pending.get(item.key)===item)this.pending.delete(item.key);};
      void runQueryWork({signal:batch.controller.signal,deadline},()=>Promise.resolve().then(()=>load(items.map(item=>item.scope))))
        .then(values=>{
          if(values.length!==items.length)throw new Error('OPEN_PLATFORM_QUERY_INVALID_RESPONSE');
          release();items.forEach((item,index)=>item.resolve(values[index]));
        }).catch(error=>{release();items.forEach(item=>item.reject(error));});
    }
  }
}
