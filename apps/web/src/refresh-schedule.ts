/** Initial read stays immediate; only automatic refresh phases are spread. */
export function startRefreshLoop(options:{key:string;intervalMs:number;lastCompletedAt:()=>number;refresh:()=>Promise<unknown>;visible:()=>boolean}){
  let stopped=false,timer:ReturnType<typeof setTimeout>|undefined,lastAuto=0;
  const hash=[...options.key].reduce((value,char)=>(Math.imul(value,31)+char.charCodeAt(0))>>>0,0);
  const phase=hash%(Math.min(30000,Math.floor(options.intervalMs/10))+1);
  const schedule=()=>{
    if(stopped)return;
    const last=options.lastCompletedAt()||Date.now();
    const next=last+options.intervalMs-(last!==lastAuto?phase:0);
    timer=setTimeout(async()=>{
      if(stopped)return;
      if(!options.visible()){timer=setTimeout(schedule,Math.min(30000,options.intervalMs));return;}
      const latest=options.lastCompletedAt();
      if(latest!==last){schedule();return;}
      try{await options.refresh();}catch{/* The module owns its visible failure state. */}finally{lastAuto=options.lastCompletedAt();schedule();}
    },Math.max(1,next-Date.now()));
  };
  schedule();return()=>{stopped=true;clearTimeout(timer);};
}
