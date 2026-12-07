import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {managerRecords} from './manager-records';

describe('manager workbench records before CRM',()=>{
  const members=[{id:'a',name:'测试组员',joinedAt:'2026-10-01T00:00:00Z',crmEmployeeId:'1'},{id:'b',name:'未绑定',joinedAt:'2026-10-01T00:00:00Z'}];
  it('reads report/account facts, not CRM guesses, while excluding unrelated people/dates',()=>{
    const result=managerRecords('2026-10-14','team-a',members,[{userId:'a',platform:'抖音',status:'NORMAL'},{userId:'a',platform:'其他',status:'NORMAL'},{userId:'outsider',platform:'抖音',status:'NORMAL'}],[{userId:'a',date:'2026-10-14',privateMessages:40,updatedAt:'2026-10-15',status:'PENDING'},{userId:'b',date:'2026-10-13',privateMessages:100,updatedAt:'2026-10-14',status:'APPROVED'}],[{memberId:'b',note:'调休'}]);
    expect(result.rows).toHaveLength(2);expect(result.rows[0]).toMatchObject({accountCount:1,privateMessages:40,totalCustomers:null,validLeads:null,assessmentStatus:'PENDING'});
    expect(result.rows[1]).toMatchObject({privateMessages:null,reportUpdatedAt:null,onLeave:true,crmBound:false});
    expect(JSON.stringify(result)).not.toContain('outsider');expect(result.rows.every(row=>!('light' in row))).toBe(true);
  });
  it('keeps the records route CRM-free, permission-scoped, and without alert writes',()=>{
    const source=readFileSync('src/management/manager.controller.ts','utf8'),route=source.split("@Get('metrics/manager-dashboard/records')")[1].split("@Get('metrics/manager-dashboard/benchmark')")[0];
    expect(route).toContain("actor.role==='OPERATOR'");expect(route).toContain('canAccessTeamScope(actor,teamId)');
    expect(route).toContain('memberInPeriod(member,date,date)');expect(route).not.toContain('this.crm');expect(route).not.toContain('upsert');
  });
});
