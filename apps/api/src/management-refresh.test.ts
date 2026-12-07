import {describe,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {ManagementRefreshes} from './management-refresh';

describe('independent management assessment',()=>{
  it('coalesces only pending actor/date/team reads, not later refreshes',async()=>{
    let resolve!:(value:any)=>void;const load=vi.fn(()=>new Promise<any>(yes=>{resolve=yes;}));
    const refresh=new ManagementRefreshes(),a=refresh.read('manager','2026-10-21',['a'],load),b=refresh.read('manager','2026-10-21',['a'],load);
    await Promise.resolve();expect(load).toHaveBeenCalledTimes(1);resolve({rows:[{crmReadable:true}]});
    expect((await a).syncStatus).toBe('SUCCESS');expect((await b).syncStatus).toBe('SUCCESS');
    load.mockResolvedValue({rows:[]});await refresh.read('manager','2026-10-21',['a'],load);expect(load).toHaveBeenCalledTimes(2);
  });
  it('keeps role scope identity separate and does not multiply team concurrency',async()=>{
    let active=0,max=0;const load=vi.fn(async()=>{active++;max=Math.max(max,active);await Promise.resolve();active--;return {rows:[]};});
    const refresh=new ManagementRefreshes();await refresh.read('actor','2026-10-21',['a','b','a'],load);expect(load.mock.calls).toHaveLength(2);expect(max).toBe(1);
    await refresh.read('other','2026-10-21',['a'],load);expect(load).toHaveBeenCalledTimes(3);
  });
  it('unknown CRM and failures remain explicitly unconfirmed, not green',async()=>{
    const refresh=new ManagementRefreshes(),load=vi.fn().mockResolvedValueOnce({rows:[{crmReadable:false}]}).mockRejectedValueOnce(Error('synthetic failure')).mockResolvedValueOnce({rows:[{onLeave:true,crmReadable:false}]});
    const result=await refresh.read('actor','2026-10-21',['a','b','c'],load);expect(result.syncStatus).toBe('STALE');expect(result.warning).toContain('不作为达标依据');expect(load).toHaveBeenCalledTimes(3);
    expect((await refresh.read('actor','2026-10-21',['c'],async()=>({rows:[{onLeave:true}]}))).syncStatus).toBe('SUCCESS');
  });
  it('records GET does not refresh CRM; separate refresh retains backend authorization and original assessment',()=>{
    const source=readFileSync('src/management/manager.controller.ts','utf8');
    const records=source.split("@Get('management-follow-ups/center')")[1].split("@Post('management-follow-ups/refresh')")[0];
    expect(records).not.toContain('this.managerDashboard');expect(records).not.toContain('this.crm');expect(records).toContain('store.managementFollowUps');expect(records).toContain('canAccessTeamScope(actor,teamId)');
    const refresh=source.split("@Post('management-follow-ups/refresh')")[1].split("@Get('management-follow-ups/manager-ranking')")[0];
    expect(refresh).toContain("actor.role==='OPERATOR'");expect(refresh).toContain('canAccessTeamScope(actor,teamId)');expect(refresh).toContain('teamsForActor(actor)');expect(refresh).toContain('this.calculateManagerDashboard(id,date,teamId,true)');expect(refresh).toContain("withCrmPriority('background'");
    const ranking=source.split("@Get('management-follow-ups/manager-ranking')")[1].split("@Post('management-follow-ups')")[0];
    expect(ranking).not.toContain('this.managerDashboard');expect(ranking).not.toContain('this.crm');expect(ranking).toContain("actor.role!=='SUPER_ADMIN'");expect(ranking).toContain('store.managementAlertEvents');
  });
});
