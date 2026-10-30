import {expect,it} from 'vitest';
import type {DailyReport} from '../../types';
import {filterReviewReports,nextReviewReport} from './review-queue';
const row=(userId:string,status:string)=>({id:userId,userId,memberName:userId,status}) as DailyReport;
const names=new Map([['a','阿甲 alice'],['b','阿乙 bob'],['c','阿丙 carol']]);
it('finds members by name or account and keeps the selected status',()=>{
 const rows=[row('a','PENDING'),row('b','APPROVED')];
 expect(filterReviewReports(rows,'PENDING','ALICE',names).map(r=>r.id)).toEqual(['a']);
 expect(filterReviewReports(rows,'PENDING','阿乙',names)).toEqual([]);
 expect(filterReviewReports(rows,'APPROVED','阿乙',names).map(r=>r.id)).toEqual(['b']);
});
it('advances within the visible queue, wrapping without reopening the saved or approved member',()=>{
 const rows=[row('a','PENDING'),row('b','APPROVED'),row('c','PENDING')];
 expect(nextReviewReport(rows,['a','b','c'],'c','PENDING','',names)?.id).toBe('a');
 expect(nextReviewReport(rows,['a','b','c'],'a','PENDING','carol',names)?.id).toBe('c');
 expect(nextReviewReport(rows,['a','b','c'],'a','PENDING','alice',names)).toBeUndefined();
});
