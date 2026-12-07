import {api} from '../../api';
import {readHomeMetric} from '../home/read-home-metric';
import type {ManagerDashboard,ManagerDashboardRecords} from '../../types';

export async function loadManagerView(
  dates:string[],
  isCurrent:()=>boolean,
  apply:{records:(date:string,value:ManagerDashboardRecords)=>void;dashboard:(date:string,value:ManagerDashboard)=>void;failed:(date:string)=>void},
  signal?:AbortSignal,
) {
  if(!isCurrent())return;
  await Promise.all([...new Set(dates)].flatMap(date=>{
    const query=new URLSearchParams({date});
    return [
      api<ManagerDashboardRecords>(`/metrics/manager-dashboard/records?${query}`,{signal,dataLoadFeedback:false})
        .then(value=>{if(isCurrent())apply.records(date,value);}).catch(()=>{}),
      readHomeMetric<ManagerDashboard>(`/metrics/manager-dashboard?${query}`,signal)
        .then(value=>{if(isCurrent())apply.dashboard(date,value);}).catch(()=>{if(isCurrent())apply.failed(date);}),
    ];
  }));
}
