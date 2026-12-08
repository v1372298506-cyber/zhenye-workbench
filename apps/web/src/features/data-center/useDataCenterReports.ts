import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { SectionReads, type DataSection } from './section-reads';
import type { DataCenterResult, DataCenterView, WeeklyCore, WeeklyMonth } from './report-types';

export function useDataCenterReports({initialView, baseScope, userId, reportQuery, sameMonthRange}: {
  initialView: DataCenterView;
  baseScope: string;
  userId?: string;
  reportQuery: string;
  sameMonthRange: boolean;
}) {
  const [centerView, setCenterView] = useState(initialView);
  const [salesVisited, setSalesVisited] = useState(centerView === 'SALES');
  const [salesRefresh, setSalesRefresh] = useState(0);
  const [result, setResult] = useState<DataCenterResult>();
  const [weekly, setWeekly] = useState<WeeklyCore>();
  const [monthly, setMonthly] = useState<WeeklyMonth>();
  const [loading, setLoading] = useState(false);
  const [weeklyLoading, setWeeklyLoading] = useState(false);
  const [monthLoading, setMonthLoading] = useState(false);
  const [error, setError] = useState('');
  const [weeklyError, setWeeklyError] = useState('');
  const [monthError, setMonthError] = useState('');
  const [sectionReads] = useState(() => new SectionReads());
  const activeView = useRef(centerView);
  activeView.current = centerView;

  const readSection=(section:DataSection,bundle=false)=>{
    const query=new URLSearchParams(reportQuery);
    query.set('summaryProfile','report');
    const failure=(set:(value:string)=>void,label:string)=>(cause:unknown)=>set(cause instanceof Error&&cause.message==='OUTSIDE_SCOPE'?'所选部门、团队或成员不在当前数据范围内，请重新选择。':`${label}暂时无法读取，可单独重试；其他模块不受影响。`);
    if(section==='summary'){
      query.set('summaryOnly','true');
      return sectionReads.run(section,signal=>api<DataCenterResult>(`/metrics/data-center?${query}`,{signal}),{
        start:()=>{setLoading(true);setError('');},
        apply:setResult,
        failed:failure(setError,'CRM 汇总'),
        settled:()=>setLoading(false),
      });
    }
    if(section==='week'){
      query.set('section','week');
      let received:WeeklyCore|undefined;
      if(bundle)query.set('includeSummary','true');
      return sectionReads.run(section,signal=>api<WeeklyCore>(`/metrics/weekly-report?${query}`,{signal}),{
        start:()=>{
          setWeeklyLoading(true);setWeeklyError('');
          if(bundle){setLoading(true);setError('');if(sameMonthRange){setMonthLoading(true);setMonthError('');}}
        },
        apply:value=>{
          setWeekly(value);
          if(!bundle)return;
          received=value;
          if(value.summary)setResult({brand:value.brand,startDate:value.startDate,endDate:value.endDate,teamId:value.teamId,userId:userId??null,departmentId:value.departmentId,summary:value.summary,rows:[]});
          if(sameMonthRange&&value.monthData)setMonthly({goals:value.goals,monthData:value.monthData});
        },
        failed:cause=>{
          failure(setWeeklyError,'报表')(cause);
          if(bundle){failure(setError,'CRM 汇总')(cause);if(sameMonthRange)failure(setMonthError,'月度累计')(cause);}
        },
        settled:()=>{
          setWeeklyLoading(false);
          if(!bundle)return;
          if(received&&!received.summary)void readSection('summary');
          else setLoading(false);
          if(sameMonthRange){
            if(received&&!received.monthData)void readSection('month');
            else setMonthLoading(false);
          }
        },
      });
    }
    query.set('section','month');
    return sectionReads.run(section,signal=>api<WeeklyMonth>(`/metrics/weekly-report?${query}`,{signal}),{
      start:()=>{setMonthLoading(true);setMonthError('');},
      apply:setMonthly,
      failed:failure(setMonthError,'月度累计'),
      settled:()=>setMonthLoading(false),
    });

  };
  const readVisible=(view:DataCenterView)=>{
    if(view==='COMPARE'||view==='QUALITY')return;
    if(view==='SALES'){
      void readSection('summary');
      return;
    }
    void readSection('week',true);
    if(!sameMonthRange)void readSection('month');
  };
  const load=()=>{
    if(centerView==='SALES')setSalesRefresh(value=>value+1);
    readVisible(centerView);
  };
  useEffect(()=>{
    // Scope changes invalidate completed results and cancel in-flight reads.
    sectionReads.reset();
    setResult(undefined);
    setWeekly(undefined);
    setMonthly(undefined);
    setError('');
    setWeeklyError('');
    setMonthError('');
    setLoading(activeView.current==='WEEK'||activeView.current==='SALES');
    setWeeklyLoading(activeView.current==='WEEK');
    setMonthLoading(activeView.current==='WEEK');
    if(activeView.current==='COMPARE'||activeView.current==='QUALITY')return;
    const timer=window.setTimeout(()=>readVisible(activeView.current),220);
    return()=>window.clearTimeout(timer);
  },[baseScope,userId,sectionReads]);
  useEffect(()=>()=>sectionReads.reset(),[sectionReads]);

  const selectView = (value: DataCenterView) => {
    if(value==='COMPARE'||value==='QUALITY'){
      sectionReads.reset();
      setLoading(false);
      setWeeklyLoading(false);
      setMonthLoading(false);
    }else if(value==='SALES'){
      setSalesVisited(true);
      sectionReads.reset(['week','month']);
      setWeeklyLoading(false);
      setMonthLoading(false);
      if(!result)void readSection('summary');
      else setLoading(false);
    }else{
      if(!result||!weekly||(sameMonthRange&&!monthly))void readSection('week',true);
      if(!sameMonthRange&&!monthly)void readSection('month');
    }
    setCenterView(value);
  };

  return {
    centerView, selectView, salesVisited, salesRefresh, result, weekly, monthly,
    loading, weeklyLoading, monthLoading, error, weeklyError, monthError, readSection, load,
  };
}
