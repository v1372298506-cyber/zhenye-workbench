import {api} from '../../api';
import type {ManagerDashboard,ManagerDashboardRecords} from '../../types';

export async function loadManagerView(dates:string[],isCurrent:()=>boolean,apply:{records:(date:string,value:ManagerDashboardRecords)=>void;dashboard:(date:string,value:ManagerDashboard)=>void;failed:(date:string)=>void}){
  await Promise.all([...new Set(dates)].flatMap(date=>[
    api<ManagerDashboardRecords>(`/metrics/manager-dashboard/records?date=${date}`).then(value=>{if(isCurrent())apply.records(date,value);}).catch(()=>{}),
    api<ManagerDashboard>(`/metrics/manager-dashboard/refresh?date=${date}`,{method:'POST'}).then(value=>{if(isCurrent())apply.dashboard(date,value);}).catch(()=>{if(isCurrent())apply.failed(date);}),
  ]));
}
