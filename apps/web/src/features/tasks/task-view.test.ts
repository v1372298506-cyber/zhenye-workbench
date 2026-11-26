import {describe,expect,it} from 'vitest';
import type {Task} from '../../types';
import {filterTasks,taskOverdue} from './task-view';
const now=Date.parse('2026-10-29T12:00:00+08:00');
const task=(id:string,overrides:Partial<Task>={}):Task=>({id,title:'主页检查',description:'操作说明',assigneeId:'member-a',creatorId:'manager',teamId:'team-a',dueAt:'2026-10-30T18:00:00+08:00',requiresApproval:true,status:'TODO',...overrides});
const names=new Map([['member-a','陈桐'],['member-b','林夏']]);
const options={view:'OPEN' as const,query:'',overdueOnly:false,names,now};
describe('task work queue',()=>{
 it('keeps rejected and submitted tasks in the open queue without reclassifying their workflow status',()=>{const result=filterTasks([task('todo'),task('submitted',{status:'SUBMITTED'}),task('rejected',{status:'REJECTED'}),task('done',{status:'DONE'})],options);expect(result.map(item=>item.id)).toEqual(['todo','rejected','submitted']);expect(result.find(item=>item.id==='rejected')?.status).toBe('REJECTED');});
 it('matches the assignee name and title and combines filters instead of showing another member',()=>{const rows=[task('a'),task('b',{assigneeId:'member-b',title:'日报核验',dueAt:'2026-10-28T18:00:00+08:00'})];expect(filterTasks(rows,{...options,query:'林夏'}).map(item=>item.id)).toEqual(['b']);expect(filterTasks(rows,{...options,query:'日报',assignee:'member-a'})).toHaveLength(0);expect(filterTasks(rows,{...options,assignee:'member-b',overdueOnly:true}).map(item=>item.id)).toEqual(['b']);});
 it('places overdue work first and never marks completed tasks overdue',()=>{const rows=[task('soon'),task('late',{dueAt:'2026-10-28T18:00:00+08:00'}),task('done',{status:'DONE',dueAt:'2026-10-20T18:00:00+08:00'})];expect(filterTasks(rows,{...options,view:'ALL'}).map(item=>item.id)).toEqual(['late','soon','done']);expect(taskOverdue(rows[2],now)).toBe(false);expect(taskOverdue(task('invalid',{dueAt:'invalid'}),now)).toBe(false);});
});
