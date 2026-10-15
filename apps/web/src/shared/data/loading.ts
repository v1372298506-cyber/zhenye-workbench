export type IndependentRead = {key:string;read:()=>Promise<unknown>;apply:(value:any)=>void;failed?:(error:unknown)=>void};

/** Bound requests, publish each result immediately, and discard obsolete scopes. */
export async function loadIndependent(reads:IndependentRead[],isCurrent:()=>boolean,concurrency=2){
  let cursor=0;
  await Promise.all(Array.from({length:Math.min(Math.max(1,concurrency),reads.length)},async()=>{
    while(isCurrent()){
      const item=reads[cursor++];if(!item)return;
      try{const value=await item.read();if(isCurrent())item.apply(value);}
      catch(error){if(isCurrent())item.failed?.(error);}
    }
  }));
}

export function transientReads(){
  const pending=new Map<string,Promise<unknown>>();
  return <T>(key:string,read:()=>Promise<T>):Promise<T>=>{
    const existing=pending.get(key);if(existing)return existing as Promise<T>;
    const result=Promise.resolve().then(read).finally(()=>{if(pending.get(key)===result)pending.delete(key);});
    pending.set(key,result);return result;
  };
}
