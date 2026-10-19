/** Debounce filter changes before CRM work starts; ignore obsolete responses. */
export function scheduleBrandSummary<T>(read:(signal:AbortSignal)=>Promise<T>,apply:(value:T)=>void,failed:()=>void,settled:()=>void,delayMs=220){
  const controller=new AbortController();let active=true;
  const timer=setTimeout(()=>{void Promise.resolve().then(()=>{if(!active)return;return read(controller.signal).then(value=>{if(active)apply(value);});}).catch(()=>{if(active&&!controller.signal.aborted)failed();}).finally(()=>{if(active)settled();});},delayMs);
  return()=>{active=false;clearTimeout(timer);controller.abort();};
}
