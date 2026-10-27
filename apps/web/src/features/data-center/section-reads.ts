export type DataSection='summary'|'rows'|'week'|'month'|'projects';

/** Each module owns its abort/epoch. Retrying one does not restart siblings. */
export class SectionReads {
  private epoch=0;
  private pending=new Map<DataSection,{controller:AbortController;promise:Promise<void>}>();
  reset(sections?:readonly DataSection[]){
    if(!sections)this.epoch++;
    for(const section of sections??[...this.pending.keys()]){
      this.pending.get(section)?.controller.abort();this.pending.delete(section);
    }
  }

  run<T>(section:DataSection,read:(signal:AbortSignal)=>Promise<T>,callbacks:{start:()=>void;apply:(value:T)=>void;failed:(error:unknown)=>void;settled:()=>void}):Promise<void>{
    const ongoing=this.pending.get(section);if(ongoing)return ongoing.promise;
    const epoch=this.epoch,controller=new AbortController();
    const active=()=>this.epoch===epoch&&this.pending.get(section)?.controller===controller;
    callbacks.start();
    const promise=Promise.resolve().then(()=>{if(!active())return;return read(controller.signal).then(value=>{if(active())callbacks.apply(value);});})
      .catch(error=>{if(active()&&!controller.signal.aborted)callbacks.failed(error);})
      .finally(()=>{if(active()){this.pending.delete(section);callbacks.settled();}});
    this.pending.set(section,{controller,promise});return promise;
  }
}
