import type {Task} from '../../types';
export type TaskView='OPEN'|'ALL'|Task['status'];
export const taskLabel=(status:Task['status'])=>({TODO:'待完成',SUBMITTED:'待验收',REJECTED:'已驳回',DONE:'已完成'}[status]);
export const taskOverdue=(task:Task,now=Date.now())=>task.status!=='DONE'&&Number.isFinite(Date.parse(task.dueAt))&&Date.parse(task.dueAt)<now;
export function filterTasks(tasks:Task[],options:{view:TaskView;query:string;assignee?:string;overdueOnly:boolean;names:Map<string,string>;now?:number}){
 const query=options.query.trim().toLocaleLowerCase();const rank={TODO:0,REJECTED:1,SUBMITTED:2,DONE:3};
 return tasks.filter(task=>(options.view==='ALL'||options.view==='OPEN'?options.view==='ALL'||task.status!=='DONE':task.status===options.view)&&(!options.assignee||task.assigneeId===options.assignee)&&(!options.overdueOnly||taskOverdue(task,options.now))&&(!query||[task.title,options.names.get(task.assigneeId)??''].some(value=>value.toLocaleLowerCase().includes(query))))
 .sort((a,b)=>Number(taskOverdue(b,options.now))-Number(taskOverdue(a,options.now))||rank[a.status]-rank[b.status]||Date.parse(a.dueAt)-Date.parse(b.dueAt)||a.id.localeCompare(b.id));
}
